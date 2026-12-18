"""Hangr Ops demo tour: narration, recording and the finished video.

  python tourtools.py voice  <name>   # tour-<name>.src.json -> audio/<name>/sNN.mp3 + tour-<name>.json (with clip lengths)
  python tourtools.py record <name>   # plays /demo/?tour=<name>&video=1 headless at 1600x900, saves raw webm + marks
  python tourtools.py mux    <name>   # lays each clip at its step's start, writes ../video/hangr-ops-<out>.mp4 and a poster jpg

Voice: Microsoft Edge neural TTS, en-AU-WilliamMultilingualNeural (free, Australian male).
Run with the AIOS .venv python (edge-tts, playwright, imageio-ffmpeg). The demo must be served at BASE.
"""
import asyncio, json, os, re, subprocess, sys, tempfile, time
from pathlib import Path

DEMO = Path(__file__).resolve().parent.parent  # the repo's demo folder, on any machine
VIDEO_DIR = DEMO.parent / "video"
RAW = Path(os.environ.get("TOUR_RAW", Path(tempfile.gettempdir()) / "hangr-ops-tour"))
BASE = os.environ.get("TOUR_BASE", "http://localhost:8768/demo/")
VOICE = "en-AU-WilliamMultilingualNeural"
OUT = {"intro": "intro", "full": "walkthrough"}
W, H = 1600, 900

def ffmpeg():
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()

def duration(path):
    r = subprocess.run([ffmpeg(), "-i", str(path)], capture_output=True, text=True)
    m = re.search(r"Duration: (\d+):(\d+):([\d.]+)", r.stderr)
    return int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3])

async def voice(name):
    import edge_tts
    src = json.loads((DEMO / f"tour-{name}.src.json").read_text(encoding="utf-8"))
    out = DEMO / "audio" / name; out.mkdir(parents=True, exist_ok=True)
    for f in out.glob("s*.mp3"): f.unlink()
    for n, s in enumerate(src["steps"], 1):
        p = out / f"s{n:02d}.mp3"
        # the free service drops requests at random, so retry; the modifier-letter apostrophe reads contractions cleanly
        for attempt in range(8):
            try:
                await edge_tts.Communicate(s["say"].replace("'", "ʼ"), VOICE).save(str(p)); break
            except edge_tts.exceptions.NoAudioReceived:
                await asyncio.sleep(2 + attempt * 2)
        else:
            raise SystemExit(f"step {n}: no audio after 8 tries")
        s["secs"] = round(duration(p), 2)
        print(n, s["secs"], s["say"][:60])
    (DEMO / f"tour-{name}.json").write_text(json.dumps(src, indent=1, ensure_ascii=False), encoding="utf-8")
    print("total", round(sum(s["secs"] + 0.7 for s in src["steps"]), 1), "s")

def record(name):
    from playwright.sync_api import sync_playwright
    d = RAW / name; d.mkdir(parents=True, exist_ok=True)
    for f in d.glob("*.webm"): f.unlink()
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=1, record_video_dir=str(d), record_video_size={"width": W, "height": H})
        page = ctx.new_page()
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        t0 = time.time()
        page.goto(BASE + f"?tour={name}&video=1#/group")
        page.wait_for_function("window.__tourDone === true", timeout=20 * 60 * 1000, polling=500)
        page.wait_for_timeout(1500)
        marks = page.evaluate("window.__marks")
        ctx.close(); b.close()
    vids = sorted(d.glob("*.webm"))
    (d / "marks.json").write_text(json.dumps({"t0": t0, "marks": marks, "video": str(vids[-1]), "errors": errs}))
    print("recorded", vids[-1], "errors:", errs[:5])

def mux(name):
    d = RAW / name
    info = json.loads((d / "marks.json").read_text())
    steps = json.loads((DEMO / f"tour-{name}.json").read_text(encoding="utf-8"))["steps"]
    t0 = info["t0"]; marks = [m for m in info["marks"] if m["i"] >= 0]
    start = marks[0]["t"] / 1000 - t0 - 0.6   # trim the page load, keep a beat before the first line
    endt = [m for m in info["marks"] if m["i"] == -1][-1]["t"] / 1000 - t0 + 0.8
    clips, filt = [], []
    for k, m in enumerate(marks):
        n = m["i"] + 1
        clips += ["-i", str(DEMO / "audio" / name / f"s{n:02d}.mp3")]
        ms = int((m["t"] / 1000 - t0 - start) * 1000) + 250
        filt.append(f"[{k + 1}:a]adelay={ms}|{ms}[a{k}]")
    mix = "".join(f"[a{k}]" for k in range(len(marks))) + f"amix=inputs={len(marks)}:normalize=0,apad[aout]"
    VIDEO_DIR.mkdir(exist_ok=True)
    out = VIDEO_DIR / f"hangr-ops-{OUT[name]}.mp4"
    cmd = [ffmpeg(), "-y", "-ss", f"{start:.2f}", "-to", f"{endt:.2f}", "-i", info["video"], *clips,
           "-filter_complex", ";".join(filt) + ";" + mix, "-map", "0:v", "-map", "[aout]",
           "-c:v", "libx264", "-preset", "medium", "-tune", "stillimage", "-crf", "30", "-pix_fmt", "yuv420p", "-r", "25", "-movflags", "+faststart",
           "-c:a", "aac", "-b:a", "128k", "-shortest", str(out)]
    subprocess.run(cmd, check=True, capture_output=True)
    poster = VIDEO_DIR / f"hangr-ops-{OUT[name]}.jpg"
    subprocess.run([ffmpeg(), "-y", "-ss", "4", "-i", str(out), "-frames:v", "1", "-q:v", "3", "-vf", "scale=1280:-2", str(poster)], check=True, capture_output=True)
    print(out, round(out.stat().st_size / 1e6, 1), "MB", round(duration(out), 1), "s")

if __name__ == "__main__":
    cmd, name = sys.argv[1], sys.argv[2]
    if cmd == "voice": asyncio.run(voice(name))
    elif cmd == "record": record(name)
    elif cmd == "mux": mux(name)
