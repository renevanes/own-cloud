"""
Het kastje hoort bij een cloud die er al is (kastje/LEESMIJ.md, "Bij een cloud die je al hebt").

Aanmelden: de app van de eigenaar, bij hem thuis, geeft het kastje het adres van zijn cloud en een code die één keer werkt. Het kastje maakt zelf een geheim
en meldt zich daarmee. Daarna vraagt het zelf aan de cloud wat het moet doen; niemand hoeft van buiten bij het kastje te kunnen.
"""
import http.client, http.server, json, os, re, secrets, socket, ssl, sys, threading, time
from urllib.parse import quote, urlsplit
from basis import DAG, HIER, ROOT, adressen, apparaat, doe, lees_json, lees_tekst, machine, schrijf, tijd_zeker, zeg
import schijf
from rollen import ROLLEN

KOPPELING, ROL = os.path.join(ROOT, "koppeling.json"), os.path.join(ROOT, "rol.json")
POORT = int(os.environ.get("EIGEN_POORT", "3010"))
SNEL = float(os.environ.get("EIGEN_ELKE", "0"))  # alleen voor de proeven
AAN = int(time.time() * 1000)


class Weg(Exception):
    """De eigenaar haalde dit kastje weg uit zijn cloud."""


class Lijn:
    """De verbinding met de cloud. Altijd vanuit het kastje, altijd met een gewoon geldig certificaat, en nooit door naar een ander adres."""

    def __init__(self, cloud, wie=None):
        u = urlsplit(cloud)
        self.cloud, self.host, self.poort, self.wie = cloud, u.hostname, u.port or 443, wie
        self.slot = ssl.create_default_context()
        self.eigen, self.alle, self.weg = threading.local(), set(), False

    def _verbind(self, tijd):
        c = http.client.HTTPSConnection(self.host, self.poort, timeout=tijd, context=self.slot)
        self.alle.add(c)
        self.eigen.c = c
        return c

    def vraag(self, hoe, pad, body=None, naam=None, goed=(200,), tijd=60):
        """Geeft het antwoord om te lezen. Elke draad houdt zijn eigen verbinding open: honderdduizend kleine bestanden gaan dan vlot."""
        koppen = {"Accept": "*/*", "User-Agent": "eigen-cloud-kastje"}
        if self.wie:
            koppen["Authorization"] = f"Kastje {self.wie}"
        if body is not None:
            body = json.dumps(body).encode()
            koppen["Content-Type"] = "application/json"
        if naam is not None:
            pad += f"?naam={quote(naam, safe='')}"
        for poging in (1, 2):
            c = getattr(self.eigen, "c", None)
            vers = c is None
            c = c or self._verbind(tijd)
            try:
                if c.sock:
                    c.sock.settimeout(tijd)
                c.request(hoe, pad, body=body, headers=koppen)
                r = c.getresponse()
                break
            except (OSError, http.client.HTTPException) as e:
                self.sluit()
                if vers or poging == 2:  # een verbinding die lang openstond kan dicht zijn; dan één keer met een nieuwe
                    raise schijf.Mis("verbinding", f"{type(e).__name__}: {e}")
        if r.status in goed:
            return _Heel(r, self)
        r.read(65536)
        self.sluit()
        if r.status == 410 and self.wie:
            self.weg = True
            raise Weg()
        raise schijf.Mis("opslag" if r.status == 503 else "verbinding", f"antwoord {r.status}")

    def sluit(self):
        c = getattr(self.eigen, "c", None)
        self.eigen.c = None
        if c:
            self.alle.discard(c)
            c.close()

    def breek_af(self):
        for c in list(self.alle):
            try:
                if c.sock:
                    c.sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


class _Heel:
    """Een antwoord. Valt de verbinding weg tijdens het lezen, dan heet dat gewoon "geen verbinding"; is het niet uitgelezen, dan gaat de verbinding dicht."""

    def __init__(self, r, lijn):
        self.r, self.lijn, self.status, self.headers, self.length = r, lijn, r.status, r.headers, r.length

    def read(self, *n):
        try:
            return self.r.read(*n)
        except (OSError, http.client.HTTPException) as e:
            raise schijf.Mis("verbinding", f"{type(e).__name__}: {e}")

    def __iter__(self):
        while True:
            try:
                regel = self.r.readline()
            except (OSError, http.client.HTTPException) as e:
                raise schijf.Mis("verbinding", f"{type(e).__name__}: {e}")
            if not regel:
                return
            yield regel

    def __enter__(self):
        return self

    def __exit__(self, *a):
        if not self.r.isclosed():
            self.lijn.sluit()


# ───────── Aanmelden ─────────

def gekoppeld():
    k = lees_json(KOPPELING, None)
    return k if isinstance(k, dict) and k.get("cloud") and k.get("id") and k.get("geheim") else None


def eigen_cloud():
    """Is hier al een eigen cloud begonnen? Dan hoort het kastje daarbij."""
    return os.path.exists(os.path.join(ROOT, "data", "cluster.json"))


