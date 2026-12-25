"""Haalt voor de workflow Uitschrijf-proef de spraakmodellen op, en laat een computerstem Nederlandse zinnen voorlezen (piper)."""
import hashlib, json, os, subprocess, sys, urllib.request, wave

ZINNEN = ["Goedemorgen, u spreekt met de garage in Utrecht. Uw auto is klaar en u kunt hem vanmiddag ophalen.",
          "Dank u wel. Hoe laat gaan jullie dicht? Ik kan pas na vijf uur komen.",
          "Wij zijn open tot zes uur. De rekening is honderd vijftig euro, inclusief de nieuwe remblokken.",
          "Prima, dan kom ik rond half zes langs. Kan ik bij jullie ook pinnen?",
          "Natuurlijk. Vergeet uw kenteken niet door te geven aan de balie. Tot straks en een fijne dag."]

def haal(url, doel):
    for keer in range(4):
        try:
            with urllib.request.urlopen(url, timeout=600) as r, open(doel, "wb") as f:
                while stuk := r.read(1 << 20): f.write(stuk)
            return
        except Exception as e: fout = e
    raise fout

os.makedirs("proef", exist_ok=True)
for m in json.load(open("motor/uitschrijven.json")):
    if m["id"] not in sys.argv[1:]: continue
    doel = f"proef/{m['id']}.bin"; haal(f"https://huggingface.co/{m['repo']}/resolve/{m['commit']}/{m['bestand']}", doel)
    echt = hashlib.sha256(open(doel, "rb").read()).hexdigest(); print(m["id"], os.path.getsize(doel), echt)
    assert os.path.getsize(doel) == m["grootte"] and echt == m["sha256"], m["id"]
STEM = "https://huggingface.co/rhasspy/piper-voices/resolve/main/nl/nl_NL/mls/medium/nl_NL-mls-medium.onnx"
haal(STEM, "proef/stem.onnx"); haal(STEM + ".json", "proef/stem.onnx.json")
geluid = b""
for i, z in enumerate(ZINNEN):
    subprocess.run([sys.executable, "-m", "piper", "-m", "proef/stem.onnx", "-f", "proef/zin.wav", "--speaker", str(i % 2 * 5)], input=z.encode(), check=True)
    with wave.open("proef/zin.wav") as w: geluid += w.readframes(w.getnframes()) + bytes(w.getframerate())
    hz = w.getframerate()
with wave.open("proef/ruw.wav", "wb") as w: w.setnchannels(1); w.setsampwidth(2); w.setframerate(hz); w.writeframes(geluid)
subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", "proef/ruw.wav", "-ar", "16000", "-ac", "1", "proef/gesprek.wav"], check=True)
json.dump(ZINNEN, open("proef/zinnen.json", "w"))
