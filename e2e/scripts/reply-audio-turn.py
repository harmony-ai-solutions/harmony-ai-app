#!/usr/bin/env python3
"""Task 7-4f emulator run harness: real chat turn capture (7-4f verification).

Drives the installed app on the emulator through a real text turn in the split
chat stage (speech-on mock), records the screen, captures the live reply
hierarchy/screenshots, and optionally taps the reply's own chat-audio play
control. All measurements are stored in a JSON capture record next to the MP4.

Run from the host:
  python reply-audio-turn.py --work-dir <dir> --mgmt-base <url> --entity-id <id> \
    --speech-wav <wav> --mock-log <mock.jsonl> --tag turn1 --text "..." --limit 110 --tap-play

No product source changes; this file lives under app e2e/scripts.
"""
import argparse, datetime, json, os, re, subprocess, sys, time, urllib.request, urllib.error, wave
from pathlib import Path

ADB = r"C:\Users\sge20\AppData\Local\Android\Sdk\platform-tools\adb.exe"
MAESTRO = r"C:\Users\sge20\AppData\Local\Temp\opencode\promo-run-20261228\tools\maestro-extract\maestro\bin\maestro.bat"
JH = r"C:\Program Files\OpenJDK\jdk-17.0.2"


def adb(*a, timeout=60, binary=False):
    p = subprocess.run([ADB, *a], capture_output=True, timeout=timeout)
    out = p.stdout if binary else p.stdout.decode("utf-8", "replace")
    err = p.stderr.decode("utf-8", "replace")
    return p.returncode, out, err


def device_epoch():
    rc, o, e = adb("shell", "date", "+%s.%N")
    try:
        return float(o.strip().split()[0])
    except Exception:
        return None


def maest_hi(work, tag):
    env = os.environ.copy()
    if os.path.isdir(JH):
        env["JAVA_HOME"] = JH
        env["PATH"] = JH + r"\bin;" + env.get("PATH", "")
    env["PATH"] = r"C:\Users\sge20\AppData\Local\Android\Sdk\platform-tools;" + env.get("PATH", "")
    env["MAESTRO_CLI_NO_ANALYTICS"] = "1"
    env["MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED"] = "true"
    t0 = time.time()
    p = subprocess.run([MAESTRO, "hierarchy", "--no-ansi"], capture_output=True, timeout=90, env=env)
    txt = p.stdout.decode("utf-8", "replace")
    (work / f"hier-{tag}.json").write_text(txt, encoding="utf-8")
    if p.returncode != 0 or not txt.strip().startswith("{"):
        raise RuntimeError("maestro hierarchy failed: " + p.stderr.decode("utf-8", "replace")[:400])
    return txt, time.time() - t0


def parse_hier(txt):
    out = []

    def walk(n):
        a = n.get("attributes", {})
        b = a.get("bounds", "")
        m = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", b)
        if m:
            x1, y1, x2, y2 = map(int, m.groups())
            out.append({
                "id": a.get("resource-id", ""),
                "desc": a.get("accessibilityText", ""),
                "text": a.get("text", ""),
                "bounds": [x1, y1, x2, y2],
                "cx": (x1 + x2) // 2,
                "cy": (y1 + y2) // 2,
            })
        for c in n.get("children", []) or []:
            walk(c)

    walk(json.loads(txt))
    return out


