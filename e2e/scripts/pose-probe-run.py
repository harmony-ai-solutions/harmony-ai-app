#!/usr/bin/env python3
"""Task 7-5e / stage 0.14.0 emulator motion-probe harness.

Drives the development route's `pose_probe` on the chat stage and measures the
hair and hem from the recordings:

    python e2e/scripts/pose-probe-run.py capture --base-url http://127.0.0.1:<port> \
      --entity-id <entity> --label staging --work-dir <dir> --boxes <crop-boxes.json>
    python e2e/scripts/pose-probe-run.py capture ... --label generic --work-dir <dir> ...
    python e2e/scripts/pose-probe-run.py analyze --work-dir <dir> --boxes <crop-boxes.json> \
      --labels staging,generic --out-dir <pictures-dir>

The three moves (all on the dressed character, chat stage):
  * head_turn : head_yaw +35 deg, held 1.0 s, back to 0 (recorded in Face view)
  * nod       : head_pitch +20 deg, held 0.8 s, back to 0 (recorded in Face view)
  * hips_turn : hips_yaw +20 deg, then -20 deg (20 deg each way), then 0
                (recorded in the default full-body view)
At the requested time the script also records a 12 s idle clip in the default
view for the rest sway and jitter.

The management API is reached with the built-in development admin key
(`X-Admin-API-Key: admin`). The stage's pose smoothing is an exponential time
constant of 120 ms, so a step back to 0 leaves <= 0.02 deg of the 35 deg move
after 0.9 s; the analyzer reports both the timeline-aligned stop time and the
per-frame motion, and measures the 1.2 s window after the turn ends.

Capture saves the screenrecord MP4s, screenshots and a timeline JSON under
`--work-dir`. Analyze decodes the videos with ffmpeg (crop box -> raw RGB),
measures frame-to-frame mean absolute luminance change in the configured hair
and hem regions, detects the turn onset/end from the driver region, and writes
per-video metrics plus paired strips (staging above, dev generic below) into
`--out-dir`.
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ADB_DEFAULT = r"C:\Users\sge20\AppData\Local\Android\Sdk\platform-tools\adb.exe"
FFMPEG_DEFAULT = r"C:\ProgramData\chocolatey\bin\ffmpeg.exe"
FFPROBE_DEFAULT = r"C:\ProgramData\chocolatey\bin\ffprobe.exe"

# Move command schedule. Durations are seconds after the pre-delay below.
PRE_DELAY = 0.8
BASELINE_S = 0.5
POST_S = 2.4
MOVES = {
    "head_turn": {
        "view": "face",
        "limit": 5,
        "events": [
            (BASELINE_S, {"pose_probe": {"head_yaw": 35.0}}, "start"),
            (BASELINE_S + 1.0, {"pose_probe": {"head_yaw": 0.0}}, "back"),
        ],
        "end": "back",
    },
    "nod": {
        "view": "face",
        "limit": 5,
        "events": [
            (BASELINE_S, {"pose_probe": {"head_pitch": 20.0}}, "start"),
            (BASELINE_S + 0.8, {"pose_probe": {"head_pitch": 0.0}}, "back"),
        ],
        "end": "back",
    },
    "hips_turn": {
        "view": "default",
        "limit": 6,
        "events": [
            (BASELINE_S, {"pose_probe": {"hips_yaw": 20.0}}, "start"),
            (BASELINE_S + 0.8, {"pose_probe": {"hips_yaw": -20.0}}, "opposite"),
            (BASELINE_S + 1.6, {"pose_probe": {"hips_yaw": 0.0}}, "back"),
        ],
        "end": "back",
    },
}

DEFAULT_BOXES = {
    # full-frame pixel boxes [x, y, w, h]; all regions are on the 1080x2400 screen
    "face_analysis_crop": [200, 230, 680, 570],
    "face_hair_roi": [
        [220, 245, 640, 290],
        [215, 520, 190, 360],
        [665, 520, 190, 360],
    ],
    "face_driver_roi": [390, 530, 320, 270],
    "face_strip_crop": [150, 190, 780, 860],
    "default_analysis_crop": [360, 190, 360, 560],
    "default_hair_roi": [[450, 205, 180, 190]],
    "default_hem_roi": [[365, 620, 350, 125]],
    "default_driver_roi": [[385, 380, 310, 320]],
    "default_strip_crop": [300, 190, 480, 890],
}


# ── small utilities ─────────────────────────────────────────────────────────
def log_line(tag: str, msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {tag}: {msg}", flush=True)


def run(cmd, timeout=None, check=True, binary=False):
    p = subprocess.run(cmd, capture_output=True, timeout=timeout)
    if check and p.returncode != 0:
        err = p.stderr.decode("utf-8", "replace")
        raise RuntimeError(f"command failed ({p.returncode}): {' '.join(map(str, cmd))}\n{err[:1200]}")
    return p.stdout if binary else p.stdout.decode("utf-8", "replace")


def load_boxes(path: Path | None) -> dict:
    boxes = json.loads(json.dumps(DEFAULT_BOXES))
    if path and path.is_file():
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        for key in list(boxes):
            if key in data:
                boxes[key] = data[key]
    return boxes


class Harness:
    def __init__(self, args):
        self.args = args
        self.adb = args.adb or os.environ.get("ADB") or ADB_DEFAULT
        self.ffmpeg = args.ffmpeg or os.environ.get("FFMPEG") or FFMPEG_DEFAULT
        self.ffprobe = args.ffprobe or os.environ.get("FFPROBE") or FFPROBE_DEFAULT
        self.work = Path(args.work_dir)
        self.work.mkdir(parents=True, exist_ok=True)
        self.base_url = args.base_url.rstrip("/") if getattr(args, "base_url", None) else ""
        self.entity_id = getattr(args, "entity_id", "") or ""
        self.control = bool(getattr(args, "control", False))
        self.boxes = load_boxes(Path(args.boxes) if getattr(args, "boxes", None) else None)
        self.timeline = []

    def tlog(self, label: str, **data):
        entry = {"t": time.monotonic(), **data}
        self.timeline.append((label, entry))
        return entry

    # ── API + adb ───────────────────────────────────────────────────────────
    def api_post(self, path: str, body: dict):
        data = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(
            self.base_url + path, data=data, method="POST",
            headers={"Content-Type": "application/json", "X-Admin-API-Key": "admin"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                raw = r.read().decode("utf-8", "replace")
                return r.status, raw
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode("utf-8", "replace")

    def stage_input(self, **kw):
        body = {"entity_id": self.entity_id}
        body.update(kw)
        status, raw = self.api_post("/api/development/avatar/stage-input", body)
        if status != 200:
            raise RuntimeError(f"stage-input {kw} -> {status}: {raw}")
        return time.monotonic(), raw

    def set_neutral_zero(self):
        self.stage_input(expression_key="neutral", pose_probe={})

    def open_face_view(self):
        self.stage_input(activity="speak", active=True, duration_seconds=60)
        self.stage_input(expression_key="neutral", pose_probe={})

    def open_default_view(self):
        self.stage_input(activity="speak", active=False)
        self.set_neutral_zero()
        # speaking stop arms the 1.2 s auto-zoom hold; the 0.5 s ease back to
        # the body view follows, so wait past both before a default-view shot.
        time.sleep(2.3)

    def screenshot(self, name: str) -> Path:
        p = self.work / name
        data = subprocess.run([self.adb, "exec-out", "screencap", "-p"], capture_output=True, timeout=60)
        if data.returncode != 0:
            raise RuntimeError("screencap failed: " + data.stderr.decode("utf-8", "replace")[:500])
        p.write_bytes(data.stdout)
        return p

    def record(self, name: str, limit: int, schedule):
        remote = "/sdcard/" + name
        run([self.adb, "shell", "rm", "-f", remote], timeout=30, check=False)
        t_launch = time.monotonic()
        proc = subprocess.Popen(
            [self.adb, "shell", "screenrecord", "--size", "720x1600",
             "--bit-rate", "16000000", "--time-limit", str(limit), remote],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        events = []
        try:
            deadline = t_launch + PRE_DELAY
            for delay, probe, tag in schedule:
                target = t_launch + PRE_DELAY + delay
                sleep_for = target - time.monotonic()
                if sleep_for > 0:
                    time.sleep(sleep_for)
                t_send, raw = self.stage_input(expression_key="neutral", **probe)
                events.append({
                    "tag": tag,
                    "t_rel_launch": round(t_send - t_launch, 4),
                    "pose_probe": probe.get("pose_probe"),
                    "status": 200,
                })
            remaining = t_launch + limit + 8 - time.monotonic()
            if remaining > 0:
                proc.wait(timeout=remaining)
        finally:
            if proc.poll() is None:
                proc.kill()
        out, err = proc.communicate(timeout=30)
        wall = round(time.monotonic() - t_launch, 3)
        local = self.work / name
        pull = subprocess.run([self.adb, "pull", remote, str(local)], capture_output=True, timeout=120)
        if pull.returncode != 0 or not local.is_file():
            raise RuntimeError("screenrecord pull failed: " + pull.stderr.decode("utf-8", "replace")[:400])
        return {
            "video": str(local),
            "remote": remote,
            "limit_s": limit,
            "size": "720x1600",
            "bit_rate": 16000000,
            "wall_s": wall,
            "record_rc": proc.returncode,
            "events": events,
            "size_bytes": local.stat().st_size,
            "screenrecord_stderr": err.decode("utf-8", "replace")[:400],
        }

    # ── capture phase ───────────────────────────────────────────────────────
    def capture(self, label: str, moves: list[str], do_idle: bool):
        self.label = label
        # start from a clean pose and neutral expression, Face view first
        self.open_default_view()
        time.sleep(1.2)
        self.open_face_view()
        time.sleep(1.5)
        self.screenshot(f"{label}-view-face.png")
        self.set_neutral_zero()
        time.sleep(1.0)
        self.screenshot(f"{label}-view-face-rest.png")

        result = {"label": label, "label_time": time.strftime("%Y-%m-%d %H:%M:%S"),
                  "entity_id": self.entity_id, "moves": {}, "idle": None}
        for move in moves:
            spec = MOVES[move]
            if spec["view"] == "face":
                # refresh speaking window if it could have expired
                self.stage_input(activity="speak", active=True, duration_seconds=60)
            else:
                self.open_default_view()
                time.sleep(1.2)
                self.screenshot(f"{label}-view-default.png")
            self.set_neutral_zero()
            time.sleep(1.6)  # hair settles before the recording starts
            log_line("capture", f"{label} {move} ({spec['view']}) recording {spec['limit']}s")
            schedule = [(d, probe, tag) for d, probe, tag in spec["events"]]
            if self.control:
                schedule = [(d, {"pose_probe": {}}, tag) for d, _probe, tag in schedule]
            rec = self.record(f"{label}-{move}.mp4", spec["limit"], schedule)
            result["moves"][move] = rec
            time.sleep(0.8)

        if do_idle:
            self.open_default_view()
            time.sleep(1.5)
            self.screenshot(f"{label}-view-idle.png")
            log_line("capture", f"{label} idle recording 12s")
            rec = self.record(f"{label}-idle-12s.mp4", 12, [])
            result["idle"] = rec
            time.sleep(0.5)

        # leave the probe at zero
        self.set_neutral_zero()
        out = self.work / f"capture-{label}.json"
        out.write_text(json.dumps(result, indent=1), encoding="utf-8")
        log_line("capture", f"wrote {out}")
        return result


# ── analysis phase ──────────────────────────────────────────────────────────
def probe_video(ffmpeg, ffprobe, video: Path, crop):
    """Decode the crop box to RGB frames and return (pts, luma arrays)."""
    x, y, w, h = crop
    pts_text = run([
        ffprobe, "-v", "error", "-select_streams", "v:0",
        "-show_entries", "frame=best_effort_timestamp_time",
        "-of", "csv=p=0", str(video),
    ])
    pts = []
    for line in pts_text.splitlines():
        line = line.strip().strip(",")
        if not line:
            continue
        try:
            pts.append(float(line))
        except ValueError:
            pass
    vf = f"crop={w}:{h}:{x}:{y}"
    p = subprocess.run(
        [ffmpeg, "-hide_banner", "-loglevel", "error", "-i", str(video),
         "-vf", vf, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"],
        capture_output=True,
    )
    if p.returncode != 0:
        raise RuntimeError("ffmpeg decode failed: " + p.stderr.decode("utf-8", "replace")[:800])
    frame_bytes = w * h * 3
    raw = p.stdout
    n = len(raw) // frame_bytes
    if len(pts) != n:
        # keep the shorter; usually identical
        m = min(len(pts), n)
        pts = pts[:m]
        n = m
    frames = np.frombuffer(raw[: n * frame_bytes], dtype=np.uint8).reshape(n, h, w, 3)
    # Rec.601 luma, as used by the earlier device checks
    luma = (0.299 * frames[..., 0] + 0.587 * frames[..., 1] + 0.114 * frames[..., 2]).astype(np.float32)
    return pts, luma, frames


CANONICAL_SIZE = (1080, 2400)


def get_video_size(ffprobe, video: Path):
    out = run([
        ffprobe, "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height", "-of", "csv=p=0", str(video),
    ]).strip().splitlines()
    for line in out:
        parts = [x.strip() for x in line.split(",") if x.strip()]
        if len(parts) >= 2 and parts[0].isdigit() and parts[1].isdigit():
            return int(parts[0]), int(parts[1])
    return CANONICAL_SIZE


def scale_rect(rect, vw, vh):
    sx, sy = vw / CANONICAL_SIZE[0], vh / CANONICAL_SIZE[1]
    x, y, w, h = rect
    if sx == 1 and sy == 1:
        return [int(x), int(y), int(w), int(h)]
    # Keep crop geometry even (H.264 4:2:0): odd sizes make ffmpeg's raw
    # output width differ from the requested crop and misalign every frame.
    def even(v):
        return int(round(v / 2.0)) * 2
    x2 = max(0, even(x * sx))
    y2 = max(0, even(y * sy))
    w2 = max(2, even(w * sx))
    h2 = max(2, even(h * sy))
    if x2 + w2 > vw:
        w2 = max(2, ((vw - x2) // 2) * 2)
    if y2 + h2 > vh:
        h2 = max(2, ((vh - y2) // 2) * 2)
    return [x2, y2, w2, h2]


def scale_rects(rects, vw, vh):
    return [scale_rect(r, vw, vh) for r in rects]


def roi_slices(crop, rects):
    """Return relative (y0, y1, x0, x1) slices of ROI rectangles in a crop."""
    cx, cy, cw, ch = crop
    out = []
    for rx, ry, rw, rh in rects:
        x0 = max(0, rx - cx)
        y0 = max(0, ry - cy)
        x1 = min(cw, rx + rw - cx)
        y1 = min(ch, ry + rh - cy)
        if x1 > x0 and y1 > y0:
            out.append((slice(y0, y1), slice(x0, x1)))
    return out


def normalize_rects(value, default):
    """Accept a single [x,y,w,h] or a list of them; return list of rects."""
    if not value:
        return default
    if (
        isinstance(value, list) and len(value) == 4
        and all(isinstance(v, (int, float)) for v in value)
    ):
        return [value]
    if isinstance(value, list) and all(
        isinstance(v, list) and len(v) == 4 for v in value
    ):
        return value
    return default


def region_diff(prev: np.ndarray, cur: np.ndarray, slices, channel_diff=False):
    total = 0.0
    changed = 0
    n = 0
    if channel_diff:
        # optional RGB max-channel change fraction handled by caller; luma here
        pass
    for sy, sx in slices:
        d = np.abs(cur[sy, sx] - prev[sy, sx])
        total += float(d.sum(dtype=np.float64))
        changed += int((d > 8.0).sum())
        n += d.size
    if n == 0:
        return 0.0, 0.0
    return total / n, changed / n


def analyze_video(h, label, move, rec, boxes):
    """Return per-video metrics, timeline alignment and frame diff series."""
    video = Path(rec["video"])
    vw, vh = get_video_size(h.ffprobe, video)
    is_face = move in ("head_turn", "nod")
    if is_face:
        crop = scale_rect(boxes["face_analysis_crop"], vw, vh)
        hair_rects = normalize_rects(boxes.get("face_hair_roi"), normalize_rects(DEFAULT_BOXES["face_hair_roi"], []))
        if isinstance(boxes.get("face_hair_roi"), list) and boxes["face_hair_roi"] and isinstance(boxes["face_hair_roi"][0], list):
            hair_rects = boxes["face_hair_roi"]
        driver_rects = normalize_rects(boxes.get("face_driver_roi"), normalize_rects(DEFAULT_BOXES["face_driver_roi"], []))
    else:
        crop = scale_rect(boxes["default_analysis_crop"], vw, vh)
        hair_rects = boxes["default_hair_roi"]
        if hair_rects and not isinstance(hair_rects[0], list):
            hair_rects = [hair_rects]
        driver_rects = boxes["default_driver_roi"]
        if driver_rects and not isinstance(driver_rects[0], list):
            driver_rects = [driver_rects]
    hem_rects = None
    if not is_face:
        hem_rects = boxes["default_hem_roi"]
        if hem_rects and not isinstance(hem_rects[0], list):
            hem_rects = [hem_rects]
    hair_rects = scale_rects(hair_rects, vw, vh)
    driver_rects = scale_rects(driver_rects, vw, vh)
    if hem_rects:
        hem_rects = scale_rects(hem_rects, vw, vh)

    pts, luma, frames = probe_video(h.ffmpeg, h.ffprobe, video, crop)
    n = len(pts)
    hair_slices = roi_slices(crop, hair_rects)
    driver_slices = roi_slices(crop, driver_rects)
    hem_slices = roi_slices(crop, hem_rects) if hem_rects else []

    rows = []
    for i in range(1, n):
        dt = pts[i] - pts[i - 1]
        hair_mean, hair_changed = region_diff(luma[i - 1], luma[i], hair_slices)
        driver_mean, driver_changed = region_diff(luma[i - 1], luma[i], driver_slices)
        hem_mean = hem_changed = None
        if hem_slices:
            hem_mean, hem_changed = region_diff(luma[i - 1], luma[i], hem_slices)
        rows.append({
            "i": i,
            "t": pts[i],
            "dt": dt,
            "hair_mean": hair_mean,
            "hair_changed": hair_changed,
            "driver_mean": driver_mean,
            "driver_changed": driver_changed,
            "hem_mean": hem_mean,
            "hem_changed": hem_changed,
        })

    # Timeline alignment: first driver motion frame vs first command's t_rel.
    # The first command's applied pose starts moving immediately; use the first
    # frame where driver diff clears noise by a clear margin.
    drv = np.array([r["driver_mean"] for r in rows], dtype=float)
    noise = float(np.median(np.sort(drv)[: max(4, len(drv) // 4)])) if len(drv) else 0.0
    peak = float(drv.max()) if len(drv) else 0.0
    first_cmd = rec["events"][0]["t_rel_launch"] if rec.get("events") else None
    if first_cmd is not None:
        # Look for the command-driven ramp near the logged first command; the
        # stage's idle/blink can produce isolated earlier transients.
        win = [i for i, r in enumerate(rows) if first_cmd - 0.05 <= r["t"] <= first_cmd + 0.55]
        if win:
            wpeak = max(rows[i]["driver_mean"] for i in win)
            thresh = max(noise * 4.0, wpeak * 0.15, 0.15)
            onset_idx = next((i for i in win if rows[i]["driver_mean"] >= thresh), win[0])
        else:
            onset_thresh = max(noise * 4.0, peak * 0.15, 0.15)
            onset_idx = next((i for i, r in enumerate(rows) if r["driver_mean"] >= onset_thresh), 0)
    else:
        onset_thresh = max(noise * 4.0, peak * 0.15, 0.15)
        onset_idx = next((i for i, r in enumerate(rows) if r["driver_mean"] >= onset_thresh), 0)
    onset_t = rows[onset_idx]["t"] if rows else 0.0
    offset = (onset_t - first_cmd) if first_cmd is not None else 0.0
    end_event = next((e for e in rec.get("events", []) if e["tag"] == "back"), rec["events"][-1] if rec.get("events") else None)
    end_t = (end_event["t_rel_launch"] + offset) if end_event else None

    # Head/hips stop: 120 ms exponential smoothing; after 0.9 s the applied
    # return is within 0.02 deg of zero for the 35 deg move and below pixel
    # measurement noise.  Also report the observed driver tail.
    settle_s = 0.9
    stop_t = (end_t + settle_s) if end_t is not None else None

    def window_stats(rows, t0, t1, key, ch_key):
        vals = [r[key] for r in rows if t0 <= r["t"] <= t1 and r[key] is not None]
        ch = [r[ch_key] for r in rows if t0 <= r["t"] <= t1 and r[ch_key] is not None]
        if not vals:
            return None
        return {
            "pairs": len(vals),
            "mean_abs_luma_diff": float(np.mean(vals)),
            "median": float(np.median(vals)),
            "p95": float(np.percentile(vals, 95)),
            "max": float(np.max(vals)),
            "mean_changed_frac_gt8": float(np.mean(ch)) if ch else None,
            "sum_energy": float(np.sum(vals)),
        }

    out = {
        "label": label,
        "move": move,
        "video": str(video),
        "crop": crop,
        "video_size": [vw, vh],
        "frames": n,
        "duration_s": float(pts[-1] - pts[0]) if n > 1 else 0.0,
        "fps_measured": float((n - 1) / (pts[-1] - pts[0])) if n > 1 and pts[-1] > pts[0] else None,
        "driver_noise_median": noise,
        "driver_peak": peak,
        "onset_t_video": onset_t,
        "timeline_offset_s": offset,
        "turn_end_cmd_video_t": end_t,
        "stop_t_video": stop_t,
        "post_stop_window": {
            "start": stop_t,
            "end": (stop_t + 1.2) if stop_t is not None else None,
            "hair": window_stats(rows, stop_t, stop_t + 1.2, "hair_mean", "hair_changed") if stop_t is not None else None,
            "hem": window_stats(rows, stop_t, stop_t + 1.2, "hem_mean", "hem_changed") if stop_t is not None and hem_slices else None,
        },
        # observed driver motion just before/after the stop time
        "driver_at_stop": window_stats(rows, stop_t + 0.0, stop_t + 0.2, "driver_mean", "driver_changed") if stop_t is not None else None,
        "rows": rows,
    }
    return out


def analyze_idle(h, label, rec, boxes):
    video = Path(rec["video"])
    vw, vh = get_video_size(h.ffprobe, video)
    crop = scale_rect(boxes["default_analysis_crop"], vw, vh)
    hair_rects = boxes["default_hair_roi"]
    if hair_rects and not isinstance(hair_rects[0], list):
        hair_rects = [hair_rects]
    hem_rects = boxes["default_hem_roi"]
    if hem_rects and not isinstance(hem_rects[0], list):
        hem_rects = [hem_rects]
    hair_rects = scale_rects(hair_rects, vw, vh)
    hem_rects = scale_rects(hem_rects, vw, vh)
    pts, luma, frames = probe_video(h.ffmpeg, h.ffprobe, video, crop)
    hair_slices = roi_slices(crop, hair_rects)
    hem_slices = roi_slices(crop, hem_rects)
    vals_h, vals_hem = [], []
    for i in range(1, len(pts)):
        hm, hc = region_diff(luma[i - 1], luma[i], hair_slices)
        em, ec = region_diff(luma[i - 1], luma[i], hem_slices)
        vals_h.append((pts[i], hm, hc))
        vals_hem.append((pts[i], em, ec))

    def summarise(vals):
        if not vals:
            return None
        arr = np.array([v[1] for v in vals])
        ch = np.array([v[2] for v in vals])
        return {
            "pairs": len(vals),
            "mean_abs_luma_diff": float(arr.mean()),
            "median": float(np.median(arr)),
            "p95": float(np.percentile(arr, 95)),
            "max": float(arr.max()),
            "min": float(arr.min()),
            "mean_changed_frac_gt8": float(ch.mean()),
            "window_duration_s": float(vals[-1][0] - vals[0][0]),
        }

    return {
        "label": label,
        "move": "idle",
        "video": str(video),
        "crop": crop,
        "video_size": [vw, vh],
        "frames": len(pts),
        "duration_s": float(pts[-1] - pts[0]) if len(pts) > 1 else 0,
        "fps_measured": float((len(pts) - 1) / (pts[-1] - pts[0])) if len(pts) > 1 and pts[-1] > pts[0] else None,
        "hair": summarise(vals_h),
        "hem": summarise(vals_hem),
    }


def extract_strip_frames(h, video: Path, indices, crop, out_dir: Path):
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in out_dir.glob("s_*.png"):
        old.unlink()
    expr = "+".join(f"eq(n\\,{int(i)})" for i in indices)
    vf = f"select='{expr}',crop={crop[2]}:{crop[3]}:{crop[0]}:{crop[1]}"
    run([
        h.ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(video),
        "-vf", vf, "-vsync", "0", str(out_dir / "s_%03d.png"),
    ])
    files = sorted(out_dir.glob("s_*.png"))
    if len(files) != len(indices):
        raise RuntimeError(f"strip extract {video.name}: expected {len(indices)} frames, got {len(files)}")
    return files


def font(size):
    for p in (r"C:\Windows\Fonts\segoeui.ttf", r"C:\Windows\Fonts\arial.ttf"):
        try:
            return ImageFont.truetype(p, size)
        except Exception:
            pass
    return ImageFont.load_default()


def detect_onset(rows):
    """First frame index (in rows, comparing frames i and i+1) where the
    driver region clears the baseline by a clear margin."""
    drv = np.array([r["driver_mean"] for r in rows], dtype=float)
    noise = float(np.median(np.sort(drv)[: max(4, len(drv) // 4)])) if len(drv) else 0.0
    peak = float(drv.max()) if len(drv) else 0.0
    thr = max(noise * 4.0, peak * 0.15, 0.15)
    return next((i for i, r in enumerate(rows) if r["driver_mean"] >= thr), 0)


def make_paired_strip(h, out_path: Path, results, move, boxes, labels):
    """Two rows: first label (staging, springs) above, second (generic, no
    springs) below; same relative offsets; dressed full crop."""
    face = move in ("head_turn", "nod")
    crop = boxes["face_strip_crop"] if face else boxes["default_strip_crop"]
    if move == "head_turn":
        offsets = [-0.25, 0.15, 0.35, 0.55, 0.8, 1.0, 1.15, 1.35, 1.6, 2.0, 2.5, 3.0]
    elif move == "nod":
        offsets = [-0.25, 0.15, 0.35, 0.55, 0.8, 0.95, 1.15, 1.4, 1.8, 2.3, 2.8]
    else:
        offsets = [-0.25, 0.15, 0.35, 0.55, 0.8, 1.0, 1.25, 1.6, 1.85, 2.15, 2.55, 3.0]
    all_imgs = {}
    chosen = {}
    for lab in labels:
        res = results[lab]
        rrows = res["rows"]
        onset_t = res.get("onset_t_video")
        if onset_t is None:
            onset_i = detect_onset(rrows)
            onset_t = rrows[onset_i]["t"] if rrows else 0.0
        idxs = []
        for off in offsets:
            idx = min(range(len(rrows)), key=lambda i: abs(rrows[i]["t"] - (onset_t + off)))
            idxs.append(idx + 1)
        chosen[lab] = idxs
        vw, vh = get_video_size(h.ffprobe, Path(res["video"]))
        crop_v = scale_rect(crop, vw, vh)
        imgs = extract_strip_frames(h, Path(res["video"]), idxs, crop_v, h.work / f"stripframes-{move}-{lab}")
        all_imgs[lab] = [Image.open(p).convert("RGB") for p in imgs]

    # layout
    tw = 190 if face else 150
    th = int(round(tw * crop[3] / crop[2]))
    gap = 8
    left = 140
    title_h = 74
    row_lab = 34
    cols = len(offsets)
    W = left + cols * (tw + gap) + gap
    H = title_h + len(labels) * (row_lab + th + gap) + 14
    sheet = Image.new("RGB", (W, H), (22, 22, 30))
    d = ImageDraw.Draw(sheet)
    f_title = font(24)
    f_sub = font(16)
    f_lab = font(17)
    f_off = font(13)
    spelled = {"staging": "staging — with springs", "generic": "dev generic — without springs"}
    title = ("Head turn (head_yaw +35 deg held 1.0 s and back) — Face view"
             if move == "head_turn" else
             "Nod (head_pitch +20 deg and back) — Face view"
             if move == "nod" else
             "Hips turn (hips_yaw +20 / -20 deg each way) — default view")
    d.text((12, 8), title + " — dressed, chat stage", font=f_title, fill=(245, 245, 250))
    d.text((12, 42),
           "Top: staging set (springs)   |   Bottom: dev generic set (no springs)   |   times are seconds from turn onset",
           font=f_sub, fill=(190, 195, 205))
    for r_i, lab in enumerate(labels):
        y0 = title_h + r_i * (row_lab + th + gap)
        d.text((10, y0 + 8), spelled.get(lab, lab), font=f_lab, fill=(235, 235, 240))
        for c_i, im in enumerate(all_imgs[lab]):
            x = left + c_i * (tw + gap)
            t = im.resize((tw, th), Image.LANCZOS)
            sheet.paste(t, (x, y0 + row_lab))
            d.text((x + 2, y0 + row_lab + th + 1), f"{offsets[c_i]:+.2f}s", font=f_off, fill=(170, 175, 190))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path)
    return {"path": str(out_path), "size": list(sheet.size), "offsets": offsets, "frame_indices": chosen}


def analyze_all(h: Harness, labels: list[str], out_dir: Path):
    boxes = h.boxes
    out_dir.mkdir(parents=True, exist_ok=True)
    combined = {"labels": labels, "moves": {}, "idle": {}, "strips": {}}
    per_label = {}
    for lab in labels:
        cap = json.loads((h.work / f"capture-{lab}.json").read_text(encoding="utf-8"))
        per_label[lab] = {"capture": cap, "videos": {}}
        for move, rec in cap["moves"].items():
            log_line("analyze", f"{lab} {move}")
            per_label[lab]["videos"][move] = analyze_video(h, lab, move, rec, boxes)
        if cap.get("idle"):
            log_line("analyze", f"{lab} idle")
            per_label[lab]["videos"]["idle"] = analyze_idle(h, lab, cap["idle"], boxes)
        (h.work / f"analysis-{lab}.json").write_text(
            json.dumps(per_label[lab], indent=1), encoding="utf-8")

    # combined summary (without the large per-frame rows)
    for move in MOVES:
        combined["moves"][move] = {}
        for lab in labels:
            res = per_label[lab]["videos"].get(move)
            if not res:
                continue
            combined["moves"][move][lab] = {
                k: v for k, v in res.items() if k != "rows"
            }
    for lab in labels:
        idle = per_label[lab]["videos"].get("idle")
        if idle:
            combined["idle"][lab] = {k: v for k, v in idle.items() if k != "rows"}

    # paired strips for head turn, nod and hips turn
    for move in ("head_turn", "nod", "hips_turn"):
        if all(move in per_label[lab]["videos"] for lab in labels) and len(labels) >= 2:
            p = out_dir / f"{move.replace('_', '-')}-strip.png"
            combined["strips"][move] = make_paired_strip(
                h, p, {lab: per_label[lab]["videos"][move] for lab in labels}, move, boxes, labels[:2]
            )

    # charts of frame diff over time? optional JSON has everything
    (out_dir / "motion-metrics.json").write_text(json.dumps(combined, indent=1), encoding="utf-8")
    # write per-frame CSV for each video for transparency
    for lab in labels:
        for move, res in per_label[lab]["videos"].items():
            rows = res.get("rows") or []
            if not rows:
                continue
            csv_path = h.work / f"{lab}-{move}-frames.csv"
            with open(csv_path, "w", newline="", encoding="utf-8") as f:
                w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
                w.writeheader()
                w.writerows(rows)
    return combined


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)

    for name in ("capture", "analyze", "all"):
        p = sub.add_parser(name)
        p.add_argument("--work-dir", required=True)
        p.add_argument("--boxes", default=None)
        p.add_argument("--adb", default=None)
        p.add_argument("--ffmpeg", default=None)
        p.add_argument("--ffprobe", default=None)
        if name in ("capture", "all"):
            p.add_argument("--base-url", required=True)
            p.add_argument("--entity-id", required=True)
            p.add_argument("--label", required=True)
            p.add_argument("--moves", default="head_turn,nod,hips_turn")
            p.add_argument("--no-idle", action="store_true")
            p.add_argument("--control", action="store_true", help="same schedule/view recording with the pose commands held at zero (idle control)")
        if name in ("analyze", "all"):
            p.add_argument("--labels", default="staging,generic")
            p.add_argument("--out-dir", required=True)

    args = ap.parse_args()
    h = Harness(args)
    if args.cmd in ("capture", "all"):
        moves = [m.strip() for m in args.moves.split(",") if m.strip()]
        h.capture(args.label, moves, not args.no_idle)
    if args.cmd in ("analyze", "all"):
        labels = [x.strip() for x in args.labels.split(",") if x.strip()]
        combined = analyze_all(h, labels, Path(args.out_dir))
        print(json.dumps({k: v for k, v in combined.items() if k != "strips"}, indent=1)[:4000])


if __name__ == "__main__":
    main()
