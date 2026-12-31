/**
 * Voert uit wat lagen.ts zegt: grote bestanden die lang niet open waren van de schijf van de server halen, en ze in de werkopslag in een
 * goedkopere klasse zetten. Elke dataserver doet zijn eigen schijf; de opslag doet alleen de leider.
 *
 * Er wordt nooit iets gewist wat niet nog op twee verschillende plekken buiten de server staat, met een inhoud die klopt (goedekopie.ts). Vlak voor
 * het wissen wordt dat nog eens gevraagd, en ook of iemand het intussen opende of iets anders koos. Bij twijfel blijft het staan. Ook wat in de opslag naar een
 * andere klasse gaat, wordt vlak ervoor nog eens tegen de keuze van dat moment gehouden. Wat van de schijf ging staat in <data>/elders.json van die server: anders haalt hij het bij de
 * volgende start allemaal weer op.
 */
import fs from "node:fs";
import path from "node:path";
import { kijkHier, pakUit, staatHier, wisHier } from "../ingepakt.js";
import { opties } from "../opslag/opties.js";
import { doetServerMee, leesVanzelf, opdrachtVoor, uitPakket, vanzelfNu, type Hoeveel, type Opdracht } from "../opslag/vanzelf.js";
import { gearchiveerd, gekozen, gekozenVoor, type Gekozen } from "../opslag/vast.js";
import { encryptedSize } from "./crypto.js";
import { haalEnVergelijk, hierGoed } from "./bestandproef.js";
import { leesKosten, rekenVan } from "./klassekosten.js";
import { goedkoopWerkt } from "./klasseproef.js";
import { nakijker, staatErNog } from "./goedekopie.js";
import { metArchief, opslagTrede, tempoVanTrede } from "./opslagprofiel.js";
import { scheeltPerProfiel } from "./opslagprofielkosten.js";
import { NOG_EVEN, SERVER_MIN, SOORTEN, STANDAARD, kanWarmer, klasse, laagVan, plekkenVan, rijp, soortVan, telOp, tempoBij, teVerplaatsen, zekerGoedkoper, type Gebruik, type Keuzes, type Laag, type Lijsten, type Soort, type Tempo, type TempoVan } from "./lagen.js";
import type { ClusterService } from "./service.js";
import { InArchief, type ObjectStore } from "./stores.js";
import { verwijzing } from "./verwijzingen.js";

const DAG = 864e5;
/** Is er minder dan dit deel van de schijf vrij, dan gaan de langst niet gebruikte bestanden eerder weg. */
const KRAP = 0.15;
/** Zoveel objecten per ronde overzetten; de rest komt in de volgende. */
const PER_RONDE = 500;