def netjes(adres):
    """Alleen een gewoon https-adres, zonder iets erachter."""
    if not isinstance(adres, str) or len(adres) > 300 or not adres.isascii():
        return None
    try:
        u = urlsplit(adres)
        poort = u.port
    except ValueError:
        return None
    if u.scheme != "https" or u.username or u.password or u.path not in ("", "/") or u.query or u.fragment or not re.fullmatch(r"[a-z0-9.-]{1,253}", u.hostname or ""):
        return None
    return f"https://{u.hostname}{f':{poort}' if poort and poort != 443 else ''}"


def vertel(cloud="", werk=None):
    """Wat de cloud over dit kastje mag weten (src/kastjes/stand.ts)."""
    m, s = machine(), schijf.schijven(cloud)
    if werk and werk.leesfout:
        for d in s:
            d["slecht"] = d["slecht"] or d["id"] == werk.rol["schijf"]["id"]
    return {"versie": lees_tekst(os.path.join(ROOT, "kastje-versie")), "apparaat": apparaat(), "processor": m["processor"], "kernen": m["kernen"], "geheugen": m["geheugen"], "kan": m["kan"], "oud": m["oud"],
            "adres": (adressen() or [""])[0], "aan": AAN, "schijven": s, "kopie": werk.stand() if werk else None, "start": lees_json(os.path.join(ROOT, "start.json"), None)}


class Aanmelden:
    """Het adres waar de app het kastje iets geeft: alleen op het kastje zelf, achter de voordeur (Caddy) met het certificaat dat de app al kent."""

    def __init__(self, vinger, klaar):
        self.vinger, self.klaar, self.bezig = vinger, klaar, threading.Lock()
        zelf = self

        class Loket(http.server.BaseHTTPRequestHandler):
            timeout = 20
            server_version, sys_version = "kastje", ""

            def log_message(self, *a):
                pass

            def antwoord(self, code, j):
                b = json.dumps(j).encode()
                self.send_response(code)
                for k, v in (("Content-Type", "application/json"), ("Content-Length", str(len(b))), ("Cache-Control", "no-store"), ("Connection", "close")):
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(b)

            def do_POST(self):
                n = self.headers.get("Content-Length") or ""
                # Een website in de browser van iemand in huis mag dit niet kunnen: die kan deze kop niet meesturen zonder eerst te vragen.
                if self.path != "/kastje/aanmelden" or self.headers.get("X-Eigen-Cloud") != "app" or self.headers.get("Origin") or not n.isdigit() or int(n) > 2048:
                    return self.antwoord(400, {"fout": "onbekend"})
                try:
                    j = json.loads(self.rfile.read(int(n)))
                except ValueError:
                    j = None
                self.antwoord(*zelf.meld(j if isinstance(j, dict) else {}))
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", POORT), Loket)
        self.server.daemon_threads = True
        self.poort = self.server.server_port
        if not POORT:
            schrijf(ROOT, "poort", str(self.poort))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def meld(self, j):
        cloud, code = netjes(j.get("cloud")), j.get("code")
        if not cloud or not isinstance(code, str) or not re.fullmatch(r"[0-9a-f]{64}", code):
            return 400, {"fout": "onbekend"}
        if not self.bezig.acquire(blocking=False):
            return 409, {"fout": "bezig"}
        try:
            if gekoppeld() or eigen_cloud():
                return 409, {"fout": "bezet"}
            geheim, lijn = secrets.token_hex(32), Lijn(cloud)
            for poging in (1, 2, 3):  # kwam het antwoord niet aan, dan mag hetzelfde geheim het nog eens vragen
                try:
                    with lijn.vraag("POST", "/api/thuiskastje/aanmelden", {"code": code, "geheim": geheim, "vinger": self.vinger, "stand": vertel()}, goed=(200, 403), tijd=20) as r:
                        a = json.loads(r.read(65536) or b"{}")
                    break
                except (schijf.Mis, ValueError) as e:
                    zeg("aanmelden:", e)
                    tijd_zeker()  # met een klok die jaren achterloopt klopt geen enkel certificaat
                    if poging == 3:
                        return 502, {"fout": "cloud"}
                    time.sleep(1)
            if r.status == 403:
                return 403, {"fout": "code"}
            if not re.fullmatch(r"k-[0-9a-f]{12}", str(a.get("id"))):
                return 502, {"fout": "cloud"}
            schrijf(ROOT, "koppeling.json", json.dumps({"cloud": cloud, "id": a["id"], "geheim": geheim, "op": int(time.time() * 1000)}), 0o600)
            zeg("aangemeld bij", cloud)
            threading.Timer(1, self.klaar).start()  # eerst het antwoord aan de app
            return 200, {"ok": True}
        finally:
            self.bezig.release()


def opnieuw():
    """Begin opnieuw als het andere soort kastje. Zo hoeft er nergens iets half gestopt te worden."""
    sys.stdout.flush()
    os.execv(sys.executable, [sys.executable, "-I", os.path.join(HIER, "kastje.py")])


