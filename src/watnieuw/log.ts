/**
 * Wat er per versie veranderde (changelog.json), voor het scherm Wat is er nieuw. Elke server heeft het log van zijn eigen versie en alles daarvoor
 * bij zich, dus daar is geen GitHub voor nodig. Van een versie die nog moet komen haalt de leider de regels op zodra hij hem vindt; die gaan met de
 * instellingen mee naar de andere servers. Lukt dat niet, dan gaat het bijwerken gewoon door en probeert hij het bij de volgende ronde opnieuw.
 */
import fs from "node:fs";
import path from "node:path";
import type { Database } from "better-sqlite3";
import { grens } from "../grens.js";
import { fetch } from "../verkeer.js";
import { compareVersions } from "../version.js";

export interface Versie {
  version: string;
  /** De dag waarop hij uitkwam, "2026-12-30"; null als die niet bekend is. */
  date: string | null;
  changes: string[];
  /** Per zin het scherm waar die zin over gaat, of null. Ontbreekt bij oude versies zonder plek. */
  plek?: (string | null)[];
}

/** Het scherm zoals de app het opent. Iets anders telt niet als plek. */
const SCHERM = /^#[A-Za-z0-9][A-Za-z0-9/_.-]{0,78}$/;

const PLEK = "versielog_nieuw", MAX_NIEUW = 100, MAX_REGELS = 200, MAX_TEKST = 2000, MAX_ANTWOORD = 5_000_000;
/** Waar de regels van een nieuwe versie staan. Een ander adres is er alleen voor tests en voor wie zelf versies bouwt. */
const bron = (vanOns: boolean) => process.env.EIGEN_VERSIELOG || (vanOns ? "https://raw.githubusercontent.com/renevanes/own-cloud/main/changelog.json" : null);

/** "1.368-dev" telt als 1.368. */
export const kaal = (v: string | null | undefined) => /^\d+(\.\d+)*/.exec(v ?? "")?.[0] ?? null;
export const ouder = (a: string | null | undefined, b: string | null | undefined) => compareVersions(kaal(a), kaal(b)) === -1;
const nieuwsteEerst = (a: Versie, b: Versie) => compareVersions(b.version, a.version) ?? 0;

/** Alleen wat eruitziet zoals het hoort: dit kan van buiten komen. */
export function keur(ruw: unknown): Versie[] {
  if (!Array.isArray(ruw)) throw new Error("dit is geen lijst met versies");
  const uit = new Map<string, Versie>();
  for (const v of ruw) {
    if (typeof v?.version !== "string" || compareVersions(v.version, v.version) === null || v.version.length > 30 || uit.has(v.version)) continue;
    const changes: string[] = [], plek: (string | null)[] = [], ruwPlek = Array.isArray(v.plek) ? v.plek : [];
    for (const [i, c] of (Array.isArray(v.changes) ? v.changes : []).entries()) {
      if (typeof c !== "string" || !c.trim() || changes.length >= MAX_REGELS) continue;
      changes.push(c.slice(0, MAX_TEKST));
      const scherm = ruwPlek[i];
      plek.push(typeof scherm === "string" && SCHERM.test(scherm) ? scherm : null);
    }
    uit.set(v.version, {
      version: v.version, date: typeof v.date === "string" && /^\d{4}-\d\d-\d\d$/.test(v.date) && !Number.isNaN(Date.parse(v.date)) ? v.date : null,
      changes, ...(plek.some(Boolean) ? { plek } : {}),
    });
  }
  return [...uit.values()].sort(nieuwsteEerst);
}

let eigen: Versie[] | null = null;
/** Het log dat bij deze versie hoort. */
export function eigenLog(): Versie[] {
  try { return eigen ??= keur(JSON.parse(fs.readFileSync(process.env.EIGEN_VERSIELOG_BESTAND || path.resolve(import.meta.dirname, "../../changelog.json"), "utf8"))); }
  catch (e) { console.warn(`Het overzicht van versies is niet te lezen: ${(e as Error).message}`); return eigen = []; }
}

function opgehaald(db: Database): Versie[] {
  const tekst = db.prepare("SELECT value FROM settings WHERE key = ?").pluck().get(PLEK) as string | undefined;
  try { return tekst ? keur(JSON.parse(tekst)) : []; } catch { return []; }
}
/** Alles wat we weten, de nieuwste eerst. `tot`: niets nieuwers dan deze versie. */
export function versielog(db: Database, tot: string | null): Versie[] {
  const hier = eigenLog(), bekend = new Set(hier.map((v) => v.version)), erbij = opgehaald(db).filter((v) => !bekend.has(v.version));
  const alles = erbij.length ? [...erbij, ...hier].sort(nieuwsteEerst) : hier;
  return tot ? alles.filter((v) => !ouder(tot, v.version)) : alles;
}

let bezig: Promise<void> | null = null;
/** Haalt op wat er verandert van de oudste versie die hier draait tot en met `versie`. Alleen op de leider, en alleen als we het nog niet weten. */
export function haalNieuw(db: Database, versie: string, draait: string[], vanOns: boolean): Promise<void> {
  const adres = bron(vanOns);
  if (!adres || versielog(db, null).some((v) => v.version === versie)) return Promise.resolve();
  return bezig ??= (async () => {
    const r = await fetch(adres, { signal: grens() });
    if (!r.ok) throw new Error(`antwoord ${r.status}`);
    const tekst = await r.text(); if (tekst.length > MAX_ANTWOORD) throw new Error("het antwoord is te groot");
    const oudste = draait.filter((v) => kaal(v)).reduce<string | null>((a, b) => (!a || ouder(b, a) ? b : a), null);
    const nieuw = keur(JSON.parse(tekst)).filter((v) => !ouder(versie, v.version) && (!oudste || ouder(oudste, v.version))).slice(0, MAX_NIEUW);
    if (!nieuw.some((v) => v.version === versie)) throw new Error(`versie ${versie} staat er nog niet in`);
    db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(PLEK, JSON.stringify(nieuw));
  })().catch((e) => console.warn(`Wat er nieuw is in versie ${versie} kon niet worden opgehaald: ${(e as Error).message}`)).finally(() => { bezig = null; });
}
