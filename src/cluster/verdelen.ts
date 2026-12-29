/**
 * Voert uit wat lagen.ts zegt: grote bestanden die lang niet open waren van de schijf van de server halen, en ze in de werkopslag in een
 * goedkopere klasse zetten. Elke dataserver doet zijn eigen schijf; de opslag doet alleen de leider.
 *
 * Er wordt nooit iets gewist wat niet nog op twee andere plekken staat, waarvan één die het meteen teruggeeft. Dat wordt vlak ervoor in de
 * lijst van elke opslag nagekeken. Wat van de schijf ging staat in <data>/elders.json van die server: anders haalt hij het bij de
 * volgende start allemaal weer op.
 */
import fs from "node:fs";
import path from "node:path";
import { kijkHier, pakUit, staatHier, wisHier } from "../ingepakt.js";
import { opties } from "../opslag/opties.js";
import { gearchiveerd, gekozen, gekozenVoor, type Gekozen } from "../opslag/vast.js";
import { encryptedSize } from "./crypto.js";
import { NOG_EVEN, SERVER_MIN, SOORTEN, TEMPO, klasse, laagVan, magVanServer, rijp, soortVan, telOp, tempoBij, teVerplaatsen, type Gebruik, type Keuzes, type Laag, type Lijsten, type Soort, type Tempo, type TempoVan } from "./lagen.js";
import type { ClusterService } from "./service.js";
import { InArchief, type ObjectStore } from "./stores.js";

const DAG = 864e5;
/** Is er minder dan dit deel van de schijf vrij, dan gaan de langst niet gebruikte bestanden eerder weg. */
const KRAP = 0.15;
/** Zoveel objecten per ronde overzetten; de rest komt in de volgende. */
const PER_RONDE = 500;

type Instellingen = Pick<ClusterService, "getSetting">;
const lees = <T>(svc: Instellingen, key: string): T | null => { try { return JSON.parse(svc.getSetting(key) || "null") as T | null; } catch { return null; } };
/** De eigen keuze per soort gegevens (soortenroutes.ts), of null als die nooit is gemaakt. */
export const keuzes = (svc: Instellingen) => lees<Partial<Keuzes>>(svc, "opslag_soorten");
/** Wat het profiel zegt. null: alles direct bij de hand. undefined: er is geen profiel gekozen. */
export function profielTempo(svc: Instellingen): Tempo | null | undefined {
  const v = lees<{ opslag?: number }>(svc, "plaats_voorkeur");
  return v ? TEMPO[v.opslag ?? 0] ?? null : undefined;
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
/** Per bestand hoe snel het goedkoper mag: de eigen keuze voor die soort, en anders het profiel. Is er niets gekozen, dan gebeurt hier niets. */
export function tempo(svc: Instellingen & Partial<Pick<ClusterService, "db">>, zelf = vasteVan(svc)): TempoVan {
  const p = profielTempo(svc), k = keuzes(svc), een = eenKopie(svc);
  if (p === undefined && !k && !zelf.size) return () => undefined;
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
    return p === undefined && !k ? undefined : tempoBij(k?.[s], p ?? null);
  };
}
/** Voor één bestand dat nu naar de opslag gaat: ook een keuze die net is gemaakt telt al. */
export function tempoNu(svc: Pick<ClusterService, "getSetting" | "db">, rel: string) {
  const v = rel.startsWith("files/") ? gekozenVoor(svc.db!, rel) : undefined, zelf = new Map(v ? [[rel, v]] : []);
  return tempo(svc, zelf)(rel);
}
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
export interface VerdeelStand { at: number; server: { bytes: number; aantal: number }; opslag: OpslagStand[] }

const schijf = (dir: string) => { try { const s = fs.statfsSync(dir); return { totaal: s.blocks * s.bsize, vrij: s.bavail * s.bsize }; } catch { return null; } };

export async function lijsten(svc: Pick<ClusterService, "stores">): Promise<Lijsten> {
  const uit: Lijsten = new Map();
  await Promise.all(svc.stores.map(async (s) => {
    const l = await s.list("blobs/").catch(() => null);
    if (l) uit.set(s.name, new Map(l.map((o) => [o.key.slice(6), { ...o, key: o.key.slice(6) }])));
  }));
  return uit;
}

