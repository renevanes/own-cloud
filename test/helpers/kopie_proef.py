"""De regels van kopie.py met een eigen klok. Hoort bij test/kastje-kopie.test.ts."""
import os, sys
sys.dont_write_bytecode = True
host, tmp = sys.argv[1:3]
sys.path.insert(0, host)
import basis, kopie, schijf
from kopie import DAG, Kopie, kenmerk

kopie.tijd_zeker = lambda: zeker[0]
zeker, klok = [True], [1.8e9]
os.makedirs(tmp, exist_ok=True)


def maak(naam="a" * 16, cloud="https://a.test"):
    return Kopie(tmp, naam, cloud, nu=lambda: klok[0])


def ronde(k, er, dagen=30):
    """Een ronde met deze bestanden in de cloud: {naam: inhoud}."""
    k.lees_lijst([f"{len(v)} {kenmerk(s, len(v))} {s}\n" for s, v in er.items()] + [f"einde {len(er)}\n"])
    k.langer(dagen)
    k.verdwenen(dagen)
    k.ruim_op(dagen)
    for i, (s, n, e) in enumerate(k.nieuw()):
        t = os.path.join(k.map, ".bezig", str(i))
        open(t, "w").write(er[s])
        k.plaats(s, t, n, e, kopie.som(t)[0], dagen)


def er(k, *p):
    return os.path.exists(os.path.join(k.map, *p))


def oud(k):
    return sorted(f for _, _, l in os.walk(os.path.join(k.map, ".oud")) for f in l)


# De tijd van buiten: er moeten er twee gelijk lopen, en een antwoord uit een voorraad van uren geleden telt niet mee.
assert basis.klok_uit([1000, 40000, 40010]) == 40010 and basis.klok_uit([1000, 40000, None]) is None and basis.klok_uit([]) is None

k = maak()
veel = {f"blobs/files/{i}": "x" * (i + 1) for i in range(200)}
ronde(k, veel)
assert k.stand()["bestanden"] == 200 and not k.nieuw()

# Eén bestand weg. De cloud vraagt om 1 dag bewaren; het blijven er dertig.
een = {s: v for s, v in veel.items() if s != "blobs/files/7"}
ronde(k, een, dagen=1)
assert oud(k) == ["7"] and not er(k, "blobs/files/7")
klok[0] += 29 * DAG
ronde(k, een, dagen=1)
assert oud(k) == ["7"], "binnen dertig dagen gaat er niets weg"
# Langer kiezen geldt ook voor wat al opzij staat, en daarna weer korter niet.
ronde(k, een, dagen=90)
klok[0] += 40 * DAG
ronde(k, een, dagen=30)
assert oud(k) == ["7"], "korter kiezen telt niet met terugwerkende kracht"
klok[0] += 22 * DAG
zeker[0] = False
ronde(k, een)
assert oud(k) == ["7"], "zonder zekere klok gaat er niets weg"
zeker[0] = True
ronde(k, een)
assert oud(k) == [] and os.listdir(os.path.join(k.map, ".oud")) == [], "en dan pas gaat het weg"

# Ineens bijna alles weg: een half jaar, ook als er dertig dagen staat.
ronde(k, {"blobs/files/0": "x"})
assert len(oud(k)) == 198 and k.stand()["veel"]
klok[0] += 100 * DAG
ronde(k, {"blobs/files/0": "x"})
assert len(oud(k)) == 198 and not k.stand()["veel"]
klok[0] += 81 * DAG
ronde(k, {"blobs/files/0": "x"})
assert oud(k) == []

# Twee keer op een dag overschrijven: de eerste vorige inhoud blijft, want die kwam van voor die dag.
ronde(k, {"blobs/files/0": "yy"})
ronde(k, {"blobs/files/0": "zzz"})
p = os.path.join(k.map, ".oud", __import__("time").strftime("%Y-%m-%d", __import__("time").gmtime(klok[0])), "blobs/files/0")
assert open(p).read() == "x" and open(os.path.join(k.map, "blobs/files/0")).read() == "zzz"

