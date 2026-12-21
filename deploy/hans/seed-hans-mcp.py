#!/usr/bin/env python3
"""Seed the Hans MCP entries for the OpenChat HTTP sidecars (#65/#107/#106/#161).

Upserts six operator-file servers (`openchat-artifacts`, `openchat-memory`,
`openchat-documents`, `openchat-gmail`, `openchat-calendar`, `openchat-email`)
as Hans `url` transports on ports 8801/8802/8803, the Google service's 8806 MCP
paths and the email sidecar's 8807 `/mcp` path, with bearer auth and role
permissions. They are added to the `general` and `build` agent allowlists
(never `plan`); the `openchat` role holds their permissions. Existing entries
are refreshed in place, unknown config keys are preserved, and a replaced
entry's stdio `command`/`args`/`env` is dropped. The python tool is
deliberately NOT registered: Hans MCP servers run outside the per-user
sandbox, so an unsandboxed stdio python entry would break Hans' core
guarantee.

Workspace decision (owner, 2026-12-17): the agent works in Hans' **per-user**
workspace (`<dataDir>/<username>/workspace`). Chat files live inside that
tree and are bound at `/workspace/chats/<session>/files/...` in both the BFF
and Hans. This seeder deliberately does **not** set `sandbox.sharedFolders`:
those are readable/writable by every Hans user with no per-user mapping.
`--check` reports a non-empty `sandbox.sharedFolders` as drift so a shared
folder can never be added silently. The sandbox network is turned off
(`sandbox.allowNetwork: false`) when the key is absent: Hans' code default is
`true`, so an explicit owner override is preserved by the seeder, and
`--check` refuses it unless `HANS_ALLOW_NETWORK=1` is set (then it warns and
passes). An unset key or a non-boolean value is always drift.

Live verification (#185): with SSO off, Hans spends `limits.loginPerMinute` on
every BFF Basic-authenticated API request. The default 10/min returned 502
("Hans backend rate limit exceeded") on ordinary `/api` calls; 600/min passed
the full live check. The seeder guarantees at least 600 login attempts per
minute (Hans 0.14 accepts 0..1,000,000), preserving a higher owner-selected
value and every other limit key; `--check` reports an absent, invalid or
below-600 value as drift. The floor matters while Hans SSO is inactive (the
password login path it protects): this seeder never sets
`sso.autoCreateUsers`, and it enables SSO only when `HANS_SSO_TRUSTED_PROXY` is
set (below) - while SSO is active the login is header-based.

Tokens come from `ARTIFACT_MCP_TOKEN`, `MEMORY_MCP_TOKEN`,
`DOCUMENTS_MCP_TOKEN`, `GMAIL_MCP_TOKEN`, `CALENDAR_MCP_TOKEN` and
`EMAIL_MCP_TOKEN` and are never printed. The config is written atomically at
mode 0600 (Hans refuses a group/other-readable config). Creating the Hans
service *user* is a separate owner step (`hans hash`, see the runbook).

`HANS_MCP_PRINCIPAL_SECRET`, when set, is written as `principalSecret` on the
artifact, memory and documents servers (#97): Hans then signs every HTTP
`tools/call` with the calling user and session, the sidecar verifies the
signature, and the BFF scopes the call to that principal. It is required while
`HANS_SSO_TRUSTED_PROXY` enables header SSO; `--check` treats a mismatch (or a
missing value in that mode) as drift and never prints the secret.

When `HANS_SSO_TRUSTED_PROXY` is set (the BFF's stable /32), the seeder also
upserts the SSO header block (#99): `sso.mode=header`, exactly one header
(`X-OpenChat-User`), `sso.trustedProxies` = that IP, `allowBasicAuth=false`
(Hans then accepts only proxy-header logins from that peer) and
`autoCreateUsers=true` (#203), so a principal forwarded for the first time is
provisioned on that request instead of waiting for the next deployment.
Unset leaves the block untouched and keeps automatic creation off, so
password deployments keep working.

Usage:
  seed-hans-mcp.py --config /path/to/hans.json [--dry-run]
  seed-hans-mcp.py --config /path/to/hans.json --check
  seed-hans-mcp.py --config /path/to/hans.json --accounts /path/to/accounts.json

`--check` is read-only and compares the environment tokens and seed
expectations (servers, allowlists, role grants, no shared folders, sandbox
network off unless `HANS_ALLOW_NETWORK=1`, `limits.loginPerMinute` at least
600, mode) against the config, exiting non-zero on drift. It is stricter than
seeding:
extra role grants, which the seeder preserves with a warning, count as drift,
and so does any other stdio MCP entry (`command`/`args`): Hans runs MCP
servers outside the per-user sandbox, so a stdio server is unsandboxed code
execution no matter who added it. Messages name servers/keys/env vars only —
token values are never printed.

`--accounts` provisions the per-user Hans principals from the BFF account
store (#99): every OpenChat account becomes a Hans user named by its opaque
account id (`u_...`, reserved for this seeder), role `admin` for a
super-admin and `openchat` otherwise, with a scrypt hash of a random password
that is discarded (SSO users never log in with a password). A disabled
account's Hans user is disabled too, and re-enabled when the account is;
managed users of deleted accounts are removed from the config. Unmanaged users
(the `hans` service user, `admin`) are never touched. Existing hashes are kept,
so repeated runs are idempotent. With `--check` the same comparison is
read-only and reports drift.

With `HANS_SSO_TRUSTED_PROXY` set, the seeder also ensures the BFF's sync user
(`HANS_SYNC_USER`, default `openchat-sync`) exists with role `admin` and an
enabled state (#205): the runtime account mirror in the BFF runs its admin
calls as that identity. It is infrastructure like `admin`/`hans`, never a
managed `u_...` principal, and `--accounts` never removes it.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import ipaddress
import json
import os
import re
import secrets
import stat
import subprocess
import sys
import tempfile

# The Google service MCP listener; compose forwards the same variable.
GOOGLE_MCP_PORT = os.environ.get("GOOGLE_MCP_PORT") or "8806"
# The email MCP sidecar listener; compose forwards the same variable.
EMAIL_MCP_PORT = os.environ.get("EMAIL_MCP_PORT") or "8807"

SERVERS = [
    {
        "name": "openchat-artifacts",
        "url": "http://artifact-tool:8801/mcp",
        "permission": "mcp:openchat-artifacts",
        "description": "OpenChat artifact writes via the BFF internal route.",
        "token_env": "ARTIFACT_MCP_TOKEN",
        "agent_permission": "mcp:openchat-artifacts",
        "principal": True,
    },
    {
        "name": "openchat-memory",
        "url": "http://memory-tool:8802/mcp",
        "permission": "mcp:openchat-memory",
        "description": "OpenChat agent memory via the BFF internal route.",
        "token_env": "MEMORY_MCP_TOKEN",
        "agent_permission": "mcp:openchat-memory",
        "principal": True,
    },
    {
        "name": "openchat-documents",
        "url": "http://documents-tool:8803/mcp",
        "permission": "mcp:openchat-documents",
        "description": "OpenChat documents via the BFF internal route.",
        "token_env": "DOCUMENTS_MCP_TOKEN",
        "agent_permission": "mcp:openchat-documents",
        "principal": True,
    },
    {
        "name": "openchat-gmail",
        "url": f"http://google-service:{GOOGLE_MCP_PORT}/gmail/mcp",
        "permission": "mcp:openchat-gmail",
        "description": "OpenChat Gmail tools via the Google service MCP endpoint.",
        "token_env": "GMAIL_MCP_TOKEN",
        "agent_permission": "mcp:openchat-gmail",
    },
    {
        "name": "openchat-calendar",
        "url": f"http://google-service:{GOOGLE_MCP_PORT}/calendar/mcp",
        "permission": "mcp:openchat-calendar",
        "description": "OpenChat Calendar tools via the Google service MCP endpoint.",
        "token_env": "CALENDAR_MCP_TOKEN",
        "agent_permission": "mcp:openchat-calendar",
    },
    {
        # The BFF renders this sidecar's config from the owner's encrypted
        # mailbox store; send_message stays an "ask" tool in OpenChat's policy.
        "name": "openchat-email",
        "url": f"http://email-mcp:{EMAIL_MCP_PORT}/mcp",
        "permission": "mcp:openchat-email",
        "description": "OpenChat email via the email MCP sidecar.",
        "token_env": "EMAIL_MCP_TOKEN",
        "agent_permission": "mcp:openchat-email",
    },
]
AGENTS = ("general", "build")
ROLE = "openchat"

# SSO header mode (#99). The BFF forwards the authenticated OpenChat user in
# this header; Hans trusts it only from the BFF's stable peer IP.
SSO_HEADER = "X-OpenChat-User"
SSO_TRUSTED_PROXY_ENV = "HANS_SSO_TRUSTED_PROXY"
# The BFF's static address on the hansedge network (compose.hans.yaml).
BFF_IP_ENV = "HANS_BFF_IP"
BFF_IP_DEFAULT = "172.31.0.3"

# Per-call MCP principal (#97). Hans signs every HTTP tools/call with this
# secret; each sidecar verifies it and forwards the user to the BFF. The same
# value is read by the sidecars from their environment.
PRINCIPAL_SECRET_ENV = "HANS_MCP_PRINCIPAL_SECRET"

# Per-user Hans provisioning (#99). The OpenChat account id is the Hans
# principal (`u_<random>`; every `u_` user is managed here).
MANAGED_USER_PREFIX = "u_"
ADMIN_ROLE = "admin"
# Runtime account mirror (#205): the BFF runs its admin calls as this dedicated
# Hans user. It is infrastructure like `admin`/`hans` - never a managed `u_...`
# principal, never removed - and needs the admin role while header SSO is on.
SYNC_USER_ENV = "HANS_SYNC_USER"
SYNC_USER_DEFAULT = "openchat-sync"
# Hans defines these itself and refuses any config definition of them.
BUILTIN_ROLES = ("user", "admin")
# Hans' scrypt parameters (hans/src/auth.rs): cost 1<<14, r=8, p=1, 32-byte key.
SCRYPT_N = 1 << 14
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_DKLEN = 32
SCRYPT_HASH = re.compile(r"^scrypt\$16384\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$")
ACCOUNT_ID = re.compile(r"^u_[A-Za-z0-9_-]{8,64}$")

# BFF-to-Hans Basic-auth login budget (#185). With SSO off, each BFF API call
# authenticates again and spends one `limits.loginPerMinute` token; the Hans
# default of 10/min returned 502 "Hans backend rate limit exceeded" on ordinary
# /api/agents, /api/providers and session/share checks. 600/min passed the full
# live check. Hans 0.14 accepts 0..1,000,000 for this value.
MIN_LOGIN_PER_MINUTE = 600
MAX_LOGIN_PER_MINUTE = 1_000_000
LOGIN_PER_MINUTE_KEY = "loginPerMinute"


def die(message: str) -> None:
    print(f"seed-hans-mcp: {message}", file=sys.stderr)
    raise SystemExit(1)


def bff_address() -> ipaddress.IPv4Address | ipaddress.IPv6Address:
    """The BFF's address on hansedge (compose default when .env leaves it empty)."""
    raw = os.environ.get(BFF_IP_ENV, "").strip() or BFF_IP_DEFAULT
    try:
        return ipaddress.ip_address(raw)
    except ValueError:
        die(f"{BFF_IP_ENV}={raw!r} is not an IP address")


