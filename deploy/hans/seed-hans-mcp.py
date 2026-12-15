#!/usr/bin/env python3
"""Seed the Hans MCP entries for the OpenChat HTTP sidecars (issue #65).

Upserts two operator-file servers (`openchat-artifacts`, `openchat-memory`)
as Hans `url` transports (`http://artifact-tool:8801/mcp`,
`http://memory-tool:8802/mcp`) with bearer auth and a role permission, adds
both to the `general` and `build` agent allowlists (never `plan`), and
creates the `openchat` role holding both permissions. Existing entries are
refreshed in place; unknown config keys are preserved; a stdio
`command`/`args`/`env` on a replaced entry is dropped, never kept. The
python tool is deliberately NOT registered: Hans MCP servers run outside
the per-user sandbox, so an unsandboxed stdio python entry would break
Hans' core guarantee (issue #65).

Tokens come from the environment (`ARTIFACT_MCP_TOKEN`, `MEMORY_MCP_TOKEN`)
and are never printed. The file is written atomically at mode 0600 (Hans
refuses to start on a group/other-readable config). Creating the Hans
service *user* is a separate owner step (`hans hash`, see the runbook);
this script only prepares the role it must carry.

Usage:
  seed-hans-mcp.py --config /path/to/hans.json [--dry-run]
                   [--shared-folder /workspace]...
"""

import argparse
import json
import os
import stat
import sys
import tempfile

SERVERS = [
    {
        "name": "openchat-artifacts",
        "url": "http://artifact-tool:8801/mcp",
        "permission": "mcp:openchat-artifacts",
        "description": "OpenChat artifact writes via the BFF internal route.",
        "token_env": "ARTIFACT_MCP_TOKEN",
        "agent_permission": "mcp:openchat-artifacts",
    },
    {
        "name": "openchat-memory",
        "url": "http://memory-tool:8802/mcp",
        "permission": "mcp:openchat-memory",
        "description": "OpenChat agent memory via the BFF internal route.",
        "token_env": "MEMORY_MCP_TOKEN",
        "agent_permission": "mcp:openchat-memory",
    },
]
AGENTS = ("general", "build")
ROLE = "openchat"


def die(message: str) -> None:
    print(f"seed-hans-mcp: {message}", file=sys.stderr)
    raise SystemExit(1)


def ensure_list(parent: dict, key: str, values: list[str]) -> bool:
    """Append missing values to parent[key] (a list), preserving order."""
    current = parent.get(key)
    if current is None:
        parent[key] = list(values)
        return True
    if not isinstance(current, list):
        die(f"config key {key!r} is not a list; refusing to guess")
    changed = False
    for value in values:
        if value not in current:
            current.append(value)
            changed = True
    return changed


