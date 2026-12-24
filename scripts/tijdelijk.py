import json,io,zipfile,urllib.request,concurrent.futures,os,re
def haal(u):
    for k in range(4):
        try:
            with urllib.request.urlopen(u,timeout=300) as r: return r.read()
        except Exception as e: f=e
    raise f
os.makedirs("proef/fotos",exist_ok=True)
z=zipfile.ZipFile(io.BytesIO(haal("http://images.cocodataset.org/annotations/annotations_trainval2017.zip")))
c=json.load(z.open("annotations/instances_val2017.json")); cap=json.load(z.open("annotations/captions_val2017.json"))
namen={x["id"]:x["name"] for x in c["categories"]}; per={}; opp={}
size={i["id"]:i["width"]*i["height"] for i in c["images"]}
for a in c["annotations"]:
    per.setdefault(a["image_id"],set()).add(namen[a["category_id"]]); d=opp.setdefault(a["image_id"],{}); n=namen[a["category_id"]]; d[n]=round(d.get(n,0)+a["area"]/size[a["image_id"]],4)
ct={}
for a in cap["annotations"]: ct.setdefault(a["image_id"],[]).append(a["caption"].lower())
f=sorted(c["images"],key=lambda i:i["id"])[:2400]
with concurrent.futures.ThreadPoolExecutor(24) as p:
    for x,b in zip(f,p.map(lambda x:haal("http://images.cocodataset.org/val2017/"+x["file_name"]),f)): open("proef/fotos/"+x["file_name"],"wb").write(b)
json.dump([{"bestand":x["file_name"],"opp":opp.get(x["id"],{}),"zinnen":ct.get(x["id"],[])} for x in f],open("proef/fotos.json","w"))
