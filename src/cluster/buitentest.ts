/**
 * Een back-uptest die buiten je cloud liep: 'hersteltest' en 'hersteltest-upcloud' halen je cloud vanuit GitHub terug op een tijdelijke server
 * (console/hersteltest.ts). Zo'n test vraagt je cloud met opzet niets, en meldt daarom na afloop zelf wat eruit kwam (onderhoud/index.ts).
 *
 * De uitslag is er alleen om te laten zien. Het ritme, Gezondheid en het loskoppelen van een back-up kijken alleen naar de eigen tests van je
 * cloud: wat van buiten komt, kan dus nooit een echte test overslaan of een opslag laten verdwijnen.
 */
import { integer, object } from "../apiContract.js";
import type { ClusterService } from "./service.js";
import type { Inhoud } from "./testuitslag.js";

export const BUITEN = "drill-buiten";
export const STAPPEN = ["database", "bestanden", "starten", "klaar", "achter"] as const;
/** `stap`: tot waar hij kwam; achter = alles kwam terug, maar de laatste wijzigingen ontbraken. `run`: het nummer op GitHub, waar het verslag staat. */
export interface Buitenuitslag {
  run: number; opslag: string; ok: boolean; stap: (typeof STAPPEN)[number]; begin: number; eind: number; tot?: number;
  totaal?: number; mist?: number; stuk?: number; bytes?: number; inhoud?: Inhoud;
}
const getal = integer(0, Number.MAX_SAFE_INTEGER);
/** Alleen getallen en vaste woorden: er kan geen tekst van buiten op je scherm komen. */
export const UITSLAG = object({
  run: integer(1, Number.MAX_SAFE_INTEGER), opslag: { type: "string", pattern: "^[a-z0-9-]{1,60}$" }, ok: { type: "boolean" }, stap: { type: "string", enum: [...STAPPEN] }, begin: getal, eind: getal, tot: getal,
  totaal: getal, mist: getal, stuk: getal, bytes: getal, inhoud: object({ mails: getal, afspraken: getal, fotos: getal, bestanden: getal }, ["mails", "afspraken", "fotos", "bestanden"]),
}, ["run", "opslag", "ok", "stap", "begin", "eind"]);

/** Zet de uitslag in de geschiedenis, op het moment dat de test klaar was. Dezelfde test komt er één keer in. `repo` komt uit het gecontroleerde pasje. Geeft terug waarom het niet kan. */
export function bewaarBuitentest(svc: ClusterService, u: Buitenuitslag, repo: string, nu = Date.now()): string | null {
  const db = svc.db!;
  if (u.eind < u.begin || u.eind > nu + 5 * 60_000) return "de tijden kloppen niet";
  if (u.ok && (u.stap !== "klaar" || u.mist || u.stuk)) return "de uitslag spreekt zichzelf tegen";
  if (db.prepare("SELECT 1 FROM cluster_events WHERE kind = ? AND json_extract(data, '$[0].run') = ?").get(BUITEN, u.run)) return null;
  const mist = u.mist ?? 0, stuk = u.stuk ?? 0;
  const plek = { store: u.opslag, ok: u.ok, stap: u.stap, run: u.run, repo, detail: "", lastTs: u.tot ?? null, durationMs: u.eind - u.begin, ...(u.inhoud ? { inhoud: u.inhoud } : {}),
    ...(u.totaal === undefined ? {} : { blobs: { total: u.totaal, checked: Math.max(0, u.totaal - mist - stuk), missing: mist, damaged: stuk, archief: 0, bytes: u.bytes ?? 0 } }) };
  db.prepare("INSERT INTO cluster_events (ts, level, kind, message, data) VALUES (?, ?, ?, ?, ?)")
    .run(u.eind, u.ok ? "info" : "error", BUITEN, u.ok ? "Back-uptest buiten je cloud geslaagd: alles kwam terug op een tijdelijke server" : "Back-uptest buiten je cloud mislukt", JSON.stringify([plek]));
  return null;
}
