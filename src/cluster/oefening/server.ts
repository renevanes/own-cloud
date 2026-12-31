/**
 * De kant van de tijdelijke servers in een oefening (soort.ts). Ze draaien het gewone programma en starten zoals elke server; alleen dit is anders:
 *
 *  - De eerste haalt je cloud terug uit de gekozen back-up en kijkt elk bestand na, voordat hij begint. Dat is wat er zou gebeuren als al je servers
 *    weg zijn. De reserve sluit daarna gewoon aan: de database uit een volledige back-up van de eerste, de bestanden van de eerste zelf.
 *  - Ze praten alleen met elkaar en met de tijdelijke map (netdicht.ts). Mail, agenda's elders en seintjes gaan dus nooit de deur uit.
 *  - Wat op je eigen servers beheert (servers bijmaken, bijwerken, DNS) staat uit: zie `cfg.oefening` in service.ts.
 *  - Ze melden steeds hoe ver ze zijn. Gaat er iets mis, dan zeggen ze wat, en wachten ze tot ze worden opgeruimd.
 *
 * Dit bestand wordt geladen vóór de database opengaat; haal hier niets binnen wat dat wel doet.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import { grens } from "../../grens.js";
import { request } from "../../verkeer.js";
import { restoreFromStore } from "../backup.js";
import { lastSeqTerm } from "../changelog.js";
import { keysFor, writeClusterConfig, type ClusterConfig } from "../config.js";
import { maakStil } from "../herstelproef.js";
import { sluitNetwerk } from "../netdicht.js";
import { misZin, verifyRestoredBlobs } from "../recovery.js";
import type { ClusterService } from "../service.js";
import { makeStore, type ObjectStore } from "../stores.js";
import { telInhoud } from "../testuitslag.js";
import { alleVerwijzingen } from "../verwijzingen.js";
import { alsProefcloud } from "./proefcloud.js";
import { sleutelVanLid } from "../transport.js";
import { pakUit, PLEKVAK, VAK, verpak, type Lid, type Melding, type Scheids } from "./soort.js";

const snel = () => process.env.CLUSTER_FAST === "1";
const slaap = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const tot = async (kan: () => boolean, ms = 500) => { while (!kan()) await slaap(ms); };
/** Deze server doet verder niets, dus veel bestanden tegelijk. */
const TEGELIJK = 24;
/** In de database van de oefening: het getal waarmee de eerste doortelt, en hoeveel bestanden hij zelf niet had (in het archief, of niet goed teruggekomen). */
const TEL = "oefening_tel", MIST = "oefening_mist";

/** Zet steeds in de tijdelijke map hoe ver deze server is. */
class Melder {
  private m: Melding = { at: 0, stap: "database" };
  private bezig = false;
  constructor(private store: ObjectStore, private masterKey: string, private vak: Exclude<keyof typeof VAK, "leden">) { setInterval(() => void this.nu(), snel() ? 300 : 5000).unref(); }
  zet(w: Partial<Melding>) { Object.assign(this.m, w); }
  /** Hoe lang dit deel duurde, naast wat er al stond. */
  duurde(w: NonNullable<Melding["duur"]>) { this.m.duur = { ...this.m.duur, ...w }; }
  async nu() {
    if (this.bezig) return;
    this.bezig = true;
    try { await this.store.put(VAK[this.vak], verpak(this.masterKey, this.vak, { ...this.m, at: Date.now() })); } catch (e) { console.error("oefening melden:", (e as Error).message); } finally { this.bezig = false; }
  }
  mis(e: unknown) { console.error("Oefening mislukt:", e); this.zet({ stap: "mis", bij: this.m.stap, fout: ((e as Error).message ?? String(e)).slice(0, 300) }); }
}

const host = (url: string) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ""; } };
/** Wie er bij mag: de tijdelijke map en de andere server. */
const magBij = new Set<string>();
/** De poort van de scheidsrechter die op deze server meedraait. */
let getuigePoort = 0;