type Instellingen = Pick<ClusterService, "getSetting"> & { self?: { id: string } };
const lees = <T>(svc: Instellingen, key: string): T | null => { try { return JSON.parse(svc.getSetting(key) || "null") as T | null; } catch { return null; } };
/** De eigen keuze per soort gegevens (soortenroutes.ts), of null als die nooit is gemaakt. */
export const keuzes = (svc: Instellingen) => lees<Partial<Keuzes>>(svc, "opslag_soorten");
/** Wat het profiel zegt. null: alles direct bij de hand. undefined: er is geen profiel gekozen. */
export function profielTempo(svc: Instellingen): Tempo | null | undefined {
  const n = opslagTrede(svc); return n === undefined ? undefined : tempoVanTrede(n, metArchief(svc));
}
/** Met één back-up blijft alles op de server: anders is er van een oud bestand nog maar één kopie. */
export const eenKopie = (svc: Instellingen) => lees<{ kopie?: number }>(svc, "plaats_voorkeur")?.kopie === 0;
const vast = new WeakMap<object, { at: number; map: Map<string, Gekozen> }>();
/** Mappen en bestanden waar iemand zelf een plek voor koos (opslag/vast.ts); hooguit een minuut oud. */
function vasteVan(svc: Instellingen & Partial<Pick<ClusterService, "db">>): Map<string, Gekozen> {
  if (!svc.db) return new Map();
  let v = vast.get(svc);
  if (!v || Date.now() - v.at > 60_000) vast.set(svc, (v = { at: Date.now(), map: gekozen(svc.db) }));
  return v.map;
}
export const vergeetVaste = (svc: object) => { vast.delete(svc); };
const heeft = (db: NonNullable<ClusterService["db"]>, t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
/** Wat mensen openden, en hoe groot het ingepakt in de opslag staat. Leeg zolang de database die tabellen nog niet heeft. */
export function kennis(svc: Pick<ClusterService, "db">) {
  const db = svc.db!;
  return {
    gebruik: new Map((heeft(db, "bestand_gebruik") ? db.prepare("SELECT rel, laatst, dagen FROM bestand_gebruik").all() as (Gebruik & { rel: string })[] : []).map((r) => [r.rel, r])),
    klein: new Map(heeft(db, "opslag_klein") ? db.prepare("SELECT rel, bytes FROM opslag_klein").raw().all() as [string, number][] : []),
  };
}
interface Vraag { /** Voor de schijf van deze server, die misschien niet meedoet. */ hier?: boolean; /** Wat zou er gelden als het vanzelf ging? */ alsof?: boolean; /** Alsof dit profiel gekozen was. */ profiel?: Tempo | null }
/** Wat geldt voor alles waar niemand zelf iets voor koos. De server gaat voor de hoofdschakelaar, die voor het profiel, en dat voor de standaard. */
function restVan(svc: Instellingen, p: Tempo | null | undefined, k: unknown, o: Vraag): Tempo | null | undefined {
  if (o.hier && !doetServerMee(svc, svc.self?.id)) return null;
  const stand = leesVanzelf(svc)?.stand;
  if (!o.alsof && (stand === "uit" || stand === "vraag" || uitPakket(svc))) return undefined;
  if (p !== undefined) return p;
  if (o.alsof || vanzelfNu(svc)) return STANDAARD;
  // Zonder profiel "volg mijn profiel": in de opslag weer gewoon, op deze server blijft het zoals het is.
  return k && !o.hier ? null : undefined;
}
/**
 * Per bestand hoe snel het goedkoper mag. Wat iemand voor dit bestand of deze map koos gaat voor, dan de keuze voor die soort, en dan de rest
 * (`restVan`). undefined laat alles zoals het is: uit haalt dus niets terug. null: direct bij de hand, dus wat weg is komt terug.
 */
export function tempo(svc: Instellingen & Partial<Pick<ClusterService, "db">>, zelf = vasteVan(svc), o: Vraag = {}): TempoVan {
  const p = o.profiel !== undefined ? o.profiel : profielTempo(svc), k = keuzes(svc), een = eenKopie(svc), rest = restVan(svc, p, k, o);
  if (p === undefined && !k && !zelf.size && rest === undefined) return () => undefined;
  return (rel) => {
    const s = soortVan(rel), v = zelf.get(rel);
    if (een || !s) return null;
    if (v && v.wijze !== "gewoon") {
      if (v.wijze === "snel") return null;
      if (v.wijze === "diep") return { dagen: NOG_EVEN, backup: "archief", diep: true, sinds: v.sinds ?? 0 };
      const backup = tempoBij(k?.[s], p ?? null)?.backup === "archief" ? "archief" : "zuinig";
      // Zelf goedkoop gekozen: de dag erna al van de server, tenzij het intussen gebruikt wordt. Gearchiveerd: meteen.
      return v.wijze === "archief" ? { dagen: NOG_EVEN, backup, sinds: v.sinds ?? 0 } : { dagen: 1, backup };
    }
    const eigen = k?.[s]; return eigen && eigen.wijze !== "profiel" ? tempoBij(eigen, null) : rest;
  };
}
/** Wat er van de schijf van deze server mag. `toen`: alleen door een eenmalige opdracht, dus gerekend vanaf dat moment. `vlug`: na een dag al. */
interface Regel { tempo: Tempo; toen?: number; vlug?: number }
function regels(svc: ClusterService, zelf: Map<string, Gekozen>, o: Opdracht | null): (rel: string) => Regel | null {
  const t = tempo(svc, zelf, { hier: true }), als = o && tempo(svc, zelf, { hier: true, alsof: true }), vlug = o?.hoeveel === "zoveel" ? o.at : undefined;
  return (rel) => {
    const v = t(rel); if (v) return { tempo: v, vlug };
    const w = v === undefined && o ? als!(rel) : null; return w ? { tempo: w, toen: o!.at, vlug } : null;
  };
}
/** gewoon: lang genoeg niet open, volgens de keuzes. krap: de server is bijna vol. vlug: iemand vroeg om zoveel mogelijk ruimte. */
function waarom(r: Regel, b: { size: number; op: number; schijf: number }, g: Gebruik | undefined, tekort: number, nu: number, slim: boolean): "gewoon" | "krap" | "vlug" | null {
  const toen = r.toen ?? nu;
  if (rijp(r.tempo, b.size, g, b.schijf, toen, slim)) return "gewoon";
  if (tekort > 0 && toen - b.op >= DAG) return "krap";
  return r.vlug !== undefined && r.vlug - b.op >= DAG ? "vlug" : null;
}
const zelfVan = (svc: Pick<ClusterService, "db">, rel: string) => { const v = rel.startsWith("files/") ? gekozenVoor(svc.db!, rel) : undefined; return new Map(v ? [[rel, v]] : []); };
/** Voor één bestand dat nu naar de opslag gaat: ook een keuze die net is gemaakt telt al. */
export const tempoNu = (svc: Pick<ClusterService, "getSetting" | "db">, rel: string) => tempo(svc, zelfVan(svc, rel))(rel);
/** Een pad van elke soort, om te vragen wat er voor die soort geldt. */
const VOORBEELD: Record<Soort, string> = { fotos: "photos/originals/x", mail: "mail/raw/x", bestanden: "files/x" };
export const tempoSoort = (svc: Instellingen, s: Soort) => tempo(svc)(VOORBEELD[s]);

/** De bestanden die expres niet op deze server staan. */
export class Elders {
  private set: Set<string>;
  private file: string;
  constructor(private dataDir: string) {
    this.file = path.join(dataDir, "elders.json");
    try { this.set = new Set(JSON.parse(fs.readFileSync(this.file, "utf8")) as string[]); } catch { this.set = new Set(); }
  }
  has(rel: string) { return this.set.has(rel); }
  /** Staat er weer; op de schijf gaat het bij de volgende keer bewaren van de lijst. */
  terug(rel: string) { return this.set.delete(rel); }
  /** Bijwerken; wat intussen terug is op de schijf of niet meer bestaat, gaat van de lijst. */
  bewaar(erbij: string[], bestaat?: (rel: string) => boolean) {
    for (const r of erbij) this.set.add(r);
    for (const r of this.set) if ((bestaat && !bestaat(r)) || staatHier(path.join(this.dataDir, r))) this.set.delete(r);
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify([...this.set]));
    fs.renameSync(tmp, this.file);
  }
  /** Haalt deze bestanden van de lijst, omdat ze weer op de server horen. */
  eraf(rels: string[]) { for (const r of rels) this.set.delete(r); if (this.set.size) this.bewaar([]); else fs.rmSync(this.file, { force: true }); return rels; }
  get lijst() { return [...this.set]; }
}

