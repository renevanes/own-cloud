/**
 * Een hele database lezen terwijl de cloud draait: nakijken na het terughalen (de back-uptest), of opzoeken wat de laatste wijzigingen waren. Bij een
 * grote database duurt dat tientallen seconden. Daarom in een eigen draad: de cloud antwoordt intussen gewoon.
 */
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import type { Entry } from "./changelog.js";

const WERK = `
const { workerData: w, parentPort } = require("node:worker_threads"), db = new (require(w.sqlite))(w.file, { fileMustExist: true });
try {
  parentPort.postMessage(w.keur ? { heel: db.pragma("integrity_check", { simple: true }), los: db.pragma("foreign_key_check").length }
    : w.vanaf === undefined ? db.prepare("SELECT seq, term, ts, tbl, op, data FROM _changelog ORDER BY seq DESC LIMIT 1").get() ?? null
    : db.prepare("SELECT seq, term, ts, tbl, op, data FROM _changelog WHERE seq >= ? ORDER BY seq LIMIT ?").all(w.vanaf, w.hooguit));
} finally { db.close(); }`;

function draad<T>(file: string, werk: { keur: true } | { vanaf?: number; hooguit?: number }): Promise<T> {
  return new Promise((goed, fout) => {
    const w = new Worker(WERK, { eval: true, workerData: { file, ...werk, sqlite: createRequire(import.meta.url).resolve("better-sqlite3") }, execArgv: [] });
    // Pas klaar als de draad weg is. Had hij het bestand nog open, dan bleef bij het sluiten de -wal staan, en wie het bestand daarna
    // verplaatste, raakte alles kwijt wat na de laatste volledige back-up kwam.
    let uitslag: { is: T } | undefined;
    w.once("message", (is: T) => { uitslag = { is }; });
    w.once("error", fout);
    w.once("exit", () => (uitslag ? goed(uitslag.is) : fout(new Error("Integriteitscontrole mislukt: gestopt zonder uitslag"))));
  });
}

export async function keurDatabase(file: string): Promise<void> {
  const { heel, los } = await draad<{ heel: string; los: number }>(file, { keur: true });
  if (heel !== "ok") throw new Error(`Integriteitscontrole mislukt: ${heel}`);
  if (los) throw new Error("Verwijzingen in de database zijn beschadigd");
}
/** Ook wat nog in de -wal staat; die wordt daarbij verwerkt. */
export const laatsteWijziging = (file: string) => draad<Entry | null>(file, {});
export const wijzigingenVanaf = (file: string, vanaf: number, hooguit: number) => draad<Entry[]>(file, { vanaf, hooguit });