const vrijePoort = () => new Promise<number>((res, rej) => { const s = net.createServer(); s.once("error", rej); s.listen(0, "127.0.0.1", () => { const { port } = s.address() as net.AddressInfo; s.close(() => res(port)); }); });

/** Alles van je echte cloud wat in deze database staat en hier niets te zoeken heeft: servers, taken, updates en keuzes over waar alles draait. */
function maakLos(file: string) {
  maakStil(file);
  const db = new Database(file);
  try {
    db.exec("DELETE FROM nodes; DELETE FROM cluster_jobs; DELETE FROM blob_queue;");
    db.exec("DELETE FROM settings WHERE key IN ('cluster_policy', 'cluster_mode', 'cluster_hoofd', 'cost_budget', 'cost_grens', 'opslag_scheids', 'opslag_proef') OR key LIKE 'oefening%' OR key LIKE 'backup\\_%' ESCAPE '\\' OR key LIKE 'plaats\\_%' ESCAPE '\\' OR key LIKE 'update\\_%' ESCAPE '\\' OR key LIKE 'release%'");
    return lastSeqTerm(db).term;
  } finally { db.close(); }
}

async function haalTerug(cfg: ClusterConfig, cfgFile: string, dataDir: string, melder: Melder, { bron, dbKey, blobKey }: { bron: Parameters<typeof makeStore>[0]; dbKey: string; blobKey: string }) {
  const store = makeStore(bron), file = path.join(dataDir, "eigen-cloud.sqlite");
  for (const deel of ["", "-wal", "-shm"]) fs.rmSync(file + deel, { force: true }); // van een vorige poging
  let begin = Date.now();
  const r = await restoreFromStore(store, Buffer.from(dbKey, "hex"), file);
  if (!r) throw new Error("er staat nog geen volledige back-up");
  melder.duurde({ database: Date.now() - begin }); begin = Date.now();
  let mist = 0;
  const db = new Database(file, { readonly: true });
  try {
    const alles = new Set<string>(); for (const v of alleVerwijzingen(db)) alles.add(v.p);
    let gedaan = 0;
    melder.zet({ stap: "bestanden", seq: r.seq, lastTs: r.lastTs, gedaan, van: alles.size });
    const b = await verifyRestoredBlobs(db, store, Buffer.from(blobKey, "hex"), dataDir, TEGELIJK, async () => { melder.zet({ gedaan: Math.min(gedaan++, alles.size) }); });
    const { failures, ...blobs } = b;
    melder.duurde({ bestanden: Date.now() - begin }); mist = b.archief + b.missing + b.damaged;
    melder.zet({ blobs, inhoud: telInhoud(db) });
    if (failures.length) console.error(failures.join("\n"));
    // Een paar bestanden houden de rest van de oefening niet tegen: de uitslag wordt dan wel "mislukt", maar je weet ook of alles opent en de reserve het overneemt.
    if (b.missing + b.damaged > Math.max(20, b.total / 100)) throw new Error(misZin(b));
  } finally { db.close(); }
  const term = maakLos(file);
  if (mist) { const w = new Database(file); try { w.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(MIST, String(mist)); } finally { w.close(); } }
  // De sleutels van je echte back-up zijn hier nu niet meer nodig.
  cfg.oefening = { rol: "eerste" }; cfg.bootstrapTerm = term + 1;
  writeClusterConfig(cfgFile, cfg);
}

