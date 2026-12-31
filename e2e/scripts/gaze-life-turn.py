#!/usr/bin/env python3
"""Record one real chat turn on the emulator for 7-4e-f (real wait -> thinking
-> reply with speech -> playback/speaking window).

The app has no autoplay: after the reply bubble appears with its audio control
(chat-audio-<messageId>), the harness taps that play control. All wall-clock
marks (send, reply/play tap, expected speech end) are logged relative to the
screenrecord launch so the analyzer can align the recording.
"""
from __future__ import annotations
import argparse, json, os, re, subprocess, time, xml.etree.ElementTree as ET
from pathlib import Path

ADB_DEFAULT = r"C:\Users\sge20\AppData\Local\Android\Sdk\platform-tools\adb.exe"


def adb_run(adb, *args, timeout=60):
    p = subprocess.run([adb, *args], capture_output=True, timeout=timeout)
    return p.returncode, p.stdout.decode("utf-8", "replace"), p.stderr.decode("utf-8", "replace")


MAESTRO_DEFAULT = r"C:\Users\sge20\AppData\Local\Temp\opencode\promo-run-20261228\tools\maestro-extract\maestro\bin\maestro.bat"


def maestro_hierarchy(adb, work: Path, tag: str, maestro: str):
    """Fetch the view hierarchy through Maestro's driver. Unlike stock
    `uiautomator dump`, Maestro's hierarchy comes back while the WebView stage
    is animating continuously."""
    env = os.environ.copy()
    jh = r"C:\Program Files\OpenJDK\jdk-17.0.2"
    if os.path.isdir(jh):
        env["JAVA_HOME"] = jh
        env["PATH"] = jh + r"\bin;" + env.get("PATH", "")
        # put the platform-tools adb first too
        env["PATH"] = r"C:\Users\sge20\AppData\Local\Android\Sdk\platform-tools;" + env["PATH"]
    env["MAESTRO_CLI_NO_ANALYTICS"] = "1"
    env["MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED"] = "true"
    p = subprocess.run([maestro, "hierarchy", "--no-ansi"], capture_output=True, timeout=60, env=env)
    txt = p.stdout.decode("utf-8", "replace")
    (work / f"hier-{tag}.json").write_text(txt, encoding="utf-8")
    if p.returncode != 0 or not txt.strip().startswith("{"):
        raise RuntimeError("maestro hierarchy failed: " + p.stderr.decode("utf-8", "replace")[:400] + " " + txt[:200])
    return txt


def parse_hierarchy(txt):
    nodes = []

    def walk(n):
        a = n.get("attributes", {})
        rid = a.get("resource-id", "")
        desc = a.get("accessibilityText", "") or a.get("text", "")
        hint = a.get("hintText", "")
        cls = a.get("class", "")
        b = a.get("bounds", "")
        m = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", b)
        if m:
            x1, y1, x2, y2 = map(int, m.groups())
            nodes.append({
                "id": rid, "desc": a.get("accessibilityText", ""), "text": a.get("text", ""),
                "hint": hint, "class": cls, "bounds": [x1, y1, x2, y2],
                "cx": (x1 + x2) // 2, "cy": (y1 + y2) // 2,
            })
        for c in n.get("children", []) or []:
            walk(c)

    try:
        root = json.loads(txt)
    except Exception:
        return nodes
    walk(root)
    return nodes


def find(nodes, pred):
    for n in nodes:
        if pred(n):
            return n
    return None


