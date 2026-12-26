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
import { kijkHier, staatHier, wisHier } from "../ingepakt.js";
import { encryptedSize } from "./crypto.js";
import { SERVER_MIN, TEMPO, doetMee, klasse, magVanServer, telOp, teVerplaatsen, type Laag, type Lijsten, type Tempo } from "./lagen.js";
import type { ClusterService } from "./service.js";

const DAG = 864e5;
/** Is er minder dan dit deel van de schijf vrij, dan gaan de langst niet gebruikte bestanden eerder weg. */
const KRAP = 0.15;
/** Zoveel objecten per ronde overzetten; de rest komt in de volgende. */
const PER_RONDE = 500;

/** null: alles direct bij de hand. undefined: er is geen profiel gekozen, en dan gebeurt hier niets. */
export function tempo(svc: Pick<ClusterService, "getSetting">): Tempo | null | undefined {
  try {
    const v = JSON.parse(svc.getSetting("plaats_voorkeur") || "null") as { opslag?: number; kopie?: number } | null;
    // Met één back-up blijft alles op de server: anders is er van een oud bestand nog maar één kopie.
    return v ? TEMPO[v.kopie === 0 ? 0 : v.opslag ?? 0] ?? null : undefined;
  } catch { return undefined; }
}

/** De bestanden die expres niet op deze server staan. */
export class Elders {
  private set: Set<string>;
  private file: string;
  constructor(private dataDir: string) {
    this.file = path.join(dataDir, "elders.json");
    try { this.set = new Set(JSON.parse(fs.readFileSync(this.file, "utf8")) as string[]); } catch { this.set = new Set(); }
  }
  has(rel: string) { return this.set.has(rel); }
  /** Bijwerken; wat intussen terug is op de schijf of niet meer bestaat, gaat van de lijst. */
  bewaar(erbij: string[], bestaat?: (rel: string) => boolean) {
    for (const r of erbij) this.set.add(r);
    for (const r of this.set) if ((bestaat && !bestaat(r)) || staatHier(path.join(this.dataDir, r))) this.set.delete(r);
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify([...this.set]));
    fs.renameSync(tmp, this.file);
  }
  leeg() { const alles = [...this.set]; this.set.clear(); fs.rmSync(this.file, { force: true }); return alles; }
  get lijst() { return [...this.set]; }
}

export interface OpslagStand { naam: string; doel: "replica" | "backup"; bytes: Record<Laag, number>; kosten: number | null; zonder: number | null }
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
export async function vanServer(svc: ClusterService, t: Tempo, l: Lijsten, nu: number): Promise<number> {
  const rels = new Set(await svc.referencedBlobs());
  const wacht = new Set(svc.db!.prepare("SELECT rel FROM blob_queue").pluck().all() as string[]);
  const kan: { rel: string; abs: string; size: number; /** Zoveel ruimte komt er vrij. */ vrij: number; op: number }[] = [];
  let n = 0;
  for (const rel of rels) {
    if (++n % 200 === 0) await new Promise((r) => setImmediate(r));
    if (!doetMee(rel) || wacht.has(rel)) continue;
    const abs = path.join(svc.dataDir, rel);
    const h = kijkHier(abs);
    if (h && h.size >= SERVER_MIN) kan.push({ rel, abs, size: h.size, vrij: h.st.nlink > 1 ? 0 : h.st.size, op: Math.max(h.st.atimeMs, h.st.mtimeMs) });
  }
  const ruimte = schijf(svc.dataDir), weg: string[] = [];
  let tekort = ruimte ? ruimte.totaal * KRAP - ruimte.vrij : 0;
  for (const b of kan.sort((a, z) => a.op - z.op)) {
    const oud = nu - b.op >= t.dagen * DAG, krap = tekort > 0 && nu - b.op >= DAG;
    if (!oud && !krap) break;
    if (!magVanServer(l, b.rel, encryptedSize(b.size))) continue;
    // Net nog geopend? Dan blijft hij.
    if (Math.max(kijkHier(b.abs)?.st.atimeMs ?? Infinity, b.op) !== b.op) continue;
    wisHier(b.abs);
    weg.push(b.rel);
    tekort -= b.vrij;
  }
  return weg.length ? (svc.elders.bewaar(weg), weg.length) : 0;
}