export interface OpslagStand { naam: string; doel: "replica" | "backup"; bytes: Record<Laag, number>; kosten: number | null; zonder: number | null; /** Per soort gegevens wat er in welke laag staat. */ soorten: Record<Soort, Record<Laag, number>> }
export interface VerdeelStand { at: number; server: { bytes: number; aantal: number }; opslag: OpslagStand[]; /** Wat de opslag per maand scheelt met elk profiel (opslagprofielkosten.ts). */ profielen?: Record<number, number | null> }

const schijf = (dir: string) => { try { const s = fs.statfsSync(dir); return { totaal: s.blocks * s.bsize, vrij: s.bavail * s.bsize }; } catch { return null; } };

export async function lijsten(svc: Pick<ClusterService, "stores">): Promise<Lijsten> {
  const uit: Lijsten = new Map();
  await Promise.all(svc.stores.map(async (s) => {
    const l = await s.list("blobs/").catch(() => null);
    if (l) uit.set(s.name, new Map(l.map((o) => [o.key.slice(6), { ...o, key: o.key.slice(6) }])));
  }));
  return uit;
}

interface Kan { rel: string; abs: string; size: number; /** Zoveel ruimte komt er vrij. */ vrij: number; op: number; schijf: number; st: fs.Stats; regel: Regel }
const laatst = (r: Regel, g: Gebruik | undefined, schijf: number) => g?.laatst ?? (r.tempo.sinds !== undefined ? 0 : schijf);
/** Wat er van de schijf van deze server mag volgens de keuzes, het langst niet gebruikt eerst. */
async function kiesUit(svc: ClusterService, regel: (rel: string) => Regel | null, weet: ReturnType<typeof kennis>): Promise<Kan[]> {
  const rels = new Set(await svc.referencedBlobs()), wacht = new Set(svc.db!.prepare("SELECT rel FROM blob_queue").pluck().all() as string[]), kan: Kan[] = [];
  let n = 0;
  for (const rel of rels) {
    if (++n % 200 === 0) await new Promise((r) => setImmediate(r));
    const r = regel(rel);
    if (!r || wacht.has(rel)) continue;
    const abs = path.join(svc.dataDir, rel);
    const h = kijkHier(abs);
    if (h && h.size >= SERVER_MIN) {
      // Wat mensen openden staat in de database; de schijf weet alleen wanneer iets of iemand het las.
      const schijf = Math.max(h.st.atimeMs, h.st.mtimeMs);
      kan.push({ rel, abs, size: h.size, vrij: h.st.nlink > 1 ? 0 : h.st.size, op: laatst(r, weet.gebruik.get(rel), schijf), schijf, st: h.st, regel: r });
    }
  }
  return kan.sort((a, z) => a.op - z.op);
}
const slimVan = (svc: Instellingen) => opties((k) => svc.getSetting(k)).slim;
/** Zoveel bytes moeten er van deze server af voor hij weer ruim genoeg is; nul of minder als dat al zo is. */
export const tekortNu = (svc: ClusterService) => { const r = schijf(svc.dataDir); return r ? r.totaal * KRAP - r.vrij : 0; };