def trusted_proxy_problems(value: str) -> list[str]:
    """HANS_SSO_TRUSTED_PROXY must be exactly the BFF's host address.

    Hans trusts this header proxy, so a subnet or a foreign address would trust
    more than the one container that sets the header. Both modes call this: the
    write mode refuses, `--check` reports drift.
    """
    try:
        network = ipaddress.ip_network(value, strict=False)
    except ValueError:
        return [f"{SSO_TRUSTED_PROXY_ENV}={value!r} is not an IP address or CIDR"]
    problems: list[str] = []
    if network.prefixlen != network.max_prefixlen:
        problems.append(
            f"{SSO_TRUSTED_PROXY_ENV}={value} must be a single host address "
            f"(/{network.max_prefixlen}), not a subnet"
        )
    bff = bff_address()
    if network.network_address != bff:
        problems.append(f"{SSO_TRUSTED_PROXY_ENV}={value} does not match {BFF_IP_ENV}={bff}")
    return problems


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


def seed_sso(config: dict) -> bool:
    """Upsert the SSO header block (#99) when HANS_SSO_TRUSTED_PROXY is set.

    mode "header", exactly one header name, trustedProxies = the BFF's stable
    /32, basic auth off (Hans only honours Basic when allowBasicAuth is true
    and SSO is off) and automatic account creation on (#203), so a forwarded
    principal that Hans does not know yet is created on its first request.
    Without the env var the authentication mode is left untouched and
    automatic account creation stays off.
    """
    trusted = os.environ.get(SSO_TRUSTED_PROXY_ENV, "").strip()
    if trusted:
        # Validate before mutating anything: an invalid value never reaches the
        # config file, and --check later cannot compare it to itself.
        problems = trusted_proxy_problems(trusted)
        if problems:
            die(problems[0])
    sso = config.get("sso")
    if not trusted:
        if sso is None:
            return False
        if not isinstance(sso, dict):
            die("config key 'sso' is not an object; refusing to guess")
        # Hans 0.14 acts on this setting. This deployment keeps account
        # creation explicit even when SSO is activated in a later operation.
        if sso.get("autoCreateUsers") is True:
            sso["autoCreateUsers"] = False
            return True
        if "autoCreateUsers" in sso and sso["autoCreateUsers"] is not False:
            die("config key 'sso.autoCreateUsers' is not a boolean false; refusing to guess")
        return False
    if sso is None:
        sso = {}
        config["sso"] = sso
    if not isinstance(sso, dict):
        die("config key 'sso' is not an object; refusing to guess")
    desired = {
        "mode": "header",
        "headers": [SSO_HEADER],
        "trustedProxies": [trusted],
        "allowBasicAuth": False,
        "autoCreateUsers": True,
    }
    changed = False
    for key, value in desired.items():
        if sso.get(key) != value:
            sso[key] = value
            changed = True
    # Hans refuses `sso.header` and `sso.headers` together; drop the legacy key.
    if "header" in sso:
        del sso["header"]
        changed = True
    return changed