/** Zet oude bestanden in de werkopslag in de zuinige klasse, of alles terug naar gewoon. Geeft terug of er nog meer te doen is. */
async function inOpslag(svc: ClusterService, t: Tempo | null, l: Lijsten, nu: number): Promise<boolean> {
  let meer = false;
  for (const s of svc.stores) {
    if (!s.zetKlasse || !s.versiebeheer || s.purpose !== "replica") continue;
    const gebruikt = (rel: string) => { const st = kijkHier(path.join(svc.dataDir, rel))?.st; return st ? Math.max(st.atimeMs, st.mtimeMs) : null; };
    const werk = teVerplaatsen(t, s.config, l, gebruikt, nu);
    if (!werk.length || await s.versiebeheer().catch(() => true)) continue;
    let n = 0, fouten = 0;
    for (const w of werk.slice(0, PER_RONDE)) {
      if (!svc.raft.isLeader() || fouten >= 3) return false;
      const naam = klasse(s.config, w.naar)?.naam ?? "STANDARD";
      try { await s.zetKlasse(`blobs/${w.rel}`, naam); const o = l.get(s.name)!.get(w.rel)!; o.klasse = naam; n++; } catch (e) {
        if (++fouten === 3) svc.event("store", `Bestanden goedkoper bewaren in ${s.name} lukt niet: ${(e as Error).message}`, "warn");
      }
    }
    if (n) svc.event("store", tekst(n, !!t, s.name));
    if (werk.length > PER_RONDE) meer = true;
  }
  return meer;
}
const tekst = (n: number, zuinig: boolean, naam: string) => (zuinig ? `${n} oude bestanden staan nu in een goedkopere klasse bij ${naam}` : `${n} bestanden staan weer in de gewone klasse bij ${naam}`);

/** Eén ronde. Geeft terug wat er nu staat, en of er nog werk ligt; null als er niets te doen valt. */
export async function verdeelRonde(svc: ClusterService, nu = Date.now()): Promise<{ stand: VerdeelStand; meer: boolean } | null> {
  const t = tempo(svc);
  if (t === undefined || !svc.db || svc.getSetting("cluster_mode") === "sleeping") return null;
  // Alles direct bij de hand: terughalen wat eerder van deze server ging, zolang er ruim plek is.
  if (t === null && svc.elders.lijst.length) {
    const r = schijf(svc.dataDir), l = await lijsten(svc), bytes = svc.elders.lijst.reduce((a, rel) => a + Math.max(0, ...[...l.values()].map((x) => x.get(rel)?.size ?? 0)), 0);
    if (r && r.vrij - bytes > r.totaal * KRAP * 1.5) svc.haalOp(svc.elders.leeg());
  }
  const l = await lijsten(svc), leider = svc.raft.isLeader();
  if (l.size !== svc.stores.length) return null; // een opslag geeft geen antwoord: dan niets weghalen of overzetten
  if (t) await vanServer(svc, t, l, nu);
  const refs = new Set(await svc.referencedBlobs());
  svc.elders.bewaar([], (rel) => refs.has(rel));
  const ooit = svc.getSetting("lagen_ooit") === "1";
  let meer = false;
  if (leider && (t || ooit)) {
    if (t && !ooit) svc.setSettingRaw("lagen_ooit", "1");
    meer = await inOpslag(svc, t, l, nu);
    if (!t && !meer && svc.raft.isLeader() && !svc.stores.some((s) => teVerplaatsen(null, s.config, l, () => null, nu).length)) svc.setSettingRaw("lagen_ooit", "");
  }
  let bytes = 0;
  for (const rel of svc.elders.lijst) bytes += Math.max(0, ...[...l.values()].map((x) => x.get(rel)?.size ?? 0));
  return { meer, stand: { at: nu, server: { bytes, aantal: svc.elders.lijst.length }, opslag: svc.stores.map((s) => ({ naam: s.name, doel: s.purpose, ...telOp(s.config, l.get(s.name)!.values(), svc.gewonePrijs(s.name)) })) } };
}

/** Staat dit bestand nergens meer waar het meteen te lezen is? Dan laten we het uit het archief halen; dat duurt een paar uur. */
export async function vraagUitArchief(svc: ClusterService, rel: string) {
  for (const s of svc.stores) {
    if (!s.uitArchief) continue;
    try { await s.uitArchief(`blobs/${rel}`, 7); return true; } catch { /* staat daar niet, of kan niet */ }
  }
  return false;
}