/** Hoeveel bytes een opdracht nu van deze server zou halen, per soort opdracht. Er verandert niets: dit laat het scherm of een bericht vooraf zien. */
export async function kanVrij(svc: ClusterService, nu = Date.now()): Promise<Record<Hoeveel, number>> {
  const l = await lijsten(svc), weet = kennis(svc), configs = new Map(svc.stores.map((s) => [s.name, s.config])), slim = slimVan(svc), uit = { gewoon: 0, zoveel: 0 };
  let tekort = tekortNu(svc);
  for (const b of await kiesUit(svc, regels(svc, vasteVan(svc), { at: nu, hoeveel: "zoveel", server: null }), weet)) {
    const w = waarom(b.regel, b, weet.gebruik.get(b.rel), tekort, nu, slim); if (!w) continue;
    const p = plekkenVan(l, configs, b.rel, encryptedSize(b.size), weet.klein.get(b.rel));
    if (b.regel.tempo.diep ? p.length < 2 : new Set(p.filter((x) => x.direct || !b.regel.tempo.zonderKosten).map((x) => x.plek)).size < 2 || !p.some((x) => x.direct)) continue;
    uit.zoveel += b.vrij;
    if (w !== "vlug") { uit.gewoon += b.vrij; tekort -= b.vrij; }
  }
  return uit;
}

