#!/usr/bin/python3 -I
"""
Eigen Cloud op een kastje thuis: het deel dat buiten de containers draait (kastje/LEESMIJ.md).

Dit programma maakt het certificaat, haalt je cloud op en start hem, zet op een aangesloten scherm hoe je erbij komt, en doet de paar dingen die een
container niet mag: een schijf aankoppelen, opnieuw starten en uitzetten. De cloud vraagt dat via de map "brug". Wat daar staat vertrouwen we niet: alleen
de opdrachten hieronder bestaan, een schijf moet er echt zijn, en we volgen er nooit een verwijzing.

Alleen de standaardbibliotheek van Python. Te testen met EIGEN_ROOT en nagebootste opdrachten in PATH (test/kastje-host.test.ts).
"""
import base64, hashlib, http.client, json, os, re, shutil, socket, stat, subprocess, sys, time

ROOT = os.environ.get("EIGEN_ROOT", "/opt/eigen")
HIER = os.path.dirname(os.path.abspath(__file__))
WEB, BRUG, SCHIJVEN = (os.path.join(ROOT, x) for x in ("web", "brug", "schijven"))
COMPOSE, KEUZE = os.path.join(ROOT, "docker-compose.yml"), os.path.join(ROOT, "schijven.json")
SCHERM = os.environ.get("EIGEN_SCHERM", "/dev/tty1")
DOCKER = os.environ.get("DOCKER_SOCK", "/var/run/docker.sock")
SITE = "https://renevanes.github.io/own-cloud/kastje.html"
# Wat we kunnen aankoppelen, en met welke opties. Bestandssystemen zonder eigenaars geven alles aan root.
SOORTEN = {"ext4": "", "btrfs": "", "xfs": "", "exfat": "uid=0,gid=0,umask=077", "ntfs": "uid=0,gid=0,umask=077", "vfat": "uid=0,gid=0,umask=077"}
MINSTENS = 7 * 10**9
RONDE = float(os.environ.get("EIGEN_RONDE", "10"))  # zo vaak kijken we naar schijven en netwerk


def doe(*cmd, invoer=None, tijd=120):
    """Voert een opdracht uit zonder shell; geeft (gelukt, uitvoer)."""
    try:
        r = subprocess.run(cmd, input=invoer, capture_output=True, text=True, timeout=tijd)
        return r.returncode == 0, (r.stdout if r.returncode == 0 else r.stderr).strip()
    except (OSError, subprocess.TimeoutExpired) as e:
        return False, str(e)


def zeg(*a):
    print(*a, flush=True)


# ───────── Bestanden ─────────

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


