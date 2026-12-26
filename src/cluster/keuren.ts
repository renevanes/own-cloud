/**
 * Een hele database lezen terwijl de cloud draait: nakijken na het terughalen (de back-uptest), of opzoeken wat de laatste wijziging was. Bij een
 * grote database duurt dat tientallen seconden. Daarom in een eigen draad: de cloud antwoordt intussen gewoon.
 */
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import type { Entry } from "./changelog.js";

const WERK = `
const { workerData: w, parentPort } = require("node:worker_threads"), db = new (require(w.sqlite))(w.file, { fileMustExist: true });
try {
  parentPort.postMessage(w.keur ? { heel: db.pragma("integrity_check", { simple: true }), los: db.pragma("foreign_key_check").length }
    : db.prepare("SELECT seq, term, ts, tbl, op, data FROM _changelog ORDER BY seq DESC LIMIT 1").get() ?? null);
} finally { db.close(); }`;

function draad<T>(file: string, keur: boolean): Promise<T> {
  return new Promise((goed, fout) => {
    const w = new Worker(WERK, { eval: true, workerData: { file, keur, sqlite: createRequire(import.meta.url).resolve("better-sqlite3") }, execArgv: [] });
    w.once("message", goed);
    w.once("error", fout);
    w.once("exit", () => fout(new Error("Integriteitscontrole mislukt: gestopt zonder uitslag"))); // na een bericht telt dit niet meer
  });
}

export async function keurDatabase(file: string): Promise<void> {
  const { heel, los } = await draad<{ heel: string; los: number }>(file, true);
  if (heel !== "ok") throw new Error(`Integriteitscontrole mislukt: ${heel}`);
  if (los) throw new Error("Verwijzingen in de database zijn beschadigd");
}
/** Ook wat nog in de -wal staat; die wordt daarbij verwerkt. */
export const laatsteWijziging = (file: string) => draad<Entry | null>(file, false);
