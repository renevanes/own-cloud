"""
Wat elk deel van het kastje nodig heeft: waar alles staat, een opdracht uitvoeren, en een bestand in één keer op zijn plek zetten.
Alleen de standaardbibliotheek van Python.
"""
import email.utils, json, os, re, ssl, subprocess, threading, time, urllib.error, urllib.request

ROOT = os.environ.get("EIGEN_ROOT", "/opt/eigen")
HIER = os.path.dirname(os.path.abspath(__file__))
PROC = os.environ.get("EIGEN_PROC", "/proc")
DAG = 86400


def doe(*cmd, invoer=None, tijd=120, altijd=False):
    """Voert een opdracht uit zonder shell; geeft (gelukt, uitvoer). `altijd`: ook als het misging wat er gewoon uitkwam, niet de fout."""
    try:
        r = subprocess.run(cmd, input=invoer, capture_output=True, text=True, timeout=tijd)
        return r.returncode == 0, (r.stdout if altijd or r.returncode == 0 else r.stderr).strip()
    except (OSError, subprocess.TimeoutExpired) as e:
        return False, str(e)


def zeg(*a):
    print(*a, flush=True)


def schrijf(map_, naam, inhoud, rechten=0o644):
    """Een nieuw bestand op zijn plek, in één keer. Volgt nooit een verwijzing die er al stond."""
    tmp = os.path.join(map_, f".{naam}.nieuw")
    try:
        os.unlink(tmp)
    except FileNotFoundError:
        pass
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, rechten)
    with os.fdopen(fd, "wb") as f:
        f.write(inhoud if isinstance(inhoud, bytes) else inhoud.encode())
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, os.path.join(map_, naam))


def lees_json(pad, anders):
    try:
        with open(pad) as f:
            return json.load(f)
    except (OSError, ValueError):
        return anders


def lees_tekst(*paden):
    for p in paden:
        try:
            with open(p) as f:
                t = f.read().strip("\0 \n")
            if t:
                return t
        except OSError:
            pass
    return ""


KLOKKEN = ("https://ghcr.io/v2/", "https://github.com/", "https://www.debian.org/")
_klok, _klok_slot = {"tot": 0.0, "weer": 0.0}, threading.Lock()


class _Blijf(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a):
        return None


def _hoe_laat(url):
    """De tijd van een website, of None. De naam en de uitgever van het certificaat kijken we na, de datum niet: met een klok die jaren achterloopt klopt die nooit."""
    ctx = ssl.create_default_context()
    ctx.verify_flags |= 0x200000  # X509_V_FLAG_NO_CHECK_TIME
    try:
        with urllib.request.build_opener(urllib.request.HTTPSHandler(context=ctx), _Blijf).open(urllib.request.Request(url, method="HEAD"), timeout=10) as r:
            kop = r.headers
    except urllib.error.HTTPError as e:  # ook "mag niet" heeft een tijd
        kop = e.headers
    except (OSError, ValueError):
        return None
    try:
        return email.utils.parsedate_to_datetime(kop.get("Date")).timestamp()
    except (TypeError, ValueError):
        return None


def klok_uit(tijden):
    """De tijd waar er minstens twee het over eens zijn. Eén is niet genoeg: een website kan een antwoord van uren geleden geven."""
    t = sorted(x for x in tijden if x)
    return next((b for a, b in reversed(list(zip(t, t[1:]))) if b - a <= 60), None)


def tijd_zeker():
    """Staat de klok gelijk met het internet? Een oude computer met een lege batterij denkt na het aanzetten dat het 2010 is. Sommige netwerken laten het
    gewone gelijkzetten niet door; dan vragen we het aan een paar vaste websites. Nooit aan de cloud: wie daar inbreekt kan anders de bewaartijd laten verlopen."""
    ok, uit = doe("timedatectl", "show", "-p", "NTPSynchronized", "--value", tijd=10)
    if not ok or uit == "yes":
        return True
    with _klok_slot:
        nu = time.monotonic()
        if nu < _klok["tot"]:
            return True
        if nu < _klok["weer"] or nu < 60:  # het gewone gelijkzetten krijgt eerst een minuut
            return False
        _klok["weer"] = nu + 60
        echt = klok_uit([_hoe_laat(u) for u in KLOKKEN])
        if echt is None:
            return False
        if abs(echt - time.time()) > 60:
            zeg("de klok liep", round(time.time() - echt), "seconden scheef")
            if not doe("date", "-u", "-s", f"@{int(echt)}", tijd=10)[0]:
                return False
            doe("hwclock", "-w", "-u", tijd=20)
        _klok["tot"] = nu + 6 * 3600
        return True


def adressen():
    """De adressen in huis, het adres van de gewone verbinding eerst."""
    ok, uit = doe("ip", "-j", "-4", "addr", "show", "scope", "global", tijd=10)
    alle = []
    for i in json.loads(uit) if ok and uit else []:
        if re.match(r"docker|br-|veth|lo$", i.get("ifname", "")):
            continue
        alle += [a["local"] for a in i.get("addr_info", []) if a.get("family") == "inet" and a.get("scope") == "global"]
    ok, uit = doe("ip", "-j", "-4", "route", "get", "192.0.2.1", tijd=10)
    eerst = json.loads(uit)[0].get("prefsrc") if ok and uit.startswith("[") else None
    return sorted(dict.fromkeys(alle), key=lambda a: a != eerst)


# ───────── Wat dit kastje kan ─────────

def machine():
    """Processor, geheugen en welke rollen daarop draaien."""
    cpu = lees_tekst(os.path.join(PROC, "cpuinfo"))
    geheugen = int((re.search(r"^MemTotal:\s+(\d+) kB", lees_tekst(os.path.join(PROC, "meminfo")), re.M) or [0, 0])[1]) * 1024
    vlaggen = (re.search(r"^flags\s*:\s*(.*)$", cpu, re.M) or ["", ""])[1].split()
    soort = os.environ.get("EIGEN_MACHINE") or os.uname().machine
    oud = soort == "x86_64" and "sse4_2" not in vlaggen  # daarop crasht het deel van de cloud dat foto's verkleint
    kan = ["kopie"] if soort in ("x86_64", "aarch64") and geheugen >= 0.9e9 else []
    return {
        "processor": (re.search(r"^model name\s*:\s*(.*)$", cpu, re.M) or ["", ""])[1].strip()[:80],
        "kernen": os.cpu_count() or 1, "geheugen": geheugen, "kan": kan, "oud": oud,
        # Een eigen, nieuwe cloud vraagt meer. 1,7 GB: van 2 GB houdt een ingebouwde videokaart soms een deel.
        "eigen": not oud and geheugen >= 1.7e9,
    }


def apparaat():
    naam = lees_tekst("/proc/device-tree/model")
    if naam:
        return naam[:60]
    # Bij een zelfgebouwde computer staat er vaak "To Be Filled By O.E.M."; dan zegt het moederbord meer.
    for a, b in (("sys_vendor", "product_name"), ("board_vendor", "board_name")):
        t = lees_tekst(f"/sys/class/dmi/id/{b}")
        if t and not re.search(r"to be filled|default string|system product name|not specified", t, re.I):
            wie = lees_tekst(f"/sys/class/dmi/id/{a}")
            return (t if not wie or t.lower().startswith(wie.lower().split()[0]) or re.search(r"to be filled", wie, re.I) else f"{wie} {t}")[:60]
    return ""
