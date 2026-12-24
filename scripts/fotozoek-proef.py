"""Haalt voor de workflow Fotozoek-proef het zoekmodel op, en 1000 foto's uit COCO val2017 met wat erop staat."""
import concurrent.futures, hashlib, io, json, os, urllib.request, zipfile

NL = {"person": "mensen", "bicycle": "fiets", "car": "auto", "motorcycle": "motor", "airplane": "vliegtuig", "bus": "bus", "train": "trein", "truck": "vrachtwagen",
      "boat": "boot", "traffic light": "stoplicht", "bench": "bankje", "bird": "vogel", "cat": "kat", "dog": "hond", "horse": "paard", "sheep": "schapen", "cow": "koeien",
      "elephant": "olifant", "bear": "beer", "zebra": "zebra", "giraffe": "giraf", "umbrella": "paraplu", "skis": "skiën", "snowboard": "snowboard", "kite": "vlieger",
      "skateboard": "skateboard", "surfboard": "surfplank", "tennis racket": "tennis", "wine glass": "wijnglas", "banana": "banaan", "sandwich": "broodje", "orange": "sinaasappel",
      "broccoli": "broccoli", "pizza": "pizza", "donut": "donut", "cake": "taart", "couch": "bank", "bed": "bed", "toilet": "wc", "laptop": "laptop", "clock": "klok", "vase": "vaas",
      "teddy bear": "knuffelbeer"}

def haal(url):
    for keer in range(4):
        try:
            with urllib.request.urlopen(url, timeout=300) as r: return r.read()
        except Exception as e: fout = e
    raise fout

os.makedirs("proef/model", exist_ok=True); os.makedirs("proef/fotos", exist_ok=True)
m = json.load(open("src/photos/inhoud/model.json"))
for naam, b in m["bestanden"].items():
    inhoud = haal(f"https://huggingface.co/{m['repo']}/resolve/{m['commit']}/{b['pad']}")
    echt = hashlib.sha256(inhoud).hexdigest(); print(naam, len(inhoud), echt)
    assert len(inhoud) == b["grootte"] and echt == b["sha256"], naam
    open(f"proef/model/{naam}.{'model' if naam == 'woorden' else 'onnx'}", "wb").write(inhoud)
z = zipfile.ZipFile(io.BytesIO(haal("http://images.cocodataset.org/annotations/annotations_trainval2017.zip")))
c = json.load(z.open("annotations/instances_val2017.json"))
namen = {x["id"]: x["name"] for x in c["categories"]}; per = {}
for a in c["annotations"]: per.setdefault(a["image_id"], set()).add(namen[a["category_id"]])
fotos = sorted(c["images"], key=lambda i: i["id"])[:1000]
with concurrent.futures.ThreadPoolExecutor(16) as p:
    for f, inhoud in zip(fotos, p.map(lambda f: haal(f"http://images.cocodataset.org/val2017/{f['file_name']}"), fotos)):
        open(f"proef/fotos/{f['file_name']}", "wb").write(inhoud)
json.dump({"categorieen": NL, "items": [{"bestand": f["file_name"], "wat": sorted(per.get(f["id"], []))} for f in fotos]}, open("proef/antwoorden.json", "w"))