# Een halve lijst, of een naam die ergens anders heen wijst, verandert niets.
for slecht in (["3 " + "a" * 32 + " blobs/x\n"], ["3 " + "a" * 32 + " ../x\n", "einde 1\n"], ["3 " + "a" * 32 + " .oud/x\n", "einde 1\n"], ["einde 2\n"], ["onzin\n", "einde 1\n"], ["einde 0\n", "3 " + "a" * 32 + " y\n"]):
    try:
        k.lees_lijst(slecht)
        assert False, slecht
    except schijf.Mis:
        pass
assert k.db.execute("SELECT count(*) FROM lijst").fetchone()[0] == 1

# De database: elke dag een back-up met wijzigingen, twee maanden lang. De cloud houdt er zeven; hier ga je naar elke dag van de laatste maand terug.
d = maak("b" * 16)
basis, begin = klok[0], None
for dag in range(75):
    klok[0] = basis + dag * DAG
    cloud = {f"db/snapshots/{n * 100:012d}-1-{int((basis + n * DAG) * 1000)}.snap": "s" * 50 for n in range(max(0, dag - 6), dag + 1)}
    cloud.update({f"db/segments/{n * 100 + 1:012d}-{n * 100 + 100:012d}-1-1.seg": "w" * 9 for n in range(max(0, dag - 6), dag)})
    ronde(d, cloud)
