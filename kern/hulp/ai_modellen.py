#!/usr/bin/env python3
"""De gedeelde lijst met AI-modellen (kern/ai-modellen.json) en de controle op nieuwere modellen (keuze van Rene, 24-12-2026:
één lijst in de kern voor alle apps).

  python3 kern/hulp/ai_modellen.py lijst       (klopt de lijst? zonder netwerk)
  python3 kern/hulp/ai_modellen.py nieuwer     (is er iets nieuwers op Hugging Face? afsluitcode 10 = ja, 1 = niet te controleren)

Per model: sleutel, versie (naam voor mensen), soort (taal of zoek), en het vaste bestand: repo, commit, bestand, grootte en
sha256. `vervangt` = de sleutel van het model waarvan dit de opvolger is. Naam, uitleg, eigen id en geheugen horen bij de app.
Een bestaand model verandert nooit: een ander bestand is een nieuw model met een eigen sleutel. Weghalen mag pas als geen
app het meer gebruikt. Alleen standaardbibliotheek.
"""
import json
import re
import sys
import urllib.request
from pathlib import Path

LIJST = Path(__file__).resolve().parents[1] / "ai-modellen.json"
HF = "https://huggingface.co/api/models"
VELDEN = {"sleutel": r"[a-z0-9][a-z0-9.-]*", "versie": r"\S.*", "soort": r"taal|zoek", "repo": r"[\w.-]+/[\w.-]+",
          "commit": r"[0-9a-f]{40}", "bestand": r"[\w.-]+\.gguf", "sha256": r"[0-9a-f]{64}"}


def fouten(lijst):
    """Wat er niet klopt aan de lijst (leeg = goed)."""
    uit, eerder = [], {}
    for m in lijst:
        naam = str(m.get("sleutel"))
        uit += [f"{naam}: {v} klopt niet" for v, p in VELDEN.items() if not re.fullmatch(p, str(m.get(v, "")))]
        if type(m.get("grootte")) is not int or m["grootte"] <= 0:
            uit.append(f"{naam}: grootte klopt niet")
        uit += [f"{naam}: onbekend veld {v}" for v in sorted(set(m) - set(VELDEN) - {"grootte", "vervangt"})]
        if naam in eerder or m.get("sha256") in [x.get("sha256") for x in eerder.values()]:
            uit.append(f"{naam}: staat er twee keer in")
        if "vervangt" in m:  # alleen een model dat er eerder in staat: zo kan er geen kringetje ontstaan
            oud = eerder.get(m["vervangt"])
            if not oud or oud.get("soort") != m.get("soort"):
                uit.append(f"{naam}: vervangt geen eerder model van dezelfde soort")
            elif any(x.get("vervangt") == m["vervangt"] for x in eerder.values()):
                uit.append(f"{naam}: {m['vervangt']} heeft al een opvolger")
        eerder[naam] = m
    return uit


def laad(pad=LIJST):
    lijst = json.loads(Path(pad).read_text(encoding="utf-8"))
    fout = fouten(lijst) if lijst else ["de lijst is leeg"]
    if fout:
        raise ValueError(f"{Path(pad).name}: " + "; ".join(fout))
    return lijst


def http_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": "kern-ai-modellen", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.load(r)


def model_soort(naam):
    """Grootte en soort uit een naam: ('4b', False) of ('0.6b', True) voor een zoekmodel (embedding)."""
    m = re.search(r"(\d+(?:\.\d+)?)[bB](?![a-zA-Z])", naam)
    return (m.group(1) + "b" if m else ""), ("embed" in naam.lower())


def familie(naam):
    """'Qwen3-4B-GGUF' → (3.0, 'qwen'); 'Qwen3.5-4B' → (3.5, 'qwen'). Hoger = nieuwer."""
    m = re.match(r"([A-Za-z]+)[-_]?(\d+(?:\.\d+)?)", naam.split("/")[-1].replace("Qwen_", ""))
    return (float(m.group(2)), m.group(1).lower()) if m else (0.0, "")


