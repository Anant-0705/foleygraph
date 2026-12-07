import os
import subprocess
import urllib.request
import json

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SHOTS_DIR = os.path.join(ROOT, "brag-output", "shots")
OUT_DIR = os.path.join(ROOT, "brag-output")
os.makedirs(OUT_DIR, exist_ok=True)

# Load ELEVENLABS_API_KEY from D:\hacks\.env
env_path = r"D:\hacks\.env"
api_key = ""
with open(env_path, "r", encoding="utf-8") as f:
    for line in f:
        if line.strip().startswith("ELEVENLABS_API_KEY="):
            api_key = line.strip().split("=", 1)[1].strip().strip('"').strip("'")
            break
assert api_key, "ELEVENLABS_API_KEY not found in D:\\hacks\\.env"

SCENES = [
    (
        "shot_1_overview.png",
        "Meet FoleyGraph by Team BurgerOS. Most web apps and games ship heavy audio files that bloat bundles and stay completely static. FoleyGraph compiles any reference sound and plain-English scene prompt into an editable, zero-dependency TypeScript Web Audio synthesizer.",
    ),
    (
        "shot_2_gemini_compiled.png",
        "Pick an acoustic preset or upload a clip, probe frequencies live with the hairline oscilloscope crosshair, and click Compile with Gemini. Gemini 3.5 Flash-Lite reads the 24-band spectral telemetry and builds a custom multi-node Web Audio graph, verified immediately against the original sound.",
    ),
    (
        "shot_3_xy_node_edit.png",
        "Every single control is live. Click any node in the interactive SVG patchbay or sweep the tactile XY filter pad to adjust cutoff frequency and resonance in real time. The browser re-renders the audio offline, updates the match score, and rewrites the standalone TypeScript code instantly.",
    ),
    (
        "shot_4_failure_lab.png",
        "To guarantee production reliability, FoleyGraph includes a live Failure-Case Lab. Even if an AI hallucinates a 94,000 hertz frequency or hits an HTTP 429 rate limit, our deterministic DSP sanitizer and local fallback compiler catch every hazard and keep audio clean. Zero external assets, 100 percent working in the browser.",
    ),
]

VOICE_ID = "IKne3meq5aSn9XLyUdCD"  # Charlie
segment_files = []

for idx, (img_name, narration) in enumerate(SCENES, start=1):
    img_path = os.path.join(SHOTS_DIR, img_name)
    assert os.path.exists(img_path), f"Missing screenshot: {img_path}"
    mp3_path = os.path.join(OUT_DIR, f"narration_{idx}.mp3")
    seg_path = os.path.join(OUT_DIR, f"segment_{idx}.mp4")

    if not os.path.exists(mp3_path):
        req = urllib.request.Request(
            f"https://api.elevenlabs.io/v1/text-to-speech/{VOICE_ID}",
            data=json.dumps({
                "text": narration,
                "model_id": "eleven_turbo_v2_5",
                "voice_settings": {"stability": 0.55, "similarity_boost": 0.78},
            }).encode("utf-8"),
            headers={
                "xi-api-key": api_key,
                "Content-Type": "application/json",
                "Accept": "audio/mpeg",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=45) as resp:
            with open(mp3_path, "wb") as out_f:
                out_f.write(resp.read())

    # Get audio duration via ffprobe
    dur_out = subprocess.check_output(
        [
            "ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1", mp3_path,
        ],
        text=True,
    ).strip()
    dur = float(dur_out) + 0.45

    # Render crisp 1080p H.264 segment with gentle zoom-in
    subprocess.check_call([
        "ffmpeg", "-y", "-loop", "1", "-i", img_path, "-i", mp3_path,
        "-vf", "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=#F7F6F2,format=yuv420p",
        "-c:v", "libx264", "-tune", "stillimage", "-r", "30",
        "-c:a", "aac", "-b:a", "192k", "-t", f"{dur:.2f}",
        "-movflags", "+faststart", seg_path,
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    segment_files.append(seg_path)
    print(f"Rendered segment {idx}: {dur:.2f}s")

concat_list = os.path.join(OUT_DIR, "concat.txt")
with open(concat_list, "w", encoding="utf-8") as f:
    for seg in segment_files:
        f.write(f"file '{seg.replace(chr(92), '/')}'\n")

final_mp4 = os.path.join(OUT_DIR, "foleygraph-demo.mp4")
subprocess.check_call([
    "ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", concat_list,
    "-c", "copy", "-movflags", "+faststart", final_mp4,
], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

print(f"DONE: {final_mp4} ({os.path.getsize(final_mp4) // 1024} KB)")
