#!/usr/bin/env python3
"""Task 7-4e-f / stage 0.15.0 emulator gaze-and-life recording harness.

Drives the development stage-input route on the chat stage (Face view, production
clothes set, dressed character) and records:
  * idle-30s       : 30 s at rest in Face view
  * glances-60s    : 60 s at rest in Face view
  * thinking       : ``thinking:true`` for 8 s, then ``false`` (12 s clip)
  * listening      : ``listening:true`` with 13 x 300 ms pauses every 4.1-4.6 s
                     (64 s clip; >=12 pauses in 60 s)
  * real-turn      : recorded separately from the UI (send text, reply speech)

The analyzer decodes the screenrecord MP4s with ffmpeg and measures, from the
pixels (eyes legible as green iris pixels; no stage diagnostics are exposed by
the app):
  * iris centroids, eye-line roll, inter-eye separation, blinks;
  * inter-frame luma change in the head and hair regions;
  * upper-torso/shoulder vertical motion (breathing rate);
  * glance count/hold durations; thinking offset/tilt/return; listening
    tilt/lean hold across pauses and pause-driven nods;
  * strips of the requested moments (head-cropped, dressed character).

No product source outside e2e is edited; the harness itself lives under e2e/.
"""
from __future__ import annotations

import argparse
import json
import math
import os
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

CANON = (1080, 2400)  # canonical screen coordinates used by all boxes

DEFAULT_BOXES = {
    "analysis_region": [120, 160, 800, 1000],
    "eye_band": [340, 480, 400, 260],
    "iris_split_x": 540,
    "head_roi": [350, 430, 380, 330],
    # Lower-face / mouth region (task 7-4f reply-audio run): used only for the
    # lip-sync activity metric; no close-up picture is produced from it.
    "mouth_roi": [450, 720, 180, 110],
    "hair_rois": [
        [220, 245, 640, 290],
        [215, 520, 190, 360],
        [665, 520, 190, 360],
    ],
    "chest_roi": [385, 830, 310, 180],
    "strip_crop": [200, 190, 680, 680],
}

# Route schedule (seconds after screenrecord launch; PRE_DELAY included).
PRE_DELAY = 0.8
LISTEN_START = 2.0
LISTEN_PAUSES_S = [4.2, 4.4, 4.1, 4.5, 4.3, 4.2, 4.6, 4.1, 4.4, 4.2, 4.3, 4.1, 4.5]