/** Maakt ruimte op de schijf van deze server. Geeft terug hoeveel bestanden er weg zijn. */
export async function vanServer(svc: ClusterService, tempoVan: TempoVan, l: Lijsten, nu: number, weet = kennis(svc)): Promise<number> {
  const slim = opties((k) => svc.getSetting(k)).slim;
  const rels = new Set(await svc.referencedBlobs());
  const wacht = new Set(svc.db!.prepare("SELECT rel FROM blob_queue").pluck().all() as string[]);
  const kan: { rel: string; abs: string; size: number; /** Zoveel ruimte komt er vrij. */ vrij: number; op: number; stand: number; oud: boolean; diep: boolean }[] = [];
  let n = 0;
  for (const rel of rels) {
    if (++n % 200 === 0) await new Promise((r) => setImmediate(r));
    const t = tempoVan(rel);
    if (!t || wacht.has(rel)) continue;
    const abs = path.join(svc.dataDir, rel);
    const h = kijkHier(abs);
    if (h && h.size >= SERVER_MIN) {
      // Wat mensen openden staat in de database; de schijf weet alleen wanneer iets of iemand het las.
      const g = weet.gebruik.get(rel), schijf = Math.max(h.st.atimeMs, h.st.mtimeMs);
      kan.push({ rel, abs, size: h.size, vrij: h.st.nlink > 1 ? 0 : h.st.size, op: g?.laatst ?? (t.sinds !== undefined ? 0 : schijf), stand: h.st.atimeMs, oud: rijp(t, h.size, g, schijf, nu, slim), diep: !!t.diep });
    }
  }
  const ruimte = schijf(svc.dataDir), weg: string[] = [], vers = kan.length && heeft(svc.db!, "bestand_gebruik") ? svc.db!.prepare("SELECT laatst FROM bestand_gebruik WHERE rel = ?").pluck() : null;
  let tekort = ruimte ? ruimte.totaal * KRAP - ruimte.vrij : 0;
  for (const b of kan.sort((a, z) => a.op - z.op)) {
    const krap = tekort > 0 && nu - b.op >= DAG;
    if (!b.oud && !krap) continue;
    if (!magVanServer(l, b.rel, encryptedSize(b.size), weet.klein.get(b.rel), b.diep)) continue;
    // Net nog geopend, of intussen teruggehaald? Dan blijft hij.
    if (kijkHier(b.abs)?.st.atimeMs !== b.stand || ((vers?.get(b.rel) as number | undefined) ?? 0) > (weet.gebruik.get(b.rel)?.laatst ?? 0)) continue;
    wisHier(b.abs);
    weg.push(b.rel);
    tekort -= b.vrij;
  }
  return weg.length ? (svc.elders.bewaar(weg), weg.length) : 0;
}

/** Zet oude bestanden in de werkopslag in de zuinige klasse (of het archief, als iemand dat koos), of terug naar gewoon. Geeft terug of er nog meer te doen is. */
async function inOpslag(svc: ClusterService, t: TempoVan, l: Lijsten, nu: number, weet: ReturnType<typeof kennis>, refs: Set<string>): Promise<boolean> {
  let meer = false; const slim = opties((k) => svc.getSetting(k)).slim;
  for (const s of svc.stores) {
    if (!s.zetKlasse || !s.versiebeheer || s.purpose !== "replica") continue;
    const gebruikt = (rel: string) => { const st = kijkHier(path.join(svc.dataDir, rel))?.st; return st ? Math.max(st.atimeMs, st.mtimeMs) : null; };
    const werk = teVerplaatsen(t, s.config, l, gebruikt, nu, (rel) => weet.gebruik.get(rel), slim, (rel) => refs.has(rel));
    if (!werk.length || await s.versiebeheer().catch(() => true)) continue;
    const klaar = { zuinig: 0, gewoon: 0, archief: 0 }; let fouten = 0;
    for (const w of werk.slice(0, PER_RONDE)) {
      if (!svc.raft.isLeader() || fouten >= 3) return false;
      const naam = klasse(s.config, w.naar)?.naam ?? "STANDARD";
      const o = l.get(s.name)!.get(w.rel)!;
      try {
        if (laagVan(o.klasse) !== "archief") await s.zetKlasse(`blobs/${w.rel}`, naam);
        else if (!(await uitHetArchief(svc, s, w.rel))) continue; // het komt eraan: een volgende ronde lukt het
        o.klasse = naam; klaar[w.naar]++;
      } catch (e) {
        if (++fouten === 3) svc.event("store", `Bestanden goedkoper bewaren in ${s.name} lukt niet: ${(e as Error).message}`, "warn");
      }
    }
    for (const laag of ["zuinig", "archief", "gewoon"] as const) if (klaar[laag]) svc.event("store", tekst(klaar[laag], laag, s.name));
    if (werk.length > PER_RONDE) meer = true;
  }
  return meer;
}
const tekst = (n: number, laag: Laag, naam: string) => (laag === "zuinig" ? `${n} oude bestanden staan nu in een goedkopere klasse bij ${naam}` : laag === "archief" ? `${n} bestanden staan nu in het diepe archief bij ${naam}` : `${n} bestanden staan weer in de gewone klasse bij ${naam}`);

