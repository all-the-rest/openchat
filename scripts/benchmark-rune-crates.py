#!/usr/bin/env python3
"""Measure isolated native Rust edit loops on one runner, not production."""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import statistics
import subprocess
import time

MIN_FREE = 2 * 1024**3
VARIANTS = ("baseline", "core", "ui")
CRATES = re.compile(r"(?:Compiling|Checking) (openchat-[\w-]+) ")
TESTS = re.compile(r"test result: ok\. (\d+) passed")
TEST_NAMES = re.compile(r"^test (.+?) \.\.\. ok$", re.MULTILINE)
# Exact pinned public benchmark evidence, run 52951992329. Core intentionally
# adds one parser test; the UI extraction must preserve the whole Core set.
EXPECTED_FULL_TESTS = {"baseline": 1140, "core": 1141, "ui": 1141}
EXTRA_CORE_TEST = "page_model::tests::paged_unknown_future_part_is_preserved"
RESOURCE = re.compile(r"BENCH_RESOURCE (\d+) ([\d.]+) ([\d.]+)")


def run(root, target, args, label, expected_crate=None):
    if shutil.disk_usage(target.parent).free < MIN_FREE:
        raise RuntimeError("Insufficient free space; stop benchmark")
    manifest = root / "apps/web-rune/Cargo.toml"
    env = dict(os.environ, CARGO_TARGET_DIR=str(target), CARGO_INCREMENTAL="1",
               CARGO_TERM_COLOR="never")
    cmd = ["/usr/bin/time", "-f", "BENCH_RESOURCE %M %U %S",
           "cargo", args[0], "--locked", "--manifest-path", str(manifest), *args[1:]]
    start = time.monotonic()
    proc = subprocess.run(cmd, cwd=manifest.parent, env=env, text=True,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          timeout=600, check=False)
    elapsed = round(time.monotonic() - start, 3)
    print(f"{label}: {elapsed:.3f}s\n{proc.stdout}", flush=True)
    if proc.returncode:
        raise RuntimeError(f"{label} exited {proc.returncode}")
    compiled = sorted(set(CRATES.findall(proc.stdout)))
    if expected_crate and expected_crate not in compiled:
        raise RuntimeError(f"{label}: no evidence of recompiling {expected_crate}")
    tests = sum(map(int, TESTS.findall(proc.stdout)))
    names = sorted(TEST_NAMES.findall(proc.stdout))
    if args[0] == "test" and "--no-run" not in args and tests == 0:
        raise RuntimeError(f"{label}: no tests ran")
    if len(names) != tests:
        raise RuntimeError(f"{label}: reported count and named passing tests differ")
    resources = RESOURCE.findall(proc.stdout)
    if len(resources) != 1:
        raise RuntimeError(f"{label}: missing resource measurements")
    rss, user, system = resources[0]
    return {"seconds": elapsed, "passed": tests, "compiled": compiled,
            "peak_rss_kib": int(rss), "cpu_seconds": round(float(user) + float(system), 3),
            "test_names": names,
            "test_set_sha256": hashlib.sha256("\n".join(names).encode()).hexdigest()}


def edited_run(root, target, filename, args, label, expected_crate, source):
    path = root / "apps/web-rune" / filename
    original = path.read_bytes()
    try:
        # A tiny real source-level type annotation in a widely used button.
        # It preserves geometry, meaning and tests, while touching a code token.
        if source == "button":
            before = b"control.build(kit).key(key).min_h(44.0)"
            after = b"control.build(kit).key(key).min_h(44.0_f32)"
            if original.count(before) != 1:
                raise RuntimeError(f"{label}: unexpected button source")
            changed = original.replace(before, after)
        else:
            changed = original + b"\n// research incremental benchmark edit\n"
        path.write_bytes(changed)
        return run(root, target, args, label, expected_crate)
    finally:
        path.write_bytes(original)


def package(variant, source):
    if source == "model" and variant != "baseline":
        return "openchat-core"
    if source in ("theme", "button") and variant == "ui":
        return "openchat-ui"
    return "openchat-rune"


def file_for(variant, source):
    if source == "model":
        return "src/chat_screen/model.rs" if variant == "baseline" else "core/src/model.rs"
    if source == "theme":
        return "ui/src/theme.rs" if variant == "ui" else "src/theme.rs"
    if source == "button":
        return ("ui/" if variant == "ui" else "") + "src/components/button.rs"
    if source == "settings":
        return "src/settings_screen.rs"
    return "src/chat_screen/view.rs"


def command(variant, source, kind, test_name=None):
    if kind == "full-test":
        return ["test", "--workspace"]
    crate = "openchat-rune" if kind == "full-check" else package(variant, source)
    return ["test", "-p", crate, test_name] if test_name else ["check", "-p", crate]


def ensure_equal_counts(rows, cell):
    counts = {r["passed"] for r in rows if r["cell"] == cell}
    if len(counts) != 1:
        raise RuntimeError(f"{cell}: unequal executed test counts {counts}")