/** Zo vaak bewaren wat er weg is. Gaat het daartussen mis, dan haalt de server bij de volgende start een paar bestanden te veel op. */
const PER_KEER = 50;
/** Maakt ruimte op de schijf van deze server. Geeft terug hoeveel bestanden er weg zijn. */
export async function vanServer(svc: ClusterService, l: Lijsten, nu: number, weet = kennis(svc), rust?: () => Promise<void>, o = opdrachtVoor(svc, svc.self?.id, nu)): Promise<number> {
  const kan = await kiesUit(svc, regels(svc, vasteVan(svc), o), weet), kijk = nakijker(svc, l, { rust }), begin = Date.now(), slim = slimVan(svc);
  let tekort = tekortNu(svc), weg: string[] = [], n = 0;
  /** Zonder pauze ertussen gevraagd en gewist: niemand kan er nog tussen komen. */
  const magNog = (b: Kan) => {
    const db = svc.db, h = kijkHier(b.abs); if (!db || !h) return false;
    const { atimeMs, mtimeMs, size } = b.st; if (h.st.atimeMs !== atimeMs || h.st.mtimeMs !== mtimeMs || h.st.size !== size) return false;
    if (db.prepare("SELECT 1 FROM blob_queue WHERE rel = ?").get(b.rel)) return false;
    const g = heeft(db, "bestand_gebruik") ? db.prepare("SELECT laatst, dagen FROM bestand_gebruik WHERE rel = ?").get(b.rel) as Gebruik | undefined : undefined;
    if ((g?.laatst ?? 0) > (weet.gebruik.get(b.rel)?.laatst ?? 0)) return false;
    // Ook de opdracht zelf kan intussen ingetrokken zijn.
    const straks = nu + Date.now() - begin, r = regels(svc, zelfVan(svc, b.rel), opdrachtVoor(svc, svc.self?.id, straks))(b.rel); if (!r || (b.regel.tempo.diep && !r.tempo.diep)) return false;
    return !!waarom(r, { ...b, op: laatst(r, g, b.schijf) }, g, tekort, straks, slimVan(svc));
  };
  try {
    for (const b of kan) {
      if (!waarom(b.regel, b, weet.gebruik.get(b.rel), tekort, nu, slim)) continue;
      const krap = tekort > 0 && nu - b.op >= DAG;
      const goed = await kijk.waarGoed({ rel: b.rel, grootte: encryptedSize(b.size), klein: weet.klein.get(b.rel), mtime: b.st.mtimeMs }, b.regel.tempo, krap);
      if (!goed || !(await staatErNog(goed, b.rel)) || !magNog(b)) continue;
      wisHier(b.abs);
      weg.push(b.rel); n++;
      tekort -= b.vrij;
      if (weg.length >= PER_KEER) { svc.elders.bewaar(weg); weg = []; }
    }
  } finally { if (weg.length) svc.elders.bewaar(weg); }
  return n;
}