function startGetuige(cfg: ClusterConfig, dataDir: string, poort: number, { id, token }: { id: string; token: string }) {
  const map = path.join(dataDir, "getuige"), file = path.join(map, "cluster.json");
  fs.mkdirSync(map, { recursive: true });
  writeClusterConfig(file, { ...cfg, nodeId: id, kind: "witness", masterKey: undefined, clusterKey: sleutelVanLid(keysFor(cfg).cluster, id)!.toString("hex"), eigenSleutel: true, clusterPort: poort, advertise: { clusterUrl: `${cfg.advertise.clusterUrl}/getuige` },
    bootstrapLeader: false, joinToken: token, stores: [], providers: {}, dns: [], appEnv: {}, oefening: { rol: "getuige" } });
  let kind: ReturnType<typeof spawn> | undefined;
  const start = () => {
    kind = spawn(process.execPath, [...process.execArgv, process.argv[1]], { stdio: "inherit", env: { ...process.env, DATA_DIR: map, CLUSTER_CONFIG: file, CLUSTER_PORT: String(poort), BOOTSTRAP_URL: "", JOIN_TOKEN: "" } });
    kind.once("exit", () => setTimeout(start, 2000));
  };
  start();
  process.once("exit", () => kind?.kill("SIGKILL"));
}
/** De scheidsrechter heeft geen eigen poort naar buiten: wat voor hem is, komt binnen bij de reserve. Zo hoeft er bij de aanbieder niets extra open. */
export function getuigeLijn(app: FastifyInstance) {
  app.post("/getuige/cluster/rpc", async (req, reply) => {
    const r = await request(`http://127.0.0.1:${getuigePoort}/cluster/rpc`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: req.body as Buffer, signal: grens(5000) }).catch(() => null);
    if (!r) return reply.code(502).send();
    return reply.code(r.statusCode).header("content-type", "application/octet-stream").send(Buffer.from(await r.body.arrayBuffer()));
  });
}

type Vervolg = (svc: ClusterService, poort: number) => void;
const NIETS: Vervolg = () => {};
/** Bij het opstarten, vóór het terughalen. Geeft terug wat er moet gebeuren zodra de cloud draait. */
export async function begin(cfg: ClusterConfig, cfgFile: string, dataDir: string): Promise<Vervolg> {
  const o = cfg.oefening!, anderen = cfg.seeds.filter((m) => m.id !== cfg.nodeId).map((m) => host(m.clusterUrl));
  // Wordt de server weggehaald, dan niet netjes afscheid nemen: de reserve moet het zelf merken.
  process.removeAllListeners("SIGTERM"); process.on("SIGTERM", () => {});
  Object.assign(process.env, { DISABLE_SMTP: "1", DISABLE_IMAP: "1" });
  if (o.rol === "getuige") { sluitNetwerk(anderen); return NIETS; }

  const store = makeStore(cfg.stores[0]), melder = new Melder(store, cfg.masterKey!, o.rol === "overstap" ? PLEKVAK[o.nr] : o.rol);
  if (o.rol === "overstap") {
    sluitNetwerk([host(store.presignGet("x", 60))], undefined, host(cfg.advertise.clusterUrl));
    melder.zet({ stap: "starten" });
    return (svc, poort) => void alsProefcloud(svc, melder, poort, o.nr, () => open(svc, poort)).catch((e) => melder.mis(e));
  }
  if (o.rol === "eerste" && o.haal) {
    try { await haalTerug(cfg, cfgFile, dataDir, melder, o.haal); } catch (e) { melder.mis(e); setInterval(() => {}, 60_000); await new Promise(() => {}); }
  }
  sluitNetwerk([host(store.presignGet("x", 60)), ...anderen], magBij, host(cfg.advertise.clusterUrl));
  if (o.rol === "reserve") {
    melder.zet({ stap: "aansluiten" });
    const metGetuige = async () => { getuigePoort = await vrijePoort(); startGetuige(cfg, dataDir, getuigePoort, o.getuige); };
    if (!o.opslag) await metGetuige();
    return (svc, poort) => void alsReserve(svc, melder, poort, o.getuige.id, o.opslag ? metGetuige : null).catch((e) => melder.mis(e));
  }
  melder.zet({ stap: "starten" });
  return (svc, poort) => void alsEerste(svc, store, melder, poort).catch((e) => melder.mis(e));
}

/** Elk onderdeel echt openen, zoals de app dat doet. */
async function open(svc: ClusterService, poort: number) {
  const { openAlles } = await import("../openproef.js");
  await openAlles(async (pad, headers) => {
    const r = await request(`http://127.0.0.1:${poort}${pad}`, { headers, signal: grens(120_000) }), b = Buffer.from(await r.body.arrayBuffer());
    return { status: r.statusCode, json: () => JSON.parse(b.toString("utf8")) };
  }, svc.dataDir, "Oefening");
}

