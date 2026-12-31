#!/usr/bin/env python3
"""Versie toekennen uit de beschreven wijzigingen (wijzigingen/*.txt).

Meerdere agents en mensen werken tegelijk; daarom kiest niemand zelf een versienummer tijdens het werk. Elke wijziging
krijgt een eigen bestand in wijzigingen/ (scripts/wijziging.sh). Pas bij publiceren (scripts/publish.sh) of bij het
samenvoegen van een pull request (CI, job "versie") bepaalt dit script het volgende nummer, ten opzichte van wat er op
dat moment op main staat:

  python3 scripts/release.py apply [--base-version FILE] [--base-changelog FILE] [--message-file FILE]

  - leest alle wijzigingen/*.txt (regels voor de gebruiker; lege regels en regels met # tellen niet; een regel "!major"
    maakt er een hoofdversie van: 1.9 -> 2.0). Een regel "# plek #scherm" hoort bij de zin erboven en zegt op welk scherm
    die zin te vinden is. Oude bestanden zonder zo'n regel blijven gewoon werken;
  - laat regels weg die al bij een eerdere versie staan. Een voorstel dat bovenop een ander voorstel is gemaakt, brengt bij het
    samenvoegen de wijzigingsbestanden van dat andere opnieuw mee, ook als die al uitgebracht zijn. Is er daarna niets nieuws
    over, dan krijgt de versie één algemene regel, zodat de code wel gewoon uitkomt;
  - neemt ook regels mee uit een "oude stijl" ophoging (een bovenste item in changelog.json dat nog niet op main staat);
  - schrijft VERSION en changelog.json (het nieuwe item bovenaan de changelog van main) en verwijdert de wijzigingsbestanden;
  - schrijft het commitbericht ("Versie X.Y" + de regels) naar --message-file en print "X.Y CODE".
Exitcode 2 = geen beschreven wijziging gevonden.
"""
import argparse
import datetime
import glob
import json
import os
import re
import sys
import zoneinfo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read_version(text):
    name = re.search(r"^VERSION_NAME=(.+)$", text, re.M)
    code = re.search(r"^VERSION_CODE=(\d+)$", text, re.M)
    if not name or not code:
        sys.exit("VERSION mist VERSION_NAME of VERSION_CODE")
    return name.group(1).strip(), int(code.group(1))


ALGEMEEN = "Kleine verbeteringen en reparaties."
# Het scherm zoals de app het opent: #mail, #instellingen/profiel. Geen spaties, geen adres van buiten.
PLEK = re.compile(r"^#[A-Za-z0-9][A-Za-z0-9/_.-]{0,78}$")
PLEKREGEL = re.compile(r"^#\s*plek(?:\s+(\S+))?\s*$")


def fragments(published):
    """De bestanden, hun nieuwe regels met de plek erbij, of het een hoofdversie wordt, en de regels die al bij een eerdere versie staan."""
    files = sorted(f for f in glob.glob(os.path.join(ROOT, "wijzigingen", "*.txt")))
    lines, plekken, major, known = [], [], False, []
    for f in files:
        wants_major = seen_before = False
        laatste = None
        for raw in open(f, encoding="utf-8").read().splitlines():
            line = raw.strip()
            if not line:
                continue
            plek = PLEKREGEL.match(line)
            if plek:
                scherm = plek.group(1) or ""
                if laatste is None or not PLEK.match(scherm):
                    sys.exit(f"Ongeldige plek in {os.path.basename(f)}: {line}")
                if laatste in lines:
                    plekken[lines.index(laatste)] = scherm
                laatste = None
                continue
            if line.startswith("#"):
                continue
            if line == "!major":
                wants_major = True
                continue
            if line.startswith("- "):
                line = line[2:].strip()
            laatste = line
            if line in published:
                seen_before = True
                if line not in known:
                    known.append(line)
            elif line not in lines:
                lines.append(line)
                plekken.append(None)
        # Een bestand dat al eens uitgebracht is, maakt er niet nog een keer een hoofdversie van.
        major = major or (wants_major and not seen_before)
    return files, lines, plekken, major, known


def main():
    p = argparse.ArgumentParser()
    p.add_argument("cmd", choices=["apply", "check"])
    p.add_argument("--base-version", default=os.path.join(ROOT, "VERSION"))
    p.add_argument("--base-changelog", default=os.path.join(ROOT, "changelog.json"))
    p.add_argument("--message-file")
    a = p.parse_args()

    base_name, base_code = read_version(open(a.base_version, encoding="utf-8").read())
    base_log = json.load(open(a.base_changelog, encoding="utf-8"))
    base_versions = {e["version"] for e in base_log}

    published = {c for e in base_log for c in e.get("changes", [])}

    files, lines, plekken, major, known = fragments(published)
    # Oude stijl (scripts/bump.sh van vóór versie 1.20): een eigen item bovenaan changelog.json dat main nog niet kent.
    current_log = json.load(open(os.path.join(ROOT, "changelog.json"), encoding="utf-8"))
    for e in current_log:
        if e["version"] in base_versions:
            break
        oud = e.get("plek") if isinstance(e.get("plek"), list) else []
        for i, c in enumerate(e.get("changes", [])):
            if c not in lines and c not in published:
                lines.append(c)
                scherm = oud[i] if i < len(oud) else None
                plekken.append(scherm if isinstance(scherm, str) and PLEK.match(scherm) else None)

    if a.cmd == "check":
        print(f"{len(files)} wijzigingsbestand(en), {len(lines)} regel(s)")
        for c in known:
            print(f"Staat al bij een eerdere versie en telt niet mee: {c}")
        sys.exit(0 if lines else 2)
    if known and not lines:
        lines.append(ALGEMEEN)
        plekken.append(None)
    if not lines:
        print("Geen beschreven wijziging gevonden. Beschrijf wat je veranderde: scripts/wijziging.sh \"wat de gebruiker merkt\"", file=sys.stderr)
        sys.exit(2)

    maj, minor = (int(x) for x in base_name.split("."))
    name = f"{maj + 1}.0" if major else f"{maj}.{minor + 1}"
    code = base_code + 1

    version_text = open(a.base_version, encoding="utf-8").read()
    version_text = re.sub(r"^VERSION_NAME=.*$", f"VERSION_NAME={name}", version_text, flags=re.M)
    version_text = re.sub(r"^VERSION_CODE=.*$", f"VERSION_CODE={code}", version_text, flags=re.M)
    open(os.path.join(ROOT, "VERSION"), "w", encoding="utf-8").write(version_text)

    today = datetime.datetime.now(zoneinfo.ZoneInfo("Europe/Amsterdam")).date().isoformat()
    item = {"version": name, "date": today, "changes": lines}
    # Alleen als er een plek is. Oude versies blijven zonder dit veld, en de zinnen blijven gewone taal.
    if any(plekken):
        item["plek"] = plekken
    log = [item] + base_log
    with open(os.path.join(ROOT, "changelog.json"), "w", encoding="utf-8") as fh:
        json.dump(log, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    for f in files:
        os.remove(f)

    if a.message_file:
        with open(a.message_file, "w", encoding="utf-8") as fh:
            fh.write(f"Versie {name}\n\n" + "\n".join("- " + c for c in lines) + "\n")
    print(f"{name} {code}")


if __name__ == "__main__":
    main()