def api_json(url, timeout=6):
    req = urllib.request.Request(url, headers={"X-Admin-API-Key": "admin"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, json.loads(r.read().decode("utf-8", "replace"))


def log_entries(base, limit=1200):
    try:
        st, d = api_json(base + f"/api/development/logs?limit={limit}", timeout=8)
        return d if isinstance(d, list) else (d.get("logs") or d.get("entries") or [])
    except Exception:
        return []


def wav_duration(path):
    with wave.open(str(path), "rb") as w:
        return w.getnframes() / float(w.getframerate())


def timestamp_epoch(ts):
    try:
        return datetime.datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def shot(work, name):
    rc, b, e = adb("exec-out", "screencap", "-p", timeout=20, binary=True)
    if rc != 0 or not b:
        return None
    p = work / name
    p.write_bytes(b)
    return p


def dumpsys_media(work, name):
    rc, o, e = adb("shell", "dumpsys", "media_session", timeout=20)
    (work / name).write_text(o, encoding="utf-8", errors="replace")
    return o


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--work-dir", required=True)
    ap.add_argument("--mgmt-base", required=True)
    ap.add_argument("--entity-id", required=True)
    ap.add_argument("--speech-wav", required=True)
    ap.add_argument("--mock-log", required=True)
    ap.add_argument("--tag", required=True)
    ap.add_argument("--text", required=True)
    ap.add_argument("--limit", type=float, default=110.0)
    ap.add_argument("--tap-play", action="store_true")
    ap.add_argument("--keep-face-playback", action="store_true")
    ap.add_argument("--body-before-play", action="store_true")
    ap.add_argument("--no-hier-before", action="store_true")
    args = ap.parse_args()
    work = Path(args.work_dir)
    work.mkdir(parents=True, exist_ok=True)
    base = args.mgmt_base.rstrip("/")
    dur = wav_duration(args.speech_wav)
    mock_log = Path(args.mock_log)
    mock_start_lines = len(mock_log.read_text(encoding="utf-8", errors="replace").splitlines()) if mock_log.is_file() else 0
    pause_flag = work / "hold-pause"

    def pause_hold():
        pause_flag.write_text("pause", encoding="utf-8")

    def resume_hold():
        try:
            pause_flag.unlink()
        except FileNotFoundError:
            pass

    resume_hold()  # ensure the hold daemon is active during preparation

    # --- prepare the turn: focus input, type, hide keyboard ---
    txt, dt_h = maest_hi(work, f"{args.tag}-prep0")
    nodes = parse_hier(txt)
    inp = next((n for n in nodes if n["id"] == "chat-input-text"), None)
    if not inp:
        raise RuntimeError("chat-input-text not found")
    adb("shell", "input", "tap", str(inp["cx"]), str(inp["cy"]))
    time.sleep(0.8)
    adb("shell", "input", "text", args.text.replace(" ", "%s"))
    time.sleep(0.6)
    adb("shell", "input", "keyevent", "4")
    time.sleep(1.0)
    txt, dt_h = maest_hi(work, f"{args.tag}-prep1")
    nodes = parse_hier(txt)
    send = next((n for n in nodes if n["id"] == "chat-input-send-btn"), None)
    if not send:
        raise RuntimeError("chat-input-send-btn not found after keyboard hide")
    print(json.dumps({"prep_send": send}), flush=True)

    # clock calibration before recording
    host_now = time.time()
    dev_now = device_epoch()
    skew = host_now - dev_now
    print("clock skew host-device", round(skew, 4), flush=True)

    # clear logcat and start screenrecord
    adb("logcat", "-c", timeout=30)
    remote = f"/sdcard/rd-{args.tag}.mp4"
    adb("shell", "rm", "-f", remote)
    limit = max(10, int(round(args.limit)))
    proc = subprocess.Popen(
        [ADB, "shell", "screenrecord", "--size", "720x1600", "--bit-rate", "16000000",
         "--time-limit", str(limit), remote],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    t_launch = time.monotonic()
    t_launch_epoch = time.time()
    t_launch_dev = dev_now + skew
    events = []
    rec = {
        "tag": args.tag, "text": args.text, "audio_duration_s": dur, "limit_s": limit,
        "size": "720x1600", "bit_rate": 16000000, "t_launch_epoch": round(t_launch_epoch, 4),
        "clock_skew_host_minus_device_s": round(skew, 4), "events": [],
    }

    def mark(kind, **kw):
        e = {"kind": kind, "t_rel_launch": round(time.monotonic() - t_launch, 4),
             "wall_epoch": round(time.time(), 4), **kw}
        events.append(e)
        rec["events"] = events
        print(json.dumps(e, ensure_ascii=False), flush=True)
        return e

    try:
        while time.monotonic() - t_launch < 2.2:
            time.sleep(0.01)
        adb("shell", "input", "tap", str(send["cx"]), str(send["cy"]))
        t_send_rel = time.monotonic() - t_launch
        mark("tap_send", bounds=send["bounds"], text=args.text)
        rec["t_send_rel_s"] = round(t_send_rel, 4)

        # wait for the live reply's ENTITY_UTTERANCE send (the audio reply event)
        event_ts = None
        event_epoch = None
        event_rel = None
        db_msg_id = None
        db_msg_ts = None
        mode_lines = []
        deadline = time.monotonic() + min(args.limit - 15, 70)
        while time.monotonic() < deadline:
            ents = log_entries(base)
            for e in ents:
                m = e.get("message", "") or ""
                ts = e.get("timestamp", "") or ""
                ep = timestamp_epoch(ts)
                if ep is None:
                    continue
                if ep > t_launch_dev - 0.5:
                    if "Phone session response mode" in m or "Required delay" in m or "realistic timing" in m or "Instant reply mode" in m:
                        if m not in mode_lines:
                            mode_lines.append(m)
                    if "Updated DB message" in m and "audio data" in m:
                        mm = re.search(r"Updated DB message (\S+) with audio data", m)
                        if mm and ep > t_send_rel + t_launch_epoch + skew - 1.0:
                            db_msg_id = mm.group(1); db_msg_ts = ts
                    if "Sent event" in m and "type=ENTITY_UTTERANCE" in m:
                        # The TTS response event has empty EventID -> double space.
                        if "Sent event  (type=ENTITY_UTTERANCE)" in m or event_ts is None:
                            if event_ts is None or ep > event_epoch:
                                event_ts = ts; event_epoch = ep; event_rel = (ep + skew) - t_launch_epoch
            if event_ts is not None:
                break
            # take an arrival screenshot just after event is observed below
            time.sleep(0.12)
        if event_ts is None:
            raise RuntimeError("ENTITY_UTTERANCE send not seen in engine logs")
        rec["t_event_utterance_est_rel_s"] = round(event_rel, 4)
        rec["engine_event_utc"] = event_ts
        rec["reply_mode_log_lines"] = mode_lines
        mark("entity_utterance_observed", engine_utc=event_ts, t_rel_est=round(event_rel, 4), mode_lines=mode_lines[-3:])
        # Pause the auxiliary view-hold driver now: the speaking window forces
        # Face view for its duration, and pausing leaves the 1200 ms post-window
        # view hold to expire into the Body view as a crisp visual end marker.
        pause_hold()
        mark("hold_paused_after_event")
        if db_msg_id:
            rec["db_message_id_from_log"] = db_msg_id
            rec["db_message_utc"] = db_msg_ts
            mark("db_audio_update_observed", message_id=db_msg_id, engine_utc=db_msg_ts)

        # screenshot right after the utterance arrives (bubble/control at once)
        shot(work, f"shot-{args.tag}-arrival.png")
        mark("arrival_screenshot_taken")

        # let the automatic speaking window close itself (no tap at all)
        expected_auto_end = event_rel + dur
        rec["t_auto_speech_end_expected_rel_s"] = round(expected_auto_end, 4)
        mark("auto_speech_end_expected", t_rel_est=round(expected_auto_end, 4))
        # capture a mid-speech screenshot (for evidence/picture selection)
        mid_rel = event_rel + dur * 0.5
        while time.monotonic() - t_launch < mid_rel:
            time.sleep(0.05)
        shot(work, f"shot-{args.tag}-mid.png")
        mark("mid_speech_screenshot_taken")
        # Let the 1200 ms post-window view hold expire (Face -> Body) so the
        # view change marks the speaking-window end, then resume Face hold.
        auto_view_marker_rel = expected_auto_end + 2.0
        while time.monotonic() - t_launch < auto_view_marker_rel:
            time.sleep(0.05)
        mark("auto_view_switch_expected", t_rel_est=round(expected_auto_end + 1.2, 4))
        if args.body_before_play and args.tap_play:
            mark("hold_stays_paused_for_body_before_play")
        else:
            resume_hold()
            mark("hold_resumed_after_auto_close")
        time.sleep(0.6)
        shot(work, f"shot-{args.tag}-after-close.png")
        mark("after_close_screenshot_taken")

        # read the live bubble hierarchy now (does not touch the auto window)
        txt, dt_h = maest_hi(work, f"{args.tag}-after-close")
        mark("hierarchy_after_close", seconds=round(dt_h, 2))
        nodes = parse_hier(txt)
        rows = [n for n in nodes if n["id"].startswith("chat-audio-row-")]
        btns = [n for n in nodes if n["id"].startswith("chat-audio-") and not n["id"].startswith("chat-audio-row-") and not n["id"].startswith("chat-audio-seek-")]
        seeks = [n for n in nodes if n["id"].startswith("chat-audio-seek-")]
        rec["ui_after_close"] = {
            "audio_rows": rows, "audio_buttons": btns, "audio_seeks": seeks,
            "audio_texts": [n for n in nodes if re.search(r"\d+:\d+\s*/\s*\d+:\d+", n.get("text", "") or "")],
        }
        if btns:
            rec["audio_message_id_from_ui"] = btns[-1]["id"][len("chat-audio-"):]
        # screenshot for the bubble-row picture (after close, current live row)
        shot(work, f"shot-{args.tag}-bubble.png")

        if args.tap_play and btns:
            btn = btns[-1]
            dumpsys_media(work, f"media-{args.tag}-pre.txt")
            if args.keep_face_playback:
                resume_hold()
                mark("hold_kept_active_for_playback")
            else:
                pause_hold()
                mark("hold_paused_for_playback")
                time.sleep(0.15)
            t_play_cmd0 = time.monotonic() - t_launch
            adb("shell", "input", "tap", str(btn["cx"]), str(btn["cy"]))
            t_play = time.monotonic() - t_launch
            rec["t_play_cmd_start_rel_s"] = round(t_play_cmd0, 4)
            rec["t_play_tap_rel_s"] = round(t_play, 4)
            rec["tap_play_bounds"] = btn["bounds"]
            mark("tap_play", bounds=btn["bounds"], id=btn["id"], cmd_start_rel=round(t_play_cmd0, 4))
            # playing evidence: media session + mid-play screenshot
            time.sleep(0.9)
            dumpsys_media(work, f"media-{args.tag}-play-0.9s.txt")
            mark("media_session_at_0_9s")
            time.sleep(1.5)
            shot(work, f"shot-{args.tag}-play-mid.png")
            dumpsys_media(work, f"media-{args.tag}-play-2.4s.txt")
            mark("mid_play_screenshot_and_media")
            # wait for playback end (tap + duration + tail)
            play_end_expected = t_play + dur
            rec["t_play_end_expected_rel_s"] = round(play_end_expected, 4)
            mark("play_end_expected", t_rel_est=round(play_end_expected, 4))
            if args.keep_face_playback:
                # Hold stays active so Face view persists through playback; the
                # lip-sync/window presence is then visible in head/mouth motion.
                while time.monotonic() - t_launch < play_end_expected + 4.0:
                    time.sleep(0.05)
                mark("playback_wait_complete_keep_face", t_rel_est=round(play_end_expected + 4.0, 4))
            elif args.body_before_play:
                # Hold stays paused through playback and its view-hold tail, so
                # the stage marks the playback speaking window itself: Body ->
                # Face at playback start, Face -> Body after playback ends.
                while time.monotonic() - t_launch < play_end_expected + 3.0:
                    time.sleep(0.05)
                mark("playback_wait_complete_body_before_play", t_rel_est=round(play_end_expected + 3.0, 4))
            else:
                while time.monotonic() - t_launch < play_end_expected + 2.0:
                    time.sleep(0.05)
                mark("play_view_switch_expected", t_rel_est=round(play_end_expected + 1.2, 4))
                resume_hold()
                mark("hold_resumed_after_playback")
                time.sleep(0.6)
            shot(work, f"shot-{args.tag}-play-after.png")
            dumpsys_media(work, f"media-{args.tag}-after.txt")
            mark("after_play_screenshot_and_media")
            txt2, dt2 = maest_hi(work, f"{args.tag}-after-play")
            mark("hierarchy_after_play", seconds=round(dt2, 2))
            nodes2 = parse_hier(txt2)
            btns2 = [n for n in nodes2 if n["id"].startswith("chat-audio-") and not n["id"].startswith("chat-audio-row-") and not n["id"].startswith("chat-audio-seek-")]
            rows2 = [n for n in nodes2 if n["id"].startswith("chat-audio-row-")]
            rec["ui_after_play"] = {
                "audio_rows": rows2, "audio_buttons": btns2,
                "audio_texts": [n for n in nodes2 if re.search(r"\d+:\d+\s*/\s*\d+:\d+", n.get("text", "") or "")],
            }

        # stop recording early if possible (SIGINT finalizes screenrecord mp4)
        stop_rel = time.monotonic() - t_launch
        rec["record_stop_requested_rel_s"] = round(stop_rel, 3)
        if stop_rel < limit - 2.0:
            try:
                adb("shell", "pkill", "-INT", "screenrecord", timeout=10)
            except Exception:
                pass
        try:
            out, err = proc.communicate(timeout=max(5, limit - (time.monotonic() - t_launch) + 10))
        except subprocess.TimeoutExpired:
            proc.kill(); out, err = proc.communicate(timeout=10)
        wall = round(time.monotonic() - t_launch, 3)
        rec["wall_s"] = wall
        rec["record_rc"] = proc.returncode
        rec["screenrecord_stderr"] = err.decode("utf-8", "replace")[:1000]
        local = work / f"{args.tag}.mp4"
        rc, o2, e2 = adb("pull", remote, str(local), timeout=240)
        if rc != 0 or not local.is_file():
            raise RuntimeError("pull failed: " + e2[:400])
        rec["video"] = str(local)
        rec["video_size_bytes"] = local.stat().st_size
        # full logcat / engine logs / mock slice
        rc_l, log_text, err_l = adb("logcat", "-d", "-v", "threadtime", timeout=90)
        (work / f"{args.tag}-logcat.txt").write_text(log_text, encoding="utf-8", errors="replace")
        try:
            st, el = api_json(base + "/api/development/logs?limit=2000", timeout=15)
            (work / f"{args.tag}-engine-logs.json").write_text(json.dumps(el, indent=1), encoding="utf-8")
        except Exception as ex:
            rec["engine_logs_error"] = str(ex)
        lines = mock_log.read_text(encoding="utf-8", errors="replace").splitlines() if mock_log.is_file() else []
        (work / f"{args.tag}-mock.jsonl").write_text("\n".join(lines[mock_start_lines:]) + ("\n" if len(lines) > mock_start_lines else ""), encoding="utf-8")
        rec["mock_new_lines"] = max(0, len(lines) - mock_start_lines)

        # query both POV rows + audio endpoint for the recent replies
        eid = args.entity_id
        pk = None
        try:
            _, cl = api_json(base + "/api/entities/chat-list", timeout=10)
            convs = cl.get("conversations", []) if isinstance(cl, dict) else cl
            for c in convs:
                if c.get("entity_id") == eid:
                    pk = c.get("participant_key")
                    rec["chat_list_reply_mode"] = c.get("reply_mode")
                    break
        except Exception as ex:
            rec["chat_list_error"] = str(ex)
        rec["participant_key"] = pk
        rows_out = {}
        if pk:
            for label, path_eid in (("user", "user"), ("character", eid)):
                try:
                    import urllib.parse
                    u = base + f"/api/entities/{urllib.parse.quote(path_eid)}/conversations/{urllib.parse.quote(pk, safe='')}/messages?limit=6"
                    st, d = api_json(u, timeout=10)
                    msgs = d.get("messages", []) if isinstance(d, dict) else d
                    rows_out[label] = [{
                        "id": m.get("id"), "entity_id": m.get("entity_id"), "sender_entity_id": m.get("sender_entity_id"),
                        "message_type": m.get("message_type"), "audio_duration": m.get("audio_duration"),
                        "origin_message_id": m.get("origin_message_id"), "content": (m.get("content") or "")[:160],
                        "created_at": m.get("created_at"), "updated_at": m.get("updated_at"),
                    } for m in msgs or []]
                except Exception as ex:
                    rows_out[label + "_error"] = str(ex)
        rec["pov_rows"] = rows_out
        # audio endpoints for the latest candidate rows
        audio_probe = {}
        for label in ("user", "character"):
            for m in rows_out.get(label, []):
                if m.get("audio_duration") is not None and m.get("sender_entity_id") == eid:
                    try:
                        req = urllib.request.Request(base + f"/api/messages/{m['id']}/audio", headers={"X-Admin-API-Key": "admin"})
                        with urllib.request.urlopen(req, timeout=15) as r:
                            b = r.read()
                            audio_probe[label] = {"id": m["id"], "status": r.status, "bytes": len(b),
                                                  "content_type": r.headers.get("Content-Type")}
                    except Exception as ex:
                        audio_probe[label] = {"id": m["id"], "error": str(ex)}
                    break
        rec["audio_probe"] = audio_probe
        (work / f"{args.tag}-capture.json").write_text(json.dumps(rec, indent=1, ensure_ascii=False), encoding="utf-8")
        print("WROTE", work / f"{args.tag}-capture.json", flush=True)
    finally:
        try:
            if proc.poll() is None:
                proc.kill()
        except Exception:
            pass


if __name__ == "__main__":
    main()