def hans_password_hash() -> str:
    """A Hans-compatible scrypt hash for a random, discarded password.

    SSO users never log in with a password; the hash only satisfies Hans'
    user schema. The plaintext is never stored or printed.
    """
    salt = base64.urlsafe_b64encode(secrets.token_bytes(16)).rstrip(b"=").decode("ascii")
    derived = _scrypt(secrets.token_hex(32).encode(), salt.encode())
    return (
        f"scrypt${SCRYPT_N}${salt}$"
        + base64.urlsafe_b64encode(derived).rstrip(b"=").decode("ascii")
    )


def _scrypt(password: bytes, salt: bytes) -> bytes:
    """RFC 7914 with Hans' parameters; `openssl kdf` when Python lacks scrypt.

    Some Python builds link a TLS library without scrypt (macOS/LibreSSL), so
    the OpenSSL CLI is a fallback. Both compute the same function.
    """
    params = {"n": SCRYPT_N, "r": SCRYPT_R, "p": SCRYPT_P, "dklen": SCRYPT_DKLEN}
    try:
        return hashlib.scrypt(password, salt=salt, **params)
    except AttributeError:
        pass
    try:
        result = subprocess.run(
            [
                "openssl", "kdf", "-keylen", str(SCRYPT_DKLEN),
                "-kdfopt", f"hexpass:{password.hex()}",
                "-kdfopt", f"hexsalt:{salt.hex()}",
                "-kdfopt", f"n:{SCRYPT_N}",
                "-kdfopt", f"r:{SCRYPT_R}",
                "-kdfopt", f"p:{SCRYPT_P}",
                "SCRYPT",
            ],
            capture_output=True,
            text=True,
            check=True,
        )
    except (OSError, subprocess.CalledProcessError) as error:
        die(f"cannot compute scrypt (no hashlib.scrypt and openssl kdf failed: {error})")
    return bytes.fromhex(result.stdout.strip().replace(":", ""))


