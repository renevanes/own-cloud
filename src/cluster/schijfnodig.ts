/**
 * Hoe groot de schijf van een nieuwe server moet zijn: wat er echt op komt te staan, wat er in 90 dagen bij komt, en 20% vrij. Een nieuwe server laat
 * grote oude bestanden meteen in de opslag als daar bewezen goede kopieën staan (`blijftWeg`); al het andere haalt hij op, ook wat hier eerder van de
 * schijf ging omdat die vol raakte. Dat uitrekenen gaat langs alle bestanden. Het loopt daarom op de achtergrond, en niemand wacht erop.
 */
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { kijkHier } from "../ingepakt.js";
import { komtNog } from "../opslag/onderweg.js";
import { vult } from "../opslag/verloop.js";
import type { Kandidaat, Plan, Voorkeur } from "./afweging.js";
import { nakijker } from "./goedekopie.js";
import { SERVER_MIN, TEMPO, doetMee, type Lijsten, type Tempo } from "./lagen.js";
import { STANDAARD } from "./schijfmaat.js";
import type { ClusterService } from "./service.js";
import { nodeInfos } from "./updates.js";
import { lijsten, tempo } from "./verdelen.js";

const DAG = 864e5, UUR = 3600e3, VOORUIT = 90, VRIJ = 1.25;
/** Zo lang telt een uitkomst. Lukte het niet, dan proberen we het eerder opnieuw. */
const VERS = 6 * UUR, OPNIEUW = 10 * 60_000;
type Keuze = Pick<Voorkeur, "kopie" | "opslag">;

const gebruikt = () => { const s = fs.statfsSync(config.dataDir); return (s.blocks - s.bfree) * s.bsize; };
/** Past het in de standaardschijf, dan telt het niet. */
export const alsGb = (bytes: number, stap = 1) => { const gb = Math.ceil((bytes * VRIJ) / 1e9 / stap) * stap; return gb > STANDAARD ? gb : 0; };
/** Ruimte (GB) die alles op deze server nu nodig heeft, met een kwart over. */
export function schijfNu(erbij = 0) { try { return alsGb(gebruikt() + erbij); } catch { return 0; } }

/** Haalt een nieuwe server dit bestand niet op? Alleen als het groot en oud is, en er al bewezen goede kopieën op twee plekken staan. */
export async function blijftWeg(l: Lijsten, kijk: Pick<ReturnType<typeof nakijker>, "waarGoed">, t: Tempo | null | undefined, rel: string, nu = Date.now()): Promise<boolean> {
  const o = [...l.values()].map((x) => x.get(rel)).filter((x) => x !== undefined);
  return !!t && o.length > 0 && doetMee(rel) && o[0].size >= SERVER_MIN && (t.sinds !== undefined || nu - Math.min(...o.map((x) => x.at ?? Infinity)) > t.dagen * DAG) && !!(await kijk.waarGoed({ rel, grootte: o[0].size, mtime: 0 }, t, false));
}

/** Wat er op een nieuwe server komt te staan, in bytes: `alles`, zoals het nu is ingesteld, en per trede van `opslag` in het profiel. */
export interface Inhoud { at: number; /** Een opslag gaf geen antwoord, dus dit kan te ruim zijn. */ half?: boolean; alles: number; gewoon: number; treden: number[] }
export async function meetInhoud(svc: ClusterService, nu = Date.now()): Promise<Inhoud> {
  const l = await lijsten(svc), kijk = nakijker(svc, l, { alleenBewezen: true });
  const metTrede = (opslag: number) => tempo({ db: svc.db, self: svc.self, getSetting: (k: string) => (k === "plaats_voorkeur" ? JSON.stringify({ opslag }) : svc.getSetting(k)) } as ClusterService, undefined, { hier: true });
  const tempos = [tempo(svc, undefined, { hier: true }), ...TEMPO.map((_, i) => metTrede(i))], weg = tempos.map(() => 0);
  let mist = 0, n = 0;
  for (const rel of new Set(await svc.referencedBlobs())) {
    if (++n % 200 === 0) await new Promise((r) => setImmediate(r));
    const h = kijkHier(path.join(svc.dataDir, rel)), size = h ? h.st.size : Math.max(0, ...[...l.values()].map((x) => x.get(rel)?.size ?? 0));
    if (!h) mist += size;
    if (size < SERVER_MIN) continue;
    const al = new Map<Tempo | null | undefined, boolean>();
    for (const [i, van] of tempos.entries()) { const t = van(rel); if (!al.has(t)) al.set(t, await blijftWeg(l, kijk, t, rel, nu)); if (al.get(t)) weg[i] += size; }
  }
  const alles = gebruikt() + mist, [gewoon, ...treden] = weg.map((w) => Math.max(0, alles - w));
  return { at: nu, ...(l.size < svc.stores.length ? { half: true } : {}), alles, gewoon, treden };
}

