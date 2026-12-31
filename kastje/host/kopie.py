"""
De rol "kopie": haalt een versleutelde kopie van je hele cloud op en bewaart die op een schijf in het kastje (kastje/LEESMIJ.md, "Een kopie van je cloud").

De kopie ziet er precies zo uit als die op een NAS, dus terughalen gaat met hetzelfde programma (src/zekerheid/terughalen.ts). Wat er in de cloud weg is of
overschreven wordt, gaat hier opzij naar `.oud/<dag>/` en blijft daar staan tot zijn einddatum. Die datum bepaalt het kastje zelf, minstens dertig dagen
later, en hij kan daarna alleen nog opschuiven. Wie de cloud overneemt kan de kopie dus niet leegmaken en niet sneller laten verlopen.

Is de schijf vol, dan komt er niets nieuws bij. Er gaat nooit iets weg wat nog niet over zijn datum is.
Alleen de standaardbibliotheek van Python, zodat het ook draait op een computer waar de cloud zelf niet op kan.
"""
import ctypes, errno, hashlib, os, re, shutil, sqlite3, threading, time
from concurrent.futures import ThreadPoolExecutor, FIRST_COMPLETED, wait
from basis import DAG, tijd_zeker, zeg
import schijf

MINSTENS_DAGEN, VEEL_DAGEN, VEEL_DEEL, VEEL_MIN = 30, 180, 0.3, 50
OUD, BEZIG = ".oud", ".bezig"
SNAP, SEG = re.compile(r"^db/snapshots/(\d+)-(\d+)-(\d+)\.snap$"), re.compile(r"^db/segments/(\d+)-(\d+)-\d+-\d+\.seg$")
TEGELIJK = 4
NALEZEN = float(os.environ.get("EIGEN_NALEZEN", "1200"))  # zoveel seconden per ronde kijkt hij of wat er staat nog klopt
RONDE = float(os.environ.get("EIGEN_KOPIE_RONDE", str(6 * 3600)))


class Stop(Exception):
    pass


def veilig(sleutel):
    """De naam wordt een plek op de schijf. Dus nooit iets wat daarbuiten wijst, of naar onze eigen mappen."""
    return 0 < len(sleutel) <= 1000 and not sleutel.startswith(".") and all(d and d not in (".", "..") and len(d.encode()) <= 250 for d in sleutel.split("/")) and not re.search(r"[\x00-\x1f\x7f\\]", sleutel)


def kenmerk(sleutel, bytes_):
    """Zo rekent de cloud het uit voor alles wat nooit van inhoud verandert (etag in src/zekerheid/thuiskopie.ts)."""
    return hashlib.sha256(f"{sleutel}|{bytes_}|".encode()).hexdigest()[:32]


def som(pad):
    h, n = hashlib.sha256(), 0
    with open(pad, "rb") as f:
        try:
            os.posix_fadvise(f.fileno(), 0, 0, os.POSIX_FADV_DONTNEED)  # van de schijf zelf lezen, niet uit het geheugen
        except OSError:
            pass
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
            n += len(b)
    return h.hexdigest(), n


def naar_schijf(basis):
    """Alles echt op de schijf, en een fout als dat niet lukte. Anders dan os.sync(), die zegt daar niets over."""
    fd = os.open(basis, os.O_RDONLY | os.O_DIRECTORY)
    try:
        if ctypes.CDLL(None, use_errno=True).syncfs(fd):
            raise OSError(ctypes.get_errno(), "schrijven naar de schijf mislukt")
    finally:
        os.close(fd)


def volgorde(sleutel):
    """Past niet alles, dan eerst waar je het meest aan hebt: de nieuwste volledige back-up, dan de wijzigingen, dan de bestanden, dan het programma."""
    s = SNAP.match(sleutel)
    if "/" not in sleutel:
        return (0, 0)
    if s:
        return (1, -int(s[3]))
    return ({"db": 2, "blobs": 3}.get(sleutel.split("/")[0], 4), 0)


