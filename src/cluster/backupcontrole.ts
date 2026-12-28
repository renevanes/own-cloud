/**
 * Is alles er? De lijst met bestanden in de database naast de lijst die elke opslagplaats zelf geeft, met de grootte erbij, en of de back-up van de
 * database daar bij is. Er wordt niets opgehaald, behalve een bestand waarvan de grootte niet klopt: dat kan ook aan onze eigen lijst liggen.
 *
 * Wat ontbreekt, zet je cloud er meteen opnieuw neer (reconcileBlobs). De volgende controle zegt of dat lukte.
 */
import { ketenStand, listChain } from "./backup.js";
import type { DoelRij } from "./backupdoelen.js";
import { GeenAntwoord, haalEnVergelijk } from "./bestandproef.js";
import { lastSeq } from "./changelog.js";
import { encryptedSize } from "./crypto.js";
import type { ClusterService } from "./service.js";
import { isReferenced } from "./service/bestanden.js";
import { InArchief, kenmerk, type ObjectStore } from "./stores.js";
import { heeftInhoud } from "./testuitslag.js";
import { dun } from "./uitdunnen.js";
import { kennis } from "./verdelen.js";
import { verwijzingen, type Verwijzing } from "./verwijzingen.js";

/** Zoveel keer vragen we bij twijfel nog eens naar één bestand. Is het meer, dan klopt de rest vast ook niet. */
const NAKIJKEN = 500, OPHALEN = 100, TEGELIJK = 10;
/** Zo lang wachten we hooguit tot wat er bij het begin al stond ook in de opslag staat. */
const BIJ_MS = 60_000;
const even = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Ronde { /** Vóór elk stukje werk: geeft ruimte aan ander werk, en gooit een fout als de test moet stoppen. */ tussendoor: () => Promise<void>; ver: (store: string, gedaan: number, van: number) => void }

/** `fn` voor elk van deze, met een paar tegelijk. */
export async function tegelijk<T>(lijst: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, lijst.length) }, async () => { while (i < lijst.length) await fn(lijst[i++]); }));
}

export async function controleer(svc: ClusterService, ronde: Ronde): Promise<DoelRij[]> {
  const db = svc.db!, wil = lastSeq(db), refs = await verwijzingen(db, ronde.tussendoor), klein = kennis(svc).klein, leeg = !heeftInhoud(db), uit: DoelRij[] = [];
  for (const s of [...svc.stores]) {
    const begin = Date.now(), rij: DoelRij = { store: s.name, kenmerk: kenmerk(s.config), ok: false, stand: "stil", durationMs: 0, totaal: refs.size, mist: 0, stuk: 0 };
    try { await bekijk(svc, s, rij, { refs, klein, wil }, ronde); if (leeg && rij.stand === "goed") rij.stand = "leeg"; } catch (e) {
      await ronde.tussendoor(); // moest de test stoppen, dan is dit geen uitslag
      rij.melding = (e as Error).message.slice(0, 300);
    }
    rij.ok = rij.stand === "goed" || rij.stand === "leeg"; rij.durationMs = Date.now() - begin;
    uit.push(rij);
  }
  if (uit.some((r) => r.mist)) svc.timers.reconcile = 0;
  return uit;
}

async function bekijk(svc: ClusterService, s: ObjectStore, rij: DoelRij, { refs, klein, wil }: { refs: Map<string, Verwijzing>; klein: Map<string, number>; wil: number }, { tussendoor, ver }: Ronde) {
  const db = svc.db!, vullen = svc.toCheck.has(s.name);
  await tussendoor(); ver(s.name, 0, refs.size);
  const er = new Map((await s.list("blobs/")).map((o) => [o.key.slice(6), o.size]));
  // Pas na de lijst: wat er toen nog niet stond, staat nu nog in de rij of is er intussen.
  const rijtje = new Set(db.prepare("SELECT rel FROM blob_queue").pluck().all() as string[]);
  const weg: Verwijzing[] = [], raar: Verwijzing[] = []; let n = 0;
  for (const r of refs.values()) {
    if (++n % 2000 === 0) { await tussendoor(); ver(s.name, n, refs.size); }
    const g = er.get(r.p);
    if (g === undefined) { if (rijtje.has(r.p)) rij.onderweg = (rij.onderweg ?? 0) + 1; else weg.push(r); }
    else if (r.size === null ? g < encryptedSize(0) : g !== encryptedSize(r.size) && g !== klein.get(r.p)) raar.push(r);
  }
  await tegelijk(weg.slice(0, NAKIJKEN), TEGELIJK, async (r) => { await tussendoor(); if (isReferenced(svc, r.p) && !(await s.head(`blobs/${r.p}`))) rij.mist++; });
  rij.mist += Math.max(0, weg.length - NAKIJKEN);
  await tegelijk(raar.slice(0, OPHALEN), 4, async (r) => {
    await tussendoor();
    try { if (await haalEnVergelijk(s, svc.keys.blobs!, r) === null && isReferenced(svc, r.p)) rij.mist++; } catch (e) { if (e instanceof GeenAntwoord) throw e; if (!(e instanceof InArchief)) rij.stuk++; }
  });
  // De database zelf: alles wat er bij het begin al was, moet terug te halen zijn.
  for (const t = Date.now(); (svc.storeProgress.get(s.name) ?? 0) < wil && Date.now() - t < BIJ_MS; await even(250)) await tussendoor();
  const gezegd = Math.min(wil, svc.storeProgress.get(s.name) ?? 0), lijst = await listChain(s), keten = ketenStand(lijst);
  if (s.purpose === "backup" && !s.config.eigen && keten.snapshots) rij.dun = dun(lijst); // een eigen machine ruimt zelf op (opslag/main.ts)
  if (keten.recoverable < wil) rij.achter = wil - keten.recoverable;
  ver(s.name, refs.size, refs.size);
  // Een nieuwe of net teruggekomen opslag wordt nog gevuld: dat is geen fout, maar ook nog geen bewijs.
  const druk = (rij.onderweg ?? 0) > Math.max(20, refs.size / 100);
  rij.stand = !vullen && (rij.stuk || rij.mist || !keten.snapshots || keten.recoverable < gezegd) ? "mis" : vullen || druk || rij.achter ? "wacht" : "goed";
}