def nieuwere(lijst, haal=http_json):
    """Per model (sleutel, repo, commit, nieuwer model of None, opmerking): nieuwere GGUF-modellen van dezelfde maker in
    ongeveer dezelfde grootte (en soort) op Hugging Face."""
    uit = []
    vervangen = {m["vervangt"] for m in lijst if "vervangt" in m}
    for x in lijst:
        sleutel, repo, commit, bestand = x["sleutel"], x["repo"], x["commit"], x["bestand"]
        if sleutel in vervangen:
            uit.append((sleutel, repo, commit, None, "al opgevolgd door een nieuwer model in de lijst; blijft voor wie het nog gebruikt"))
            continue
        grootte, embed = model_soort(bestand)
        nu_versie, merk = familie(bestand)
        maker = "Qwen" if merk == "qwen" else repo.split("/")[0]
        try:
            gevonden = haal(f"{HF}?author={maker}&search=GGUF&sort=createdAt&direction=-1&limit=100")
            if merk:  # ook de bekende omzetters naar GGUF (de maker zelf doet dat niet altijd)
                for omzetter in ("bartowski", "unsloth"):
                    gevonden += haal(f"{HF}?author={omzetter}&search={merk}&sort=createdAt&direction=-1&limit=100")
            info = haal(f"{HF}/{repo}")
        except Exception as e:
            uit.append((sleutel, repo, commit, None, f"Hugging Face niet bereikbaar ({e}); controleer met de hand"))
            continue
        beter = []
        for g in gevonden:
            naam = g.get("id", "")
            gr, em = model_soort(naam)
            v, f = familie(naam)
            # Ongeveer even groot (bijv. 1.7B → 2B), dezelfde soort en maker, en een hogere versie
            past = gr and grootte and 0.66 <= float(gr[:-1]) / float(grootte[:-1]) <= 1.5
            if past and em == embed and f == merk and v > nu_versie and "gguf" in naam.lower() and naam not in beter:
                beter.append(naam)
        beter = [b for b in beter if "-mtp" not in b.lower()] + [b for b in beter if "-mtp" in b.lower()]  # MTP = extra koppen
        opm = ""
        if beter:
            vast = vastzetten(beter[0], bestand, haal)
            opm = ("nieuwer: " + ", ".join(beter[:4]) + f'. Overnemen = een nieuw model met een eigen sleutel in kern/ai-modellen.json met '
                   f'"vervangt": "{sleutel}", vaste commit en SHA-256 (nooit het bestand van "{sleutel}" zelf wijzigen), en daarna in elke app'
                   + ("; een ander zoekmodel vraagt ook een nieuwe zoekindex in de app" if embed else "")
                   + ". Eerst zelf proberen (Nederlands, snelheid op een telefoon met 6-8 GB)"
                   + (". Vastzetten: " + vast if vast else ""))
        elif info.get("sha") and info["sha"] != commit:
            opm = f"{repo} is bijgewerkt sinds de vaste versie (meestal alleen tekst); de apps blijven de vaste versie gebruiken"
        uit.append((sleutel, repo, commit, beter[0] if beter else None, opm))
    return uit


def vastzetten(repo, huidig_bestand, haal=http_json):
    """Gegevens om een kandidaat vast te zetten: commit, bestand (zelfde kwantisatie), grootte en SHA-256 (LFS)."""
    try:
        m = re.search(r"-([A-Z0-9]+(?:_[A-Z0-9]+)*)\.gguf$", huidig_bestand)
        quant = m.group(1) if m else ""
        sha = haal(f"{HF}/{repo}")["sha"]
        for f in haal(f"{HF}/{repo}/tree/{sha}"):
            pad = f.get("path", "")
            if "/" not in pad and pad.endswith(f"-{quant}.gguf") and f.get("lfs"):
                return f'`{repo}` commit `{sha}` bestand `{pad}` grootte {f["lfs"]["size"]} sha256 `{f["lfs"]["oid"]}`'
        return f"(geen {quant}-bestand in {repo})"
    except Exception as e:
        return f"(gegevens niet op te halen: {e})"


def main(wat):
    if wat not in ("lijst", "nieuwer"):
        print(__doc__)
        return 2
    try:
        lijst = laad()
    except Exception as e:
        print(f"✗ {e}")
        return 1
    if wat == "lijst":
        for m in lijst:
            print(f"✓ {m['sleutel']}: {m['repo']}@{m['commit'][:12]} {m['bestand']}")
        return 0
    rijen = nieuwere(lijst)
    for sleutel, _, _, beter, opm in rijen:
        print(f"{'→' if beter else '·'} {sleutel}: {opm or 'bij'}")
    if any(r[3] for r in rijen):
        return 10
    return 1 if any("niet bereikbaar" in r[4] for r in rijen) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) == 2 else ""))