def account_users(path: str) -> dict[str, tuple[str, bool]]:
    """OpenChat account ids as Hans username -> (Hans role, disabled)."""
    with open(path, encoding="utf-8") as handle:
        record = json.load(handle)
    rows = record.get("users") if isinstance(record, dict) else None
    if not isinstance(rows, list):
        die(f"{path}: account store has no users list")
    wanted: dict[str, tuple[str, bool]] = {}
    for row in rows:
        if not isinstance(row, dict):
            die(f"{path}: a user row is not an object")
        username = row.get("id")
        if not isinstance(username, str) or ACCOUNT_ID.fullmatch(username) is None:
            die(f"{path}: a user id is not a managed principal")
        if username in wanted:
            die(f"{path}: duplicate user id {username}")
        wanted[username] = (
            ADMIN_ROLE if row.get("role") == "super-admin" else ROLE,
            bool(row.get("disabledAt")),
        )
    return wanted


def upsert_user(
    users: list, by_name: dict[str, dict], name: str, role: str, disabled: bool
) -> bool:
    """Ensure one Hans user with the role, enabled state and usable scrypt hash."""
    entry = by_name.get(name)
    if entry is None:
        users.append({
            "username": name,
            "passwordHash": hans_password_hash(),
            "role": role,
            "disabled": disabled,
        })
        return True
    changed = False
    if entry.get("role") != role:
        entry["role"] = role
        changed = True
    password_hash = entry.get("passwordHash")
    if not isinstance(password_hash, str) or SCRYPT_HASH.fullmatch(password_hash) is None:
        entry["passwordHash"] = hans_password_hash()
        changed = True
    if entry.get("disabled", False) is not disabled:
        entry["disabled"] = disabled
        changed = True
    return changed


def sync_username() -> str:
    """The BFF's sync identity; one name read by the BFF and this seeder."""
    return os.environ.get(SYNC_USER_ENV, "").strip() or SYNC_USER_DEFAULT


def seed_sync_user(config: dict, sso_active: bool) -> bool:
    """Ensure the BFF's sync identity while header SSO is configured.

    It is infrastructure like `admin`/`hans`: role `admin`, enabled, a discarded
    random password, never a managed `u_...` principal and never removed by
    `--accounts`. Without SSO the block is left untouched.
    """
    if not sso_active:
        return False
    users = config.get("users")
    if users is None:
        users = []
        config["users"] = users
    if not isinstance(users, list):
        die("config key 'users' is not a list; refusing to guess")
    by_name: dict[str, dict] = {}
    for entry in users:
        name = entry.get("username") if isinstance(entry, dict) else None
        if isinstance(name, str) and name not in by_name:
            by_name[name] = entry
    return upsert_user(users, by_name, sync_username(), ADMIN_ROLE, False)


def check_sync_user(config: dict) -> list[str]:
    """Drift of the BFF's sync identity (role, enabled state, usable hash)."""
    name = sync_username()
    users = config.get("users")
    entry = None
    if isinstance(users, list):
        entry = next(
            (row for row in users if isinstance(row, dict) and row.get("username") == name),
            None,
        )
    if entry is None:
        return [f"Hans sync user {name} is missing"]
    problems: list[str] = []
    if entry.get("role") != ADMIN_ROLE:
        problems.append(f"Hans sync user {name} role is not {ADMIN_ROLE}")
    if bool(entry.get("disabled", False)):
        problems.append(f"Hans sync user {name} is disabled")
    password_hash = entry.get("passwordHash")
    if not isinstance(password_hash, str) or SCRYPT_HASH.fullmatch(password_hash) is None:
        problems.append(f"Hans sync user {name} has no valid scrypt password hash")
    return problems


def seed_accounts(
    config: dict, wanted: dict[str, tuple[str, bool]], sync_user: str
) -> bool:
    """Upsert one Hans user per OpenChat account, preserving disable state."""
    users = config.get("users")
    if users is None:
        users = []
        config["users"] = users
    if not isinstance(users, list):
        die("config key 'users' is not a list; refusing to guess")
    changed = False
    kept = []
    by_name: dict[str, dict] = {}
    for entry in users:
        name = entry.get("username") if isinstance(entry, dict) else None
        if (
            isinstance(name, str)
            and name.startswith(MANAGED_USER_PREFIX)
            and name != sync_user
            and name not in wanted
        ):
            # A deleted BFF account is no longer an authorized principal.
            continue
        kept.append(entry)
        if isinstance(name, str) and name not in by_name:
            by_name[name] = entry
    if len(kept) != len(users):
        users.clear()
        users.extend(kept)
        changed = True
    for name, (role, disabled) in sorted(wanted.items()):
        if upsert_user(users, by_name, name, role, disabled):
            changed = True
    return changed


