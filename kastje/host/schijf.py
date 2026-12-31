"""
De schijf in het kastje waar een kopie op komt (kastje/LEESMIJ.md, "Een schijf voor de kopie").

Wissen gebeurt alleen als de eigenaar dat in zijn cloud voor precies deze schijf goedvond, en nooit:
  - bij de schijf of stick waar het kastje zelf op draait;
  - bij een schijf waar al een kopie op staat, ook niet als de cloud erom vraagt: wie de cloud overneemt mag zo de kopie niet kwijtmaken;
  - twee keer voor dezelfde keuze.

Op een gewiste schijf komt ook een klein deel om van te starten. Zo hoeft de computer daarna nooit meer zelf de stick te kiezen, wat oude computers vaak
niet doen. Het systeem zelf blijft op de stick; zit die er niet in, dan staat er in gewone taal op het scherm wat er moet gebeuren.
"""
import errno, glob, hashlib, json, os, re, shutil, stat, time
from basis import HIER, ROOT, doe, lees_json, lees_tekst, schrijf, zeg

LABEL, START_LABEL, MERK = "eigen-kopie", "EIGENSTART", "EIGEN-KOPIE.json"
KOPIE, START = os.path.join(ROOT, "kopie"), os.path.join(ROOT, "start")
GEWIST = os.path.join(ROOT, "gewist.json")
MINSTENS = 7 * 10**9
DEV = os.environ.get("EIGEN_DEV", "/dev")
_ziek, _merken = {}, {}


class Mis(Exception):
    """Het gaat niet, met een woord dat de cloud kent (REDENEN in src/kastjes/stand.ts)."""
    def __init__(self, reden, uitleg=""):
        super().__init__(uitleg or reden)
        self.reden = reden


def _onder(d):
    yield d
    for k in d.get("children") or []:
        yield from _onder(k)


def _schoon(x, n=60):
    return re.sub(r"\s+", " ", x or "").strip()[:n]


def blokken():
    ok, uit = doe("lsblk", "-J", "-b", "-o", "NAME,PATH,UUID,LABEL,MODEL,VENDOR,SERIAL,WWN,SIZE,FSTYPE,TYPE,TRAN,MOUNTPOINTS", tijd=20)
    if not ok:
        return None
    return [d for d in json.loads(uit).get("blockdevices", []) if d.get("type") == "disk" and int(d.get("size") or 0) >= 10**9 and not re.match(r"(zram|ram|loop|fd|sr)\d", d.get("name") or "")]


def nummer(d):
    """Eén vast nummer per schijf, hoe hij ook heet na opnieuw starten. Zonder nummer van de maker: het model met de grootte."""
    x = d.get("wwn") or d.get("serial") or f"{d.get('model') or 'schijf'}-{d.get('size')}"
    x = re.sub(r"[^A-Za-z0-9._:-]+", "-", x.strip())[:80]
    return x if len(x) >= 4 else f"schijf-{x}"


def is_zelf(d):
    punten = [p for x in _onder(d) for p in x.get("mountpoints") or [] if p]
    return any(p in ("/", "[SWAP]") or p.startswith(("/boot", "/usr", "/var")) for p in punten)


def _deel(d):
    """Het deel met de kopie, als deze schijf er een heeft."""
    return next((x for x in _onder(d) if x.get("label") == LABEL and x.get("fstype") == "ext4"), None)


def _merk(deel):
    """Van wie de kopie op deze schijf is. Even bekijken zonder iets te veranderen."""
    uuid = deel.get("uuid") or deel["path"]
    if KOPIE in (deel.get("mountpoints") or []):
        return lees_json(os.path.join(KOPIE, MERK), {})
    if uuid not in _merken:
        plek = os.path.join(ROOT, "kijken")
        os.makedirs(plek, mode=0o700, exist_ok=True)
        _merken[uuid] = {}
        if doe("mount", "-t", "ext4", "-o", "ro,noload,nosuid,nodev,noexec", deel["path"], plek, tijd=60)[0]:
            _merken[uuid] = lees_json(os.path.join(plek, MERK), {})
            doe("umount", plek, tijd=60)
    return _merken[uuid]