class Kopie:
    """Eén map met een kopie, met de lijst van wat erin staat ernaast."""

    def __init__(self, basis, slot, cloud="", nu=time.time):
        self.basis, self.slot, self.nu, self.vorige = basis, slot, nu, (0, 0, None)
        self.map = os.path.join(basis, f"kopie-{slot}")
        index = os.path.join(basis, f"index-{slot}.sqlite")
        os.makedirs(os.path.join(self.map, BEZIG), mode=0o700, exist_ok=True)
        for f in os.listdir(os.path.join(self.map, BEZIG)):
            os.unlink(os.path.join(self.map, BEZIG, f))
        self.db = self._open(index)
        self._zet("cloud", cloud)
        if not self._zet("compleet"):
            self._neem_over()
        self._losse_oude()

    def _open(self, index):
        for poging in (1, 2):
            db = sqlite3.connect(index, isolation_level=None, check_same_thread=False)
            try:
                db.execute("PRAGMA journal_mode=WAL")
                db.execute("PRAGMA synchronous=FULL")
                if db.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                    raise sqlite3.DatabaseError("index beschadigd")
                db.executescript("""
CREATE TABLE IF NOT EXISTS bestand (sleutel TEXT PRIMARY KEY, bytes INTEGER, kenmerk TEXT, som TEXT, op REAL, gelezen REAL) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS bestand_gelezen ON bestand (gelezen);
CREATE TABLE IF NOT EXISTS oud (plek TEXT PRIMARY KEY, bytes INTEGER, opzij REAL, tot REAL) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS oud_tot ON oud (tot);
CREATE TABLE IF NOT EXISTS zet (naam TEXT PRIMARY KEY, waarde TEXT) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS lijst (sleutel TEXT PRIMARY KEY, bytes INTEGER, kenmerk TEXT) WITHOUT ROWID;""")
                return db
            except sqlite3.DatabaseError as e:
                db.close()
                if poging == 2 or isinstance(e, sqlite3.OperationalError):
                    raise
                # De lijst is kapot, de bestanden niet. Opzij ermee; _neem_over maakt een nieuwe uit wat er staat.
                zeg("de lijst van de kopie is beschadigd en wordt opnieuw gemaakt:", e)
                for x in ("", "-wal", "-shm"):
                    if os.path.exists(index + x):
                        os.replace(index + x, f"{index}.stuk{x}")

    def _zet(self, naam, waarde=None):
        if waarde is not None:
            self.db.execute("INSERT INTO zet VALUES (?,?) ON CONFLICT (naam) DO UPDATE SET waarde = excluded.waarde", (naam, str(waarde)))
            return waarde
        r = self.db.execute("SELECT waarde FROM zet WHERE naam = ?", (naam,)).fetchone()
        return r[0] if r else None

    def getal(self, naam):
        return float(self._zet(naam) or 0)

    def pad(self, sleutel):
        return os.path.join(self.map, sleutel)

    def _alles(self, onder):
        for map_, mappen, bestanden in os.walk(onder):
            if onder == self.map and map_ == onder:
                mappen[:] = [m for m in mappen if not m.startswith(".")]
            for f in bestanden:
                yield os.path.join(map_, f)

    def _neem_over(self):
        """Er staan bestanden, maar de lijst ontbreekt: opnieuw maken uit wat er staat. Zo hoeft niet alles nog eens over het internet."""
        nu = self.nu()
        for p in self._alles(self.map):
            sleutel = os.path.relpath(p, self.map)
            if veilig(sleutel) and not self.db.execute("SELECT 1 FROM bestand WHERE sleutel = ?", (sleutel,)).fetchone():
                h, n = som(p)
                self.db.execute("INSERT INTO bestand VALUES (?,?,?,?,?,?)", (sleutel, n, kenmerk(sleutel, n), h, os.stat(p).st_mtime, nu))
        self._zet("compleet", 1)

    def _losse_oude(self):
        """Ging de stroom eraf terwijl iets opzij ging, dan staat het er zonder einddatum. Die krijgt het alsnog."""
        nu, top = self.nu(), os.path.join(self.map, OUD)
        for p in self._alles(top):
            self.db.execute("INSERT OR IGNORE INTO oud VALUES (?,?,?,?)", (os.path.relpath(p, top), os.stat(p).st_size, nu, nu + MINSTENS_DAGEN * DAG))

    # ───────── Wat er hoort te staan ─────────

    def lees_lijst(self, regels):
        """De lijst van de cloud. Alleen een hele lijst telt: na een halve zou de rest weg lijken te zijn."""
        self.db.execute("BEGIN IMMEDIATE")
        try:
            self.db.execute("DELETE FROM lijst")
            n, eind = 0, None
            for r in regels:
                if eind is not None:
                    raise schijf.Mis("opslag", "er staat nog iets na het einde van de lijst")
                r = r.rstrip("\n")
                if r.startswith("einde "):
                    eind = int(r[6:])
                    continue
                m = re.fullmatch(r"(\d{1,15}) ([0-9a-f]{32}) (.+)", r)
                if not m or not veilig(m[3]):
                    raise schijf.Mis("opslag", "onverwachte regel in de lijst")
                self.db.execute("INSERT INTO lijst VALUES (?,?,?)", (m[3], int(m[1]), m[2]))
                n += 1
            if eind != n:
                raise schijf.Mis("verbinding", "de lijst is niet compleet")
            self.db.execute("COMMIT")
        except BaseException:
            self.db.execute("ROLLBACK")
            raise
        return n

    def nieuw(self):
        r = self.db.execute("SELECT l.sleutel, l.bytes, l.kenmerk FROM lijst l LEFT JOIN bestand b ON b.sleutel = l.sleutel WHERE b.sleutel IS NULL OR b.kenmerk <> l.kenmerk").fetchall()
        return sorted(r, key=lambda x: volgorde(x[0]))

    # ───────── Opzij, met een einddatum ─────────

    def termijn(self, dagen):
        """Zo lang blijft staan wat vandaag opzij gaat. De cloud kan het langer maken, nooit korter dan dertig dagen."""
        dagen = max(MINSTENS_DAGEN, int(dagen or 0))
        return max(dagen, VEEL_DAGEN) if self.nu() - self.getal("veel") < DAG else dagen

    def langer(self, dagen):
        """Kiest de eigenaar langer, dan geldt dat ook voor wat al opzij staat. Andersom niet."""
        dagen = max(MINSTENS_DAGEN, int(dagen or 0))
        if dagen != self.getal("dagen"):
            self.db.execute("UPDATE oud SET tot = max(tot, opzij + ?)", (dagen * DAG,))
            self._zet("dagen", dagen)

    def opzij(self, sleutel, dagen):
        nu, p = self.nu(), self.pad(sleutel)
        if os.path.isfile(p) and not os.path.islink(p):
            dag = time.strftime("%Y-%m-%d", time.gmtime(nu))
            naar = os.path.join(self.map, OUD, dag, sleutel)
            if os.path.lexists(naar):
                os.unlink(p)  # van elke dag blijft de eerste vorige inhoud staan; die kan niemand daarna nog vervangen
            else:
                os.makedirs(os.path.dirname(naar), mode=0o700, exist_ok=True)
                self.db.execute("INSERT OR REPLACE INTO oud VALUES (?,?,?,?)", (f"{dag}/{sleutel}", os.stat(p).st_size, nu, nu + self.termijn(dagen) * DAG))
                os.replace(p, naar)
        self.db.execute("DELETE FROM bestand WHERE sleutel = ?", (sleutel,))

    def ruim_op(self, dagen):
        """Alleen wat over zijn einddatum is. Weten we niet zeker hoe laat het is, dan blijft alles staan."""
        nu = self.nu()
        if not tijd_zeker() or nu < self.getal("laatst"):
            return 0
        self._zet("laatst", nu)
        weg = self.db.execute("SELECT plek, bytes FROM oud WHERE tot < ?", (nu,)).fetchall()
        for plek, _ in weg:
            self._weg(os.path.join(self.map, OUD, plek), os.path.join(self.map, OUD))
            self.db.execute("DELETE FROM oud WHERE plek = ?", (plek,))
        return sum(b for _, b in weg) + self._dun_uit(dagen)

    def _weg(self, p, tot):
        try:
            os.unlink(p)
        except FileNotFoundError:
            pass
        p = os.path.dirname(p)
        while p.startswith(tot + os.sep):
            try:
                os.rmdir(p)
            except OSError:
                break
            p = os.path.dirname(p)

    def _dun_uit(self, dagen):
        """
        De volledige back-ups die de cloud niet meer noemt. Van de laatste tijd (de termijn bij Regels) moet je naar elke dag terug kunnen: daarvoor is de
        eerste van elke week genoeg, zolang alle wijzigingen ertussen er ook staan. Ontbreekt daar iets, dan blijven ze allemaal.
        """
        nu, veel = self.nu(), self.getal("veel")
        grens = nu - max(MINSTENS_DAGEN, int(dagen or 0)) * DAG
        if veel and nu - veel < VEEL_DAGEN * DAG:
            grens = min(grens, veel - DAG)
        snaps, segs = [], []
        for sleutel, bytes_, op, genoemd in self.db.execute("SELECT b.sleutel, b.bytes, b.op, l.sleutel IS NOT NULL FROM bestand b LEFT JOIN lijst l ON l.sleutel = b.sleutel WHERE b.sleutel LIKE 'db/%'"):
            s, g = SNAP.match(sleutel), SEG.match(sleutel)
            if s:
                snaps.append((op, int(s[1]), sleutel, bytes_, genoemd))
            elif g:
                segs.append((int(g[1]), int(g[2]), sleutel, bytes_, op, genoemd))
        snaps.sort()
        segs.sort()
        ervoor = [i for i, s in enumerate(snaps) if s[0] <= grens]
        if not ervoor:
            return 0
        anker = ervoor[-1]
        weg = [s for s in snaps[:anker] if not s[4]]
        houd = snaps[anker]

        def sluit_aan(van, naar):
            tot = van
            for a, b, *_ in segs:
                if a > tot + 1:
                    break
                tot = max(tot, b)
            return tot >= naar
        for i, s in enumerate(snaps[anker + 1:], anker + 1):
            if not s[4] and i < len(snaps) - 1 and s[0] - houd[0] < 6.5 * DAG and sluit_aan(houd[1], s[1]) and sluit_aan(houd[1], snaps[i + 1][1]):
                weg.append(s)
            else:
                houd = s
        blijft = min(s[1] for s in snaps if s not in weg)
        klaar = [(s[2], s[3]) for s in weg] + [(g[2], g[3]) for g in segs if g[1] <= blijft and g[4] < grens and not g[5]]
        for sleutel, _ in klaar:
            self.db.execute("DELETE FROM bestand WHERE sleutel = ?", (sleutel,))
            self._weg(self.pad(sleutel), self.map)
        return sum(b for _, b in klaar)

    # ───────── Erbij ─────────

    def plaats(self, sleutel, tmp, bytes_, kenmerk_, som_, dagen):
        """Zet een heel opgehaald bestand op zijn plek. Wat er stond gaat opzij, behalve als het beschadigd was."""
        was = self.db.execute("SELECT kenmerk FROM bestand WHERE sleutel = ?", (sleutel,)).fetchone()
        p, nu = self.pad(sleutel), self.nu()
        hersteld = bool(was) and was[0] == ""
        if not hersteld and os.path.lexists(p):
            self.opzij(sleutel, dagen)
        os.makedirs(os.path.dirname(p), mode=0o700, exist_ok=True)
        os.replace(tmp, p)
        self.db.execute("INSERT OR REPLACE INTO bestand VALUES (?,?,?,?,?,?)", (sleutel, bytes_, kenmerk_, som_, nu, nu))
        if hersteld:
            self._zet("hersteld", int(self.getal("hersteld")) + 1)

    def verdwenen(self, dagen):
        """
        Wat de cloud niet meer noemt gaat opzij. Was er ineens heel veel weg, dan bewaren we dat een half jaar en zegt Gezondheid het: dat kan een inbraak zijn.
        De back-ups van de database blijven op hun plek staan, want daarmee ga je terug naar een eerdere dag (_dun_uit ruimt ze later op).
        """
        weg = [r[0] for r in self.db.execute("SELECT b.sleutel FROM bestand b LEFT JOIN lijst l ON l.sleutel = b.sleutel WHERE l.sleutel IS NULL AND b.sleutel NOT LIKE 'db/%'")]
        anders = self.db.execute("SELECT count(*) FROM bestand b JOIN lijst l ON l.sleutel = b.sleutel WHERE b.kenmerk <> l.kenmerk AND b.kenmerk <> '' AND b.sleutel LIKE 'blobs/%'").fetchone()[0]
        er = self.db.execute("SELECT count(*) FROM bestand WHERE sleutel LIKE 'blobs/%'").fetchone()[0]
        n = sum(1 for s in weg if s.startswith("blobs/")) + anders
        if n >= VEEL_MIN and n > er * VEEL_DEEL:
            zeg(f"ineens veel weg in de cloud: {n} van {er}")
            self._zet("veel", self.nu())
        self.db.execute("BEGIN IMMEDIATE")
        try:
            for s in weg:
                self.opzij(s, dagen)
        finally:
            self.db.execute("COMMIT")  # ook bij een fout: wat al opzij staat hoort zijn einddatum te hebben

    def lees_na(self, hoe_lang, stop=lambda: None):
        """Leest een deel van de kopie terug, wat het langst geleden is eerst. Klopt iets niet meer, dan halen we het de volgende keer opnieuw op."""
        begin, start = self.nu(), time.monotonic()
        mis = 0
        while time.monotonic() - start < hoe_lang:
            r = self.db.execute("SELECT sleutel, som, bytes FROM bestand WHERE gelezen < ? AND kenmerk <> '' ORDER BY gelezen LIMIT 50", (begin - 7 * DAG,)).fetchall()
            if not r:
                break
            for sleutel, hoort, bytes_ in r:
                stop()
                try:
                    goed = som(self.pad(sleutel)) == (hoort, bytes_)
                except OSError as e:
                    if e.errno not in (errno.EIO, errno.ENOENT, errno.EUCLEAN):
                        raise
                    goed = False
                if not goed:
                    mis += 1
                    zeg("beschadigd, wordt opnieuw opgehaald:", sleutel)
                self.db.execute("UPDATE bestand SET gelezen = ?, kenmerk = CASE WHEN ? THEN kenmerk ELSE '' END WHERE sleutel = ?", (self.nu(), goed, sleutel))
        return mis

    # ───────── Hoe het ervoor staat ─────────

    def stand(self):
        q = lambda s: self.db.execute(s).fetchone()
        totaal, tbytes = q("SELECT count(*), coalesce(sum(bytes), 0) FROM lijst")
        er, ebytes = q("SELECT count(*), coalesce(sum(l.bytes), 0) FROM lijst l JOIN bestand b ON b.sleutel = l.sleutel AND b.kenmerk = l.kenmerk")
        n, b, tot = q("SELECT count(*), coalesce(sum(bytes), 0), min(tot) FROM oud")
        gelezen = q("SELECT min(gelezen) FROM bestand")[0]
        ms = lambda x: int(x * 1000) if x else None
        n, b, tot = n + self.vorige[0], b + self.vorige[1], min((x for x in (tot, self.vorige[2]) if x), default=None)
        return {"heel": int(self.getal("heel")) or None, "klaar": ms(self.getal("klaar")), "bestanden": er, "totaal": totaal, "bytes": ebytes, "totaalBytes": tbytes, "oud": {"bestanden": n, "bytes": b, "tot": ms(tot)},
                "veel": self.nu() - self.getal("veel") < 30 * DAG, "nagelezen": ms(gelezen), "hersteld": int(self.getal("hersteld"))}