def check_accounts(
    config: dict, wanted: dict[str, tuple[str, bool]], sync_user: str
) -> list[str]:
    """Drift between the account store and the managed Hans users."""
    users = config.get("users")
    if not isinstance(users, list):
        return ["config key 'users' is missing or not a list"]
    problems: list[str] = []
    by_name: dict[str, dict] = {}
    for entry in users:
        name = entry.get("username") if isinstance(entry, dict) else None
        if isinstance(name, str):
            if name in by_name:
                problems.append(f"duplicate Hans user {name}")
            else:
                by_name[name] = entry
    for name, (role, disabled) in sorted(wanted.items()):
        entry = by_name.get(name)
        if entry is None:
            problems.append(f"Hans user {name} for an OpenChat account is missing")
            continue
        if entry.get("role") != role:
            problems.append(f"Hans user {name} role is not {role}")
        if bool(entry.get("disabled", False)) is not disabled:
            status = "disabled" if disabled else "enabled"
            problems.append(f"Hans user {name} is not {status} like its OpenChat account")
        password_hash = entry.get("passwordHash")
        if not isinstance(password_hash, str) or SCRYPT_HASH.fullmatch(password_hash) is None:
            problems.append(f"Hans user {name} has no valid scrypt password hash")
    for name in sorted(by_name):
        if (
            name.startswith(MANAGED_USER_PREFIX)
            and name != sync_user
            and name not in wanted
        ):
            problems.append(f"Hans user {name} belongs to no enabled OpenChat account")
    return problems


def seed_limits(config: dict, sso_active: bool) -> bool:
    """Guarantee the BFF Basic-auth path has at least 600 logins/minute (#185).

    Only `loginPerMinute` is raised when absent or too low; a higher
    owner-selected value and every unrelated limit key are left untouched.
    Header SSO disables Basic auth, so it does not need the higher budget.
    """
    changed = False
    limits = config.get("limits")
    if limits is None:
        limits = {}
        config["limits"] = limits
        changed = True
    if not isinstance(limits, dict):
        die("config key 'limits' is not an object; refusing to guess")
    if sso_active:
        return changed
    if LOGIN_PER_MINUTE_KEY not in limits:
        limits[LOGIN_PER_MINUTE_KEY] = MIN_LOGIN_PER_MINUTE
        return True
    value = limits[LOGIN_PER_MINUTE_KEY]
    if isinstance(value, bool) or not isinstance(value, int):
        die("config key 'limits.loginPerMinute' is not an integer; refusing to guess")
    if not 0 <= value <= MAX_LOGIN_PER_MINUTE:
        die(
            f"config key 'limits.loginPerMinute' is outside 0..{MAX_LOGIN_PER_MINUTE}; "
            "refusing to guess"
        )
    # Hans defines zero as an explicit "disable rate limiting" sentinel.
    # Preserve that owner policy; otherwise raise nonzero budgets to the floor.
    if value != 0 and value < MIN_LOGIN_PER_MINUTE:
        limits[LOGIN_PER_MINUTE_KEY] = MIN_LOGIN_PER_MINUTE
        return True
    return changed


def seed(
    config: dict,
    tokens: dict[str, str],
    multi_account: bool = False,
    principal_secret: str = "",
) -> bool:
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
        # Hans then signs every tools/call for this server; the sidecar verifies
        # it and the BFF scopes the call to that user (#97). The Google paths
        # have no BFF internal route and stay without a principal.
        if spec.get("principal") and principal_secret:
            entry["principalSecret"] = principal_secret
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
        if multi_account:
            # The sidecar token identifies no user, so with more than one
            # enabled account these tools cannot tell whose data they touch.
            allowlist = agents.get(agent)
            if not isinstance(allowlist, list):
                agents[agent] = []
                changed = True
                continue
            stripped = [name for name in names if name in allowlist]
            if stripped:
                agents[agent] = [name for name in allowlist if name not in names]
                changed = True
                print(
                    f"warning: removed {', '.join(sorted(stripped))} from agent {agent!r} "
                    "(more than one enabled account; the sidecar token carries no user principal)",
                    file=sys.stderr,
                )
            continue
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
    # The sidecars authenticate with one shared bearer token and carry no user
    # principal, so an internal route cannot tell whose store to open. Hans'
    # built-in `admin` role already holds the wildcard permission (and Hans
    # refuses to redefine it), so the interim rule is the other way round: no
    # custom role gets the sidecar permissions, and grants an earlier seed
    # wrote there are removed. Only admins can call the tools.
    managed = [spec["agent_permission"] for spec in SERVERS]
    # A definition of a built-in role makes Hans refuse to start. An earlier
    # seed wrote one for `admin`; repair it on sight (the built-in already has
    # the wildcard, so nothing is lost).
    for builtin in BUILTIN_ROLES:
        if builtin in roles:
            roles.pop(builtin)
            changed = True
            print(
                f"warning: removed the definition of built-in role {builtin!r} "
                "(Hans refuses to redefine it)",
                file=sys.stderr,
            )
    if ROLE not in roles:
        roles[ROLE] = []
        changed = True
    for name in sorted(roles):
        grants = roles[name]
        if not isinstance(grants, list):
            die(f"config key 'roles.{name}' is not a list; refusing to guess")
        removed = [item for item in grants if item in managed]
        if removed:
            roles[name] = [item for item in grants if item not in managed]
            changed = True
            print(
                f"warning: removed {', '.join(sorted(removed))} from role {name!r} "
                "(the sidecar token carries no user principal)",
                file=sys.stderr,
            )

    # Sandbox network: Hans' code default is allowNetwork=true (its owner
    # decision, not ours). The OpenChat stack keeps the sandbox offline unless
    # the owner opts in explicitly; an explicit value is preserved, never
    # flipped here, and --check reports anything but false.
    sandbox = config.get("sandbox")
    if sandbox is None:
        sandbox = {}
        config["sandbox"] = sandbox
        changed = True
    if not isinstance(sandbox, dict):
        die("config key 'sandbox' is not an object; refusing to guess")
    if "allowNetwork" not in sandbox:
        sandbox["allowNetwork"] = False
        changed = True
    elif sandbox["allowNetwork"] is not False:
        print(
            "warning: sandbox.allowNetwork is not false; keeping the owner's value "
            "(--check fails unless HANS_ALLOW_NETWORK=1)",
            file=sys.stderr,
        )

    # Per-user workspaces only: a shared folder would be rw for every Hans
    # user. Strip it from the config and say so; never add one here.
    if sandbox.get("sharedFolders"):
        removed = sandbox.pop("sharedFolders")
        changed = True
        print(
            "warning: removed sandbox.sharedFolders "
            + ", ".join(sorted(str(item) for item in removed))
            + " (per-user workspaces only; shared folders are rw for every user)",
            file=sys.stderr,
        )
    if seed_sso(config):
        changed = True
    sso_active = bool(os.environ.get(SSO_TRUSTED_PROXY_ENV, "").strip())
    if seed_limits(config, sso_active):
        changed = True
    return changed