def seed(config: dict, tokens: dict[str, str], shared_folders: list[str]) -> bool:
    changed = False
    mcp = config.get("mcp")
    if mcp is None:
        mcp = {}
        config["mcp"] = mcp
        changed = True
    if not isinstance(mcp, dict):
        die("config key 'mcp' is not an object; refusing to guess")

    servers = mcp.get("servers")
    if servers is None:
        servers = []
        mcp["servers"] = servers
        changed = True
    if not isinstance(servers, list):
        die("config key 'mcp.servers' is not a list; refusing to guess")

    # Fail loud on operator-authored duplicates: silently picking one entry
    # could keep a stdio `command` alive under a name we then reuse.
    seen: set[str] = set()
    duplicates: list[str] = []
    for existing in servers:
        if isinstance(existing, dict) and isinstance(existing.get("name"), str):
            name = existing["name"]
            if name in seen and name not in duplicates:
                duplicates.append(name)
            seen.add(name)
    if duplicates:
        die(
            "duplicate mcp server name(s) in existing config: "
            + ", ".join(sorted(duplicates))
            + "; refusing to seed (config unchanged)"
        )

    for spec in SERVERS:
        entry = {
            "name": spec["name"],
            "url": spec["url"],
            "permission": spec["permission"],
            "description": spec["description"],
            "auth": {"kind": "bearer", "value": tokens[spec["token_env"]]},
        }
        for index, existing in enumerate(servers):
            if isinstance(existing, dict) and existing.get("name") == spec["name"]:
                merged = {
                    k: v
                    for k, v in existing.items()
                    if k not in ("command", "args", "env")
                }
                merged.update(entry)
                if merged != existing:
                    servers[index] = merged
                    changed = True
                break
        else:
            servers.append(entry)
            changed = True

    agents = mcp.get("agents")
    if agents is None:
        agents = {}
        mcp["agents"] = agents
        changed = True
    if not isinstance(agents, dict):
        die("config key 'mcp.agents' is not an object; refusing to guess")
    names = [spec["name"] for spec in SERVERS]
    for agent in AGENTS:
        if ensure_list(agents, agent, names):
            changed = True
    # "Never plan" must hold after seeding a pre-existing config too: strip
    # our servers from the plan allowlist and say so (names only, no values).
    plan = agents.get("plan")
    if isinstance(plan, list):
        stripped = [name for name in plan if name in names]
        if stripped:
            agents["plan"] = [name for name in plan if name not in names]
            changed = True
            print(
                "warning: removed " + ", ".join(sorted(stripped))
                + " from the plan allowlist (plan never gets MCP servers)",
                file=sys.stderr,
            )

    roles = config.get("roles")
    if roles is None:
        roles = {}
        config["roles"] = roles
        changed = True
    if not isinstance(roles, dict):
        die("config key 'roles' is not an object; refusing to guess")
    intended = [spec["agent_permission"] for spec in SERVERS]
    existing_palette = roles.get(ROLE)
    if isinstance(existing_palette, list):
        # Additive, but never silent: grants we did not intend (e.g. `*` or
        # another server's permission) are named so the operator can review.
        unexpected = sorted(
            {item for item in existing_palette if isinstance(item, str) and item not in intended}
        )
        if unexpected:
            print(
                f"warning: pre-existing role {ROLE!r} grants not managed here: "
                + ", ".join(unexpected),
                file=sys.stderr,
            )
    if ensure_list(roles, ROLE, intended):
        changed = True

    if shared_folders:
        sandbox = config.get("sandbox")
        if sandbox is None:
            sandbox = {}
            config["sandbox"] = sandbox
        if not isinstance(sandbox, dict):
            die("config key 'sandbox' is not an object; refusing to guess")
        if ensure_list(sandbox, "sharedFolders", shared_folders):
            changed = True
    return changed


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--config", required=True, help="path to hans.json")
    parser.add_argument("--dry-run", action="store_true", help="print the plan, write nothing")
    parser.add_argument(
        "--shared-folder",
        action="append",
        default=[],
        help=(
            "absolute dir to add to sandbox.sharedFolders (repeatable); "
            "must not be the config file or its directory"
        ),
    )
    args = parser.parse_args()

    if not os.path.isfile(args.config):
        die(f"missing {args.config}; start Hans once so its entrypoint creates the config")

    # Shared folders are readable/writable by every sandbox user: never let
    # one expose the operator config (its directory, or the file itself).
    config_abs = os.path.realpath(args.config)
    config_dir = os.path.dirname(config_abs)
    for folder in args.shared_folder:
        if not os.path.isabs(folder):
            die(f"--shared-folder must be an absolute path: {folder}")
        resolved = os.path.realpath(folder)
        if resolved == config_abs:
            die(f"--shared-folder must not be the config file itself: {folder}")
        if resolved == config_dir:
            die(f"--shared-folder must not be the config file's directory: {folder}")

    tokens: dict[str, str] = {}
    for spec in SERVERS:
        value = os.environ.get(spec["token_env"], "").strip()
        if not value and not args.dry_run:
            die(f"{spec['token_env']} is not set in the environment")
        tokens[spec["token_env"]] = value

    with open(args.config, encoding="utf-8") as handle:
        config = json.load(handle)
    if not isinstance(config, dict):
        die("config root is not a JSON object; refusing to guess")

    names = ", ".join(spec["name"] for spec in SERVERS)
    if args.dry_run:
        print(f"would: upsert url MCP servers [{names}] with bearer auth + role {ROLE!r}")
        print(f"would: allowlist [{names}] for agents {AGENTS} (never plan)")
        if args.shared_folder:
            print(f"would: add sharedFolders {args.shared_folder}")
        print(f"would: write {args.config} at mode 0600 (tokens from environment)")
        return

    changed = seed(config, tokens, args.shared_folder)

    directory = os.path.dirname(os.path.abspath(args.config))
    fd, tmp = tempfile.mkstemp(prefix="hans-seed-", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(config, handle, indent=2)
            handle.write("\n")
        os.chmod(tmp, 0o600)
        with open(tmp, encoding="utf-8") as handle:
            json.load(handle)  # validate before replacing the live config
        os.replace(tmp, args.config)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise
    os.chmod(args.config, 0o600)
    mode = stat.S_IMODE(os.stat(args.config).st_mode)
    verb = "updated" if changed else "kept"
    print(f"config: {verb} {args.config} (mode {mode:04o}); servers: {names}; token not shown")


if __name__ == "__main__":
    main()