# ───────── Meedoen ─────────

class Lid:
    def __init__(self, k, scherm):
        self.starten = threading.Lock()
        self.lijn, self.scherm, self.werk, self.schijf_van = Lijn(k["cloud"], f"{k['id']}.{k['geheim']}"), scherm, None, None
        self.rol, self.nu, self.was = lees_json(ROL, {}), None, None

    def schijf_klaar(self, keus):
        """De schijf staat klaar. Dan zorgen we meteen dat de computer voortaan vanzelf start; mislukt dat, dan gaat het kopiëren gewoon door."""
        if self.schijf_van != keus:
            self.schijf_van = keus
            self.start_na()

    def start_na(self):
        with self.starten:  # de kopie en het dagelijkse onderhoud kunnen dit tegelijk vragen
            self._start_na()

    def _start_na(self):
        try:
            hoe = "schijf" if self.schijf_van and schijf.start_klaar(self.schijf_van["id"]) else "uefi" if schijf.uefi_klaar() else None
            schrijf(ROOT, "start.json", json.dumps(hoe))
        except Exception as e:
            zeg("starten:", type(e).__name__, e)

    def __getattr__(self, naam):
        return getattr(self.lijn, naam)

    def neem_rol(self, a):
        """Wat de cloud vraagt. Alleen iets uit de vaste lijst dat dit kastje ook aankan; de rest negeren we."""
        rol, s = a.get("rol"), a.get("schijf")
        if rol is not None and (rol not in ROLLEN or rol not in machine()["kan"]):
            zeg("onbekende rol:", str(rol)[:40])
            return
        nieuw = {"rol": rol, "schijf": {k: s.get(k) for k in ("id", "bytes", "wissen", "keuze")} if isinstance(s, dict) else None, "dagen": a["dagen"] if isinstance(a.get("dagen"), int) else 0}
        anders = (nieuw["rol"], nieuw["schijf"]) != (self.rol.get("rol"), self.rol.get("schijf"))
        if nieuw != self.rol:
            schrijf(ROOT, "rol.json", json.dumps(nieuw), 0o600)
            self.rol = nieuw
        if anders and self.werk:
            self.werk.stop()
            self.werk = None
            schijf.ontkoppel()
        if self.werk:
            self.werk.rol = nieuw
        self.begin()
        if a.get("nu") and a["nu"] != self.nu and self.werk:
            self.nu = a["nu"]
            self.werk.nu_meteen()

    def begin(self):
        if self.rol.get("rol") in ROLLEN and (not self.werk or not self.werk.is_alive()):
            self.werk = ROLLEN[self.rol["rol"]](self, self.rol)
            self.werk.start()

    def ronde(self):
        """Vertelt hoe het gaat en hoort wat er moet gebeuren. Geeft hoelang tot de volgende keer."""
        if self.lijn.weg:
            raise Weg()
        with self.lijn.vraag("POST", "/api/thuiskastje/stand", vertel(self.lijn.cloud, self.werk), tijd=30) as r:
            a = json.loads(r.read(65536))
        if not isinstance(a, dict):
            raise ValueError("onverwacht antwoord")
        self.neem_rol(a)
        fase = self.werk.fase if self.werk else None
        if self.werk and fase != self.was and self.was is not None:
            self.was = fase
            return 2  # er veranderde iets: dat mag de eigenaar meteen zien
        self.was = fase or ""
        return min(300, max(5, int(a.get("elke") or 60)))

    def vergeet(self):
        """Weg uit de cloud: het geheim gaat weg, de kopie op de schijf blijft staan."""
        zeg("dit kastje hoort niet meer bij de cloud")
        if self.werk:
            self.werk.stop()
        schijf.ontkoppel(hard=True)
        for f in (KOPPELING, ROL, os.path.join(ROOT, "start.json")):
            if os.path.exists(f):
                os.unlink(f)

    def draai(self, elke_keer=lambda: None):
        self.begin()
        pauze, onderhoud = 5, time.monotonic() + 3600
        while True:
            try:
                wacht, pauze = self.ronde(), 5
                self.scherm.zet(lijn=True)
            except Weg:
                self.vergeet()
                return
            except (schijf.Mis, ValueError, OSError) as e:
                if pauze == 5:
                    zeg("geen antwoord van de cloud:", e)
                wacht, pauze = pauze, min(60, pauze * 2)
                self.scherm.zet(lijn=False)
                tijd_zeker()  # loopt de klok jaren achter, dan klopt geen enkel certificaat
            s = self.werk.stand() if self.werk else {}
            self.scherm.zet(rol=self.rol.get("rol"), werk=s.get("fase"), reden=s.get("reden"), heel=s.get("heel"), deel=int(100 * s["bytes"] / s["totaalBytes"]) if s.get("totaalBytes") else 0)
            if time.monotonic() > onderhoud:
                onderhoud = time.monotonic() + DAG
                self.start_na()
            elke_keer()
            time.sleep(SNEL or wacht)