const standen = new WeakMap<object, { inhoud?: Inhoud; bezig?: Promise<void>; mis?: number }>();
/** Rekent het op de achtergrond opnieuw uit als het te oud is. */
export function houdInhoudBij(svc: ClusterService, nu = Date.now()): Promise<void> {
  const s = standen.get(svc) ?? {}; standen.set(svc, s);
  if (s.bezig) return s.bezig;
  if ((s.inhoud && !s.inhoud.half && nu - s.inhoud.at < VERS) || (s.mis && nu - s.mis < OPNIEUW)) return Promise.resolve();
  return (s.bezig = meetInhoud(svc, nu).then((i) => { if (i.half) s.mis = nu; else delete s.mis; if (!i.half || !s.inhoud || s.inhoud.half) s.inhoud = i; }, (e: Error) => { s.mis = nu; console.error("schijfruimte uitrekenen:", e.message); }).finally(() => { delete s.bezig; }));
}

/** In GB; 0 = de gewone schijf is genoeg. */
export interface SchijfNodig { /** Voor wat er nu is. */ nu: number; /** Met wat er in 90 dagen bij komt. */ straks: number; /** Is bekend hoe hard je cloud groeit? */ groei: boolean }
export function schijfNodig(svc: ClusterService): (v: Keuze | null) => SchijfNodig {
  const infos = nodeInfos(svc), dag = [vult()?.perDag, ...svc.nodes("kind = 'data' AND status IN ('syncing','ready')").map((n) => infos[n.id]?.vult?.perDag)].filter((x) => x !== undefined);
  let i = standen.get(svc)?.inhoud, komt = 0;
  // Nog niet uitgerekend: dan wat er nu op deze server staat, en met één back-up of alles bij de hand ook wat er eerder af ging.
  if (!i) { let nu = 0; try { nu = gebruikt(); } catch { /* onbekend */ } const alles = nu + (svc.verdeling?.server.bytes ?? 0); i = { at: 0, alles, gewoon: nu, treden: [alles, nu, nu, nu] }; }
  try { komt = komtNog(); } catch { /* deze server heeft nog geen database */ }
  const inhoud = i, erbij = dag.length ? Math.max(...dag) * VOORUIT : 0;
  return (v) => { const b = komt + (!v ? inhoud.gewoon : v.kopie === 0 ? inhoud.alles : inhoud.treden[v.opslag] ?? inhoud.alles), nu = alsGb(b); return { nu, straks: Math.max(nu, alsGb(b + erbij, 5)), groei: dag.length > 0 }; };
}

/**
 * Het advies met alleen servers waar je cloud op past, met wat er in drie maanden bij komt. Lukt dat niet binnen de keuzes van de eigenaar, dan liever
 * een server waar het nu op past dan geen. Dat staat er dan bij, en zoiets gaat niet vanzelf.
 */
export function metRuimte(lijst: Kandidaat[], n: SchijfNodig, weeg: (lijst: Kandidaat[]) => Plan | null): Plan | null {
  const past = (gb: number) => lijst.filter((k) => k.kind !== "data" || k.schijf === undefined || k.schijf >= gb);
  let p = weeg(past(n.straks));
  if (!p?.gehaald && n.nu < n.straks) { const nu = weeg(past(n.nu)); if (nu && (!p || nu.niveau > p.niveau)) p = nu; }
  if (!p) return null;
  const nieuw = p.erbij.filter((s) => s.kind === "data");
  if (nieuw.some((s) => s.schijf !== undefined && s.schijf < n.straks)) {
    p.letOp.push(`Met wat er de komende drie maanden bij komt heb je een schijf van ongeveer ${n.straks} GB nodig. Zo'n server past niet bij je keuzes, dus deze raakt eerder vol.`);
    p.vanzelf ??= "Je nieuwe server raakt waarschijnlijk binnen drie maanden vol. Daarom beslis jij.";
  } else if (nieuw.length && n.straks) p.waarom.push(n.groei ? `Je cloud rekende uit dat een schijf van ${n.straks} GB genoeg is. Daar past alles op, met wat er in drie maanden bij komt en 20% vrij.`
    : `Je cloud rekende uit dat een schijf van ${n.straks} GB genoeg is. Daar past alles op, met 20% vrij. Hoe hard je cloud groeit is nog niet bekend.`);
  if (!p.gehaald && n.nu) {
    const wel = new Set(past(n.nu).filter((k) => k.kind === "data").map((k) => k.naam)), niet = [...new Set(lijst.map((k) => k.naam))].filter((x) => !wel.has(x));
    if (niet.length) p.letOp.push(`Je cloud heeft een schijf van minstens ${n.nu} GB nodig. Zo'n server is er niet bij ${niet.join(" en ")}.`);
  }
  return p;
}