seqs = sorted(int(os.path.basename(s)[:12]) // 100 for (s,) in d.db.execute("SELECT sleutel FROM bestand WHERE sleutel LIKE 'db/snapshots/%'"))
segs = sorted(int(os.path.basename(s)[:12]) // 100 for (s,) in d.db.execute("SELECT sleutel FROM bestand WHERE sleutel LIKE 'db/segments/%'"))
assert seqs[0] <= 74 - 30 and seqs[-7:] == list(range(68, 75)) and len(seqs) < 16, seqs
assert segs == list(range(segs[0], 74)) and segs[0] <= seqs[0], (seqs, segs)
assert sorted(os.listdir(os.path.join(d.map, "db/snapshots")))[0].startswith(f"{seqs[0] * 100:012d}")
# Ontbreken er wijzigingen, dan blijven alle volledige back-ups.
g = maak("c" * 16)
for dag in range(60):
    klok[0] = basis + (100 + dag) * DAG
    ronde(g, {f"db/snapshots/{n * 100:012d}-1-{n}.snap": "s" for n in range(max(0, dag - 6), dag + 1)})
assert len(os.listdir(os.path.join(g.map, "db/snapshots"))) >= 31

# Een beschadigd bestand komt terug, zonder dat het kapotte bewaard wordt.
open(os.path.join(k.map, "blobs/files/0"), "w").write("kap")
klok[0] += 8 * DAG
assert k.lees_na(5) == 1 and [x[0] for x in k.nieuw()] == ["blobs/files/0"]
ronde(k, {"blobs/files/0": "zzz"})
assert open(os.path.join(k.map, "blobs/files/0")).read() == "zzz" and k.stand()["hersteld"] == 1

# De lijst kwijt of kapot: opnieuw gemaakt uit wat er staat, zonder iets op te halen, en wat opzij staat houdt een einddatum.
k.db.close()
open(os.path.join(tmp, f"index-{'a' * 16}.sqlite"), "wb").write(b"kapot" * 2000)
k = maak()
k.lees_lijst([f"3 {kenmerk('blobs/files/0', 3)} blobs/files/0\n", "einde 1\n"])
assert not k.nieuw()
klok[0] += 29 * DAG
k.ruim_op(30)
assert os.path.exists(p) == bool(oud(k))

# Nieuwe sleutels na een inbraak: de oude kopie blijft een half jaar, en die van een andere cloud altijd.
ander = maak("d" * 16, "https://ander.test")
ronde(ander, {"blobs/files/0": "van een ander"})
for x in (k, d, g, ander):
    x.db.close()
n = maak("e" * 16)
kopie.oude_sleutels(tmp, "e" * 16, "https://a.test", klok[0], 30, True)
klok[0] += 179 * DAG
b, _, tot = kopie.oude_sleutels(tmp, "e" * 16, "https://a.test", klok[0], 30, True)
assert b > 0 and tot > klok[0]
klok[0] += 2 * DAG
kopie.oude_sleutels(tmp, "e" * 16, "https://a.test", klok[0], 30, False)
assert os.path.isdir(os.path.join(tmp, "kopie-" + "a" * 16)), "niet zolang de nieuwe niet compleet is"
kopie.oude_sleutels(tmp, "e" * 16, "https://a.test", klok[0], 30, True)
assert sorted(f[6] for f in os.listdir(tmp) if f.startswith("kopie-")) == ["d", "e"]
n.db.close()

# Een volle schijf, met het echte werk erbij en een nagebootste cloud: eerst de nieuwste back-up, niets weg, en vanzelf verder als er weer ruimte is.
import io


class Antwoord(io.BytesIO):
    def __init__(self, inhoud, status=200, slot="f" * 16):
        super().__init__(inhoud)
        self.status, self.length, self.headers = status, len(inhoud), {"x-kopie-slot": slot}


class Lijn:
    cloud, stuk = "https://a.test", ()

    def vraag(self, hoe, pad, naam=None, **_):
        if pad.endswith("lijst"):
            return Antwoord(("".join(f"{len(v)} {kenmerk(s, len(v))} {s}\n" for s, v in cloud.items()) + f"einde {len(cloud)}\n").encode())
        gehaald.append(naam)
        return Antwoord(b"", 503) if naam in self.stuk else Antwoord(cloud[naam].encode()) if naam in cloud else Antwoord(b"", 404)

    def schijf_klaar(self, keus):
        pass

    def breek_af(self):
        pass


gehaald, ruimte = [], [2 * 65536 + 300 * 1000]
basis = schijf.KOPIE = os.path.join(tmp, "vol")
os.makedirs(basis)
schijf.koppel = lambda *a: None
kopie.NALEZEN = 0
kopie.vrij = lambda b: ruimte[0] - sum(os.path.getsize(os.path.join(m, f)) + 65536 for m, _, l in os.walk(b) for f in l if "index-" not in f and ".bezig" not in m)
ruimte[0] = 3 * 65536 + 700_000
cloud = {"blobs/files/groot": "g" * 500_000, "blobs/files/klein": "k" * 10, "db/snapshots/000000000100-1-1700000000000.snap": "a" * 300_000, "db/snapshots/000000000200-1-1800000000000.snap": "b" * 300_000}
w = kopie.Kopieer(Lijn(), {"rol": "kopie", "schijf": {"id": "x", "bytes": 1}, "dagen": 30})
w.ronde()
s = w.stand()
assert gehaald[0].endswith("1800000000000.snap") and s["fase"] == "vol" and s["heel"] is None and s["klaar"] is None, (gehaald, s)
assert "blobs/files/klein" in gehaald and "blobs/files/groot" not in gehaald and s["tekort"] == 500_000 + 65536 and s["bestanden"] == 3
# Nog voller: wat er staat blijft staan, ook wat in de cloud al weg is.
del cloud["blobs/files/klein"]
w.ronde()
assert os.path.exists(os.path.join(w.kopie.map, "db/snapshots/000000000100-1-1700000000000.snap")) and oud(w.kopie) == ["klein"] and w.stand()["fase"] == "vol"
# Een grotere schijf, en een bestand dat de cloud nu niet kan lezen: dan is de kopie nog niet compleet.
ruimte[0] = 10**9
Lijn.stuk = ("blobs/files/groot",)
try:
    w.ronde()
    assert False
except schijf.Mis as e:
    assert e.reden == "opslag" and w.stand()["heel"] is None
Lijn.stuk = ()
w.ronde()
s = w.stand()
assert (s["fase"], s["tekort"], s["heel"], s["bestanden"]) == ("klaar", 0, 1800000000000, 3) and s["klaar"], s
print("alles goed")