def check_limits(config: dict, sso_active: bool) -> list[str]:
    """Drift in the login budget the BFF Basic-auth path consumes (#185).

    Messages name keys and numbers only: no environment token is printed.
    """
    limits = config.get("limits")
    if not isinstance(limits, dict):
        return ["config key 'limits' is missing or not an object"]
    if LOGIN_PER_MINUTE_KEY not in limits:
        if sso_active:
            return []
        return [
            f"limits.{LOGIN_PER_MINUTE_KEY} is unset; expected at least {MIN_LOGIN_PER_MINUTE}"
        ]
    value = limits[LOGIN_PER_MINUTE_KEY]
    if isinstance(value, bool) or not isinstance(value, int):
        return [
            f"limits.{LOGIN_PER_MINUTE_KEY} is a {type(value).__name__}; "
            f"expected an integer in 0..{MAX_LOGIN_PER_MINUTE}"
        ]
    if not 0 <= value <= MAX_LOGIN_PER_MINUTE:
        return [
            f"limits.{LOGIN_PER_MINUTE_KEY} is outside 0..{MAX_LOGIN_PER_MINUTE}; "
            "expected an integer in that range"
        ]
    if not sso_active and value != 0 and value < MIN_LOGIN_PER_MINUTE:
        return [
            f"limits.{LOGIN_PER_MINUTE_KEY} is {value}; "
            f"expected at least {MIN_LOGIN_PER_MINUTE}"
        ]
    return []