/** Zet oude bestanden in de werkopslag in de zuinige klasse (of het archief, als iemand dat koos), of terug naar gewoon. Geeft terug of er nog meer te doen is. */
async function inOpslag(svc: ClusterService, l: Lijsten, nu: number, weet: ReturnType<typeof kennis>, refs: Set<string>, rust?: () => Promise<void>): Promise<boolean> {
  let meer = false; const kijk = nakijker(svc, l, { alleenBewezen: true }), alle = svc.stores.map((s) => s.config), reken = rekenVan(svc);
  vergeetVaste(svc); // de schijf van de server ging voor, en dat kan lang duren: de keuze van nu telt
  const t = tempo(svc);
  for (const s of svc.stores) {
    if (!s.zetKlasse || !s.versiebeheer || s.purpose !== "replica") continue;
    const gebruikt = (rel: string) => { const st = kijkHier(path.join(svc.dataDir, rel))?.st; return st ? Math.max(st.atimeMs, st.mtimeMs) : null; };
    // Voor de standaard telt een kopie in een andere stad pas als de dagelijkse controle hem goed vond.
    const kies = (t: TempoVan, l: Lijsten) => teVerplaatsen(t, s.config, l, { nu, alle, gebruikt, gebruik: (rel) => weet.gebruik.get(rel), slim: slimVan(svc), nodig: (rel) => refs.has(rel), goedkoper: zekerGoedkoper(s.config, svc.gewonePrijs(s.name)), reken })
      .filter((w) => w.naar !== "zuinig" || !t(w.rel)?.zonderKosten || kijk.eldersGoed(s, w.rel, w.grootte));
    /** Een ronde kan lang duren. Koos iemand intussen iets anders, dan telt dat: ook voor dit ene bestand. Wat nu zelfs naar het archief mag, mag ook naar zuinig. */
    const nogSteeds = (w: { rel: string; naar: Laag }) => {
      const een: Lijsten = new Map([...l].map(([naam, m]) => { const o = m.get(w.rel); return [naam, new Map(o ? [[w.rel, o]] : [])]; }));
      return kies((rel) => tempoNu(svc, rel), een).some((x) => x.naar === w.naar || (w.naar === "zuinig" && x.naar === "archief"));
    };
    let werk = kies(t, l);
    if (!werk.length || await s.versiebeheer().catch(() => true)) continue;
    // Eerst voordoen met een eigen bestand. Lukt dat niet, dan gaat er niets naar de goedkope klasse; terug naar gewoon blijft kunnen.
    if (werk.some((w) => w.naar === "zuinig") && !(await goedkoopWerkt(svc, s, nu))) werk = werk.filter((w) => w.naar !== "zuinig");
    const klaar = { zuinig: 0, gewoon: 0, archief: 0 }; let fouten = 0;
    for (const w of werk.slice(0, PER_RONDE)) {
      if (!svc.raft.isLeader() || fouten >= 3) return false;
      const naam = klasse(s.config, w.naar)?.naam ?? "STANDARD";
      const o = l.get(s.name)!.get(w.rel)!;
      try {
        await rust?.();
        if (!svc.raft.isLeader() || !nogSteeds(w)) continue;
        if (w.naar !== "gewoon") await s.zetKlasse(`blobs/${w.rel}`, naam);
        else if (!(await weerGewoon(svc, s, w.rel, laagVan(o.klasse), w.grootte))) continue; // het komt nog uit het archief, of past nu niet: een volgende ronde lukt het
        o.klasse = naam; klaar[w.naar]++;
      } catch (e) {
        if (++fouten === 3) svc.event("store", `Bestanden in een andere soort opslag zetten bij ${s.name} lukt niet: ${(e as Error).message}`, "warn");
      }
    }
    for (const laag of ["zuinig", "archief", "gewoon"] as const) if (klaar[laag]) svc.event("store", tekst(klaar[laag], laag, s.name));
    if (werk.length > PER_RONDE && Object.values(klaar).some(Boolean)) meer = true;
  }
  return meer;
}
const tekst = (n: number, laag: Laag, naam: string) => (laag === "zuinig" ? `${n} oude bestanden staan nu in een goedkopere klasse bij ${naam}` : laag === "archief" ? `${n} bestanden staan nu in het diepe archief bij ${naam}` : `${n} bestanden staan weer in de gewone klasse bij ${naam}`);

/**
 * Terug naar de gewone klasse. Kan de aanbieder dat zelf niet (Scaleway), dan sturen we het bestand opnieuw: van deze schijf, of anders uit een opslag via
 * een tijdelijk bestand. Er gaat pas iets overheen als de inhoud is nagekeken. false: het moet eerst uit het archief komen, of er is nu geen plek voor.
 */