def ziek(d):
    """Zegt de schijf zelf dat hij stukgaat? Een paar keer per dag kijken is genoeg."""
    was = _ziek.get(d["path"])
    if not was or time.monotonic() - was[0] > 6 * 3600:
        uit = doe("smartctl", "-j", "-H", d["path"], tijd=60, altijd=True)[1]  # bij een zieke schijf hoort er een foutcode bij het antwoord
        try:
            slecht = json.loads(uit).get("smart_status", {}).get("passed") is False
        except (ValueError, AttributeError):
            slecht = False
        was = _ziek[d["path"]] = (time.monotonic(), slecht)
    return was[1]


def schijven(cloud=""):
    """Alle schijven, met wat de eigenaar moet weten om te kiezen. Die van het kastje zelf staat erbij, maar is nooit te kiezen."""
    uit, gezien = [], set()
    for d in blokken() or []:
        nr, zelf, deel = nummer(d), is_zelf(d), _deel(d)
        if nr in gezien:  # twee dezelfde kastjes voor een schijf geven soms hetzelfde nummer; dan is niet te zeggen welke je koos
            continue
        gezien.add(nr)
        inhoud = [] if zelf else list(dict.fromkeys(_schoon(x.get("label") or x.get("fstype"), 24) for x in _onder(d) if x.get("fstype") or x.get("label")))
        uit.append({
            "id": nr, "naam": " ".join(dict.fromkeys(x for x in (_schoon(d.get("vendor")), _schoon(d.get("model"))) if x and x != "ATA"))[:60] or "Schijf", "bytes": int(d["size"]),
            "inhoud": " · ".join(x for x in inhoud if x)[:80], "zelf": zelf, "slecht": False if zelf else ziek(d),
            "van": None if zelf or not deel else "deze" if cloud and cloud in (_merk(deel).get("clouds") or []) else "ander",
        })
    return uit


def zoek(nr):
    met = [d for d in blokken() or [] if nummer(d) == nr]
    return met[0] if len(met) == 1 else None


# ───────── Klaarmaken ─────────

def gewist(keuze):
    return lees_json(GEWIST, {}).get(keuze)


def _onthoud(keuze, wat):
    schrijf(ROOT, "gewist.json", json.dumps({**lees_json(GEWIST, {}), keuze: wat}), 0o600)


def _vrij(pad):
    """Niemand mag hem in gebruik hebben: dan weigert de kernel dit."""
    try:
        os.close(os.open(pad, os.O_RDWR | os.O_EXCL))
    except OSError as e:
        raise Mis("schijf-bezig" if e.errno == errno.EBUSY else "schijf-stuk", str(e))


def _moet(*cmd, tijd=600, invoer=None):
    ok, uit = doe(*cmd, tijd=tijd, invoer=invoer)
    if not ok:
        raise Mis("wissen", f"{cmd[0]}: {uit}")
    return uit


def delen(pad):
    """De delen van een schijf, op volgorde. Net gemaakt duurt het even voor ze er zijn."""
    voor = pad + ("p" if pad[-1].isdigit() else "")
    return [f"{voor}{n}" for n in (1, 2)]


