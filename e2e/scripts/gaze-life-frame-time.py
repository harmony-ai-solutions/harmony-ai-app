#!/usr/bin/env python3
"""Frame-time sampling (dumpsys SurfaceFlinger --latency) for the 7-4e-f run.

Modes:
  rest      : chat stage at rest (default view, no speaking/life override)
  speaking  : speaking window opened via the dev stage-input route
              (activity:"speak", active:true, duration 30 s) with viseme events
              driven at ~20 Hz so the speaking life/gaze/blink profile runs.

The latency layer, unique-frame collection and p50/p95/p99 math match the
7-5e frame_time.py used on 0.14.0.
"""
from __future__ import annotations
import argparse, json, os, re, subprocess, threading, time, urllib.request, urllib.error
from pathlib import Path

ADB_DEFAULT = r"C:\Users\sge20\AppData\Local\Android\Sdk\platform-tools\adb.exe"


def adb_run(adb, *args, timeout=30):
    p = subprocess.run([adb, *args], capture_output=True, timeout=timeout)
    return p.stdout.decode("utf-8", "replace")


def find_layer(adb):
    out = adb_run(adb, "shell", "dumpsys", "SurfaceFlinger", "--list", timeout=30)
    cands = []
    for line in out.splitlines():
        line = line.strip()
        m = re.match(r"RequestedLayerState\{([^ ]*ai\.soulbits\.chat\.dev/ai\.soulbits\.chat\.MainActivity#\d+) ", line)
        if m:
            cands.append(m.group(1))
    if not cands:
        for line in out.splitlines():
            m = re.search(r"([^ {]*ai\.soulbits\.chat\.dev[^ {]*MainActivity#\d+)", line)
            if m:
                cands.append(m.group(1))
    if not cands:
        raise RuntimeError("no MainActivity layer found:\n" + out[-1500:])
    cands = sorted(set(cands), key=lambda s: int(s.rsplit("#", 1)[-1]))
    return cands[-1]


def latency_rows(adb, layer):
    out = adb_run(adb, "shell", "dumpsys", "SurfaceFlinger", "--latency", layer, timeout=30)
    lines = [l.strip() for l in out.splitlines() if l.strip()]
    if not lines:
        return None, []
    period = lines[0]
    rows = []
    for l in lines[1:]:
        parts = l.split()
        if len(parts) < 3:
            continue
        try:
            vals = [int(x) for x in parts[:3]]
        except ValueError:
            continue
        if vals[0] == 0:
            continue
        rows.append(vals)
    return period, rows


def collect(adb, layer, seconds, interval=0.25):
    seen = {}
    t_end = time.time() + seconds
    period = None
    calls = 0
    while time.time() < t_end:
        res = latency_rows(adb, layer)
        calls += 1
        if not res or not res[1]:
            time.sleep(interval)
            continue
        period, rows = res
        for r in rows:
            seen[r[0]] = r
        time.sleep(interval)
    return period, [seen[k] for k in sorted(seen)], calls


def summarize(label, layer, period, rows, seconds, calls):
    ts = [r[0] for r in rows]
    diffs = [ts[i + 1] - ts[i] for i in range(len(ts) - 1)]
    diffs = [d for d in diffs if 1_000_000 <= d <= 200_000_000]
    if not diffs:
        raise RuntimeError("no frame intervals collected")
    mean = sum(diffs) / len(diffs)
    ds = sorted(diffs)
    p50 = ds[len(ds) // 2]
    p95 = ds[int(len(ds) * 0.95)]
    p99 = ds[int(len(ds) * 0.99)]
    fps = 1e9 / mean if mean else 0
    span = (ts[-1] - ts[0]) / 1e9
    return {
        "label": label, "layer": layer,
        "period_header": period.strip() if period else None,
        "seconds": seconds, "polls": calls, "unique_rows": len(rows),
        "span_s": round(span, 3), "intervals": len(diffs),
        "mean_ms": round(mean / 1e6, 3), "fps": round(fps, 2),
        "median_ms": round(p50 / 1e6, 3), "p95_ms": round(p95 / 1e6, 3),
        "p99_ms": round(p99 / 1e6, 3),
        "min_ms": round(ds[0] / 1e6, 3), "max_ms": round(ds[-1] / 1e6, 3),
        "rows_per_s": round(len(rows) / span, 2) if span else None,
    }


def api(base, path, body=None, timeout=10):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + path, data=data, method="POST" if body is not None else "GET",
                                 headers={"Content-Type": "application/json", "X-Admin-API-Key": "admin"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--adb", default=os.environ.get("ADB") or ADB_DEFAULT)
    ap.add_argument("--base-url", required=True)
    ap.add_argument("--entity-id", required=True)
    ap.add_argument("--mode", choices=["rest", "speaking"], required=True)
    ap.add_argument("--seconds", type=float, default=10.0)
    ap.add_argument("--layer", default=None)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--label", default="gaze-life")
    args = ap.parse_args()
    base = args.base_url.rstrip("/")
    out_dir = Path(args.out_dir)
    (out_dir / "logs").mkdir(parents=True, exist_ok=True)
    log_path = out_dir / "logs" / "frame-time.log"
    json_path = out_dir / "logs" / "frame-time.json"

    def logp(*a):
        s = " ".join(str(x) for x in a)
        print(s, flush=True)
        with log_path.open("a", encoding="utf-8") as f:
            f.write(s + "\n")

    layer = args.layer or find_layer(args.adb)
    eid = args.entity_id
    logp("layer:", layer)
    # stop any previous speaking/busy state
    api(base, "/api/development/avatar/stage-input", {"entity_id": eid, "activity": "speak", "active": False})
    time.sleep(2.5)

    stop = threading.Event()
    thr = None
    if args.mode == "speaking":
        st, raw = api(base, "/api/development/avatar/stage-input", {
            "entity_id": eid, "activity": "speak", "active": True, "duration_seconds": 30,
        })
        logp("speak true:", st, raw[:200])

        def driver():
            # ~20 Hz viseme + amplitude updates, similar to host lip-sync
            seq = [("aa", 0.9), ("E", 0.5), ("I", 0.7), ("O", 0.8), ("U", 0.4), ("aa", 0.6), ("sil", 0.0)]
            i = 0
            while not stop.is_set():
                v, a = seq[i % len(seq)]
                api(base, "/api/development/avatar/stage-input", {
                    "entity_id": eid, "viseme": v, "amplitude": a,
                }, timeout=5)
                i += 1
                stop.wait(0.05)
        thr = threading.Thread(target=driver, daemon=True)
        thr.start()
        time.sleep(0.4)
    try:
        p, rows, calls = collect(args.adb, layer, args.seconds)
    finally:
        stop.set()
        if thr:
            thr.join(timeout=3)
        api(base, "/api/development/avatar/stage-input", {"entity_id": eid, "activity": "speak", "active": False})
    s = summarize(f"{args.label} {args.mode}", layer, p, rows, args.seconds, calls)
    logp(f"=== {args.label} ({args.mode}) ===")
    logp(json.dumps(s))
    data = []
    if json_path.exists():
        try:
            data = json.loads(json_path.read_text(encoding="utf-8"))
        except Exception:
            data = []
    data = [x for x in data if x.get("label") != s["label"]]
    data.append(s)
    json_path.write_text(json.dumps(data, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