async function weerGewoon(svc: ClusterService, s: ObjectStore, rel: string, laag: Laag, grootte: number): Promise<boolean> {
  const abs = path.join(svc.dataDir, rel), r = verwijzing(svc.db!, rel); let archief = false, fout: unknown = null;
  if (kanWarmer(s.config) && (laag !== "archief" || !staatHier(abs))) try { await s.zetKlasse!(`blobs/${rel}`, "STANDARD"); return true; } catch (e) { if (!(e instanceof InArchief)) throw e; }
  if (!r) return false;
  const stuur = async (van: string) => { await svc.zetBlob(s, rel, van, fs.statSync(van).size); return true; };
  // Hoort het weer op deze server, dan is het al onderweg: niet twee keer ophalen.
  if (!staatHier(abs) && !svc.elders.has(rel)) await svc.fetchBlob(rel, undefined, false).catch(() => false);
  if (await pakUit(abs) && await hierGoed(abs, r)) return stuur(abs);
  const v = schijf(svc.dataDir); if (v && v.vrij - 2 * grootte < v.totaal * KRAP / 3) return false;
  const tmp = path.join(svc.dataDir, "tmp"); fs.mkdirSync(tmp, { recursive: true }); const map = fs.mkdtempSync(path.join(tmp, "klasse-"));
  try {
    for (const bron of [s, ...svc.stores.filter((x) => x !== s)]) {
      const er = await haalEnVergelijk(bron, svc.keys.blobs!, r, map).catch((e) => { if (e instanceof InArchief) archief = true; else fout = e; return null; });
      if (er !== null) return await stuur(path.join(map, rel));
    }
  } finally { fs.rmSync(map, { recursive: true, force: true }); }
  if (!archief) throw fout ?? new Error("Het bestand staat nergens meer");
  await s.uitArchief?.(`blobs/${rel}`, NOG_EVEN);
  return false;
}

/** Met wat het nakijken kost, zodat het scherm niet meer besparing noemt dan er is. */
const metLezen = (svc: ClusterService, s: ObjectStore, t: ReturnType<typeof telOp>) => ({ ...t, kosten: t.kosten === null ? null : t.kosten + leesKosten(svc, s.config, t.bytes.zuinig) });

function perSoort(l: Map<string, { size: number; klasse?: string }>) {
  const uit = Object.fromEntries(SOORTEN.map((s) => [s, { gewoon: 0, zuinig: 0, archief: 0 }])) as Record<Soort, Record<Laag, number>>;
  for (const [rel, o] of l) { const s = soortVan(rel); if (s) uit[s][laagVan(o.klasse)] += o.size; }
  return uit;
}