def lees_brug(naam, hooguit=4096):
    """Een klein gewoon bestand van de cloud, of None."""
    try:
        fd = os.open(os.path.join(BRUG, naam), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError:
        return None
    with os.fdopen(fd, "rb") as f:
        s = os.fstat(f.fileno())
        if not stat.S_ISREG(s.st_mode) or s.st_size > hooguit:
            return None
        try:
            j = json.loads(f.read(hooguit))
        except ValueError:
            return None
        return j if isinstance(j, dict) else None


def lees_json(pad, anders):
    try:
        with open(pad) as f:
            return json.load(f)
    except (OSError, ValueError):
        return anders


# ───────── Certificaat ─────────

def certificaat():
    """Eén eigen certificaat, voor altijd. De app onthoudt de vingerafdruk ervan; zo weet hij zeker dat hij met dit kastje praat."""
    crt, key = os.path.join(WEB, "kastje.crt"), os.path.join(WEB, "kastje.key")
    if not (os.path.exists(crt) and os.path.exists(key)):
        t_crt, t_key = crt + ".nieuw", key + ".nieuw"
        oud = os.umask(0o077)
        try:
            ok, uit = doe("openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "9125", "-subj", "/CN=Eigen Cloud kastje",
                          "-addext", "subjectAltName=DNS:eigencloud.local,DNS:kastje.internal", "-keyout", t_key, "-out", t_crt)
        finally:
            os.umask(oud)
        if not ok:
            raise RuntimeError(f"certificaat maken: {uit}")
        os.replace(t_key, key)
        os.replace(t_crt, crt)
    with open(crt) as f:
        pem = f.read()
    der = base64.b64decode("".join(pem.split("-----BEGIN CERTIFICATE-----")[1].split("-----END CERTIFICATE-----")[0].split()))
    return hashlib.sha256(der).hexdigest()


def controlecode(vinger):
    """Kort genoeg om te vergelijken: acht tekens uit de vingerafdruk. De app rekent hem net zo uit (Kastje.java)."""
    c = base64.b32encode(bytes.fromhex(vinger)[:5]).decode()
    return f"{c[:4]} {c[4:]}"


# ───────── Netwerk ─────────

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


def melden(vinger):
    """Zo vindt de app dit kastje op je netwerk (mDNS). In de melding staat niets geheims."""
    map_ = os.environ.get("EIGEN_AVAHI", "/etc/avahi/services")
    if not os.path.isdir(map_):
        return
    xml = f"""<?xml version="1.0" standalone="no"?><!DOCTYPE service-group SYSTEM "avahi-service.dtd">
<service-group><name replace-wildcards="yes">Eigen Cloud (%h)</name>
<service protocol="ipv4"><type>_eigen-cloud._tcp</type><port>443</port><txt-record>v=1</txt-record><txt-record>vinger={vinger}</txt-record></service></service-group>
"""
    pad = os.path.join(map_, "eigen-cloud.service")
    if not os.path.exists(pad) or open(pad).read() != xml:
        schrijf(map_, "eigen-cloud.service", xml)


# ───────── Je cloud ophalen en starten ─────────

class Docker(http.client.HTTPConnection):
    def __init__(self):
        super().__init__("docker", timeout=600)

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(DOCKER)


def heeft(beeld):
    return doe("docker", "image", "inspect", "--format", "{{.Id}}", beeld, tijd=60)[0]


def haal(beeld, hoever):
    """Een image ophalen. `hoever` krijgt steeds hoeveel er binnen is (0 tot 1)."""
    naam, _, tag = beeld.partition("@") if "@" in beeld else beeld.rpartition(":")
    c = Docker()
    try:
        c.request("POST", "/images/create?" + "&".join(f"{k}={v.replace(':', '%3A').replace('/', '%2F')}" for k, v in (("fromImage", naam), ("tag", tag))))
        r = c.getresponse()
        if r.status != 200:
            raise RuntimeError(json.loads(r.read() or b"{}").get("message", f"antwoord {r.status}"))
        lagen, fout = {}, None
        for regel in r:
            j = json.loads(regel)
            fout = j.get("error") or fout
            d, wat = j.get("progressDetail") or {}, j.get("status", "")
            if wat == "Downloading" and d.get("total"):
                lagen[j["id"]] = (d.get("current", 0), d["total"])
            elif wat in ("Download complete", "Pull complete", "Extracting") and j.get("id") in lagen:
                lagen[j["id"]] = (lagen[j["id"]][1],) * 2
            if lagen:
                hoever(sum(a for a, _ in lagen.values()) / sum(b for _, b in lagen.values()))
        if fout:
            raise RuntimeError(fout)
    finally:
        c.close()


def vaste(beeld):
    """De naam met de vaste versie erachter, zodat bijwerken weet waar het vandaan kwam."""
    ok, uit = doe("docker", "image", "inspect", "--format", "{{json .RepoDigests}}", beeld)
    naam = beeld.partition("@")[0] if "@" in beeld else beeld.rpartition(":")[0]
    return next((d for d in (json.loads(uit) or [] if ok else []) if d.startswith(naam + "@")), beeld)


def wachtstand(fase, deel=None):
    schrijf(os.path.join(WEB, "wacht"), "stand.json", json.dumps({"fase": fase, "deel": deel}))


def webbestanden():
    """Caddy leest ze uit een map die van root is; de cloud zelf kan er niet bij."""
    os.makedirs(os.path.join(WEB, "wacht"), exist_ok=True)
    anders = False
    for bron, map_, naam in ((os.path.join(HIER, "web", "Caddyfile"), WEB, "Caddyfile"), *((os.path.join(HIER, "web", n), os.path.join(WEB, "wacht"), n) for n in ("wacht.html", "http.html"))):
        with open(bron, "rb") as f:
            nieuw = f.read()
        doel = os.path.join(map_, naam)
        if not os.path.exists(doel) or open(doel, "rb").read() != nieuw:
            schrijf(map_, naam, nieuw)
            anders = anders or naam == "Caddyfile"
    return anders


def compose(*a, tijd=600):
    return doe("docker", "compose", "--project-directory", ROOT, "-f", COMPOSE, *a, tijd=tijd)


def beelden():
    """Welke images hier horen: bij de eerste start uit beelden.json, daarna wat er in docker-compose.yml staat (het bijwerken schrijft daar)."""
    if os.path.exists(COMPOSE):
        uit = dict(re.findall(r"^    image: (\S+)  # eigen-(app|caddy)$", open(COMPOSE).read(), re.M))
        uit = {v: k for k, v in uit.items()}
        if {"app", "caddy"} <= uit.keys():
            return uit
    return lees_json(os.path.join(ROOT, "beelden.json"), None) or lees_json(os.path.join(HIER, "beelden.json"), None)


def zet_compose(b):
    with open(os.path.join(HIER, "compose.yml")) as f:
        inhoud = f.read().replace("{{root}}", ROOT).replace("{{app}}", b["app"]).replace("{{caddy}}", b["caddy"])
    schrijf(ROOT, "docker-compose.yml", inhoud, 0o600)


def tijd_klopt(hooguit=90):
    """Een Raspberry Pi weet na het aanzetten niet hoe laat het is. Even wachten op het internet, anders krijgen back-ups een verkeerde datum."""
    tot = time.monotonic() + hooguit
    while time.monotonic() < tot:
        ok, uit = doe("timedatectl", "show", "-p", "NTPSynchronized", "--value", tijd=10)
        if not ok or uit == "yes":
            return
        time.sleep(2)


def begin(scherm):
    """Eén keer per keer aanzetten: alles klaarzetten, en ophalen wat er nog niet is. Blijft het proberen: het internet kan later komen."""
    for m in (WEB, BRUG, SCHIJVEN, *(os.path.join(ROOT, x) for x in ("data", "caddy", "tmp"))):
        os.makedirs(m, exist_ok=True)
    os.chmod(os.path.join(ROOT, "tmp"), 0o1777)
    os.chmod(BRUG, 0o700)
    doe("chattr", "+i", SCHIJVEN) if not os.listdir(SCHIJVEN) else None
    vinger = certificaat()
    melden(vinger)
    caddy_anders = webbestanden()
    b = beelden()
    prefix = b["app"].rpartition("/")[0] + "/"
    schrijf(ROOT, "update-allowed", prefix + "\n")
    schrijf(ROOT, "update.env", "CLUSTER_PORT=7946\n")
    schrijf(os.path.join(ROOT, "data"), "updater.json", '{"v":2,"slot":false}\n')  # zo weet de cloud dat hij zichzelf kan bijwerken (src/cluster/hostlevel.ts)
    scherm.zet(vinger=vinger)
    mee = os.path.join(ROOT, "caddy.tar")  # zit in het bestand voor het kastje: zo is er meteen een scherm, ook zonder internet
    if not heeft(b["caddy"]) and os.path.exists(mee):
        doe("docker", "load", "-i", mee, tijd=600)
    klaar = os.path.exists(COMPOSE) and heeft(b["app"])
    if not klaar:
        wachtstand("internet")
        zet_compose(b)
        if heeft(b["caddy"]):
            compose("up", "-d", "caddy")
        pauze = 5
        while True:
            try:
                for soort in ("caddy", "app"):
                    if heeft(b[soort]) and soort == "caddy":
                        continue
                    laatst = [-1]

                    def hoever(d, soort=soort, laatst=laatst):
                        if soort == "app" and int(d * 100) != laatst[0]:
                            laatst[0] = int(d * 100)
                            wachtstand("ophalen", round(d, 2))
                            scherm.zet(fase="ophalen", deel=laatst[0])
                    scherm.zet(fase="ophalen", deel=0)
                    haal(b[soort], hoever)
                break
            except Exception as e:  # geen internet, of de registry hapert: straks weer
                zeg("ophalen lukt nog niet:", e)
                fase = "vol" if "no space left" in str(e).lower() else "internet"
                wachtstand(fase)
                scherm.zet(fase=fase)
                time.sleep(pauze)
                pauze = min(60, pauze * 2)
        zet_compose({k: vaste(v) for k, v in b.items()})
        if os.path.exists(mee):
            os.unlink(mee)
        ververs = os.path.join(HIER, "ververs.sh")
        if os.path.exists(ververs) and not os.environ.get("EIGEN_ZONDER_VERVERSEN"):
            doe("bash", ververs, "stil", tijd=600)
    wachtstand("starten")
    scherm.zet(fase="starten")
    tijd_klopt()
    if caddy_anders:
        compose("up", "-d", "--force-recreate", "caddy")
    while True:
        ok, uit = compose("up", "-d", "--remove-orphans")
        if ok:
            break
        zeg("starten lukt nog niet:", uit)
        time.sleep(10)
    return vinger


# ───────── Schijven ─────────

def veilig(uuid):
    return bool(isinstance(uuid, str) and re.fullmatch(r"[A-Za-z0-9-]{4,40}", uuid))


def plek(uuid):
    return os.path.join(SCHIJVEN, uuid)


def lijst():
    """Elke schijf die er nu aan zit, behalve die waar het kastje zelf op draait."""
    ok, uit = doe("lsblk", "-J", "-b", "-o", "NAME,PATH,UUID,LABEL,MODEL,VENDOR,SIZE,FSTYPE,TYPE,TRAN,MOUNTPOINTS", tijd=20)
    if not ok:
        return []
    gevonden = []

    def onder(d):
        yield d
        for k in d.get("children") or []:
            yield from onder(k)
    for disk in json.loads(uit).get("blockdevices", []):
        delen = list(onder(disk))
        punten = [p for d in delen for p in d.get("mountpoints") or [] if p]
        if disk.get("type") != "disk" or any(p in ("/", "[SWAP]") or p.startswith(("/boot", "/usr", "/var")) for p in punten):
            continue
        naam = " ".join(x.strip() for x in (disk.get("vendor") or "", disk.get("model") or "") if x.strip()) or "Schijf"
        met = [d for d in delen if d.get("fstype") in SOORTEN and veilig(d.get("uuid")) and int(d.get("size") or 0) >= MINSTENS]
        for d in met:
            gevonden.append({"id": d["uuid"], "pad": d["path"], "soort": d["fstype"], "naam": (d.get("label") or naam)[:60], "bytes": int(d["size"]), "kan": True})
        if not met and int(disk.get("size") or 0) >= MINSTENS:
            gevonden.append({"id": None, "pad": disk["path"], "soort": disk.get("fstype") or "", "naam": naam[:60], "bytes": int(disk["size"]), "kan": False})
    return gevonden


def gekoppeld(uuid):
    return doe("mountpoint", "-q", plek(uuid), tijd=20)[0]


def koppel(d):
    """Aankoppelen zonder er iets aan te veranderen. De lege map eronder is op slot: valt de schijf weg, dan komt je back-up niet per ongeluk op het kaartje."""
    p = plek(d["id"])
    if gekoppeld(d["id"]):
        return None
    if not os.path.isdir(p):
        doe("chattr", "-i", SCHIJVEN)
        os.makedirs(p, mode=0o700, exist_ok=True)
        doe("chattr", "+i", p)
        doe("chattr", "+i", SCHIJVEN)
    soort = {"ntfs": "ntfs3"}.get(d["soort"], d["soort"])
    opties = ",".join(x for x in ("nosuid,nodev,noexec,noatime", SOORTEN[d["soort"]]) if x)
    ok, uit = doe("mount", "-t", soort, "-o", opties, d["pad"], p, tijd=60)
    return None if ok else uit or "aankoppelen mislukt"


def ontkoppel(uuid, hard=False):
    if not gekoppeld(uuid):
        return None
    ok, uit = doe("umount", *(["-l"] if hard else []), plek(uuid), tijd=60)
    return None if ok else uit


def schijfronde(gekozen, er):
    """Een gekozen schijf hoort aan te staan zolang hij eraan zit; is hij eruit getrokken, dan gaat de dode koppeling weg."""
    aan = {d["id"]: d for d in er if d["id"]}
    for uuid in gekozen:
        if uuid in aan and not gekoppeld(uuid):
            fout = koppel(aan[uuid])
            if fout:
                zeg(f"schijf {uuid}: {fout}")
        elif uuid not in aan and gekoppeld(uuid):
            ontkoppel(uuid, hard=True)


def ruimte(uuid):
    try:
        s = os.statvfs(plek(uuid))
        return s.f_bavail * s.f_frsize
    except OSError:
        return None


# ───────── Opdrachten van de cloud ─────────

def voer_uit(o):
    """Geeft None als het lukte, anders een kort woord dat de cloud kent (src/kastje/host.ts)."""
    wat, gekozen = o.get("doe"), lees_json(KEUZE, [])
    if wat in ("herstart", "uit"):
        return None  # pas na het antwoord, zie hieronder
    uuid = o.get("schijf")
    if wat not in ("schijf", "los") or not veilig(uuid):
        return "onbekend"
    if wat == "los":
        schrijf(ROOT, "schijven.json", json.dumps([x for x in gekozen if x != uuid]), 0o600)
        doe("sync", tijd=60)
        return "bezig" if ontkoppel(uuid) and ontkoppel(uuid, hard=True) else None
    d = next((x for x in lijst() if x["id"] == uuid), None)
    if not d:
        return "weg"
    fout = koppel(d)
    if fout:
        zeg(f"schijf {uuid}: {fout}")
        return "aankoppelen"
    proef = os.path.join(plek(uuid), ".eigen-cloud-proef")
    try:
        with open(proef, "w") as f:
            f.write("proef")
        os.unlink(proef)
    except OSError:
        ontkoppel(uuid)
        return "schrijven"
    schrijf(ROOT, "schijven.json", json.dumps(sorted({*gekozen, uuid})), 0o600)
    return None


def opdracht(vorige):
    o = lees_brug("opdracht.json")
    if not o or not isinstance(o.get("id"), str) or not re.fullmatch(r"[a-z0-9-]{8,40}", o["id"]) or o["id"] == vorige:
        return vorige
    try:
        fout = voer_uit(o)
    except Exception as e:
        zeg("opdracht:", e)
        fout = "onbekend"
    schrijf(BRUG, "uitslag.json", json.dumps({"id": o["id"], "ok": fout is None, "fout": fout}))
    if fout is None and o.get("doe") in ("herstart", "uit"):
        time.sleep(2)  # het antwoord mag nog aankomen
        doe("systemctl", "reboot" if o["doe"] == "herstart" else "poweroff")
    return o["id"]


# ───────── Het scherm dat eraan hangt ─────────

class Scherm:
    """Op een aangesloten beeldscherm staat hoe je erbij komt. Zonder scherm merkt niemand hier iets van."""

    def __init__(self):
        self.s, self.was = {"fase": "starten"}, None

    def zet(self, **kw):
        self.s.update(kw)
        self.teken()

    def teken(self):
        s, ip = self.s, (adressen() or [None])[0]
        nu = json.dumps([s, ip])
        if nu == self.was:
            return
        self.was = nu
        r = ["", "  Eigen Cloud", ""]
        if not ip:
            r += ["  Geen netwerk. Steek een netwerkkabel in je kastje en in je router.", "  Wifi werkt niet op het kastje."]
        elif s["fase"] == "internet":
            r += ["  Wachten op internet. Dat is alleen de eerste keer nodig."]
        elif s["fase"] == "vol":
            r += ["  Je cloud past niet op dit kaartje of deze schijf. Neem er een van minstens 64 GB."]
        elif s["fase"] == "ophalen":
            r += [f"  Je cloud wordt opgehaald: {s.get('deel', 0)}%", "  Dit duurt de eerste keer 5 tot 20 minuten. Laat het kastje aan staan."]
        elif s["fase"] == "starten":
            r += ["  Je cloud start op."]
        if ip and s.get("vinger"):
            link = f"{SITE}#a={ip}&v={s['vinger']}"
            ok, qr = doe("qrencode", "-t", "UTF8", "-m", "2", "-l", "L", link, tijd=10)
            r += ["", "  Scan deze code met je telefoon, of open de app en kies: Kastje thuis.", ""] + ([f"  {x}" for x in qr.splitlines()] if ok else []) + ["", f"  Adres: https://{ip}", f"  Controlecode: {controlecode(s['vinger'])}"]
        try:
            with open(SCHERM, "w") as f:
                f.write("\033c\033[?25l" + "\r\n".join(r) + "\r\n")
        except OSError:
            pass


# ───────── Bijhouden ─────────

def apparaat():
    for p in ("/proc/device-tree/model", "/sys/class/dmi/id/product_name"):
        try:
            with open(p) as f:
                t = f.read().strip("\0 \n")
            if t:
                return t[:60]
        except OSError:
            pass
    return ""


def stand(vinger):
    er, gekozen = lijst(), lees_json(KEUZE, [])
    schijfronde(gekozen, er)
    uit = []
    for d in er:
        aan = bool(d["id"]) and gekoppeld(d["id"])
        uit.append({"id": d["id"], "naam": d["naam"], "bytes": d["bytes"], "soort": d["soort"], "kan": d["kan"], "gekozen": d["id"] in gekozen, "aan": aan, "vrij": ruimte(d["id"]) if aan else None})
    return {"v": 1, "adressen": adressen(), "naam": f"{socket.gethostname()}.local", "vinger": vinger, "code": controlecode(vinger), "apparaat": apparaat(), "schijven": uit}


def main():
    scherm = Scherm()
    vinger = begin(scherm)
    scherm.zet(fase="klaar")
    # Wat er stond van voor deze start is al gedaan: anders zou een herstart zichzelf blijven herhalen.
    vorige, gezien, volgende = (lees_brug("uitslag.json") or {}).get("id"), None, 0
    while True:
        gedaan = opdracht(vorige)
        if gedaan != vorige or time.monotonic() >= volgende:
            vorige, volgende = gedaan, time.monotonic() + RONDE
            try:
                nu = stand(vinger)
                zonder = json.dumps({**nu, "schijven": [{**d, "vrij": (d["vrij"] or 0) // 10**9} for d in nu["schijven"]]})
                if zonder != gezien or not os.path.exists(os.path.join(BRUG, "stand.json")):
                    schrijf(BRUG, "stand.json", json.dumps(nu))
                    gezien = zonder
                scherm.teken()
            except Exception as e:
                zeg("stand:", e)
            if os.environ.get("EIGEN_EEN_KEER"):
                return
        time.sleep(min(1, RONDE))


if __name__ == "__main__":
    main()
