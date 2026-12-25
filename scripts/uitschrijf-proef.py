"""Haalt voor de workflow Uitschrijf-proef de spraakmodellen op, en laat een computerstem Nederlandse zinnen voorlezen (piper)."""
import hashlib, json, os, subprocess, sys, urllib.request, wave

ZINNEN = ["Goedemorgen, u spreekt met de garage in Utrecht. Uw auto is klaar en u kunt hem vanmiddag ophalen.",
          "Dank u wel. Hoe laat gaan jullie dicht? Ik kan pas na vijf uur komen.",
          "Wij zijn open tot zes uur. De rekening is honderd vijftig euro, inclusief de nieuwe remblokken.",
          "Prima, dan kom ik rond half zes langs. Kan ik bij jullie ook pinnen?",
          "Natuurlijk. Vergeet uw kenteken niet door te geven aan de balie. Tot straks en een fijne dag."]
# Zo kort als je ze tegen de assistent zegt; elk in een eigen bestand.
VRAGEN = ["Hoe laat is het?", "Wat staat er morgen op het programma?", "Wat is de code van de wifi in het vakantiehuis?", "Zet morgen om drie uur de tandarts in mijn agenda.",
          "Heeft de garage al gemaild over de rekening van mijn auto, en wat moet ik betalen?", "Noteer dat de sleutel bij de buren ligt."]

def haal(url, doel):
    for keer in range(4):
        try:
            with urllib.request.urlopen(url, timeout=600) as r, open(doel, "wb") as f:
                while stuk := r.read(1 << 20): f.write(stuk)
            return
        except Exception as e: fout = e
    raise fout

os.makedirs("proef", exist_ok=True)
for m in json.load(open("spraak/modellen.json")):
    if m["id"] not in sys.argv[1:]: continue
    doel = f"proef/{m['id']}.bin"; haal(f"https://huggingface.co/{m['repo']}/resolve/{m['commit']}/{m['bestand']}", doel)
    echt = hashlib.sha256(open(doel, "rb").read()).hexdigest(); print(m["id"], os.path.getsize(doel), echt)
    assert os.path.getsize(doel) == m["grootte"] and echt == m["sha256"], m["id"]
STEMMEN = ["pim", "ronnie"]  # twee mensen, om en om
for stem in STEMMEN:
    url = f"https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/nl/nl_NL/{stem}/medium/nl_NL-{stem}-medium.onnx"
    haal(url, f"proef/{stem}.onnx"); haal(url + ".json", f"proef/{stem}.onnx.json")
def zeg(i, z): subprocess.run([sys.executable, "-m", "piper", "-m", f"proef/{STEMMEN[i % 2]}.onnx", "-f", "proef/zin.wav"], input=z.encode(), check=True)
def naar16k(van, naar): subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", van, "-ar", "16000", "-ac", "1", naar], check=True)
geluid = b""
for i, z in enumerate(ZINNEN):
    zeg(i, z)
    with wave.open("proef/zin.wav") as w: geluid += w.readframes(w.getnframes()) + bytes(w.getframerate())
    hz = w.getframerate()
with wave.open("proef/ruw.wav", "wb") as w: w.setnchannels(1); w.setsampwidth(2); w.setframerate(hz); w.writeframes(geluid)
naar16k("proef/ruw.wav", "proef/gesprek.wav")
for i, z in enumerate(VRAGEN): zeg(i, z); naar16k("proef/zin.wav", f"proef/vraag{i}.wav")
json.dump(VRAGEN, open("proef/vragen.json", "w"))
json.dump(ZINNEN, open("proef/zinnen.json", "w"))