/** Eén ronde. Geeft terug wat er nu staat, en of er nog werk ligt; null als er niets te doen valt. */
export async function verdeelRonde(svc: ClusterService, nu = Date.now(), rust?: () => Promise<void>): Promise<{ stand: VerdeelStand; meer: boolean } | null> {
  vergeetVaste(svc); // een bestand dat net in een vaste map kwam, telt meteen mee
  const t = tempo(svc), tHier = tempo(svc, vasteVan(svc), { hier: true }), o = opdrachtVoor(svc, svc.self?.id, nu), houdt = !doetServerMee(svc, svc.self?.id), per = SOORTEN.map((s) => tempoSoort(svc, s)), zelf = vasteVan(svc), gekozen = per.some((x) => x !== undefined) || zelf.size > 0;
  // Zonder keuze verandert er niets. De leider kijkt dan alleen hoeveel er staat, en een server waar eerder iets af ging hoeveel dat is.
  if (!svc.db || svc.getSetting("cluster_mode") === "sleeping" || (!gekozen && !o && !houdt && !svc.elders.lijst.length && !svc.raft.isLeader())) return null;
  // Wat direct bij de hand hoort: terughalen wat eerder van deze server ging, zolang er ruim plek is.
  const hier = svc.elders.lijst.filter((rel) => tHier(rel) === null);
  if (hier.length) {
    const r = schijf(svc.dataDir), l = await lijsten(svc), bytes = hier.reduce((a, rel) => a + Math.max(0, ...[...l.values()].map((x) => x.get(rel)?.size ?? 0)), 0);
    if (r && r.vrij - bytes > r.totaal * KRAP * 1.5) svc.haalOp(svc.elders.eraf(hier));
  }
  const l = await lijsten(svc), leider = svc.raft.isLeader();
  const aan = !eenKopie(svc) && (per.some(Boolean) || [...zelf.values()].some((v) => v.wijze === "goedkoop" || gearchiveerd(v.wijze))), weet = kennis(svc);
  // Een opslag geeft geen antwoord: dan niets overzetten. Ruimte maken op de server gaat door, met alleen de kopieën die er nu echt zijn.
  const ruim = aan || (!!o && !eenKopie(svc)) ? () => vanServer(svc, l, nu, weet, rust, o) : async () => 0;
  if (l.size !== svc.stores.length) { if (l.size) await ruim(); return null; }
  const weg = await ruim();
  // De standaard doet in de opslag alleen iets als dat zeker goedkoper is.
  const ook = aan && (per.some((x) => x && (!x.zonderKosten || svc.stores.some((s) => zekerGoedkoper(s.config, svc.gewonePrijs(s.name))))) || [...zelf.values()].some((v) => v.wijze === "goedkoop" || gearchiveerd(v.wijze)));
  const refs = new Set(await svc.referencedBlobs());
  if (leider) ruimKennis(svc, weet, refs);
  svc.elders.bewaar([], (rel) => refs.has(rel));
  const ooit = svc.getSetting("lagen_ooit") === "1";
  // Per ronde kijkt een server een deel na (LEES_MAX). Bij een opdracht gaat hij meteen verder, tot er niets meer af gaat.
  let meer = !!o && weg > 0;
  if (leider && (ook || ooit)) {
    if (ook && !ooit) svc.setSettingRaw("lagen_ooit", "1");
    const nog = await inOpslag(svc, l, nu, weet, refs, rust); meer ||= nog;
    if (!ook && !nog && svc.raft.isLeader() && !svc.stores.some((s) => teVerplaatsen(() => null, s.config, l, { nu, alle: [], gebruikt: () => null, nodig: (rel) => refs.has(rel) }).length)) svc.setSettingRaw("lagen_ooit", "");
  }
  let bytes = 0;
  for (const rel of svc.elders.lijst) bytes += Math.max(0, ...[...l.values()].map((x) => x.get(rel)?.size ?? 0));
  return { meer, stand: { at: nu, server: { bytes, aantal: svc.elders.lijst.length }, opslag: svc.stores.map((s) => ({ naam: s.name, doel: s.purpose, ...metLezen(svc, s, telOp(s.config, l.get(s.name)!.values(), s.config.eigen ? 0 : svc.gewonePrijs(s.name))), soorten: perSoort(l.get(s.name)!) })), ...(leider ? { profielen: await scheeltPerProfiel(svc, l, (p) => tempo(svc, zelf, { alsof: true, profiel: p }), weet.gebruik, nu) } : {}) } };
}

/** Wat van een gewist bestand is, hoeven we niet te onthouden. */
function ruimKennis(svc: ClusterService, weet: ReturnType<typeof kennis>, refs: Set<string>) {
  const db = svc.db!, weg = (tabel: string, namen: Iterable<string>) => { const d = db.prepare(`DELETE FROM ${tabel} WHERE rel = ?`); for (const n of [...namen].filter((r) => !refs.has(r)).slice(0, 5000)) d.run(n); };
  if (weet.gebruik.size) weg("bestand_gebruik", weet.gebruik.keys());
  if (weet.klein.size) weg("opslag_klein", weet.klein.keys());
  if (vasteVan(svc).size || heeft(db, "opslag_vast")) db.prepare("DELETE FROM opslag_vast WHERE file_id NOT IN (SELECT id FROM files)").run();
  for (const tabel of ["opslag_archief", "opslag_terug", "archief_nee", "offline_houd"]) if (heeft(db, tabel)) db.prepare(`DELETE FROM ${tabel} WHERE file_id NOT IN (SELECT id FROM files)`).run();
  if (heeft(db, "archief_regels")) db.prepare("DELETE FROM archief_regels WHERE soort = 'map' AND CAST(ding AS INTEGER) NOT IN (SELECT id FROM files)").run();
}

/** Staat dit bestand nergens meer waar het meteen te lezen is? Dan laten we het uit het archief halen; dat duurt een paar uur. */
export async function vraagUitArchief(svc: ClusterService, rel: string) {
  for (const s of [...svc.stores, ...svc.bronnen]) {
    if (!s.uitArchief) continue;
    try { await s.uitArchief(`blobs/${rel}`, NOG_EVEN); return true; } catch { /* staat daar niet, of kan niet */ }
  }
  return false;
}

