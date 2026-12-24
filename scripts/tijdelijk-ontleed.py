import json,base64,glob,re,sys,os
import numpy as np
W=json.load(open("scripts/tijdelijk-woorden.json")); NL=W["NL"]; N=W["neutr"]
dec=lambda s:np.frombuffer(base64.b64decode(s),dtype=np.float32)
nrm=lambda x:x/np.linalg.norm(x,axis=-1,keepdims=True)
CAP={"beach":r"beach|shore","snow":r"snow","kitchen":r"kitchen","street":r"street|road","bathroom":r"bathroom|toilet","birthday":r"birthday","sunset":r"sunset|dusk","ocean":r"ocean|sea\b|surf|wave","mountain":r"mountain","tree":r"tree","flowers":r"flower","baby":r"baby|infant|toddler","wedding":r"wedding|bride","river":r"river","bridge":r"bridge","church":r"church|steeple|cathedral","fruit":r"fruit|banana|apple|orange","children":r"child|kid|boy|girl","rain":r"rain","night":r"night","grass":r"grass","desk":r"desk","forest":r"forest|wood(s|ed)","lake":r"lake","boy":r"boy","fire":r"fire\b|fireplace","airport":r"airport|runway|tarmac"}
for d in sorted(glob.glob("in/*")):
  m=os.path.basename(d)[4:]; F=json.load(open(d+"/fotos.json")); V={}
  for f in glob.glob(d+f"/{m}-beeld-*.json"):
    for b,v in json.load(open(f)): V[b]=dec(v)
  F=[x for x in F if x["bestand"] in V]; X=nrm(np.stack([V[x["bestand"]] for x in F]))
  T={k:{z:nrm(dec(v)) for z,v in json.load(open(d+f"/{m}-{k}.json")).items()} for k in("tekst","vol","q4f16","fp16","q4","bnb4","int8","quantized") if os.path.exists(d+f"/{m}-{k}.json")}
  waar={}
  for e in NL:
    w=np.array([(x["opp"].get(e,0)>0.005) or bool(re.search(CAP.get(e,r"\b"+re.escape(e)+r"s?\b")," ".join(x["zinnen"]))) for x in F])
    if w.sum()>=8: waar[e]=w
  print("=====",m,len(F),"fotos",len(waar),"woorden")
  # zekere missers: de categorie staat er niet op en geen bijschrift noemt het
  for soort in T:
    t=T[soort]; neu=nrm(np.stack([t[n] for n in N])); basis=(X@neu.T).mean(1)
    def q(e,w):
      n=NL[e]
      en=t.get("a photo of "+e,t[e]); 
      return {"nl":t[n],"een foto van":t["een foto van "+n],"en":t[e],"en-foto":en,"nl+foto":nrm(t[n]+t["een foto van "+n]),"nl+en":nrm(t[n]+en)}[w]
    for w in("nl","nl+foto","en","nl+en"):
      S={e:X@q(e,w) for e in waar}
      p5={e:waar[e][np.argsort(-S[e])[:5]].mean() for e in waar}
      ap=[]
      for e in waar:
        o=waar[e][np.argsort(-S[e])]; ap.append((np.cumsum(o)/np.arange(1,len(o)+1))[o].mean())
      r=[]
      # drempelregels: vast, z binnen de verzameling, verschil met neutraal
      for naam,G,grens in(("vast",lambda s:s,np.arange(.04,.16,.005)),("z",lambda s:(s-s.mean())/s.std(),np.arange(2,5.1,.25)),("neutraal-z",lambda s:((s-basis)-(s-basis).mean())/(s-basis).std(),np.arange(2,5.1,.25)),("neutraal",lambda s:s-basis,np.arange(0,.12,.005))):
        best=max(((lambda P,R:(2*P*R/(P+R+1e-9),g,P,R))(np.mean([waar[e][G(S[e])>=g].mean() for e in waar if (G(S[e])>=g).any()] or [0]),np.mean([(G(S[e])>=g)[waar[e]].mean() for e in waar])) for g in grens))
        r.append(f"{naam}>={best[1]:.3f} P{best[2]:.2f} R{best[3]:.2f}")
      print(f"{soort:5} {w:13} P@5 {np.mean(list(p5.values())):.3f} mAP {np.mean(ap):.3f} |"," | ".join(r))
      if w in("nl","nl+en"): print("     zwak:",", ".join(f"{NL[e]} {v:.1f}" for e,v in p5.items() if v<.6))
