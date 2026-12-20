#!/usr/bin/env python3
"""Kopie van de kern in een andere app (keuze van Rene, 20-12-2026: "kopie met controle").

  python3 kern/hulp/kopie.py maak <doelmap-van-de-app>   (vanuit Tools: zet kern/ in de app, met KOPIE.json)
  python3 kern/hulp/kopie.py controleer [kernmap]          (in de app: is de kopie precies wat Tools gaf?)
  python3 kern/hulp/kopie.py controleer [kernmap] --bron <kern van Tools>   (en gelijk aan die versie van Tools?)

Zonder --bron ziet controleer alleen wat na het kopiëren veranderde (wie ook KOPIE.json aanpast, valt dan niet op);
met --bron (de kern van Tools bij die commit) is het zeker.

KOPIE.json noemt de versie, de commit van Tools en per bestand de SHA-256. Wijzig de kopie nooit in de app zelf:
verander de kern in Tools en maak een nieuwe kopie (zo blijft er één kern).
"""
import hashlib, json, os, shutil, subprocess, sys

KOPIE = "KOPIE.json"


class Fout(Exception):
    pass


def bestanden(kern):
    """Alle bestanden onder kern/ (behalve KOPIE.json en __pycache__). Een symbolische link: weigeren."""
    uit = []
    for wortel, dirs, files in os.walk(kern):
        for n in dirs + files:
            if os.path.islink(os.path.join(wortel, n)):
                raise Fout("symbolische link: " + os.path.relpath(os.path.join(wortel, n), kern))
        dirs[:] = sorted(d for d in dirs if d != "__pycache__")
        for f in sorted(files):
            p = os.path.relpath(os.path.join(wortel, f), kern).replace(os.sep, "/")
            if p != KOPIE and not f.endswith(".pyc"):
                uit.append(p)
    return sorted(uit)


def sha(pad):
    with open(pad, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def lijst(kern):
    return {p: sha(os.path.join(kern, p)) for p in bestanden(kern)}


def maak(doel):
    kern = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    naar = os.path.join(doel, "kern")
    eigen = os.path.realpath(kern)
    if os.path.realpath(naar) == eigen or os.path.realpath(naar).startswith(eigen + os.sep):
        raise Fout("het doel is de kern zelf")
    if os.path.islink(naar):
        raise Fout("kern/ in het doel is een symbolische link")
    if os.path.exists(naar):
        shutil.rmtree(naar)
    for p in bestanden(kern):
        os.makedirs(os.path.dirname(os.path.join(naar, p)), exist_ok=True)
        shutil.copyfile(os.path.join(kern, p), os.path.join(naar, p))
    try:
        commit = subprocess.check_output(["git", "-C", kern, "rev-parse", "HEAD"], text=True).strip()
    except Exception:
        commit = ""
    with open(os.path.join(kern, "VERSION")) as v:
        versie = v.read().strip()
    with open(os.path.join(naar, KOPIE), "w") as f:
        json.dump({"bron": "renevanes/renes-tools", "commit": commit, "versie": versie, "bestanden": lijst(naar)},
                  f, indent=1, sort_keys=True)
        f.write("\n")
    print("kern %s gekopieerd naar %s" % (versie, naar))


def controleer(kern, bron=None):
    fout = []
    try:
        with open(os.path.join(kern, KOPIE)) as f:
            k = json.load(f)
        nu = lijst(kern)
        b = lijst(bron) if bron else None
    except Exception as e:
        print("✗ niet te controleren: %s" % e)
        return 1
    for p, h in sorted(k.get("bestanden", {}).items()):
        if p not in nu:
            fout.append("ontbreekt: " + p)
        elif nu[p] != h:
            fout.append("veranderd in de app: " + p)
    for p in sorted(set(nu) - set(k.get("bestanden", {}))):
        fout.append("erbij in de app: " + p)
    if nu.get("VERSION"):
        with open(os.path.join(kern, "VERSION")) as v:
            if v.read().strip() != k.get("versie"):
                fout.append("VERSION past niet bij KOPIE.json")
    if b is not None:
        if b != k.get("bestanden"):
            verschil = sorted(set(b.items()) ^ set(k.get("bestanden", {}).items()))
            fout.append("anders dan de kern in %s (%d bestanden)" % (bron, len({p for p, _ in verschil})))
    for f in fout:
        print("✗ " + f)
    if not fout:
        print("✓ kopie van kern %s (Tools %s) klopt" % (k.get("versie"), (k.get("commit") or "?")[:7]))
    return 1 if fout else 0


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["maak"] and len(a) == 2:
        try:
            maak(a[1])
        except Fout as e:
            print("✗ " + str(e))
            sys.exit(1)
    elif a[:1] == ["controleer"]:
        rest = a[1:]
        bron = None
        if "--bron" in rest:
            i = rest.index("--bron")
            if i + 1 >= len(rest):
                print(__doc__)
                sys.exit(2)
            bron = rest[i + 1]; rest = rest[:i] + rest[i + 2:]
        kern = rest[0] if rest else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        sys.exit(controleer(kern, bron))
    else:
        print(__doc__)
        sys.exit(2)
