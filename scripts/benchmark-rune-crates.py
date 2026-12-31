#!/usr/bin/env python3
"""Compare warm Rust edit loops without modifying an owner's checkout."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import statistics
import subprocess
import time

MIN_FREE = 2 * 1024**3

def run(root, target, args, label, test=False):
    if shutil.disk_usage(target.parent).free < MIN_FREE:
        raise RuntimeError("Insufficient free space; stop benchmark")
    manifest = root / "apps/web-rune/Cargo.toml"
    env = dict(os.environ, CARGO_TARGET_DIR=str(target), CARGO_INCREMENTAL="1",
               CARGO_TERM_COLOR="never")
    cmd = ["cargo", args[0], "--locked", "--manifest-path", str(manifest), *args[1:]]
    start = time.monotonic()
    proc = subprocess.run(cmd, cwd=manifest.parent, env=env, text=True,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          timeout=600, check=False)
    elapsed = round(time.monotonic() - start, 3)
    print(f"{label}: {elapsed:.3f}s\n{proc.stdout}", flush=True)
    if proc.returncode:
        raise RuntimeError(f"{label} exited {proc.returncode}")
    if test and not any(int(n) > 0 for n in re.findall(r"test result: ok\. (\d+) passed", proc.stdout)):
        raise RuntimeError(f"{label}: no tests ran")
    return elapsed

def edited_run(root, target, filename, args, label, test):
    path = root / "apps/web-rune" / filename
    original = path.read_bytes()
    try:
        # Same harmless byte change for each paired trial, forcing an edit.
        path.write_bytes(original + b"\n// research incremental benchmark edit\n")
        return run(root, target, args, label, test)
    finally:
        path.write_bytes(original)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--candidate", type=Path, required=True)
    parser.add_argument("--targets", type=Path, required=True)
    parser.add_argument("--samples", type=int, choices=range(3, 8), default=3)
    opt = parser.parse_args()
    roots = {"baseline": opt.baseline.resolve(), "candidate": opt.candidate.resolve()}
    targets = {v: opt.targets.resolve() / v for v in roots}
    if roots["baseline"] == roots["candidate"] or any(t.exists() for t in targets.values()):
        raise RuntimeError("Use distinct disposable checkouts and fresh independent targets")
    opt.targets.mkdir(parents=True, exist_ok=True)
    for root in roots.values():
        subprocess.run(["git", "diff", "--exit-code"], cwd=root, check=True)
    rows = []
    # Full suites before timing; one cold native cycle per variant, no shared target cache.
    for variant, root in roots.items():
        args = ["test", "--workspace"] if variant == "candidate" else ["test"]
        rows.append({"variant": variant, "cell": "cold-full-suite",
                     "seconds": run(root, targets[variant], args, f"{variant}: cold full suite", True)})
    cells = {
        "core-focused-check": (["check"], ["check", "-p", "openchat-core"], "model"),
        "core-focused-test": (["test", "paged_unknown_future_part_is_preserved"],
                              ["test", "-p", "openchat-core", "paged_unknown_future_part_is_preserved"], "model"),
        "core-full-check": (["check"], ["check", "-p", "openchat-rune"], "model"),
        "ui-full-check": (["check"], ["check", "-p", "openchat-rune"], "theme"),
        "ui-focused-test": (["test", "both_appearances_define_every_color_token"],
                             ["test", "-p", "openchat-rune", "both_appearances_define_every_color_token"], "theme"),
    }
    for cell, (base_args, candidate_args, source) in cells.items():
        commands = {"baseline": base_args, "candidate": candidate_args}
        files = {
            "baseline": "src/chat_screen/model.rs" if source == "model" else "src/theme.rs",
            "candidate": "core/src/model.rs" if source == "model" else "src/theme.rs",
        }
        for variant in roots:
            run(roots[variant], targets[variant], commands[variant], f"{variant}: {cell} warm",
                commands[variant][0] == "test")
        for sample in range(opt.samples):
            order = ["baseline", "candidate"] if sample % 2 == 0 else ["candidate", "baseline"]
            for variant in order:
                # Restore between trials and rebuild the exact original bytes OUTSIDE the measured interval.
                run(roots[variant], targets[variant], commands[variant],
                    f"{variant}: {cell} restore", commands[variant][0] == "test")
                elapsed = edited_run(roots[variant], targets[variant], files[variant],
                                     commands[variant], f"{variant}: {cell} sample {sample + 1}",
                                     commands[variant][0] == "test")
                rows.append({"variant": variant, "cell": cell, "sample": sample + 1, "seconds": elapsed})
    for root in roots.values():
        subprocess.run(["git", "diff", "--exit-code"], cwd=root, check=True)
    summary = []
    for cell in ["cold-full-suite", *cells]:
        values = {v: [r["seconds"] for r in rows if r["cell"] == cell and r["variant"] == v] for v in roots}
        summary.append({"cell": cell, **{v: {"samples": a, "median": statistics.median(a),
                                             "max": max(a), "min": min(a)} for v, a in values.items()}})
    print(json.dumps({"measurements": rows, "summary": summary}, indent=2))
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as file:
            file.write("| Workload | Baseline median s | Candidate median s | Samples each |\n")
            file.write("|---|---:|---:|---:|\n")
            for row in summary:
                b, c = row["baseline"], row["candidate"]
                file.write(f"| {row['cell']} | {b['median']:.3f} | {c['median']:.3f} | {len(b['samples'])} |\n")

if __name__ == "__main__":
    main()
