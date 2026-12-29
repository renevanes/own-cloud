/** Weggegooide bestanden (weggegooid.ts): na elke controle van je back-up onthouden wat er nergens meer bij hoort, en het wissen als de eigenaar bij Regels een tijd koos. */
import { wegDagen } from "../bewaren.js";
import { adem } from "../druk.js";
import { sealJson } from "./crypto.js";
import { SOORT, type DoelRij } from "./backupdoelen.js";
import { vastgehouden } from "./losselijst.js";
import { runtime } from "./runtime.js";
import type { ClusterService } from "./service.js";
import { isReferenced, opnieuwBrengen } from "./service/bestanden.js";
import type { ObjectStore } from "./stores.js";
import { dichtePlekken, gb, zetDicht } from "./uitdunronde.js";
import { FEATURES } from "./updates.js";
import type { Verwijzing } from "./verwijzingen.js";
import { LIJSTEN, MACHINELIJST, onthoud, oudGenoeg, perMap, tel, teller, telOver, type LosPer, type Weglijst } from "./weggegooid.js";

const FEATURE = "weggegooid-v1", PER_KEER = 20_000;
FEATURES.push(FEATURE);
const kan = () => !runtime.featureMissing(FEATURE);


/** Na het vergelijken (backupcontrole.ts). `los`: wat elke opslagplaats die antwoordde heeft staan zonder dat er iets naar verwijst. */
export async function bijhouden(svc: ClusterService, los: LosPer, refs: Map<string, Verwijzing>, rijen: DoelRij[], tussendoor: () => Promise<void>, nu = Date.now()) {
  if (!kan() || !svc.raft.isLeader()) return;
  const stand = tel(svc.db!, (k) => svc.getSetting(k), (k, v) => svc.setSettingRaw(k, v), nu);
  await onthoud(svc.db!, los, refs, { heel: los.size === rijen.length, stand, nu, gebruikt: (rel) => isReferenced(svc, rel), tussendoor });
  const { vast } = vastgehouden(svc.db!);
  for (const r of rijen) { const hier = los.get(r.store); if (hier) r.over = await telOver(svc.db!, hier, stand, nu, vast, tussendoor); }
}

/** Wat hier nu weg mag. Alles wordt nog één keer nagekeken: een bestand dat intussen weer gebruikt wordt of bewust bewaard blijft, gaat er niet uit. */
async function kies(svc: ClusterService, s: ObjectStore, dagen: number): Promise<Map<string, number>> {
  const t = teller((k) => svc.getSetting(k)), uit = new Map<string, number>(); if (!t) return uit;
  const er = new Set((await s.list("blobs/")).map((o) => o.key.slice(6))), { vast } = vastgehouden(svc.db!); let n = 0;
  for (const r of oudGenoeg(svc.db!, dagen, t.stand)) {
    if (++n % 500 === 0) await adem();
    if (er.has(r.rel) && !isReferenced(svc, r.rel) && !vast(r.van, r.weg)) uit.set(r.rel, r.size);
    if (uit.size >= PER_KEER) break;
  }
  return uit;
}

