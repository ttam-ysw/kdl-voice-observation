from pathlib import Path
import json, math, struct, wave, hashlib
root = Path(__file__).resolve().parent
source = (root.parent / "interview-simple-flow-20261026" / "design.js").read_text(encoding="utf-8")
icons = source[source.index("var icons = {"):source.index("  function ic(")]
(root / "icons.js").write_text("// Reused design glyphs; no application code.\n" + icons, encoding="utf-8")
rate = 16000
seconds = 24
frames = bytearray()
for i in range(rate * seconds):
    t = i / rate
    cycle = t % 1.6
    envelope = max(0, min(1, cycle / .08, (1.1 - cycle) / .18)) * .075
    frequency = [262, 330, 392, 294, 349, 440][int(t / 1.6) % 6]
    sample = envelope * (math.sin(2 * math.pi * frequency * t) + .2 * math.sin(2 * math.pi * frequency * 2 * t))
    frames.extend(struct.pack("<h", int(sample * 32767)))
with wave.open(str(root / "sample.wav"), "wb") as out:
    out.setnchannels(1); out.setsampwidth(2); out.setframerate(rate); out.writeframes(frames)
(root / "fixture-notes.json").write_text(json.dumps({
    "kind":"FICTIONAL_OFFLINE_DEMO_AUDIO", "source":"Locally generated soft tones, not speech or a real recording",
    "sampleRate":rate,"durationSeconds":seconds,"channels":1,
    "sha256":hashlib.sha256((root / "sample.wav").read_bytes()).hexdigest(),
    "microphoneUsed":False,"cloudServiceUsed":False
}, indent=2), encoding="utf-8")
print("Prepared reused glyphs and a 24-second synthetic demo sound. No microphone or cloud service.")