def full_test_sets(rows, cell):
    selected = [r for r in rows if r["cell"] == cell]
    if len(selected) != len(VARIANTS) or {r["variant"] for r in selected} != set(VARIANTS):
        raise RuntimeError(f"{cell}: expected one full test result per variant")
    for row in selected:
        variant = row["variant"]
        if row["passed"] != EXPECTED_FULL_TESTS[variant]:
            raise RuntimeError(f"{cell}: {variant} passed {row['passed']}, expected {EXPECTED_FULL_TESTS[variant]}")
    return {r["variant"]: Counter(r["test_names"]) for r in selected}


def assert_full_test_sets(rows):
    cold = full_test_sets(rows, "cold-full-suite")
    expected = cold["baseline"] + Counter({EXTRA_CORE_TEST: 1})
    if cold["core"] != expected or cold["ui"] != cold["core"]:
        raise RuntimeError("Cold test identity mismatch: Main + one expected Core test must equal Core and UI")
    print("Cold full test identity verified: 1140 / 1141 / 1141", flush=True)
    return cold


def assert_full_control(rows, cold):
    control = full_test_sets(rows, "button-full-suite-control")
    if control != cold:
        raise RuntimeError("Full control test identities differ from each variant's cold run")
    print("Full control test identity verified against each cold run", flush=True)


def assert_clean(root):
    subprocess.run(["git", "diff", "--exit-code", "HEAD"], cwd=root, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for variant in VARIANTS:
        parser.add_argument(f"--{variant}", type=Path, required=True)
    parser.add_argument("--targets", type=Path, required=True)
    parser.add_argument("--samples", type=int, choices=range(3, 5), default=3)
    opt = parser.parse_args()
    roots = {v: getattr(opt, v).resolve() for v in VARIANTS}
    targets = {v: opt.targets.resolve() / v for v in roots}
    if len(set(roots.values())) != len(roots) or any(t.exists() for t in targets.values()):
        raise RuntimeError("Use distinct disposable checkouts and fresh independent targets")
    opt.targets.mkdir(parents=True, exist_ok=True)
    for root in roots.values():
        assert_clean(root)

    rows = []
    # Fresh target directories; downloaded dependencies may warm across cells.
    for variant, root in roots.items():
        result = run(root, targets[variant], ["test", "--workspace"], f"{variant}: cold full suite")
        rows.append({"variant": variant, "cell": "cold-full-suite", **result})
    cold = assert_full_test_sets(rows)

    cells = {
        "core-focused-check": ("model", "focused-check", None, opt.samples),
        "core-focused-test": ("model", "focused-test", "paged_unknown_future_part_is_preserved", opt.samples),
        "theme-focused-check": ("theme", "focused-check", None, opt.samples),
        "button-focused-check": ("button", "focused-check", None, opt.samples),
        "button-focused-test": ("button", "focused-test", "each_button_variant_exposes_its_caller_label_and_button_role", opt.samples),
        "button-full-check": ("button", "full-check", None, opt.samples),
        "settings-route-focused-test": ("settings", "focused-test", "narrow_view_shows_trigger_and_back_link_without_the_sidebar", opt.samples),
        # A single complete test control per variant bounds runner cost.
        "button-full-suite-control": ("button", "full-test", None, 1),
    }
    for cell, (source, kind, test_name, sample_count) in cells.items():
        commands = {v: command(v, source, kind, test_name) for v in roots}
        for v in roots:
            warm = commands[v]
            if kind == "full-test":
                warm = [*warm, "--no-run"]
            run(roots[v], targets[v], warm, f"{v}: {cell} warm")
        for sample in range(sample_count):
            # Rotate order across paired trials; no cross-variant target cache.
            order = VARIANTS[sample % len(VARIANTS):] + VARIANTS[:sample % len(VARIANTS)]
            for v in order:
                restore = commands[v]
                if kind == "full-test":
                    restore = [*restore, "--no-run"]
                run(roots[v], targets[v], restore, f"{v}: {cell} restore")
                result = edited_run(roots[v], targets[v], file_for(v, source), commands[v],
                                    f"{v}: {cell} sample {sample + 1}", package(v, source), source)
                rows.append({"variant": v, "cell": cell, "sample": sample + 1, **result})
        if kind != "full-test":
            ensure_equal_counts(rows, cell)

    for root in roots.values():
        assert_clean(root)
    assert_full_control(rows, cold)
    summary = []
    for cell in ["cold-full-suite", *cells]:
        values = {v: [r["seconds"] for r in rows if r["cell"] == cell and r["variant"] == v] for v in roots}
        summary.append({"cell": cell, **{v: {"samples": a, "median": statistics.median(a),
                                             "max": max(a), "min": min(a)} for v, a in values.items()}})
    # Full names are already recorded by Cargo in the job log; keep the
    # compact per-set digest and verified counts in structured measurements.
    measurements = [{k: v for k, v in r.items() if k != "test_names"} for r in rows]
    print(json.dumps({"measurements": measurements, "summary": summary}, indent=2))
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as file:
            file.write("| Workload | Main median s | Core median s | Core + UI median s | Samples each |\n")
            file.write("|---|---:|---:|---:|---:|\n")
            for row in summary:
                b, c, u = (row[v] for v in VARIANTS)
                file.write(f"| {row['cell']} | {b['median']:.3f} | {c['median']:.3f} | {u['median']:.3f} | {len(b['samples'])} |\n")


if __name__ == "__main__":
    main()