def vrij(basis):
    """Wat er nog bij kan, met een beetje over: een schijf die helemaal vol is kan ook zijn eigen lijst niet meer bijwerken."""
    s = os.statvfs(basis)
    return s.f_bavail * s.f_frsize - max(min(10**9, s.f_blocks * s.f_frsize // 10), s.f_blocks * s.f_frsize // 50)


def oude_sleutels(basis, slot, cloud, nu, dagen, ruim):
    """
    Na een inbraak krijgt de cloud nieuwe sleutels, en begint de kopie in een nieuwe map. De oude blijft minstens een half jaar staan, en gaat pas weg als de
    nieuwe helemaal compleet is (`ruim`). De kopie van een andere cloud op dezelfde schijf blijft altijd staan. Geeft (bestanden, bytes, eerste einddatum).
    """
    bestanden, bytes_, eerst = 0, 0, None
    for f in os.listdir(basis):
        m = re.fullmatch(r"kopie-([0-9a-f]{8,40})", f)
        index = m and os.path.join(basis, f"index-{m[1]}.sqlite")
        if not m or m[1] == slot or not os.path.exists(index):
            continue
        k = sqlite3.connect(index, isolation_level=None)
        try:
            z = dict(k.execute("SELECT naam, waarde FROM zet"))
            if z.get("cloud") != cloud:
                continue
            if "gesloten" not in z:
                k.execute("INSERT INTO zet VALUES ('gesloten', ?)", (str(nu),))
            tot = float(z.get("gesloten", nu)) + max(VEEL_DAGEN, int(dagen or 0)) * DAG
            n, b = k.execute("SELECT count(*), coalesce(sum(bytes), 0) FROM bestand").fetchone()
        except sqlite3.DatabaseError:
            continue
        finally:
            k.close()
        if ruim and nu > tot:
            zeg("de kopie met de vorige sleutels gaat weg:", f)
            shutil.rmtree(os.path.join(basis, f), ignore_errors=True)
            for x in ("", "-wal", "-shm"):
                if os.path.exists(index + x):
                    os.unlink(index + x)
        else:
            bestanden, bytes_, eerst = bestanden + n, bytes_ + b, min(eerst or tot, tot)
    return bestanden, bytes_, eerst


class Kopieer(threading.Thread):
    """Doet het werk naast de lijn met de cloud, zodat het kastje altijd kan vertellen hoe ver het is."""

    def __init__(self, lijn, rol):
        super().__init__(daemon=True)
        self.lijn, self.rol = lijn, rol
        self.fase, self.reden, self.tekort, self.kopie = "wacht", None, 0, None
        self.wek, self.uit, self.slot_ = threading.Event(), threading.Event(), threading.Lock()
        self.laatste, self.leesfout = {}, False

    def zet(self, fase, reden=None):
        self.fase, self.reden = fase, reden

    def nu_meteen(self):
        self.wek.set()

    def stop(self, wacht=60):
        self.uit.set()
        self.wek.set()
        if self.is_alive():
            self.join(wacht)

    def _ga_door(self):
        if self.uit.is_set():
            raise Stop()

    def stand(self):
        """Mag nooit wachten op het werk: anders hoort de cloud niets zolang er een groot bestand onderweg is."""
        k, l = self.kopie, self.laatste
        if k and self.slot_.acquire(timeout=2):
            try:
                l = self.laatste = {**k.stand(), "vrij": max(0, vrij(schijf.KOPIE))}
            except (sqlite3.Error, OSError):
                pass
            finally:
                self.slot_.release()
        leeg = {"heel": None, "klaar": None, "bestanden": 0, "totaal": 0, "bytes": 0, "totaalBytes": 0, "vrij": None, "oud": {"bestanden": 0, "bytes": 0, "tot": None}, "veel": False, "nagelezen": None, "hersteld": 0}
        return {**leeg, **l, "fase": self.fase, "reden": self.reden, "tekort": self.tekort}

    def run(self):
        pauze = 60
        while not self.uit.is_set():
            self.wek.clear()
            try:
                self.ronde()
                straks, pauze = RONDE, 60
            except Stop:
                break
            except schijf.Mis as e:
                zeg("kopie:", e.reden, e)
                if e.reden == "klok":  # net aan: dat komt vanzelf goed, en is dan nog geen fout
                    if time.monotonic() > 600:
                        self.zet("mis", e.reden)
                    self.wek.wait(20)
                    continue
                self.zet("mis", e.reden)
                straks, pauze = min(pauze, RONDE), min(3600, pauze * 2)
            except (OSError, sqlite3.Error) as e:
                zeg("kopie:", type(e).__name__, e)
                weg = not schijf.zoek(self.rol["schijf"]["id"])
                self.zet("mis", "schijf-weg" if weg else "schrijven")
                self.leesfout = self.leesfout or (isinstance(e, OSError) and e.errno == errno.EIO and not weg)
                self._dicht()
                straks, pauze = min(pauze, RONDE), min(3600, pauze * 2)
            except Exception as e:  # een fout van ons mag het kastje niet stilzetten
                zeg("kopie:", type(e).__name__, e)
                self.zet("mis", "opslag")
                straks, pauze = min(pauze, RONDE), min(3600, pauze * 2)
            self.wek.wait(straks)
        self._dicht()

    def _dicht(self):
        with self.slot_:
            if self.kopie:
                try:
                    self.kopie.db.close()
                except sqlite3.Error:
                    pass
            self.kopie = None

    def ronde(self):
        keus, dagen = self.rol["schijf"], self.rol.get("dagen")
        if not tijd_zeker():  # anders kloppen de einddatums niet
            raise schijf.Mis("klok", "nog niet zeker hoe laat het is")
        if self.fase in ("wacht", "mis"):
            self.zet("schijf")
        if keus.get("wissen") and schijf.gewist(keus["keuze"]) != "klaar":
            self.zet("wissen")
            schijf.wis(keus)
        schijf.koppel(keus, self.lijn.cloud)
        self.lijn.schijf_klaar(keus)
        self._ga_door()
        self.zet("kijken")
        for _ in range(3):  # stond een bestand er net niet meer, dan is er intussen een nieuwe lijst
            if not self._haal(dagen):
                break
        else:
            raise schijf.Mis("opslag", "de lijst verandert steeds")

    def _haal(self, dagen):
        with self.lijn.vraag("GET", "/api/thuiskastje/lijst", tijd=600) as r:
            slot = r.headers.get("x-kopie-slot") or ""
            if not re.fullmatch(r"[0-9a-f]{8,40}", slot):
                raise schijf.Mis("opslag", "de cloud zegt niet welke sleutels hij heeft")
            if not self.kopie or self.kopie.slot != slot:
                self._dicht()
                nieuw = Kopie(schijf.KOPIE, slot, self.lijn.cloud)
                with self.slot_:
                    self.kopie = nieuw
            k = self.kopie
            with self.slot_:
                k.lees_lijst(x.decode() for x in r)
        with self.slot_:
            k.langer(dagen)
            k.verdwenen(dagen)
            k.ruim_op(dagen)
            k.vorige = oude_sleutels(schijf.KOPIE, slot, self.lijn.cloud, k.nu(), dagen, False)
            werk = k.nieuw()
        self.zet("halen")
        verlopen, later, self.tekort = 0, 0, 0
        ruimte, onderweg, i, bewaard = vrij(schijf.KOPIE), {}, 0, time.monotonic()
        klaar = []

        def bewaar():
            """Eerst zeker weten dat het op de schijf staat, dan pas opschrijven dat we het hebben."""
            nonlocal bewaard
            if klaar:
                naar_schijf(schijf.KOPIE)
                with self.slot_:
                    k.db.execute("BEGIN IMMEDIATE")
                    try:
                        for x in klaar:
                            k.plaats(*x, dagen)
                        k.db.execute("COMMIT")
                    except BaseException:
                        k.db.execute("ROLLBACK")
                        raise
                klaar.clear()
            bewaard = time.monotonic()
        with ThreadPoolExecutor(TEGELIJK) as ploeg:
            try:
                while i < len(werk) or onderweg:
                    self._ga_door()
                    while i < len(werk) and len(onderweg) < TEGELIJK:
                        sleutel, bytes_, kenmerk_ = werk[i]
                        i += 1
                        if bytes_ + 65536 > ruimte:
                            self.tekort += bytes_ + 65536
                            continue
                        ruimte -= bytes_ + 65536
                        onderweg[ploeg.submit(self._een, k, sleutel, bytes_)] = (sleutel, bytes_, kenmerk_)
                    af, _ = wait(onderweg, timeout=5, return_when=FIRST_COMPLETED)
                    for f in af:
                        sleutel, bytes_, kenmerk_ = onderweg.pop(f)
                        r = f.result()
                        if r == "weg":
                            verlopen += 1
                        elif r == "later":
                            later += 1
                        else:
                            klaar.append((sleutel, r[0], r[1], kenmerk_, r[2]))
                    if len(klaar) >= 200 or time.monotonic() - bewaard > 20:
                        bewaar()
                        ruimte = vrij(schijf.KOPIE) - sum(b + 65536 for _, b, _ in onderweg.values())
            finally:
                for f in onderweg:
                    f.cancel()
                if onderweg:
                    self.lijn.breek_af()
        bewaar()
        if verlopen:
            return True
        nu = time.time()
        with self.slot_:
            if not later and not self.tekort:
                snaps = [int(m[3]) for (s,) in k.db.execute("SELECT sleutel FROM lijst WHERE sleutel LIKE 'db/snapshots/%'") if (m := SNAP.match(s))]
                if snaps:
                    k._zet("heel", max(snaps))
                k._zet("klaar", nu)
                k.vorige = oude_sleutels(schijf.KOPIE, slot, self.lijn.cloud, nu, dagen, True)
        if later:
            raise schijf.Mis("opslag", f"{later} bestanden zijn nu niet te lezen")
        # Alles wat al opzij stond en over datum is, is dan al weg: meer ruimte is er niet zonder iets te verliezen.
        self.zet("vol" if self.tekort else "klaar")
        mis, start = 0, time.monotonic()
        while time.monotonic() - start < NALEZEN and not self.wek.is_set():
            with self.slot_:
                was = k.db.execute("SELECT count(*) FROM bestand WHERE gelezen < ? AND kenmerk <> ''", (time.time() - 7 * DAG,)).fetchone()[0]
                mis += k.lees_na(1, self._ga_door) if was else 0
            if not was:
                break
            time.sleep(0.05)
        return mis > 0

    def _een(self, k, sleutel, bytes_):
        """Eén bestand, in een tijdelijke naam op dezelfde schijf. Geeft (plek, grootte, som), "weg" of "later"."""
        self._ga_door()
        try:
            r = self.lijn.vraag("GET", "/api/thuiskastje/bestand", naam=sleutel, goed=(200, 404, 503))
        except Exception:
            self._ga_door()
            raise
        with r:
            if r.status != 200:
                r.read()
                return "weg" if r.status == 404 else "later"
            lang = r.length
            if lang is None or lang > max(bytes_, 1) + 64 * 1024 * 1024:
                raise schijf.Mis("opslag", "een bestand is groter dan de lijst zei")
            tmp, h, n = os.path.join(k.map, BEZIG, hashlib.sha256(sleutel.encode()).hexdigest()[:40]), hashlib.sha256(), 0
            fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
            with os.fdopen(fd, "wb") as f:
                while b := r.read(1 << 18):
                    if self.uit.is_set():
                        raise Stop()
                    f.write(b)
                    h.update(b)
                    n += len(b)
        if n != lang:
            raise schijf.Mis("verbinding", "een bestand kwam niet helemaal aan")
        return tmp, n, h.hexdigest()