def wis(keus):
    """Wist precies de schijf die de eigenaar koos. Alles wordt hier opnieuw nagekeken; wat de cloud zegt is niet genoeg."""
    d = zoek(keus["id"])
    if not d:
        raise Mis("schijf-weg")
    if int(d["size"]) != keus["bytes"] or is_zelf(d) or not re.fullmatch(r"[a-z0-9-]{4,40}", keus.get("keuze") or "") or gewist(keus["keuze"]) == "klaar":
        raise Mis("schijf-anders")
    if _deel(d) and gewist(keus["keuze"]) != f"bezig {nummer(d)}":
        raise Mis("schijf-anders", "hier staat al een kopie op")
    if any(p for x in _onder(d) for p in x.get("mountpoints") or []):
        raise Mis("schijf-bezig")
    pad = d["path"]
    _vrij(pad)
    _onthoud(keus["keuze"], f"bezig {nummer(d)}")
    zeg(f"wissen: {pad} {nummer(d)} {d['size']} bytes")
    _moet("wipefs", "-a", "-f", pad)
    # Een indeling die ook een computer van vijftien jaar oud begrijpt. Alleen boven de 2 TB kan dat niet; zo'n schijf zit niet in zo'n computer.
    klein = int(d["size"]) < 2 * 10**12
    tafel = "label: dos\nstart=1MiB, size=1GiB, type=ef, bootable\ntype=83\n" if klein else "label: gpt\nstart=2MiB, size=1GiB, type=U\ntype=L\nstart=1MiB, size=1MiB, type=21686148-6449-6E6F-744E-656564454649\n"
    _moet("sfdisk", "--wipe", "always", "--wipe-partitions", "always", pad, invoer=tafel)
    doe("udevadm", "settle", tijd=30)
    een, twee = delen(pad)
    for _ in range(50):
        if os.path.exists(een) and os.path.exists(twee):
            break
        time.sleep(0.2)
    _moet("mkfs.vfat", "-F", "32", "-n", START_LABEL, een)
    # Veel kleine bestanden: meer plekken dan gewoon. En niets achterhouden voor de beheerder.
    _moet("mkfs.ext4", "-q", "-F", "-L", LABEL, "-m", "0", "-i", "32768", twee, tijd=1800)
    doe("udevadm", "settle", tijd=30)
    doe("sync")
    _onthoud(keus["keuze"], "klaar")
    _merken.clear()


def gekoppeld():
    return doe("mountpoint", "-q", KOPIE, tijd=20)[0]


def koppel(keus, cloud):
    """Zet de schijf met de kopie klaar op KOPIE. De lege map eronder is op slot: valt de schijf weg, dan komt er niets op de stick terecht."""
    d = zoek(keus["id"])
    _merken.clear()
    if not d:
        ontkoppel(hard=True)
        raise Mis("schijf-weg")
    if int(d["size"]) != keus["bytes"] or is_zelf(d):
        raise Mis("schijf-anders")
    deel = _deel(d)
    if not deel:
        raise Mis("schijf-anders", "er staat geen kopie op")
    if KOPIE in (deel.get("mountpoints") or []) and gekoppeld():
        return d
    ontkoppel(hard=True)
    if not os.path.isdir(KOPIE):
        os.makedirs(KOPIE, mode=0o700, exist_ok=True)
        doe("chattr", "+i", KOPIE)
    doe("e2fsck", "-p", deel["path"], tijd=3600)  # na een stroomstoring
    ok, uit = doe("mount", "-t", "ext4", "-o", "nosuid,nodev,noexec,noatime,errors=remount-ro", deel["path"], KOPIE, tijd=300)
    if not ok:
        raise Mis("schijf-stuk", uit)
    try:
        merk = lees_json(os.path.join(KOPIE, MERK), {})
        if cloud not in (merk.get("clouds") or []):
            schrijf(KOPIE, MERK, json.dumps({"v": 1, "gemaakt": merk.get("gemaakt") or int(time.time() * 1000), "clouds": [*(merk.get("clouds") or []), cloud][-20:]}))
    except OSError as e:
        raise Mis("schrijven", str(e))
    return d


def ontkoppel(hard=False):
    if gekoppeld() and not doe("umount", KOPIE, tijd=120)[0] and hard:
        doe("umount", "-l", KOPIE, tijd=60)


# ───────── Starten zonder dat iemand de stick kiest ─────────

HAAK = "/etc/initramfs-tools/scripts/local-top/eigen-stick"