def summarize_ids(nodes, work, tag):
    interesting = [n for n in nodes if ("chat" in n["id"].lower() or "chat" in n["desc"].lower()
                                         or "audio" in n["id"].lower() or "play" in n["desc"].lower()
                                         or "send" in n["id"].lower() or n["id"].startswith("chat-"))]
    (work / f"ui-{tag}-interesting.json").write_text(json.dumps(interesting, indent=1), encoding="utf-8")
    return interesting


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--adb", default=os.environ.get("ADB") or ADB_DEFAULT)
    ap.add_argument("--maestro", default=os.environ.get("MAESTRO") or MAESTRO_DEFAULT)
    ap.add_argument("--work-dir", required=True)
    ap.add_argument("--text", default="Hello again")
    ap.add_argument("--audio-duration-s", type=float, required=True,
                    help="expected TTS WAV duration in seconds")
    ap.add_argument("--limit", type=float, default=50.0)
    ap.add_argument("--play-timeout", type=float, default=30.0)
    args = ap.parse_args()
    adb = args.adb
    work = Path(args.work_dir)
    work.mkdir(parents=True, exist_ok=True)

    # initial hierarchy to locate the chat input
    txt0 = maestro_hierarchy(adb, work, "turn0", args.maestro)
    nodes0 = parse_hierarchy(txt0)
    summarize_ids(nodes0, work, "turn0")
    inp = find(nodes0, lambda n: n["id"] == "chat-input-text") or find(nodes0, lambda n: "type a message" in (n["hint"] + n["desc"] + n["text"]).lower())
    if not inp:
        raise RuntimeError("chat input not found in Maestro hierarchy (see hier-turn0.json)")
    print("input node", inp, flush=True)

    # clear logcat so the turn's playback/thinking log lines can be captured
    adb_run(adb, "logcat", "-c", timeout=30)
    # start recording
    remote = "/sdcard/gaze-life-turn.mp4"
    adb_run(adb, "shell", "rm", "-f", remote, timeout=30)
    proc = subprocess.Popen(
        [adb, "shell", "screenrecord", "--size", "720x1600", "--bit-rate", "16000000",
         "--time-limit", str(int(round(args.limit))), remote],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    t_launch = time.monotonic()
    t_launch_epoch = time.time()
    events = []

    def mark(kind, **kw):
        events.append({"kind": kind, "t_rel_launch": round(time.monotonic() - t_launch, 4),
                       "wall_epoch": round(time.time(), 4), **kw})
        print(kind, events[-1], flush=True)

    def sleep_until(t_rel):
        d = (t_launch + t_rel) - time.monotonic()
        if d > 0:
            time.sleep(d)

    try:
        sleep_until(1.0)
        adb_run(adb, "shell", "input", "tap", str(inp["cx"]), str(inp["cy"]))
        mark("tap_input")
        time.sleep(0.8)
        text_arg = args.text.replace(" ", "%s")
        adb_run(adb, "shell", "input", "text", text_arg)
        mark("typed", text=args.text)
        time.sleep(0.4)
        # hierarchy lookup for the send button (takes a few seconds; the
        # recording keeps running and the timeline marks the actual tap)
        txt1 = maestro_hierarchy(adb, work, "turn1", args.maestro)
        nodes1 = parse_hierarchy(txt1)
        summarize_ids(nodes1, work, "turn1")
        send = find(nodes1, lambda n: n["id"] == "chat-input-send-btn")
        if not send:
            raise RuntimeError("send button not found after typing (see hier-turn1.json)")
        print("send node", send, flush=True)
        adb_run(adb, "shell", "input", "tap", str(send["cx"]), str(send["cy"]))
        t_send_rel = round(time.monotonic() - t_launch, 4)
        mark("tap_send")

        # poll Maestro's hierarchy for the reply's audio play control
        # (chat-audio-<id>, not chat-audio-seek-<id>)
        deadline = time.monotonic() + args.play_timeout
        play_node = None
        tag = 2
        # short head start before the first hierarchy call (mock reply delay ~4.5 s)
        time.sleep(4.0)
        while time.monotonic() < deadline:
            txt = maestro_hierarchy(adb, work, f"turn{tag}", args.maestro)
            nodes = parse_hierarchy(txt)
            summarize_ids(nodes, work, f"turn{tag}")
            tag += 1
            def is_play(n):
                rid = n["id"]
                return rid.startswith("chat-audio-") and "seek" not in rid
            matches = [n for n in nodes if is_play(n)]
            if matches:
                matches.sort(key=lambda n: n["cy"], reverse=True)
                play_node = matches[0]
                break
            time.sleep(0.2)
        if not play_node:
            raise RuntimeError("reply audio play control not found in time")
        mark("reply_audio_visible", bounds=play_node["bounds"], node_id=play_node["id"])
        adb_run(adb, "shell", "input", "tap", str(play_node["cx"]), str(play_node["cy"]))
        t_play_rel = round(time.monotonic() - t_launch, 4)
        mark("tap_play", node_id=play_node["id"], bounds=play_node["bounds"])
        t_song_end_rel = t_play_rel + args.audio_duration_s
        mark("expected_speech_end", t_expected_end_rel=round(t_song_end_rel, 3))

        # let the turn finish and leave ~3 s of post-speech baseline
        sleep_until(min(args.limit - 0.5, t_song_end_rel + 3.0))
        rem = t_launch + args.limit + 3 - time.monotonic()
        if rem > 0:
            time.sleep(rem)
    finally:
        try:
            proc.wait(timeout=args.limit + 15)
        except Exception:
            if proc.poll() is None:
                proc.kill()
        out, err = proc.communicate(timeout=30)
        wall = round(time.monotonic() - t_launch, 3)
        local = work / "real-turn.mp4"
        rc, out2, err2 = adb_run(adb, "pull", remote, str(local), timeout=180)
        if rc != 0 or not local.is_file():
            raise RuntimeError("pull failed: " + err2[:400])
        try:
            rc_l, log_text, err_l = adb_run(adb, "logcat", "-d", "-v", "threadtime", timeout=60)
            (work / "turn-logcat.txt").write_text(log_text, encoding="utf-8", errors="replace")
        except Exception as e:
            (work / "turn-logcat-error.txt").write_text(str(e), encoding="utf-8")

    rec = {
        "video": str(local), "remote": remote, "limit_s": args.limit,
        "size": "720x1600", "bit_rate": 16000000, "wall_s": wall,
        "record_rc": proc.returncode, "size_bytes": local.stat().st_size,
        "screenrecord_stderr": err.decode("utf-8", "replace")[:400],
        "text": args.text, "audio_duration_s": args.audio_duration_s,
        "t_launch_epoch": round(t_launch_epoch, 3),
        "t_send_rel_s": t_send_rel, "t_play_rel_s": t_play_rel,
        "t_expected_speech_end_rel_s": round(t_song_end_rel, 3),
        "events": events,
    }
    (work / "turn-capture.json").write_text(json.dumps(rec, indent=1), encoding="utf-8")
    print("wrote", work / "turn-capture.json")


if __name__ == "__main__":
    main()