/** Uit de archiefklasse terug naar gewoon. Staat het bestand op deze server, dan sturen we het opnieuw; anders moet de aanbieder het eerst terughalen. */
async function uitHetArchief(svc: ClusterService, s: ObjectStore, rel: string): Promise<boolean> {
  const abs = path.join(svc.dataDir, rel);
  if (await pakUit(abs)) { await svc.zetBlob(s, rel, abs, fs.statSync(abs).size); return true; }
  try { await s.zetKlasse!(`blobs/${rel}`, "STANDARD"); return true; } catch (e) { if (!(e instanceof InArchief)) throw e; }
  await s.uitArchief?.(`blobs/${rel}`, NOG_EVEN);
  return false;
}

function perSoort(l: Map<string, { size: number; klasse?: string }>) {
  const uit = Object.fromEntries(SOORTEN.map((s) => [s, { gewoon: 0, zuinig: 0, archief: 0 }])) as Record<Soort, Record<Laag, number>>;
  for (const [rel, o] of l) { const s = soortVan(rel); if (s) uit[s][laagVan(o.klasse)] += o.size; }
  return uit;
}

/** Eén ronde. Geeft terug wat er nu staat, en of er nog werk ligt; null als er niets te doen valt. */
export async function verdeelRonde(svc: ClusterService, nu = Date.now()): Promise<{ stand: VerdeelStand; meer: boolean } | null> {
  vergeetVaste(svc); // een bestand dat net in een vaste map kwam, telt meteen mee
  const t = tempo(svc), per = SOORTEN.map((s) => tempoSoort(svc, s)), zelf = vasteVan(svc), gekozen = per.some((x) => x !== undefined) || zelf.size > 0;
  // Zonder keuze verandert er niets; de leider kijkt dan alleen hoeveel er staat.
  if (!svc.db || svc.getSetting("cluster_mode") === "sleeping" || (!gekozen && !svc.raft.isLeader())) return null;
  // Wat direct bij de hand hoort: terughalen wat eerder van deze server ging, zolang er ruim plek is.
  const hier = svc.elders.lijst.filter((rel) => t(rel) === null);
  if (hier.length) {
    const r = schijf(svc.dataDir), l = await lijsten(svc), bytes = hier.reduce((a, rel) => a + Math.max(0, ...[...l.values()].map((x) => x.get(rel)?.size ?? 0)), 0);
    if (r && r.vrij - bytes > r.totaal * KRAP * 1.5) svc.haalOp(svc.elders.eraf(hier));
  }
  const l = await lijsten(svc), leider = svc.raft.isLeader();
  const aan = !eenKopie(svc) && (per.some(Boolean) || [...zelf.values()].some((v) => v.wijze === "goedkoop" || gearchiveerd(v.wijze))), weet = kennis(svc);
  // Een opslag geeft geen antwoord: dan niets overzetten. Ruimte maken op de server gaat door, met alleen de kopieën die er nu echt zijn.
  if (l.size !== svc.stores.length) { if (aan && l.size) await vanServer(svc, t, l, nu, weet); return null; }
  if (aan) await vanServer(svc, t, l, nu, weet);
  const refs = new Set(await svc.referencedBlobs());
  if (leider) ruimKennis(svc, weet, refs);
  svc.elders.bewaar([], (rel) => refs.has(rel));
  const ooit = svc.getSetting("lagen_ooit") === "1";
  let meer = false;
  if (leider && (aan || ooit)) {
    if (aan && !ooit) svc.setSettingRaw("lagen_ooit", "1");
    meer = await inOpslag(svc, t, l, nu, weet, refs);
    if (!aan && !meer && svc.raft.isLeader() && !svc.stores.some((s) => teVerplaatsen(() => null, s.config, l, () => null, nu, undefined, false, (rel) => refs.has(rel)).length)) svc.setSettingRaw("lagen_ooit", "");
  }
  let bytes = 0;
  for (const rel of svc.elders.lijst) bytes += Math.max(0, ...[...l.values()].map((x) => x.get(rel)?.size ?? 0));
  return { meer, stand: { at: nu, server: { bytes, aantal: svc.elders.lijst.length }, opslag: svc.stores.map((s) => ({ naam: s.name, doel: s.purpose, ...telOp(s.config, l.get(s.name)!.values(), s.config.eigen ? 0 : svc.gewonePrijs(s.name)), soorten: perSoort(l.get(s.name)!) })) } };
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