def _hash(pad):
    h = hashlib.sha256()
    with open(pad, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def start_klaar(nr):
    """
    Zet op het kleine deel van de gewiste schijf wat de computer nodig heeft om te starten, en houdt dat gelijk met de stick.
    Zijn eigen stick zoekt hij eerst; ziet de computer die pas later, dan start het systeem met de kopie van de kernel die hier staat.
    """
    d = zoek(nr)
    deel = next((x for x in _onder(d) if x.get("label") == START_LABEL), None) if d else None
    if not deel or os.uname().machine != "x86_64":
        return False
    ok, wortel = doe("findmnt", "-no", "UUID", "/")
    kernen = sorted(glob.glob("/boot/vmlinuz-*"), key=os.path.getmtime)
    if not ok or not wortel or not kernen:
        return False
    versie = kernen[-1].partition("vmlinuz-")[2]
    with open(os.path.join(HIER, "start", "eigen-stick")) as f:
        haak = f.read()
    # Hangt af van de kernel, van wat we eraan toevoegen en van de stick; verandert er niets, dan hoeft er niets te gebeuren.
    merk = hashlib.sha256(json.dumps([_hash(kernen[-1]), _hash(f"/boot/initrd.img-{versie}"), haak, wortel, open(os.path.join(HIER, "start", "grub.cfg")).read()]).encode()).hexdigest()[:12]
    os.makedirs(START, mode=0o700, exist_ok=True)
    doe("umount", START)
    ok, uit = doe("mount", "-t", "vfat", "-o", "nosuid,nodev,noexec,umask=077", deel["path"], START)
    if not ok:
        zeg("starten van de schijf:", uit)
        return False
    try:
        if os.path.exists(os.path.join(START, f"initrd-{merk}")) and os.path.exists(os.path.join(START, "klaar")):
            return True
        os.makedirs(os.path.dirname(HAAK), exist_ok=True)
        if lees_tekst(HAAK) != haak.strip():
            schrijf(os.path.dirname(HAAK), "eigen-stick", haak, 0o755)
        for oud in glob.glob(os.path.join(START, "*-*")):  # alleen wat niet in het huidige menu staat
            if os.path.basename(oud) not in lees_tekst(os.path.join(START, "grub", "grub.cfg")):
                os.unlink(oud)
        ok, uit = doe("mkinitramfs", "-o", os.path.join(START, f"initrd-{merk}"), versie, tijd=1800)
        if not ok:
            raise OSError(f"mkinitramfs: {uit}")
        shutil.copyfile(kernen[-1], os.path.join(START, f"vmlinuz-{merk}"))
        doe("sync")
        ok, uit = doe("grub-install", "--target=i386-pc", f"--boot-directory={START}", "--modules=part_msdos part_gpt fat ext2", d["path"], tijd=600)
        if not ok:
            raise OSError(f"grub-install: {uit}")
        if os.path.isdir("/usr/lib/grub/x86_64-efi"):
            doe("grub-install", "--target=x86_64-efi", f"--efi-directory={START}", f"--boot-directory={START}", "--removable", "--no-nvram", tijd=600)
        with open(os.path.join(HIER, "start", "grub.cfg")) as f:
            schrijf(os.path.join(START, "grub"), "grub.cfg", f.read().replace("{{merk}}", merk).replace("{{wortel}}", wortel))
        for oud in glob.glob(os.path.join(START, "*-*")):
            if merk not in oud:
                os.unlink(oud)
        schrijf(START, "klaar", merk)
        zeg("starten van de schijf: klaar", versie)
        return True
    except (OSError, shutil.Error) as e:
        zeg("starten van de schijf:", e)
        return False
    finally:
        doe("sync")
        doe("umount", START)


def uefi_klaar():
    """Een nieuwere computer onthoudt zelf waar hij van start. Dan zetten we de stick daar vooraan bij, en verandert er aan de schijf niets."""
    if not os.path.isdir("/sys/firmware/efi/efivars"):
        return False
    ok, uit = doe("efibootmgr", tijd=30)
    if not ok:
        return False
    if re.search(r"^Boot[0-9A-F]{4}\*? Eigen Cloud", uit, re.M):
        return True
    ok, deel = doe("findmnt", "-no", "SOURCE", "/boot/efi")
    m = re.match(r"(/dev/(?:sd[a-z]+|(?:nvme\d+n\d+|mmcblk\d+)(?=p)))p?(\d+)$", deel) if ok else None
    return bool(m) and doe("efibootmgr", "-c", "-d", m[1], "-p", m[2], "-L", "Eigen Cloud", "-l", r"\EFI\BOOT\BOOTX64.EFI", tijd=60)[0]