async function alsEerste(svc: ClusterService, store: ObjectStore, melder: Melder, poort: number) {
  const begin = Date.now();
  await tot(() => svc.raft.isLeader() && svc.leaderInit);
  await open(svc, poort);
  melder.duurde({ starten: Date.now() - begin }); melder.zet({ stap: "klaar" });
  // Wie er mag aansluiten staat klaar zodra de tweede server er is.
  const { zetOpslagAan } = await import("../opslagstem/leden.js"); let leden: Lid[] | null = null;
  while (!leden) { await slaap(snel() ? 500 : 5000); const b = await store.getBuffer(VAK.leden).catch(() => null); if (b) leden = pakUit<Lid[]>(svc.cfg.masterKey!, "leden", b); }
  if (leden.some((l) => l.opslag)) zetOpslagAan(svc, true);
  for (const l of leden) {
    magBij.add(host(l.clusterUrl));
    svc.db!.prepare("INSERT OR IGNORE INTO nodes (id, name, kind, provider, status, cluster_url, join_token_hash, created, updated) VALUES (?, ?, ?, 'manual', 'provisioning', ?, ?, ?, ?)").run(l.id, l.id, l.kind, l.clusterUrl, l.hash, Date.now(), Date.now());
  }
  for (let n = 1; ; await slaap(snel() ? 200 : 1000)) {
    try { svc.setSettingRaw(TEL, String(n)); if (await svc.waitDurable()) melder.zet({ tel: n++ }); } catch { /* even geen leider: straks weer */ }
  }
}

/** Zo lang wacht de reserve op de opslag als derde stem (die moet zelf ook even bewijzen dat hij er blijft), en zo lang moet die stem daarna vast staan. */
const GEDULD = () => (snel() ? 60_000 : 10 * 60_000), VAST = () => (snel() ? 2000 : 10_000);

/** `metGetuige`: de opslag beslist mee, en anders komt er alsnog een scheidsrechter bij. Zo zegt een drukke opslag nooit dat je back-up niet deugt. */
async function alsReserve(svc: ClusterService, melder: Melder, poort: number, getuige: string, metGetuige: (() => Promise<void>) | null) {
  const db = svc.db!, mag = () => Number(svc.getSetting(MIST) || 0);
  let meest = 0, scheids: Scheids = metGetuige ? "opslag" : "server", wacht = 0, stemt = 0;
  await tot(() => {
    const nog = svc.ontbreekt(), er = new Set(svc.nodes("status = 'ready'").map((n) => n.id)); meest = Math.max(meest, nog);
    melder.zet({ gedaan: meest - nog, van: meest });
    if (!er.has(svc.self.id) || nog > mag()) return false;
    if (scheids === "server") return er.has(getuige);
    wacht ||= Date.now(); stemt = svc.raft.stemtOpslag ? stemt || Date.now() : 0;
    if (stemt) return Date.now() - stemt >= VAST();
    if (svc.opslagstemmen.bekend(svc.stores[0])?.goed === false || Date.now() - wacht > GEDULD()) { scheids = "server"; metGetuige!().catch((e) => melder.mis(e)); }
    return false;
  });
  melder.zet({ stap: "bij", scheids });
  await tot(() => svc.raft.isLeader() && svc.leaderInit, 100);
  const weg = svc.raft.overgenomen;
  if (!weg) throw new Error("de reserve kreeg de leiding zonder dat de eerste server uitviel");
  const tel = Number(svc.getSetting(TEL) || 0);
  // Pas als er weer iets veilig is opgeslagen, is de cloud echt terug.
  for (let ok = false; !ok;) { try { svc.setSettingRaw("oefening_terug", String(Date.now())); ok = await svc.waitDurable(); } catch { /* nog niet */ } if (!ok) await slaap(100); }
  const stil = Date.now() - (weg.ts - weg.stil);
  await open(svc, poort);
  melder.zet({ stap: "overgenomen", stil, tel, inhoud: telInhoud(db) });
}