# ── small utilities ─────────────────────────────────────────────────────────
def log_line(tag: str, msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {tag}: {msg}", flush=True)


def run(cmd, timeout=None, check=True, binary=False):
    p = subprocess.run(cmd, capture_output=True, timeout=timeout)
    if check and p.returncode != 0:
        err = p.stderr.decode("utf-8", "replace")
        raise RuntimeError(f"command failed ({p.returncode}): {' '.join(map(str, cmd))}\n{err[:1200]}")
    return p.stdout if binary else p.stdout.decode("utf-8", "replace")


def scale_rect(rect, vw, vh):
    sx, sy = vw / CANON[0], vh / CANON[1]
    x, y, w, h = rect

    def even(v):
        return int(round(v / 2.0)) * 2

    if sx == 1 and sy == 1:
        return [int(x), int(y), int(w), int(h)]
    x2 = max(0, even(x * sx))
    y2 = max(0, even(y * sy))
    w2 = max(2, even(w * sx))
    h2 = max(2, even(h * sy))
    if x2 + w2 > vw:
        w2 = max(2, ((vw - x2) // 2) * 2)
    if y2 + h2 > vh:
        h2 = max(2, ((vh - y2) // 2) * 2)
    return [x2, y2, w2, h2]


def get_video_size(ffprobe, video: Path):
    out = run([
        ffprobe, "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height", "-of", "csv=p=0", str(video),
    ]).strip().splitlines()
    for line in out:
        parts = [x.strip() for x in line.split(",") if x.strip()]
        if len(parts) >= 2 and parts[0].isdigit() and parts[1].isdigit():
            return int(parts[0]), int(parts[1])
    return CANON


def get_pts(ffprobe, video: Path):
    text = run([
        ffprobe, "-v", "error", "-select_streams", "v:0",
        "-show_entries", "frame=best_effort_timestamp_time",
        "-of", "csv=p=0", str(video),
    ])
    pts = []
    for line in text.splitlines():
        s = line.strip().strip(",")
        if not s:
            continue
        try:
            pts.append(float(s))
        except ValueError:
            pass
    return pts


def crop_relative(rect, crop):
    x, y, w, h = rect
    cx, cy, cw, ch = crop
    x0 = max(0, int(round(x - cx)))
    y0 = max(0, int(round(y - cy)))
    x1 = min(cw, int(round(x + w - cx)))
    y1 = min(ch, int(round(y + h - cy)))
    return x0, y0, x1, y1


def load_boxes(path: Path | None):
    boxes = json.loads(json.dumps(DEFAULT_BOXES))
    if path and Path(path).is_file():
        data = json.loads(Path(path).read_text(encoding="utf-8-sig"))
        for k in list(boxes):
            if k in data:
                boxes[k] = data[k]
    return boxes


# ── capture driver ──────────────────────────────────────────────────────────
class Harness:
    def __init__(self, args):
        self.adb = getattr(args, "adb", None) or os.environ.get("ADB") or ADB_DEFAULT
        self.work = Path(args.work_dir)
        self.work.mkdir(parents=True, exist_ok=True)
        self.base_url = getattr(args, "base_url", "") .rstrip("/") if getattr(args, "base_url", "") else ""
        self.entity_id = getattr(args, "entity_id", "") or ""

    def api_post(self, path: str, body: dict):
        data = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(
            self.base_url + path, data=data, method="POST",
            headers={"Content-Type": "application/json", "X-Admin-API-Key": "admin"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.status, r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode("utf-8", "replace")

    def stage_input(self, **kw):
        body = {"entity_id": self.entity_id, **kw}
        status, raw = self.api_post("/api/development/avatar/stage-input", body)
        if status != 200:
            raise RuntimeError(f"stage-input {kw} -> {status}: {raw}")
        return time.monotonic(), raw

    def screenrecord_start(self, name: str, limit: int):
        vw, vh = 720, 1600
        remote = "/sdcard/" + name
        run([self.adb, "shell", "rm", "-f", remote], timeout=30, check=False)
        proc = subprocess.Popen(
            [self.adb, "shell", "screenrecord", "--size", f"{vw}x{vh}",
             "--bit-rate", "16000000", "--time-limit", str(int(round(limit))), remote],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        return proc, remote, time.monotonic()

    def screenrecord_finish(self, proc, remote: str, name: str, t_launch: float, limit: int):
        try:
            remaining = t_launch + limit + 10 - time.monotonic()
            if remaining > 0:
                proc.wait(timeout=remaining)
        finally:
            if proc.poll() is None:
                proc.kill()
        out, err = proc.communicate(timeout=30)
        wall = round(time.monotonic() - t_launch, 3)
        local = self.work / name
        pull = subprocess.run([self.adb, "pull", remote, str(local)], capture_output=True, timeout=180)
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
            "size_bytes": local.stat().st_size,
            "screenrecord_stderr": err.decode("utf-8", "replace")[:400],
        }

    def record_schedule(self, name: str, limit: int, events: list, meta: dict):
        """events: list of (t_rel_launch, kind, kwargs) sorted by time."""
        proc, remote, t_launch = self.screenrecord_start(name, limit)
        logged = []
        try:
            for delay, kind, kwargs in events:
                target = t_launch + PRE_DELAY + delay
                sleep_for = target - time.monotonic()
                if sleep_for > 0:
                    time.sleep(sleep_for)
                t_send, raw = self.stage_input(**kwargs)
                logged.append({
                    "kind": kind,
                    "t_rel_launch": round(t_send - t_launch, 4),
                    "kwargs": kwargs,
                    "response": raw[:300],
                })
                if kwargs.get("listening") is False:
                    # keep the false for 300 ms, then resume true
                    target_resume = time.monotonic() + 0.3
                    sleep_for = target_resume - time.monotonic()
                    if sleep_for > 0:
                        time.sleep(sleep_for)
                    t_res, raw2 = self.stage_input(listening=True)
                    logged.append({
                        "kind": "listen_resume",
                        "t_rel_launch": round(t_res - t_launch, 4),
                        "kwargs": {"listening": True},
                        "response": raw2[:300],
                    })
            # let the recorder finish its time limit
            remaining = t_launch + limit + 6 - time.monotonic()
            if remaining > 0:
                time.sleep(remaining)
        finally:
            rec = self.screenrecord_finish(proc, remote, name, t_launch, limit)
        rec["events"] = logged
        rec.update(meta)
        return rec

    def capture_route(self, only: list):
        result = {"entity_id": self.entity_id, "captured": {}}
        if "idle" in only:
            log_line("capture", "idle 30 s")
            rec = self.record_schedule("idle-30s.mp4", 30, [], {"label": "idle", "seconds": 30})
            result["captured"]["idle"] = rec
        if "glances" in only:
            log_line("capture", "glances 60 s")
            rec = self.record_schedule("glances-60s.mp4", 60, [], {"label": "glances", "seconds": 60})
            result["captured"]["glances"] = rec
        if "thinking" in only:
            log_line("capture", "thinking 8 s on / off")
            events = [
                (2.0, "thinking_true", {"thinking": True}),
                (10.0, "thinking_false", {"thinking": False}),
            ]
            rec = self.record_schedule("thinking.mp4", 13, events, {
                "label": "thinking", "on_at": 2.0, "off_at": 10.0,
            })
            result["captured"]["thinking"] = rec
        if "listening" in only:
            log_line("capture", "listening with 13 x 300 ms pauses")
            events = [(LISTEN_START, "listening_true", {"listening": True})]
            t = LISTEN_START
            pauses = []
            for gap in LISTEN_PAUSES_S:
                t += gap
                pauses.append(round(t, 3))
                events.append((t, "listening_false", {"listening": False}))
            # final long stop after the recording window
            limit = math.ceil(t + 0.3 + 6.0)
            rec = self.record_schedule("listening.mp4", limit, events, {
                "label": "listening",
                "start_at": LISTEN_START,
                "pauses": pauses,
                "pause_ms": 300,
                "limit_s": limit,
            })
            # reset the flag after the recording finishes
            self.stage_input(listening=False)
            time.sleep(0.8)
            result["captured"]["listening"] = rec
        return result


# ── feature extraction ──────────────────────────────────────────────────────
def extract_features(video: Path, out_npz: Path, boxes: dict, ffmpeg: str, ffprobe: str, force=False):
    if out_npz.is_file() and not force:
        return out_npz
    vw, vh = get_video_size(ffprobe, video)
    sx, sy = CANON[0] / vw, CANON[1] / vh
    pts = get_pts(ffprobe, video)
    region = scale_rect(boxes["analysis_region"], vw, vh)
    cx, cy, cw, ch = region
    # ROIs relative to the analysis crop, in pixel coords
    eye_band = scale_rect(boxes["eye_band"], vw, vh)
    head_roi = scale_rect(boxes["head_roi"], vw, vh)
    mouth_roi = scale_rect(boxes.get("mouth_roi", [450, 720, 180, 110]), vw, vh)
    hair_rois = [scale_rect(r, vw, vh) for r in boxes["hair_rois"]]
    chest_roi = scale_rect(boxes["chest_roi"], vw, vh)

    ex0, ey0, ex1, ey1 = crop_relative(eye_band, region)
    hx0, hy0, hx1, hy1 = crop_relative(head_roi, region)
    mx0, my0, mx1, my1 = crop_relative(mouth_roi, region)
    hair_rel = [crop_relative(r, region) for r in hair_rois]
    chx0, chy0, chx1, chy1 = crop_relative(chest_roi, region)
    # columns of the eye-band slice are relative to the analysis crop; the
    # split is specified in canonical screen x, so convert via the eye band's
    # absolute video x (not the crop origin).
    split_rel = int(round(boxes["iris_split_x"] / sx)) - (cx + ex0)
    col_x_canon = (np.arange(ex0, ex1, dtype=np.float32) + cx) * sx

    frame_bytes = cw * ch * 3
    p = subprocess.Popen(
        [ffmpeg, "-hide_banner", "-loglevel", "error", "-i", str(video),
         "-vf", f"crop={cw}:{ch}:{cx}:{cy}", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=frame_bytes * 2,
    )

    def luma(rgb):
        return (0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]).astype(np.float32)

    n = 0
    counts_l, counts_r = [], []
    lx, ly, rx, ry = [], [], [], []
    head_diff, hair_diff, frame_diff = [], [], []
    mouth_diff, mouth_changed = [], []
    chest_prof = []
    prev_head = prev_hair = prev_mouth = prev_crop = None
    # crop-relative luma helper per ROI (bounding)
    while True:
        buf = p.stdout.read(frame_bytes)
        if not buf or len(buf) < frame_bytes:
            break
        rgb = np.frombuffer(buf, dtype=np.uint8).reshape(ch, cw, 3)
        # whole analysis-crop inter-frame diff (view transitions are huge spikes)
        if prev_crop is not None:
            frame_diff.append(float(np.abs(rgb.astype(np.int16) - prev_crop).mean()))
        else:
            frame_diff.append(0.0)
        prev_crop = rgb.astype(np.int16)
        # iris band (green dominant)
        sub = rgb[ey0:ey1, ex0:ex1].astype(np.int16)
        r, g, b = sub[..., 0], sub[..., 1], sub[..., 2]
        mask = (g > 70) & ((g - r) > 25) & ((g - b) > 18) & (g > 1.35 * r)
        # left / right by canonical x split
        m_left = mask.copy()
        if 0 < split_rel < (ex1 - ex0):
            m_left[:, split_rel:] = False
        m_right = mask.copy()
        if 0 < split_rel < (ex1 - ex0):
            m_right[:, :split_rel] = False
        else:
            m_left[:] = False
        for m, counts, xs_out, ys_out in ((m_left, counts_l, lx, ly), (m_right, counts_r, rx, ry)):
            yy, xx = np.where(m)
            counts.append(int(yy.size))
            if yy.size:
                xs_out.append(float(xx.mean() * sx + (ex0 + cx) * sx))
                ys_out.append(float(yy.mean() * sy + (ey0 + cy) * sy))
            else:
                xs_out.append(float("nan"))
                ys_out.append(float("nan"))
        # head luma diff
        hl = luma(rgb[hy0:hy1, hx0:hx1])
        if prev_head is not None:
            head_diff.append(float(np.abs(hl - prev_head).mean()))
        else:
            head_diff.append(0.0)
        prev_head = hl
        # lower-face/mouth lip-sync activity (inter-frame luma diff)
        if mx1 > mx0 and my1 > my0:
            ml = luma(rgb[my0:my1, mx0:mx1])
            if prev_mouth is not None:
                md = np.abs(ml - prev_mouth)
                mouth_diff.append(float(md.mean()))
                mouth_changed.append(float((md > 10.0).mean()))
            else:
                mouth_diff.append(0.0)
                mouth_changed.append(0.0)
            prev_mouth = ml
        else:
            mouth_diff.append(0.0)
            mouth_changed.append(0.0)
        # hair luma diff (mean across the three hair ROIs)
        vals = []
        if prev_hair is not None:
            for i, (rx0, ry0, rx1, ry1) in enumerate(hair_rel):
                if rx1 > rx0 and ry1 > ry0:
                    rl = luma(rgb[ry0:ry1, rx0:rx1])
                    vals.append((float(np.abs(rl - prev_hair[i]).mean()), rl))
        cur_hair = []
        for i, (rx0, ry0, rx1, ry1) in enumerate(hair_rel):
            if rx1 > rx0 and ry1 > ry0:
                cur_hair.append(luma(rgb[ry0:ry1, rx0:rx1]))
        if vals:
            hair_diff.append(float(np.mean([v[0] for v in vals])))
        else:
            hair_diff.append(0.0)
        prev_hair = cur_hair
        # chest row profile (vertical position of shoulder/collar/chest texture)
        cl = luma(rgb[chy0:chy1, chx0:chx1])
        chest_prof.append(cl.mean(axis=1))
        n += 1
        if n % 500 == 0:
            log_line("extract", f"{video.name}: {n} frames")
    p.stdout.close()
    err = p.stderr.read().decode("utf-8", "replace")
    p.wait()
    if n == 0:
        raise RuntimeError("ffmpeg produced no frames: " + err[:500])
    if len(pts) != n:
        m = min(len(pts), n)
        pts = pts[:m]
        head_diff = head_diff[:m]
        hair_diff = hair_diff[:m]
        frame_diff = frame_diff[:m]
        mouth_diff = mouth_diff[:m]
        mouth_changed = mouth_changed[:m]
        chest_prof = chest_prof[:m]
        for arr in (counts_l, counts_r, lx, ly, rx, ry):
            del arr[m:]
        n = m
    pts_arr = np.array(pts, dtype=np.float64)
    lxa = np.array(lx, dtype=np.float64)
    lya = np.array(ly, dtype=np.float64)
    rxa = np.array(rx, dtype=np.float64)
    rya = np.array(ry, dtype=np.float64)
    sep = rxa - lxa
    midx = (lxa + rxa) / 2.0
    midy = (lya + rya) / 2.0
    roll = np.degrees(np.arctan2(rya - lya, rxa - lxa))
    cp = np.array(chest_prof, dtype=np.float32)
    np.savez_compressed(
        out_npz,
        pts=pts_arr,
        counts_l=np.array(counts_l, dtype=np.int32),
        counts_r=np.array(counts_r, dtype=np.int32),
        lx=lxa, ly=lya, rx=rxa, ry=rya,
        sep=sep, midx=midx, midy=midy, roll=roll,
        head_diff=np.array(head_diff, dtype=np.float32),
        hair_diff=np.array(hair_diff, dtype=np.float32),
        frame_diff=np.array(frame_diff, dtype=np.float32),
        mouth_diff=np.array(mouth_diff, dtype=np.float32),
        mouth_changed=np.array(mouth_changed, dtype=np.float32),
        chest_profile=cp,
    )
    meta = {
        "video": str(video), "size": [vw, vh], "frames": n,
        "duration_s": float(pts_arr[-1] - pts_arr[0]) if n > 1 else 0.0,
        "fps": float((n - 1) / (pts_arr[-1] - pts_arr[0])) if n > 1 and pts_arr[-1] > pts_arr[0] else None,
        "crop": region, "eye_band": eye_band, "head_roi": head_roi,
        "mouth_roi": mouth_roi,
        "hair_rois": hair_rois, "chest_roi": chest_roi,
    }
    out_npz.with_suffix(".meta.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
    log_line("extract", f"{video.name}: {n} frames, {meta['duration_s']:.2f}s, {meta['fps'] or 0:.2f} fps")
    return out_npz


# ── analysis helpers ────────────────────────────────────────────────────────
def moving_average(x, n):
    if n <= 1:
        return x.astype(np.float64)
    x = np.asarray(x, dtype=np.float64)
    pad = n // 2
    xp = np.pad(x, (pad, n - 1 - pad), mode="edge")
    c = np.cumsum(np.insert(xp, 0, 0.0))
    return (c[n:] - c[:-n]) / n


def median_filter(x, n):
    if n <= 1:
        return x.astype(np.float64)
    x = np.asarray(x, dtype=np.float64)
    pad = n // 2
    xp = np.pad(x, (pad, n - 1 - pad), mode="edge")
    out = np.empty_like(x)
    for i in range(len(x)):
        out[i] = np.median(xp[i:i + n])
    return out


def interpolate_missing(sig, valid):
    sig = np.asarray(sig, dtype=np.float64).copy()
    valid = np.asarray(valid, dtype=bool)
    if valid.all():
        return sig
    idx = np.arange(len(sig))
    good = idx[valid]
    if len(good) == 0:
        return np.zeros_like(sig)
    sig[~valid] = np.interp(idx[~valid], good, sig[good])
    return sig


def detect_blinks(pts, counts_l, counts_r):
    total = counts_l + counts_r
    open_med = float(np.median(total[total > np.percentile(total, 40)])) if len(total) else 0.0
    # Eyelid easing makes the green iris shrink over several frames; 0.65 of
    # the open median captures the closed portion without counting ordinary
    # gaze changes as blinks.
    thr = max(25.0, 0.65 * open_med)
    closed = total < thr
    # blink events: runs of closed frames
    events = []
    i = 0
    n = len(closed)
    while i < n:
        if closed[i]:
            j = i
            while j < n and closed[j]:
                j += 1
            if j - i >= 2 or total[i:j].min() < max(10.0, 0.12 * open_med):
                events.append({
                    "i0": i, "i1": j - 1,
                    "t_start": float(pts[i]), "t_end": float(pts[min(j, n - 1)]),
                    "dur_s": float(pts[min(j, n - 1)] - pts[i]),
                    "min_px": int(total[i:j].min()),
                })
            i = j
        else:
            i += 1
    intervals = []
    for k in range(1, len(events)):
        intervals.append(round(events[k]["t_start"] - events[k - 1]["t_start"], 3))
    return {
        "open_median_px": round(open_med, 1),
        "threshold_px": round(thr, 1),
        "closed_frames": int(closed.sum()),
        "events": events,
        "count": len(events),
        "intervals_s": intervals,
    }


def eye_valid_mask(counts_l, counts_r, blinks):
    total = np.asarray(counts_l) + np.asarray(counts_r)
    valid = total > 0.55 * blinks["open_median_px"]
    # exclude the eyelid easing frames immediately around each blink
    for ev in blinks["events"]:
        valid[max(0, ev["i0"] - 3):min(len(valid), ev["i1"] + 4)] = False
    return valid


def chest_shift_series(chest_profile, max_shift=10):
    """Subpixel vertical shift of the chest/shoulder row profile per frame."""
    P = np.asarray(chest_profile, dtype=np.float64)
    n, h = P.shape
    # high-pass along y to flatten smooth illumination and keep collar/lapel edges
    k = max(5, min(21, h // 6))
    if k % 2 == 0:
        k += 1
    pad = k // 2
    kern = np.ones(k) / k
    hp = np.empty_like(P)
    for i in range(n):
        sm = np.convolve(np.pad(P[i], pad, mode="edge"), kern, mode="valid")
        hp[i] = P[i] - sm
    ref = np.median(hp, axis=0)
    ref = ref - ref.mean()
    shifts = np.zeros(n)
    max_shift = min(max_shift, max(2, h // 4))
    for i in range(n):
        cur = hp[i] - hp[i].mean()
        best_k, best_c = 0, -2.0
        cs = {}
        for s in range(-max_shift, max_shift + 1):
            if s >= 0:
                a, b = cur[:h - s], ref[s:]
            else:
                a, b = cur[-s:], ref[:h + s]
            denom = np.linalg.norm(a) * np.linalg.norm(b)
            c = float(np.dot(a, b) / denom) if denom > 0 else -2.0
            cs[s] = c
            if c > best_c:
                best_c, best_k = c, s
        # parabolic subpixel refinement
        sub = 0.0
        if -max_shift < best_k < max_shift:
            c0, c1, c2 = cs[best_k - 1], cs[best_k], cs[best_k + 1]
            den = (c0 - 2 * c1 + c2)
            if abs(den) > 1e-9:
                sub = 0.5 * (c0 - c2) / den
                sub = max(-0.5, min(0.5, sub))
        shifts[i] = best_k + sub
    return shifts


def dominant_rate(x, pts, lo=0.12, hi=0.45):
    """Detrend and band-pass x, then return dominant frequency (Hz) and peak count."""
    x = np.asarray(x, dtype=np.float64)
    if len(x) < 8:
        return None
    t = np.asarray(pts, dtype=np.float64)
    # resample to uniform 50 Hz for FFT / peak counting
    fs = 50.0
    dt = 1.0 / fs
    tu = np.arange(t[0], t[-1], dt)
    if len(tu) < 16:
        return None
    xu = np.interp(tu, t, x)
    # remove mean and linear drift only (a 4 s moving average would damp a
    # 0.25 Hz breath); the 0.12-0.45 Hz band-pass removes slower sway.
    xu = xu - xu.mean()
    if len(xu) > 2:
        k = np.arange(len(xu), dtype=np.float64)
        p = np.polyfit(k, xu, 1)
        xu = xu - np.polyval(p, k)
    n = len(xu)
    win = np.hanning(n)
    spec = np.fft.rfft(xu * win)
    freqs = np.fft.rfftfreq(n, dt)
    filt = np.zeros_like(spec)
    band = (freqs >= lo) & (freqs <= hi)
    filt[band] = spec[band]
    yb = np.fft.irfft(filt, n)
    # peak detection on band-passed signal
    amp = float(np.percentile(np.abs(yb), 95))
    # the band-pass output is already clean; a low relative threshold counts
    # the breath peaks without letting noise qualify
    thr = 0.20 * amp
    min_dist = int(fs * 1.8)
    peaks = []
    for i in range(1, n - 1):
        if yb[i] >= yb[i - 1] and yb[i] > yb[i + 1] and yb[i] > thr:
            if not peaks or i - peaks[-1] >= min_dist:
                peaks.append(i)
            elif yb[i] > yb[peaks[-1]]:
                peaks[-1] = i
    # spectral peak within band
    idx = np.where(band)[0]
    fdom = None
    if len(idx):
        fdom = float(freqs[idx[np.argmax(np.abs(spec[idx]))]])
    duration = float(tu[-1] - tu[0])
    return {
        "fft_peak_hz": round(fdom, 4) if fdom is not None else None,
        "fft_rate_per_min": round(fdom * 60.0, 1) if fdom is not None else None,
        "peaks": len(peaks),
        "peak_times_s": [round(float(tu[i] - tu[0]), 2) for i in peaks],
        "peak_interval_s": [round(float((tu[i] - tu[j])), 2) for j, i in zip(peaks, peaks[1:])],
        "peaks_per_min": round(len(peaks) / duration * 60.0, 1) if duration > 0 else None,
        "band_amplitude_px_p95": round(float(np.percentile(np.abs(yb), 95)), 3),
        "raw_p95_px": round(float(np.percentile(np.abs(xu), 95)), 3),
        "peak_threshold_px": round(float(thr), 3),
    }


def analyze_idle(data, meta, boxes):
    pts = data["pts"]
    blinks = detect_blinks(pts, data["counts_l"], data["counts_r"])
    valid = eye_valid_mask(data["counts_l"], data["counts_r"], blinks)
    roll = interpolate_missing(data["roll"], valid)
    midx = interpolate_missing(data["midx"], valid)
    midy = interpolate_missing(data["midy"], valid)
    closed_mask = ~valid
    # inter-frame luma deltas: raw and excluding blink frames
    head_d = np.asarray(data["head_diff"], dtype=float)
    hair_d = np.asarray(data["hair_diff"], dtype=float)
    non_blink = ~closed_mask
    # head step in px, roll step in deg (open-eye consecutive frames only)
    dmidx = np.diff(midx)
    dmidy = np.diff(midy)
    droll = np.diff(roll)
    ok = (~closed_mask[1:]) & (~closed_mask[:-1])
    # chest shift in canonical pixels (shift computed at video px; convert)
    sx = CANON[0] / meta["size"][0]
    chest = chest_shift_series(data["chest_profile"]) * sx
    breath = dominant_rate(chest, pts, lo=0.19, hi=0.37)
    gl = detect_glances(pts, data["midx"], data["midy"], blinks, valid)
    n = len(pts)
    q_mask = np.zeros(n, bool)
    for ev in gl["events"]:
        q_mask[max(0, ev["i_start"] - 10):min(n, ev["i_end"] + 40)] = True
    both_q = (~closed_mask[1:]) & (~closed_mask[:-1]) & (~q_mask[1:]) & (~q_mask[:-1])
    head_d2 = head_d[1:] if len(head_d) == n else head_d
    hair_d2 = hair_d[1:] if len(hair_d) == n else hair_d
    return {
        "frames": int(len(pts)),
        "duration_s": round(float(pts[-1] - pts[0]), 3),
        "fps": round(float((len(pts) - 1) / (pts[-1] - pts[0])), 2) if len(pts) > 1 else None,
        "blinks": blinks,
        "head_inter_frame_luma": {
            "mean": round(float(head_d.mean()), 4),
            "p95": round(float(np.percentile(head_d, 95)), 4),
            "max": round(float(head_d.max()), 4),
            "max_excluding_blink": round(float(head_d[non_blink].max()), 4) if non_blink.any() else None,
        },
        "hair_inter_frame_luma": {
            "mean": round(float(hair_d.mean()), 4),
            "p95": round(float(np.percentile(hair_d, 95)), 4),
            "max": round(float(hair_d.max()), 4),
        },
        "quiescent_luma": {
            "note": "excluding blink frames and glance windows +/-settle (onset-0.17s to end+0.67s)",
            "frames_used": int(both_q.sum()),
            "head_max": round(float(head_d2[both_q].max()), 4) if both_q.any() else None,
            "head_p95": round(float(np.percentile(head_d2[both_q], 95)), 4) if both_q.any() else None,
            "head_mean": round(float(head_d2[both_q].mean()), 4) if both_q.any() else None,
            "hair_max": round(float(hair_d2[both_q].max()), 4) if both_q.any() else None,
            "hair_p95": round(float(np.percentile(hair_d2[both_q], 95)), 4) if both_q.any() else None,
            "hair_mean": round(float(hair_d2[both_q].mean()), 4) if both_q.any() else None,
        },
        "glances": {
            "count": gl["count"], "per_min": round(gl["count"] / max(1e-6, (pts[-1] - pts[0])) * 60.0, 2),
            "intervals_s": gl["intervals_s"], "mean_interval_s": gl["mean_interval_s"],
            "interval_range_s": gl["interval_range_s"],
            "hold_range_s": gl["hold_range_s"], "mean_hold_s": gl["mean_hold_s"],
            "events": [{"t_start": round(float(e["t_start"]), 3), "dur_s": e["dur_s"], "hold_s": e["hold_s"]} for e in gl["events"]],
        },
        "largest_tracked_step": {
            "midx_px": round(float(np.abs(dmidx[ok]).max()), 3) if ok.any() else None,
            "midy_px": round(float(np.abs(dmidy[ok]).max()), 3) if ok.any() else None,
            "roll_deg": round(float(np.abs(droll[ok]).max()), 3) if ok.any() else None,
            "midx_p95_px": round(float(np.percentile(np.abs(dmidx[ok]), 95)), 3) if ok.any() else None,
            "midy_p95_px": round(float(np.percentile(np.abs(dmidy[ok]), 95)), 3) if ok.any() else None,
            "roll_p95_deg": round(float(np.percentile(np.abs(droll[ok]), 95)), 3) if ok.any() else None,
        },
        "breathing": breath,
        "chest_shift_px": {
            "mean": round(float(chest.mean()), 3),
            "p95": round(float(np.percentile(chest, 95)), 3),
            "min": round(float(chest.min()), 3),
            "max": round(float(chest.max()), 3),
            "range": round(float(chest.max() - chest.min()), 3),
        },
    }


def detect_glances(pts, midx, midy, blinks, valid=None):
    if valid is None:
        valid = np.ones(len(pts), dtype=bool)
        for ev in blinks["events"]:
            valid[max(0, ev["i0"] - 3):min(len(valid), ev["i1"] + 4)] = False
    mx = interpolate_missing(midx, valid)
    my = interpolate_missing(midy, valid)
    # smooth lightly (3 frames ~50 ms)
    mxs = moving_average(mx, 3)
    mys = moving_average(my, 3)
    fs = (len(pts) - 1) / max(1e-6, (pts[-1] - pts[0])) if len(pts) > 1 else 50.0
    win = max(5, int(round(fs * 2.8)))
    if win % 2 == 0:
        win += 1
    basex = median_filter(mxs, win)
    basey = median_filter(mys, win)
    dx = mxs - basex
    dy = mys - basey
    # horizontal gaze/head deviation dominates a glance; keep a small pitch
    # term so a glance's little up/down component contributes without letting
    # pure vertical head accents or nods read as glances.
    mag = np.sqrt(dx * dx + (0.25 * dy) ** 2)
    # threshold calibrated from noise (MAD of lower 70%) and a floor
    med = np.median(mag)
    mad = np.median(np.abs(mag - med)) + 1e-6
    thr_on = max(5.0, med + 4.0 * mad, 0.25 * np.percentile(mag, 98))
    thr_off = max(3.0, med + 2.0 * mad, 0.12 * np.percentile(mag, 98))
    # find runs above thr_on, end after below thr_off for >= 3 frames
    events = []
    n = len(pts)
    i = 0
    while i < n:
        if mag[i] > thr_on:
            start = i
            # walk back to where it crossed thr_off (onset)
            while start > 0 and mag[start - 1] > thr_off:
                start -= 1
            j = i
            below = 0
            while j < n:
                if mag[j] < thr_off:
                    below += 1
                    if below >= 3:
                        break
                else:
                    below = 0
                j += 1
            end = max(start + 1, j - below)
            dur = float(pts[min(end, n - 1)] - pts[start])
            k = start + int(np.argmax(mag[start:end]))
            peak = float(mag[k])
            # a glance carries a horizontal component; reject vertical-only
            # head accents/nods
            if dur >= 0.20 and abs(float(dx[k])) >= 3.0 and abs(float(dx[k])) >= 0.8 * abs(float(dy[k])):
                # plateau hold: longest contiguous run above 60% of the event's
                # plateau median (median of frames above 30% of peak).  Using the
                # plateau median avoids a single drift/life peak shrinking the hold.
                seg = mag[start:end]
                above_floor = seg[seg >= 0.30 * peak]
                plateau_med = float(np.median(above_floor)) if above_floor.size else peak
                active = np.where(seg >= 0.60 * plateau_med)[0]
                hold_s = 0.0
                if active.size:
                    runs = []
                    r0 = r1 = int(active[0])
                    for ai in active[1:]:
                        ai = int(ai)
                        if ai == r1 + 1:
                            r1 = ai
                        else:
                            runs.append((r0, r1))
                            r0 = r1 = ai
                    runs.append((r0, r1))
                    a, b = max(runs, key=lambda ab: ab[1] - ab[0])
                    hold_s = float(pts[min(start + b, n - 1)] - pts[min(start + a, n - 1)])
                events.append({
                    "i_start": int(start), "i_peak": int(k), "i_end": int(min(end, n - 1)),
                    "t_start": float(pts[start]), "t_end": float(pts[min(end, n - 1)]),
                    "dur_s": round(dur, 3),
                    "hold_s": round(hold_s, 3),
                    "peak_dx_px": round(float(dx[k]), 2),
                    "peak_dy_px": round(float(dy[k]), 2),
                    "peak_mag_px": round(peak, 2),
                    "mean_dx_px": round(float(dx[start:end].mean()), 2),
                    "mean_dy_px": round(float(dy[start:end].mean()), 2),
                })
            i = max(j, i + 1)
        else:
            i += 1
    # filter glance holds: configured 0.4-1.2 s; retain >=0.3 to catch edge rounding
    held = [e for e in events if e["dur_s"] >= 0.30]
    intervals = [round(held[k]["t_start"] - held[k - 1]["t_start"], 3) for k in range(1, len(held))]
    return {
        "thresholds_px": {"on": round(float(thr_on), 2), "off": round(float(thr_off), 2),
                          "noise_median": round(float(med), 2), "noise_mad": round(float(mad), 2)},
        "events": held,
        "count": len(held),
        "intervals_s": intervals,
        "mean_interval_s": round(float(np.mean(intervals)), 3) if intervals else None,
        "interval_range_s": [round(float(min(intervals)), 3), round(float(max(intervals)), 3)] if intervals else None,
        "mean_event_dur_s": round(float(np.mean([e["dur_s"] for e in held])), 3) if held else None,
        "event_dur_range_s": [round(float(min(e["dur_s"] for e in held)), 3), round(float(max(e["dur_s"] for e in held)), 3)] if held else None,
        "mean_hold_s": round(float(np.mean([e["hold_s"] for e in held])), 3) if held else None,
        "hold_range_s": [round(float(min(e["hold_s"] for e in held)), 3), round(float(max(e["hold_s"] for e in held)), 3)] if held else None,
        # trace sampled once per 0.25s for evidence/debug
        "trace": {
            "t": [round(float(t), 2) for t in pts[::max(1, int(round(fs * 0.25)))]],
            "dx": [round(float(v), 2) for v in dx[::max(1, int(round(fs * 0.25)))]],
            "dy": [round(float(v), 2) for v in dy[::max(1, int(round(fs * 0.25)))]],
        },
    }


def analyze_glances(data, meta, boxes):
    pts = data["pts"]
    blinks = detect_blinks(pts, data["counts_l"], data["counts_r"])
    valid = eye_valid_mask(data["counts_l"], data["counts_r"], blinks)
    return {
        "frames": int(len(pts)),
        "duration_s": round(float(pts[-1] - pts[0]), 3),
        "fps": round(float((len(pts) - 1) / (pts[-1] - pts[0])), 2) if len(pts) > 1 else None,
        "blinks": blinks,
        "glances": detect_glances(pts, data["midx"], data["midy"], blinks, valid),
    }


def align_onset(pts, sig, t_cmd, direction=1.0, pre=0.8, post=1.2):
    """Find video PTS corresponding to a command at t_cmd by the first sustained
    departure of sig from its pre-command baseline. Returns (offset, baseline)."""
    t = np.asarray(pts)
    base_mask = (t >= t_cmd - pre) & (t <= t_cmd - 0.15)
    if base_mask.sum() < 3:
        base_mask = t <= t_cmd
    base = float(np.median(sig[base_mask])) if base_mask.any() else float(np.median(sig))
    dev = np.abs(sig - base)
    noise = float(np.median(np.abs(sig[base_mask] - base))) + 1e-3 if base_mask.any() else 1e-3
    win = (t >= t_cmd - 0.6) & (t <= t_cmd + post)
    idxs = np.where(win)[0]
    thresh = max(2.0 * noise, 0.12 * float(np.percentile(dev[(t >= t_cmd - 0.2) & (t <= t_cmd + 1.5)], 95)) if ((t >= t_cmd - 0.2) & (t <= t_cmd + 1.5)).any() else 0.0, 0.15)
    onset_t = None
    for k in idxs:
        if dev[k] > thresh and k + 2 < len(t) and dev[k + 1] > thresh * 0.7 and dev[k + 2] > thresh * 0.5:
            onset_t = float(t[k])
            break
    if onset_t is None:
        # fallback: first departure near command
        cand = idxs[dev[idxs] > thresh] if len(idxs) else []
        onset_t = float(t[cand[0]]) if len(cand) else float(t_cmd)
    return onset_t - t_cmd, base


def event_offset(rec, kind, frac_key):
    """Video PTS offset of the command from the recorded route event wall time.
    Screenrecord PTS starts at adb launch; t_rel_launch is wall time from launch."""
    for ev in rec.get("events", []):
        if ev.get("kind") == kind and isinstance(ev.get("t_rel_launch"), (int, float)):
            return float(ev["t_rel_launch"]) - float(rec[frac_key])
    return None


def analyze_thinking(data, meta, boxes, rec):
    pts = data["pts"]
    blinks = detect_blinks(pts, data["counts_l"], data["counts_r"])
    valid = eye_valid_mask(data["counts_l"], data["counts_r"], blinks)
    roll = interpolate_missing(data["roll"], valid)
    midx = interpolate_missing(data["midx"], valid)
    midy = interpolate_missing(data["midy"], valid)
    sep = interpolate_missing(data["sep"], valid)
    t_on = float(rec["on_at"])
    t_off = float(rec["off_at"])
    offset = event_offset(rec, "thinking_true", "on_at")
    if offset is None:
        base_roll = float(np.median(roll[(pts >= t_on - 0.8) & (pts <= t_on - 0.15)]))
        base_my = float(np.median(midy[(pts >= t_on - 0.8) & (pts <= t_on - 0.15)]))
        onset_sig = np.sqrt((roll - base_roll) ** 2 + ((midy - base_my) / 8.0) ** 2)
        offset, _ = align_onset(pts, onset_sig, t_on, pre=0.8, post=1.2)
    ta = pts - offset

    def wstats(sig, a, b):
        m = (ta >= a) & (ta <= b)
        if not m.any():
            return {"mean": float("nan"), "median": float("nan"), "min": float("nan"), "max": float("nan"), "n": 0}
        v = sig[m]
        return {"mean": float(v.mean()), "median": float(np.median(v)),
                "min": float(v.min()), "max": float(v.max()), "n": int(m.sum())}
    sigs = {"midx": midx, "midy": midy, "roll": roll, "sep": sep}
    pre = {k: wstats(v, t_on - 0.75, t_on - 0.15) for k, v in sigs.items()}
    early = {k: wstats(v, t_on + 0.4, t_on + 1.4) for k, v in sigs.items()}
    full = {k: wstats(v, t_on + 0.4, t_off - 0.1) for k, v in sigs.items()}
    early_delta = {k: round(early[k]["mean"] - pre[k]["mean"], 3) for k in sigs}
    full_delta = {k: round(full[k]["mean"] - pre[k]["mean"], 3) for k in sigs}
    full_median_delta = {k: round(full[k]["median"] - pre[k]["median"], 3) for k in sigs}
    # Return composite uses the two robust thinking channels (up+pitch, tilt+roll).
    # Lateral yaw is dominated after ~3s by idle head drift, so it is reported but
    # not used as the return gate; its local step at off is recorded below.
    comp = np.zeros_like(pts)
    ncomp = 0
    for k in ("midy", "roll"):
        d = early[k]["mean"] - pre[k]["mean"]
        if abs(d) > 1e-6:
            comp += ((sigs[k] - pre[k]["mean"]) / d) ** 2
            ncomp += 1
    comp = np.sqrt(comp / max(1, ncomp))
    post_idx = np.where(ta >= t_off - 0.05)[0]
    ret_10 = None
    ret_25 = None
    for idx in post_idx:
        if abs(comp[idx]) <= 0.10 and idx + 1 < len(comp) and abs(comp[idx + 1]) <= 0.15:
            ret_10 = float(ta[idx] - t_off)
            break
    for idx in post_idx:
        if abs(comp[idx]) <= 0.25 and idx + 1 < len(comp) and abs(comp[idx + 1]) <= 0.30:
            ret_25 = float(ta[idx] - t_off)
            break
    k3 = int(np.argmin(np.abs(ta - (t_off + 0.3))))
    at_300 = float(comp[k3])
    post_pre = {k: wstats(v, t_off - 0.5, t_off - 0.15) for k, v in sigs.items()}
    post_after = {k: wstats(v, t_off + 0.3, t_off + 0.7) for k, v in sigs.items()}
    post_step = {k: round(post_after[k]["mean"] - post_pre[k]["mean"], 3) for k in sigs}
    return {
        "frames": int(len(pts)),
        "duration_s": round(float(pts[-1] - pts[0]), 3),
        "fps": round(float((len(pts) - 1) / (pts[-1] - pts[0])), 2) if len(pts) > 1 else None,
        "alignment_offset_s": round(float(offset), 3),
        "blinks": blinks,
        "baseline": {k: {kk: round(vv, 3) if isinstance(vv, float) else vv for kk, vv in v.items()} for k, v in pre.items()},
        "early_plateau": {k: {kk: round(vv, 3) if isinstance(vv, float) else vv for kk, vv in v.items()} for k, v in early.items()},
        "early_delta": early_delta,
        "full_plateau": {k: {kk: round(vv, 3) if isinstance(vv, float) else vv for kk, vv in v.items()} for k, v in full.items()},
        "delta": full_delta,
        "full_median_delta": full_median_delta,
        "return_10pct_s": round(ret_10, 3) if ret_10 is not None else None,
        "return_25pct_s": round(ret_25, 3) if ret_25 is not None else None,
        "residual_at_300ms_frac": round(at_300, 3),
        "post_off_pre": {k: round(v["mean"], 3) for k, v in post_pre.items()},
        "post_off_after": {k: round(v["mean"], 3) for k, v in post_after.items()},
        "post_off_step": post_step,
        "direction_note": "midx + = screen right (her left); midy + = screen down (so - is up); roll - = tilt",
    }


def analyze_listening(data, meta, boxes, rec):
    pts = data["pts"]
    blinks = detect_blinks(pts, data["counts_l"], data["counts_r"])
    valid = eye_valid_mask(data["counts_l"], data["counts_r"], blinks)
    roll = interpolate_missing(data["roll"], valid)
    midx = interpolate_missing(data["midx"], valid)
    midy = interpolate_missing(data["midy"], valid)
    sep = interpolate_missing(data["sep"], valid)
    sx = CANON[0] / meta["size"][0]
    chest = chest_shift_series(data["chest_profile"]) * sx
    t_start = float(rec["start_at"])
    pauses = [float(p) for p in rec["pauses"]]
    offset = event_offset(rec, "listening_true", "start_at")
    if offset is None:
        base_roll = np.median(roll[(pts >= t_start - 0.8) & (pts <= t_start - 0.15)])
        onset_sig = np.abs(roll - base_roll)
        offset, _ = align_onset(pts, onset_sig, t_start, pre=0.8, post=1.5)
    ta = pts - offset

    def stats(sig, a, b):
        m = (ta >= a) & (ta <= b)
        if not m.any():
            return None
        v = sig[m]
        return {"mean": round(float(v.mean()), 3), "median": round(float(np.median(v)), 3),
                "min": round(float(v.min()), 3), "max": round(float(v.max()), 3),
                "p05": round(float(np.percentile(v, 5)), 3), "p95": round(float(np.percentile(v, 95)), 3),
                "n": int(m.sum())}
    base_a, base_b = t_start - 0.75, t_start - 0.15
    baseline = {
        "roll": stats(roll, base_a, base_b),
        "sep": stats(sep, base_a, base_b),
        "midy": stats(midy, base_a, base_b),
        "midx": stats(midx, base_a, base_b),
        "chest_shift": stats(chest, base_a, base_b),
    }
    first_pause = pauses[0]
    plateau_roll = stats(roll, t_start + 1.8, first_pause - 0.15)
    plateau_all = stats(roll, t_start + 1.8, pauses[-1] + 1.0)
    plateau_sep = stats(sep, t_start + 1.8, pauses[-1] + 1.0)
    plateau_midy = stats(midy, t_start + 1.8, pauses[-1] + 1.0)
    plateau_midx = stats(midx, t_start + 1.8, pauses[-1] + 1.0)
    plateau_chest = stats(chest, t_start + 1.8, pauses[-1] + 1.0)
    # Pause windows: shorts flags false for 300 ms; hold should keep pose steady.
    pause_d = {"roll": [], "sep": [], "chest": [], "midy": []}
    for p in pauses:
        for a, b in ((p, p + 0.3), (p + 0.1, p + 0.4)):
            for key, sig, bkey in (("roll", roll, "roll"), ("sep", sep, "sep"),
                                   ("chest", chest, "chest_shift"), ("midy", midy, "midy")):
                s1 = stats(sig, a, b)
                s0 = stats(sig, p - 0.6, p - 0.15)
                if s1 and s0:
                    pause_d[key].append(s1["mean"] - s0["mean"])
    # Nod detection: positive midy residual bump within ~1.15 s after pause
    fs = (len(pts) - 1) / max(1e-6, pts[-1] - pts[0]) if len(pts) > 1 else 50.0
    base_y = median_filter(midy, max(5, int(round(fs * 1.8)) | 1))
    pitch_res = midy - base_y
    threshold = max(2.5, 3.0 * float(np.median(np.abs(pitch_res - np.median(pitch_res)))))
    nods = []
    for p_idx, p in enumerate(pauses):
        m = np.where((ta >= p - 0.05) & (ta <= p + 1.15))[0]
        if len(m) == 0:
            continue
        seg = pitch_res[m]
        k = m[int(np.argmax(seg))]
        if pitch_res[k] > threshold:
            t_peak = float(ta[k] - t_start)
            peak = float(pitch_res[k])
            # pulse width above 50% of peak around the nod
            above = np.where(pitch_res[m] >= 0.5 * peak)[0]
            pulse_dur = None
            if above.size:
                pulse_dur = round(float(ta[m[int(above[-1])]] - ta[m[int(above[0])]]), 3)
            flag = False
            if nods:
                dt_prev = t_peak - nods[-1]["t_peak_rel_listen_start"]
                if 0.8 < dt_prev < 8.0:
                    flag = True
            nods.append({
                "pause_index": p_idx + 1,
                "pause_t": round(float(p - t_start), 3),
                "t_peak_rel_listen_start": round(t_peak, 3),
                "peak_px": round(peak, 2),
                "pulse_dur_s": pulse_dur,
                "refractory_violation": flag,
            })
    nod_intervals = [round(nods[k]["t_peak_rel_listen_start"] - nods[k - 1]["t_peak_rel_listen_start"], 2)
                     for k in range(1, len(nods))]
    strip_t = (nods[0]["t_peak_rel_listen_start"] + t_start + offset) if nods else (pauses[0] + offset)
    # median/mean deltas
    def delta_stats(pl, bl):
        if not pl or not bl:
            return None
        return {"mean_delta": round(pl["mean"] - bl["mean"], 3),
                "median_delta": round(pl["median"] - bl["median"], 3)}
    return {
        "frames": int(len(pts)),
        "duration_s": round(float(pts[-1] - pts[0]), 3),
        "fps": round(float((len(pts) - 1) / (pts[-1] - pts[0])), 2) if len(pts) > 1 else None,
        "alignment_offset_s": round(float(offset), 3),
        "blinks": blinks,
        "pause_count": len(pauses),
        "baseline": baseline,
        "plateau_roll": plateau_roll,
        "plateau_roll_all": plateau_all,
        "plateau_sep": plateau_sep,
        "plateau_midy": plateau_midy,
        "plateau_midx": plateau_midx,
        "plateau_chest_shift": plateau_chest,
        "tilt_roll_delta_deg": delta_stats(plateau_all, baseline["roll"]),
        "lean_sep_delta_px": delta_stats(plateau_sep, baseline["sep"]),
        "lean_sep_delta_pct_mean": round((plateau_sep["mean"] / baseline["sep"]["mean"] - 1.0) * 100.0, 3) if plateau_sep and baseline["sep"] else None,
        "lean_chest_delta_px": delta_stats(plateau_chest, baseline["chest_shift"]),
        "pause_minus_pre_roll_deg": {
            "mean": round(float(np.mean(pause_d["roll"])), 3) if pause_d["roll"] else None,
            "max_abs": round(float(np.max(np.abs(pause_d["roll"]))), 3) if pause_d["roll"] else None,
            "min": round(float(np.min(pause_d["roll"])), 3) if pause_d["roll"] else None,
            "max": round(float(np.max(pause_d["roll"])), 3) if pause_d["roll"] else None,
        },
        "pause_minus_pre_sep_px": {
            "mean": round(float(np.mean(pause_d["sep"])), 3) if pause_d["sep"] else None,
            "max_abs": round(float(np.max(np.abs(pause_d["sep"]))), 3) if pause_d["sep"] else None,
        },
        "pause_minus_pre_chest_shift_px": {
            "mean": round(float(np.mean(pause_d["chest"])), 3) if pause_d["chest"] else None,
            "max_abs": round(float(np.max(np.abs(pause_d["chest"]))), 3) if pause_d["chest"] else None,
        },
        "pause_minus_pre_midy_px": {
            "mean": round(float(np.mean(pause_d["midy"])), 3) if pause_d["midy"] else None,
            "max_abs": round(float(np.max(np.abs(pause_d["midy"]))), 3) if pause_d["midy"] else None,
        },
        "nod_threshold_px": round(float(threshold), 2),
        "nods": nods,
        "nod_count": len(nods),
        "nod_intervals_s": nod_intervals,
        "nod_strip_video_t": round(float(strip_t), 3),
    }


# ── strips ──────────────────────────────────────────────────────────────────
def extract_frames(ffmpeg, video: Path, times, crop_canon, vw, vh, out_dir: Path):
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in out_dir.glob("s_*.png"):
        old.unlink()
    crop = scale_rect(crop_canon, vw, vh)
    # use -ss per frame for exact PTS frame
    for i, t in enumerate(times):
        out = out_dir / f"s_{i:03d}.png"
        run([ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
             "-ss", f"{max(0.0, t):.4f}", "-i", str(video),
             "-frames:v", "1", "-vf", f"crop={crop[2]}:{crop[3]}:{crop[0]}:{crop[1]}", str(out)])
        if not out.is_file():
            raise RuntimeError(f"frame extract failed at t={t}")
    return sorted(out_dir.glob("s_*.png"))


def font(size):
    for p in (r"C:\Windows\Fonts\segoeui.ttf", r"C:\Windows\Fonts\arial.ttf"):
        try:
            return ImageFont.truetype(p, size)
        except Exception:
            pass
    return ImageFont.load_default()


def make_strip(files, labels, out_path: Path, title: str, cell_w=360):
    imgs = [Image.open(f).convert("RGB") for f in files]
    # scale to cell_w preserving aspect
    scaled = []
    for im in imgs:
        w, h = im.size
        nh = int(round(h * cell_w / w))
        scaled.append(im.resize((cell_w, nh), Image.LANCZOS))
    hmax = max(im.size[1] for im in scaled)
    pad_top, pad_bot, pad_x = 52, 34, 10
    sheet = Image.new("RGB", (len(scaled) * (cell_w + pad_x) + pad_x,
                              pad_top + hmax + pad_bot), (14, 16, 28))
    d = ImageDraw.Draw(sheet)
    d.text((pad_x, 8), title, fill=(235, 235, 245), font=font(20))
    for i, (im, lab) in enumerate(zip(scaled, labels)):
        x = pad_x + i * (cell_w + pad_x)
        sheet.paste(im, (x, pad_top))
        d.text((x, pad_top + im.size[1] + 6), lab, fill=(200, 205, 220), font=font(16))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path)


def make_single_sheet(files, labels, out_path: Path, title: str, cols=3, cell_w=260):
    imgs = [Image.open(f).convert("RGB") for f in files]
    rows = (len(imgs) + cols - 1) // cols
    cells = []
    for im in imgs:
        w, h = im.size
        nh = int(round(h * cell_w / w))
        cells.append(im.resize((cell_w, nh), Image.LANCZOS))
    ch = max(c.size[1] for c in cells)
    pad = 8
    W = cols * (cell_w + pad) + pad
    H = 46 + rows * (ch + 28 + pad)
    sheet = Image.new("RGB", (W, H), (14, 16, 28))
    d = ImageDraw.Draw(sheet)
    d.text((pad, 8), title, fill=(235, 235, 245), font=font(18))
    for i, (im, lab) in enumerate(zip(cells, labels)):
        r, c = divmod(i, cols)
        x = pad + c * (cell_w + pad)
        y = 46 + r * (ch + 28 + pad)
        sheet.paste(im, (x, y))
        d.text((x, y + im.size[1] + 4), lab, fill=(200, 205, 220), font=font(14))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path)


def bandpass_series(x, pts, lo, hi, fs=50.0):
    t = np.asarray(pts, dtype=np.float64)
    tu = np.arange(t[0], t[-1], 1.0 / fs)
    xu = np.interp(tu, t, np.asarray(x, dtype=np.float64))
    xu = xu - xu.mean()
    k = np.arange(len(xu), dtype=np.float64)
    xu = xu - np.polyval(np.polyfit(k, xu, 1), k) if len(xu) > 2 else xu
    n = len(xu)
    spec = np.fft.rfft(xu * np.hanning(n))
    freqs = np.fft.rfftfreq(n, 1.0 / fs)
    filt = np.zeros_like(spec)
    band = (freqs >= lo) & (freqs <= hi)
    filt[band] = spec[band]
    yb = np.fft.irfft(filt, n)
    # map back to original frame times
    return tu, yb, np.interp(t, tu, yb)


def wav_rms_envelope(wav_path: Path, times, win_s=0.04):
    import wave
    with wave.open(str(wav_path), "rb") as w:
        sr = w.getframerate()
        nch = w.getnchannels()
        sw = w.getsampwidth()
        raw = w.readframes(w.getnframes())
    if sw != 2:
        return np.zeros_like(times)
    a = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    if nch > 1:
        a = a.reshape(-1, nch).mean(axis=1)
    wlen = max(1, int(sr * win_s))
    nframes = len(a) // wlen
    env = np.sqrt(np.mean(a[:nframes * wlen].reshape(nframes, wlen) ** 2, axis=1))
    if env.size:
        env = env / (np.percentile(env, 95) + 1e-9)
    te = (np.arange(nframes) + 0.5) * (wlen / sr)
    return np.interp(times, te, env, left=0.0, right=0.0)


def analyze_turn(data, meta, boxes, rec, speech_wav: Path, play_load_s=0.25):
    pts = data["pts"]
    blinks = detect_blinks(pts, data["counts_l"], data["counts_r"])
    valid = eye_valid_mask(data["counts_l"], data["counts_r"], blinks)
    roll = interpolate_missing(data["roll"], valid)
    midx = interpolate_missing(data["midx"], valid)
    midy = interpolate_missing(data["midy"], valid)
    sep = interpolate_missing(data["sep"], valid)
    t_send = float(rec["t_send_rel_s"])
    t_play = float(rec["t_play_rel_s"])
    t_expected_end = float(rec["t_expected_speech_end_rel_s"])
    dur = float(rec["audio_duration_s"])

    # align command timeline (relative to screenrecord launch) to video PTS by
    # the visible response to the send tap (thinking glance/tilt appears promptly)
    m_send = (pts >= t_send - 0.7) & (pts <= t_send - 0.15)
    b_roll = float(np.median(roll[m_send]))
    b_mx = float(np.median(midx[m_send]))
    b_my = float(np.median(midy[m_send]))
    onset_sig = np.sqrt((roll - b_roll) ** 2 + ((midx - b_mx) / 20.0) ** 2 + ((midy - b_my) / 20.0) ** 2)
    if isinstance(rec.get("alignment_offset_s"), (int, float)):
        offset = float(rec["alignment_offset_s"])
    else:
        offset, _ = align_onset(pts, onset_sig, t_send, pre=0.7, post=1.2)
    ta = pts - offset

    # speaking window (audio start latency after tap is a reported parameter)
    speak_start = t_play + play_load_s
    speak_end = speak_start + dur

    def meanw(sig, a, b):
        m = (ta >= a) & (ta <= b)
        return float(sig[m].mean()) if m.any() else None

    # blink partition
    def blinks_in(a, b):
        ev = [e for e in blinks["events"] if a <= (e["t_start"] - offset) <= b]
        iv = [round(ev[i]["t_start"] - ev[i - 1]["t_start"], 3) for i in range(1, len(ev))]
        return {
            "count": len(ev),
            "starts_rel_launch": [round(e["t_start"] - offset, 3) for e in ev],
            "starts_rel_window": [round(e["t_start"] - offset - a, 3) for e in ev],
            "intervals_s": iv,
            "mean_interval_s": round(float(np.mean(iv)), 3) if iv else None,
            "min_interval_s": round(float(min(iv)), 3) if iv else None,
            "max_interval_s": round(float(max(iv)), 3) if iv else None,
        }

    blink_all = blinks_in(-1e9, 1e9)
    blink_pre = blinks_in(t_send - 6.0, t_send - 0.05)
    blink_thinking = blinks_in(t_send, t_play)
    blink_speaking = blinks_in(speak_start, speak_end)

    # gaze/head deviation events across the clip
    gl_all = detect_glances(pts, midx, midy, blinks, valid)
    gl_speak = []
    for e in gl_all["events"]:
        ts = e["t_start"] - offset
        te = e["t_end"] - offset
        if te > speak_start - 0.2 and ts < speak_end + 0.4:
            gl_speak.append({
                **e,
                "t_start_rel_launch": round(ts, 3),
                "t_end_rel_launch": round(te, 3),
                "t_start_rel_speak": round(ts - speak_start, 3),
                "t_end_rel_speak": round(te - speak_start, 3),
            })
    # avert near start of speaking (event in progress or starting within first 1.8 s)
    avert = None
    if gl_speak:
        cand = [e for e in gl_speak if e["t_start_rel_speak"] <= 1.8 and e["t_end_rel_speak"] >= -0.1]
        if cand:
            avert = cand[0]
    # deviation at the end of the speaking window (returned to baseline?)
    base_mx = float(np.median(midx[(ta >= t_send - 1.2) & (ta <= t_send - 0.15)]))
    base_my = float(np.median(midy[(ta >= t_send - 1.2) & (ta <= t_send - 0.15)]))
    end_off_x = meanw(midx, speak_end - 0.5, speak_end - 0.05)
    end_off_y = meanw(midy, speak_end - 0.5, speak_end - 0.05)
    end_dev = None
    if end_off_x is not None and end_off_y is not None:
        end_dev = {"midx_px": round(end_off_x - base_mx, 2), "midy_px": round(end_off_y - base_my, 2),
                   "mag_px": round(float(math.hypot(end_off_x - base_mx, end_off_y - base_my)), 2)}
    post_off_x = meanw(midx, speak_end + 0.15, speak_end + 0.65)
    post_off_y = meanw(midy, speak_end + 0.15, speak_end + 0.65)
    post_end_dev = None
    if post_off_x is not None and post_off_y is not None:
        post_end_dev = {"midx_px": round(post_off_x - base_mx, 2), "midy_px": round(post_off_y - base_my, 2),
                        "mag_px": round(float(math.hypot(post_off_x - base_mx, post_off_y - base_my)), 2)}
    # first sustained centering after the speech end (within 3 px on both axes)
    return_after_end_s = None
    for i in range(len(pts)):
        if ta[i] < speak_end:
            continue
        ok_center = True
        for j in range(i, min(i + 3, len(pts))):
            if abs(midx[j] - base_mx) > 3.0 or abs(midy[j] - base_my) > 3.0:
                ok_center = False
                break
        if ok_center:
            return_after_end_s = float(ta[i] - speak_end)
            break
    # last speaking glance return time relative to speech end (if any)
    last_gl = gl_speak[-1] if gl_speak else None
    return_by_end = None
    if last_gl:
        return_by_end = round(last_gl["t_end_rel_launch"] - speak_end, 3)

    # head accents during speech: band-passed pitch/roll/yaw motion; peaks counted
    # above the pre-send noise floor
    fs = (len(pts) - 1) / max(1e-6, (pts[-1] - pts[0])) if len(pts) > 1 else 50.0
    tu_y, yb_y, y_fr = bandpass_series(midy, pts, 0.35, 2.5)
    tu_r, yb_r, r_fr = bandpass_series(roll, pts, 0.35, 2.5)
    tu_x, yb_x, x_fr = bandpass_series(midx, pts, 0.35, 2.5)
    # normalize px/deg into a combined head-accent magnitude
    pre_mask = (ta >= t_send - 3.0) & (ta <= t_send - 0.2)
    def noise95(sig):
        v = np.abs(sig[pre_mask])
        return float(np.percentile(v, 95)) if v.size else 0.0
    n_y, n_r, n_x = noise95(y_fr), noise95(r_fr), noise95(x_fr)
    ny = max(n_y, 0.15)
    nr = max(n_r, 0.05)
    nx = max(n_x, 0.15)
    mag = np.sqrt((y_fr / ny) ** 2 + (r_fr / nr) ** 2 + (x_fr / nx) ** 2)
    # peaks in the speaking window on uniform band-pass grid
    w_mask = (tu_y >= speak_start) & (tu_y <= speak_end)
    idxs = np.where(w_mask)[0]
    mag_u = np.interp(tu_y, pts, mag)
    peaks = []
    if len(idxs):
        seg = mag_u[idxs]
        th = max(3.0, float(np.percentile(seg, 60)))
        min_dist = int(0.45 * 50)
        for j in range(1, len(seg) - 1):
            if seg[j] >= seg[j - 1] and seg[j] > seg[j + 1] and seg[j] > th:
                ii = idxs[j]
                if not peaks or ii - peaks[-1] >= min_dist:
                    peaks.append(ii)
                elif seg[j] > mag_u[peaks[-1]]:
                    peaks[-1] = ii
    accent_times = [round(float(tu_y[i] - speak_start), 3) for i in peaks]
    accent_intervals = [round(accent_times[k] - accent_times[k - 1], 3) for k in range(1, len(accent_times))]
    # speech RMS envelope correlation with combined accent motion (pitch+roll only)
    env = wav_rms_envelope(speech_wav, tu_y)
    sp_mask = (tu_y >= speak_start) & (tu_y <= speak_end)
    corr = None
    if sp_mask.sum() > 10 and env[sp_mask].std() > 1e-6:
        ac = np.sqrt((np.interp(tu_y, pts, y_fr) / ny) ** 2 + (np.interp(tu_y, pts, r_fr) / nr) ** 2)
        corr = float(np.corrcoef(ac[sp_mask], env[sp_mask])[0, 1])
    # amplitude stats at accent peaks (un-normalized pitch/roll/yaw residual)
    ac_y = np.interp(tu_y, pts, y_fr)
    ac_r = np.interp(tu_y, pts, r_fr)
    ac_x = np.interp(tu_y, pts, x_fr)
    amp_stats = None
    if peaks:
        amp_stats = {
            "pitch_px_mean_abs": round(float(np.mean([abs(ac_y[i]) for i in peaks])), 2),
            "roll_deg_mean_abs": round(float(np.mean([abs(ac_r[i]) for i in peaks])), 2),
            "yaw_px_mean_abs": round(float(np.mean([abs(ac_x[i]) for i in peaks])), 2),
            "mag_peak_median": round(float(np.median([mag_u[i] for i in peaks])), 2),
        }

    # horizontal start-avert trace: the global glance detector can miss a
    # start glance when a head accent overlaps it; measure the signed iris/head
    # horizontal excursion from the pre-speaking baseline directly.
    start_avert_h = None
    hb = float(np.median(midx[(ta >= speak_start - 0.50) & (ta <= speak_start - 0.10)]))
    smx = moving_average(midx, 3)
    on = None
    for j in np.where((ta >= speak_start - 0.20) & (ta <= speak_start + 2.80))[0]:
        if abs(smx[j] - hb) >= 5.0 and all(abs(smx[k] - hb) >= 3.5 for k in range(j, min(j + 4, len(pts)))):
            on = int(j); break
    if on is not None:
        seg_end = min(on + int(fs * 2.0), len(pts))
        dev = smx[on:seg_end] - hb
        krel = int(np.argmax(np.abs(dev)))
        pk_signed = float(dev[krel]); pk_abs = abs(pk_signed)
        above = np.abs(dev) >= 0.60 * pk_abs
        a = krel; b = krel
        while a > 0 and above[a - 1]: a -= 1
        while b + 1 < len(above) and above[b + 1]: b += 1
        start_avert_h = {
            "baseline_x_px": round(hb, 2),
            "onset_rel_speak_s": round(float(ta[on] - speak_start), 3),
            "peak_signed_dx_px": round(pk_signed, 2),
            "peak_abs_dx_px": round(pk_abs, 2),
            "hold_60pct_s": round(float(ta[on + b] - ta[on + a]), 3),
            "return_rel_speak_s": round(float(ta[on + b] - speak_start), 3),
            "direction": "screen right / her left" if pk_signed > 0 else "screen left / her right",
            "note": "iris-centroid x includes head share; start-glance return therefore includes head-share ease",
        }
    # blinks after the speaking window (tail baseline for coupling comparison)
    tail_ev = [e for e in blinks["events"] if (e["t_start"] - offset) >= speak_end + 0.5]
    tail_iv = [round(tail_ev[i]["t_start"] - tail_ev[i - 1]["t_start"], 3) for i in range(1, len(tail_ev))]
    blinks_tail = {
        "count": len(tail_ev),
        "starts_rel_launch": [round(e["t_start"] - offset, 3) for e in tail_ev],
        "intervals_s": tail_iv,
        "mean_interval_s": round(float(np.mean(tail_iv)), 3) if tail_iv else None,
        "min_interval_s": round(float(min(tail_iv)), 3) if tail_iv else None,
        "max_interval_s": round(float(max(tail_iv)), 3) if tail_iv else None,
    }

    return {
        "frames": int(len(pts)),
        "duration_s": round(float(pts[-1] - pts[0]), 3),
        "fps": round(fs, 2),
        "alignment_offset_s": round(float(offset), 3),
        "times": {"t_send": round(t_send, 3), "t_play_tap": round(t_play, 3),
                  "play_load_s": play_load_s, "speak_start": round(speak_start, 3),
                  "speak_end": round(speak_end, 3), "audio_duration_s": dur},
        "blinks_all": blink_all,
        "blinks_pre_send": blink_pre,
        "blinks_thinking": blink_thinking,
        "blinks_speaking": blink_speaking,
        "speaking_glances": gl_speak,
        "avert_at_start": avert,
        "start_avert_horizontal": start_avert_h,
        "blinks_tail_after_end": blinks_tail,
        "end_baseline": {"midx_px": round(base_mx, 2), "midy_px": round(base_my, 2)},
        "end_deviation_last_0_5s": end_dev,
        "post_end_deviation_0_15_to_0_65s": post_end_dev,
        "return_to_center_after_end_s": round(return_after_end_s, 3) if return_after_end_s is not None else None,
        "last_glance_return_rel_speak_end_s": return_by_end,
        "head_accents": {
            "count": len(accent_times),
            "times_rel_speak_start_s": accent_times,
            "intervals_s": accent_intervals,
            "mean_interval_s": round(float(np.mean(accent_intervals)), 3) if accent_intervals else None,
            "min_interval_s": round(float(min(accent_intervals)), 3) if accent_intervals else None,
            "max_interval_s": round(float(max(accent_intervals)), 3) if accent_intervals else None,
            "amp_stats": amp_stats,
            "pre_send_noise_px_deg": {"pitch": round(n_y, 3), "roll": round(n_r, 3), "yaw": round(n_x, 3)},
            "speech_rms_correlation_pitch_roll": round(corr, 3) if corr is not None else None,
        },
        "direction_note": "midx + = screen right; midy + = screen down; roll + = right eye lower clockwise",
    }


# ── CLI ─────────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--adb", default=None)
    ap.add_argument("--ffmpeg", default=None)
    ap.add_argument("--ffprobe", default=None)
    ap.add_argument("--boxes", default=None)
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("capture", help="record route-driven clips on the chat stage")
    p.add_argument("--base-url", required=True)
    p.add_argument("--entity-id", required=True)
    p.add_argument("--work-dir", required=True)
    p.add_argument("--only", default="idle,glances,thinking,listening")

    p = sub.add_parser("extract", help="extract per-frame features from a recording")
    p.add_argument("--video", required=True)
    p.add_argument("--out-npz", required=True)

    p = sub.add_parser("analyze", help="analyze one work-dir capture set")
    p.add_argument("--work-dir", required=True)
    p.add_argument("--out-dir", required=True)

    p = sub.add_parser("analyze-turn", help="analyze the real chat turn recording")
    p.add_argument("--work-dir", required=True)
    p.add_argument("--out-dir", required=True)
    p.add_argument("--speech-wav", required=True)
    p.add_argument("--play-load", type=float, default=0.25)

    args = ap.parse_args()
    adb = args.adb or os.environ.get("ADB") or ADB_DEFAULT
    ffmpeg = args.ffmpeg or os.environ.get("FFMPEG") or FFMPEG_DEFAULT
    ffprobe = args.ffprobe or os.environ.get("FFPROBE") or FFPROBE_DEFAULT
    boxes = load_boxes(Path(args.boxes) if args.boxes else None)

    if args.cmd == "capture":
        h = Harness(args)
        only = [x.strip() for x in args.only.split(",") if x.strip()]
        res = h.capture_route(only)
        out = Path(args.work_dir) / "capture-route.json"
        out.write_text(json.dumps(res, indent=1), encoding="utf-8")
        log_line("capture", f"wrote {out}")
        return

    if args.cmd == "extract":
        extract_features(Path(args.video), Path(args.out_npz), boxes, ffmpeg, ffprobe, force=True)
        return

    if args.cmd == "analyze":
        work = Path(args.work_dir)
        out = Path(args.out_dir)
        out.mkdir(parents=True, exist_ok=True)
        cap_path = work / "capture-route.json"
        cap = json.loads(cap_path.read_text(encoding="utf-8-sig")) if cap_path.is_file() else {"captured": {}}
        results = {}
        pics = out / "pictures"
        pics.mkdir(parents=True, exist_ok=True)
        # helper to load/extract
        def load_rec(key):
            rec = cap.get("captured", {}).get(key)
            if not rec:
                return None, None, None
            video = Path(rec["video"])
            npz = work / f"features-{rec.get('label', key)}.npz"
            extract_features(video, npz, boxes, ffmpeg, ffprobe)
            data = np.load(npz)
            meta = json.loads(npz.with_suffix(".meta.json").read_text(encoding="utf-8-sig"))
            return rec, data, meta

        # idle
        rec, data, meta = load_rec("idle")
        if data is not None:
            results["idle"] = analyze_idle(data, meta, boxes)
            log_line("analyze", f"idle done: {results['idle']['breathing']}")
        rec, data, meta = load_rec("glances")
        if data is not None:
            results["glances"] = analyze_glances(data, meta, boxes)
            log_line("analyze", f"glances done: {results['glances']['glances']['count']}")
        rec, data, meta = load_rec("thinking")
        if data is not None:
            results["thinking"] = analyze_thinking(data, meta, boxes, rec)
            log_line("analyze", f"thinking done: delta={results['thinking']['delta']} ret10={results['thinking']['return_10pct_s']}")
            # strip before / during / after
            video = Path(rec["video"])
            vw, vh = meta["size"]
            off = results["thinking"]["alignment_offset_s"]
            # times are video PTS; command times + offset
            times = [rec["on_at"] - 0.5 + off, rec["on_at"] + 4.0 + off, rec["off_at"] + 1.0 + off]
            labels = ["before (0.5 s before thinking)", "during thinking (+4 s)", "after (1 s after thinking off)"]
            files = extract_frames(ffmpeg, video, times, boxes["strip_crop"], vw, vh, work / "strip-thinking")
            make_strip(files, labels, pics / "thinking-strip.png", "Thinking: before / during / after (Face view, head crop)")
        rec, data, meta = load_rec("listening")
        if data is not None:
            results["listening"] = analyze_listening(data, meta, boxes, rec)
            log_line("analyze", f"listening done: roll={results['listening']['tilt_roll_delta_deg']} nods={results['listening']['nod_count']}")
            video = Path(rec["video"])
            vw, vh = meta["size"]
            tc = results["listening"]["nod_strip_video_t"]
            times = [tc - 0.55, tc - 0.1, tc, tc + 0.35, tc + 0.75]
            labels = ["before (-0.55 s)", "-0.1 s", "nod peak", "+0.35 s", "after (+0.75 s)"]
            files = extract_frames(ffmpeg, video, times, boxes["strip_crop"], vw, vh, work / "strip-nod")
            make_strip(files, labels, pics / "nod-strip.png", "Listening: one pause-driven nod (Face view, head crop)")
        (out / "logs").mkdir(parents=True, exist_ok=True)
        (out / "logs" / "life-analysis.json").write_text(json.dumps(results, indent=1), encoding="utf-8")
        log_line("analyze", f"wrote {out / 'logs' / 'life-analysis.json'}")

    if args.cmd == "analyze-turn":
        work = Path(args.work_dir)
        out = Path(args.out_dir)
        (out / "logs").mkdir(parents=True, exist_ok=True)
        pics = out / "pictures"
        pics.mkdir(parents=True, exist_ok=True)
        rec = json.loads((work / "turn-capture.json").read_text(encoding="utf-8-sig"))
        video = Path(rec["video"])
        npz = work / "features-turn.npz"
        extract_features(video, npz, boxes, ffmpeg, ffprobe)
        data = np.load(npz)
        meta = json.loads(npz.with_suffix(".meta.json").read_text(encoding="utf-8-sig"))
        res = analyze_turn(data, meta, boxes, rec, Path(args.speech_wav), play_load_s=args.play_load)
        (out / "logs" / "turn-analysis.json").write_text(json.dumps(res, indent=1), encoding="utf-8")
        log_line("analyze-turn", f"wrote {out / 'logs' / 'turn-analysis.json'}")
        # strips: start (before send / thinking / speaking start) and
        # end (late speech / speech end / after return)
        vw, vh = meta["size"]
        off = res["alignment_offset_s"]
        dur_video = res["duration_s"]
        t_send = rec["t_send_rel_s"]
        t_play = rec["t_play_rel_s"]
        t_end = rec["t_expected_speech_end_rel_s"]
        def vt(cmd_t):
            return max(0.0, min(dur_video - 0.05, cmd_t + off))
        start_cmd = [t_send - 0.40, t_send + 2.5, t_play + args.play_load + 0.55]
        start_lab = ["before send (-0.4 s)", "thinking (+2.5 s)", "speaking start (+0.55 s)"]
        files = extract_frames(ffmpeg, video, [vt(t) for t in start_cmd], boxes["strip_crop"], vw, vh, work / "strip-turn-start")
        make_strip(files, start_lab, pics / "turn-start-strip.png", "Real turn start: send / thinking / speaking start (head crop)")
        end_cmd = [t_end - 0.85, t_end + 0.10, t_end + 1.15]
        end_lab = ["late speech (-0.85 s)", "speech end (+0.1 s)", "after return (+1.15 s)"]
        files = extract_frames(ffmpeg, video, [vt(t) for t in end_cmd], boxes["strip_crop"], vw, vh, work / "strip-turn-end")
        make_strip(files, end_lab, pics / "turn-end-strip.png", "Real turn end: speech end / return / after (head crop)")


if __name__ == "__main__":
    main()