def check(config: dict, tokens: dict[str, str], config_path: str, multi_account: bool = False) -> list[str]:
    """Compare config against env tokens + seed expectations. Token-free problems."""
    problems: list[str] = []
    mode = stat.S_IMODE(os.stat(config_path).st_mode)
    if mode & 0o077:
        problems.append(f"config mode {mode:04o} is group/other accessible; expected 0600")

    mcp = config.get("mcp")
    servers = mcp.get("servers") if isinstance(mcp, dict) else None
    by_name: dict[str, dict] = {}
    if not isinstance(servers, list):
        problems.append("config key 'mcp.servers' is missing or not a list")
        servers = []
    for existing in servers:
        if isinstance(existing, dict) and isinstance(existing.get("name"), str):
            name = existing["name"]
            if name in by_name:
                problems.append(f"duplicate mcp server name in config: {name}")
            else:
                by_name[name] = existing

    for spec in SERVERS:
        entry = by_name.get(spec["name"])
        if entry is None:
            problems.append(f"mcp server {spec['name']} is missing")
            continue
        if entry.get("url") != spec["url"]:
            problems.append(f"mcp server {spec['name']} url does not match expected {spec['url']}")
        if entry.get("permission") != spec["permission"]:
            problems.append(f"mcp server {spec['name']} permission does not match expected {spec['permission']}")
        if entry.get("description") != spec["description"]:
            problems.append(f"mcp server {spec['name']} description does not match the seeded value")
        for key in ("command", "args", "env"):
            if key in entry:
                problems.append(f"mcp server {spec['name']} carries stdio {key}; expected url-only")
        if spec.get("principal"):
            principal_secret = os.environ.get(PRINCIPAL_SECRET_ENV, "").strip()
            sso_active = bool(os.environ.get(SSO_TRUSTED_PROXY_ENV, "").strip())
            value = entry.get("principalSecret")
            if principal_secret:
                if value != principal_secret:
                    problems.append(
                        f"mcp server {spec['name']} principalSecret does not match "
                        f"{PRINCIPAL_SECRET_ENV}"
                    )
            elif sso_active:
                problems.append(
                    f"{PRINCIPAL_SECRET_ENV} is not set in the environment "
                    "(required while header SSO is configured)"
                )
            elif value is not None:
                problems.append(
                    f"mcp server {spec['name']} carries a principalSecret but "
                    f"{PRINCIPAL_SECRET_ENV} is not set in the environment"
                )
        auth = entry.get("auth")
        if isinstance(auth, dict):
            # Seed writes exactly {"kind", "value"}; anything else is drift
            # (a stray key could shadow how Hans reads the credential).
            extra = sorted(set(auth) - {"kind", "value"})
            if extra:
                problems.append(
                    f"mcp server {spec['name']} auth carries unexpected key(s): " + ", ".join(extra)
                )
        if not isinstance(auth, dict) or auth.get("kind") != "bearer":
            problems.append(f"mcp server {spec['name']} auth is not bearer")
        elif not tokens[spec["token_env"]]:
            problems.append(f"{spec['token_env']} is not set in the environment")
        elif auth.get("value") != tokens[spec["token_env"]]:
            problems.append(f"mcp server {spec['name']} auth token does not match {spec['token_env']}")

    # Any stdio entry is drift, including an operator-added one the seeder
    # deliberately preserves: Hans runs MCP servers outside the sandbox.
    seeded_names = {spec["name"] for spec in SERVERS}
    for entry in servers:
        if not isinstance(entry, dict):
            continue
        raw_name = entry.get("name")
        name = raw_name if isinstance(raw_name, str) else "<unnamed>"
        if name in seeded_names:
            continue  # reported above with the seeded-server wording
        stdio = [key for key in ("command", "args") if key in entry]
        if stdio:
            problems.append(
                f"mcp server {name} carries stdio {'/'.join(stdio)}; Hans MCP servers must be url-only"
            )

    agents = mcp.get("agents") if isinstance(mcp, dict) else None
    if not isinstance(agents, dict):
        problems.append("config key 'mcp.agents' is missing or not an object")
        agents = {}
    names = [spec["name"] for spec in SERVERS]
    for agent in AGENTS:
        allowlist = agents.get(agent)
        if not isinstance(allowlist, list):
            problems.append(f"agent {agent} allowlist is missing")
            continue
        for name in names:
            if multi_account and name in allowlist:
                problems.append(
                    f"agent {agent} allowlist must not contain {name} while more than one "
                    "account is enabled (the sidecar token carries no user principal)"
                )
            if not multi_account and name not in allowlist:
                problems.append(f"agent {agent} allowlist is missing {name}")
    plan = agents.get("plan")
    if isinstance(plan, list):
        for name in names:
            if name in plan:
                problems.append(f"agent plan allowlist must not contain {name}")

    roles = config.get("roles")
    if not isinstance(roles, dict):
        problems.append("config key 'roles' is missing or not an object")
        roles = {}
    for builtin in BUILTIN_ROLES:
        if builtin in roles:
            problems.append(f"role {builtin!r} is built-in and must not be defined")
    if ROLE not in roles:
        problems.append(f"role {ROLE!r} is missing")
    managed = {spec["agent_permission"] for spec in SERVERS}
    for name, grants in roles.items():
        if not isinstance(grants, list):
            problems.append(f"role {name!r} is not a list")
            continue
        residual = sorted({item for item in grants if isinstance(item, str) and item in managed})
        if residual:
            problems.append(
                f"role {name!r} grants sidecar permission(s) "
                + ", ".join(residual)
                + " (the token carries no user principal; only admins may call them)"
            )

    sandbox = config.get("sandbox")
    if not isinstance(sandbox, dict):
        problems.append("config key 'sandbox' is missing or not an object")
        sandbox = {}
    shared = sandbox.get("sharedFolders")
    if shared:
        problems.append("sandbox.sharedFolders is set; per-user workspaces only")
    # Hans defaults this to true: an unset key is as open as an explicit true.
    # An explicit `true` is a visible owner decision (the seeder warns on it),
    # not drift; an unset key or a non-boolean value is.
    if "allowNetwork" not in sandbox:
        problems.append("sandbox.allowNetwork is unset; Hans defaults to true, expected false")
    elif sandbox["allowNetwork"] is True:
        if os.environ.get("HANS_ALLOW_NETWORK") == "1":
            print(
                "warning: sandbox.allowNetwork is true and HANS_ALLOW_NETWORK=1; "
                "the sandbox shell has outbound network access",
                file=sys.stderr,
            )
        else:
            problems.append(
                "sandbox.allowNetwork is true; declare the override with "
                "HANS_ALLOW_NETWORK=1 or set it to false"
            )
    elif sandbox["allowNetwork"] is not False:
        problems.append(
            "sandbox.allowNetwork is "
            + json.dumps(sandbox["allowNetwork"])
            + "; expected a boolean"
        )
    problems.extend(
        check_limits(config, bool(os.environ.get(SSO_TRUSTED_PROXY_ENV, "").strip()))
    )
    problems.extend(check_sso(config))
    return problems