/** Na de dagelijkse controle, net als het uitdunnen: alleen als alles op elke opslagplaats goed was, en één opslagplaats per dag. */
export async function wisRonde(svc: ClusterService, rijen: DoelRij[], nu = Date.now()) {
  const dagen = wegDagen(); if (!kan()) return;
  await lijstVoorMachines(svc, dagen, rijen, nu);
  if (!dagen || !rijen.length || !rijen.every((r) => r.stand === "goed")) return;
  const klaar = (r: DoelRij) => r.over?.klaar[dagen]?.[1] ?? 0;
  for (const r of rijen.filter(klaar).sort((a, b) => klaar(b) - klaar(a))) {
    const s = svc.stores.find((x) => x.name === r.store); if (!s || s.config.eigen) continue;
    const losse = () => vastgehouden(svc.db!).op.join(), toen = losse(), weg = await kies(svc, s, dagen); if (!weg.size) continue;
    let mocht = true;
    for (const [map, keys] of perMap(weg.keys())) {
      if (!svc.raft.isLeader() || losse() !== toen) return; // hield iemand intussen een back-up vast, dan morgen verder met wat dan nog weg mag
      if (!s.wisVersies) for (const key of keys) await s.delete(key);
      else if (!(await s.wisVersies(map, keys))) { mocht = false; break; }
    }
    zetDicht(svc, r.kenmerk, !mocht);
    // Kwam er tijdens het wissen net weer iets bij dat dit bestand gebruikt, dan gaat het er meteen opnieuw heen.
    let n = 0; for (const rel of weg.keys()) { if (++n % 500 === 0) await adem(); if (isReferenced(svc, rel)) opnieuwBrengen(svc, rel); }
    if (!mocht) { await lijstVoorEigenaar(svc, s, dagen, [...weg.keys()], nu); continue; }
    return svc.event("backup.weggegooid", `Weggegooide bestanden voorgoed gewist bij ${s.name}: ${weg.size}, samen ${gb([...weg.values()].reduce((a, b) => a + b, 0))}`, "info");
  }
}

/** Hier mag alleen de eigenaar wissen. Eén lijst per maand: zo'n opslag bewaart ook elke versie van de lijst. */
async function lijstVoorEigenaar(svc: ClusterService, s: ObjectStore, dagen: number, weg: string[], nu: number) {
  const key = `${LIJSTEN}${new Date(nu).toISOString().slice(0, 7)}.enc`;
  if (svc.keys.manifest && !(await s.head(key))) await s.put(key, sealJson(svc.keys.manifest, { at: nu, dagen, weg } satisfies Weglijst, LIJSTEN));
}

/** Een eigen machine laat niemand iets wissen en ruimt zelf op. Er staat niets in de lijst wat hij niet al ziet: hij bewaart die bestanden zelf. Zonder keuze is hij leeg. */
async function lijstVoorMachines(svc: ClusterService, dagen: number, rijen: DoelRij[], nu: number) {
  for (const s of svc.stores) {
    if (!s.config.eigen) continue;
    const goed = dagen && rijen.every((r) => r.stand === "goed"), weg = goed ? [...(await kies(svc, s, dagen)).keys()] : [];
    if (!weg.length && !(await s.head(MACHINELIJST).catch(() => false))) continue;
    await s.put(MACHINELIJST, Buffer.from(JSON.stringify({ at: nu, dagen, weg } satisfies Weglijst))).catch((e: Error) => console.error("lijst voor de eigen machine:", e.message));
  }
}

/** Voor het scherm Back-ups: de keuze, en per opslagplaats wat er nog staat van wat weg is. Uit de laatste dagelijkse controle. */
export interface Weggegooid { dagen: number; plekken: ({ naam: string; land: string | null; dicht: boolean; eigen: boolean } & NonNullable<DoelRij["over"]>)[] }
export function weggegooid(svc: ClusterService, plek: (naam: string) => { naam: string; land: string | null; weg?: boolean }): Weggegooid {
  const data = svc.db!.prepare("SELECT data FROM cluster_events WHERE kind = ? ORDER BY id DESC LIMIT 1").pluck().get(SOORT.compleet) as string | null | undefined;
  let rijen: DoelRij[] = []; try { rijen = JSON.parse(data ?? "[]"); } catch { /* dan nog niets te laten zien */ }
  const dicht = dichtePlekken(svc), eigen = new Set(svc.stores.filter((s) => s.config.eigen).map((s) => s.name));
  return { dagen: wegDagen(), plekken: rijen.flatMap((r) => { const p = plek(r.store); return r.over && !p.weg ? [{ naam: p.naam, land: p.land, dicht: dicht.includes(r.kenmerk), eigen: eigen.has(r.store), ...r.over }] : []; }) };
}