def check_sso(config: dict) -> list[str]:
    """Drift in the SSO block (#99), only when configured or present."""
    problems: list[str] = []
    trusted = os.environ.get(SSO_TRUSTED_PROXY_ENV, "").strip()
    sso = config.get("sso")
    if not trusted and sso is None:
        return problems
    if not isinstance(sso, dict):
        problems.append("config key 'sso' is not an object")
        return problems
    auto_create = sso.get("autoCreateUsers", False)
    if trusted:
        if auto_create is not True:
            problems.append(
                "sso.autoCreateUsers must be true (forwarded users are provisioned at runtime, #203)"
            )
    elif auto_create is not False:
        problems.append(
            "sso.autoCreateUsers must be false or unset without a trusted SSO proxy"
        )
    if not trusted:
        # Hans 0.13 first boot writes an inactive default block (`mode: "off"`,
        # empty trustedProxies). That is not a configured SSO gate, so password
        # deployments pass --check; an active block without the trusted proxy
        # is still drift.
        if sso.get("mode") == "off" and not sso.get("trustedProxies"):
            return problems
        problems.append(
            f"config has an active 'sso' block but {SSO_TRUSTED_PROXY_ENV} is not set"
        )
        return problems
    if sso.get("mode") != "header":
        problems.append('sso.mode is not "header"')
    if "header" in sso:
        problems.append("sso.header (legacy) must not be set; use sso.headers")
    if sso.get("headers") != [SSO_HEADER]:
        problems.append(f"sso.headers is not exactly [{SSO_HEADER!r}]")
    if sso.get("trustedProxies") != [trusted]:
        problems.append(
            f"sso.trustedProxies does not match {SSO_TRUSTED_PROXY_ENV}={trusted}"
        )
    if sso.get("allowBasicAuth") is not False:
        problems.append("sso.allowBasicAuth must be false (password login is off in SSO mode)")
    problems.extend(trusted_proxy_problems(trusted))
    return problems


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--config", required=True, help="path to hans.json")
    parser.add_argument(
        "--accounts",
        help="path to the BFF account store (accounts.json): upsert one Hans user per OpenChat account, mirror disabled state and drop managed users of deleted accounts",
    )
    parser.add_argument("--dry-run", action="store_true", help="print the plan, write nothing")
    parser.add_argument(
        "--check",
        action="store_true",
        help="verify only: exit non-zero on drift between env/expectations and config (writes nothing; stricter than seeding: extra role grants, shared folders and a low login rate limit are drift)",
    )
    args = parser.parse_args()

    if not os.path.isfile(args.config):
        die(f"missing {args.config}; start Hans once so its entrypoint creates the config")

    tokens: dict[str, str] = {}
    for spec in SERVERS:
        value = os.environ.get(spec["token_env"], "").strip()
        if not value and not args.dry_run and not args.check:
            die(f"{spec['token_env']} is not set in the environment")
        tokens[spec["token_env"]] = value

    with open(args.config, encoding="utf-8") as handle:
        config = json.load(handle)
    if not isinstance(config, dict):
        die("config root is not a JSON object; refusing to guess")

    names = ", ".join(spec["name"] for spec in SERVERS)
    principal_secret = os.environ.get(PRINCIPAL_SECRET_ENV, "").strip()
    sso_active = bool(os.environ.get(SSO_TRUSTED_PROXY_ENV, "").strip())
    sync_user = sync_username()
    if sso_active and not principal_secret:
        # Without it Hans sends no principal and the BFF refuses every tool
        # call under header SSO; fail before writing a half-working config.
        die(f"{PRINCIPAL_SECRET_ENV} is required while header SSO is configured")
    # One validated snapshot for the allowlist decision, provisioning and the
    # drift check: reading the account file three times let a concurrent
    # change provision a second principal while the tools stayed enabled.
    wanted = account_users(args.accounts) if args.accounts else None
    if wanted is None:
        users = config.get("users")
        managed = [
            entry
            for entry in users
            if isinstance(entry, dict)
            and isinstance(entry.get("username"), str)
            and entry["username"].startswith(MANAGED_USER_PREFIX)
        ] if isinstance(users, list) else []
        if managed:
            die(
                "managed Hans users exist; pass --accounts so the seeder can "
                "verify whether more than one account is enabled"
            )
    multi_account = (
        sum(1 for _role, disabled in wanted.values() if not disabled) > 1
        if wanted is not None
        else False
    )
    if args.check:
        problems = check(config, tokens, args.config, multi_account)
        if wanted is not None:
            problems.extend(check_accounts(config, wanted, sync_user))
        if sso_active:
            problems.extend(check_sync_user(config))
        if problems:
            for problem in problems:
                print(f"seed-hans-mcp: drift: {problem}", file=sys.stderr)
            raise SystemExit(1)
        print(f"config: ok {args.config}; servers verified [{names}]; token not shown")
        return

    if args.dry_run:
        print(f"would: upsert url MCP servers [{names}] with bearer auth (admin-only via Hans' built-in wildcard)")
        if principal_secret:
            print(
                "would: set principalSecret on the artifact, memory and documents servers "
                "(Hans signs each tools/call; the sidecar forwards the user)"
            )
        if multi_account:
            print(f"would: remove [{names}] from the agent allowlists (more than one enabled account)")
        else:
            print(f"would: allowlist [{names}] for agents {AGENTS} (never plan)")
        print("would: use Hans per-user workspaces (no sandbox.sharedFolders)")
        trusted = os.environ.get(SSO_TRUSTED_PROXY_ENV, "").strip()
        if trusted:
            print("would: keep login rate policy (Basic auth is disabled in trusted-header SSO mode)")
        else:
            print(
                f"would: ensure limits.loginPerMinute is 0 (unlimited) or >= {MIN_LOGIN_PER_MINUTE} "
                "(BFF Basic-auth calls consume this bucket when SSO is off)"
            )
        if trusted:
            print(
                f"would: set sso.mode=header, sso.headers=[{SSO_HEADER!r}], "
                f"sso.trustedProxies=[{trusted}], sso.allowBasicAuth=false"
            )
            print(f"would: ensure the sync user {sync_user!r} (role {ADMIN_ROLE}, enabled)")
        else:
            print(f"would: leave the sso block untouched ({SSO_TRUSTED_PROXY_ENV} not set)")
        if wanted is not None:
            print(
                f"would: upsert {len(wanted)} Hans user(s) from {args.accounts} "
                "(random discarded passwords; mirror disabled state)"
            )
        print(f"would: write {args.config} at mode 0600 (tokens from environment)")
        return

    changed = seed(config, tokens, multi_account, principal_secret)
    # Infrastructure user first: the account sweep below may look at every user.
    if seed_sync_user(config, sso_active):
        changed = True
    if wanted is not None and seed_accounts(config, wanted, sync_user):
        changed = True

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
