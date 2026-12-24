/** Praat met het proces waarin het zoekmodel draait (kind.ts): start het als het nodig is en stopt het na een paar minuten rust. */
import { fork, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { geheugen } from "../../assistent/modellen.js";
import { bestanden, NODIG } from "./model.js";

export interface Kijker { foto(bestand: string): Promise<Float32Array>; zin(zin: string): Promise<Float32Array> }
/** Er is nu geen plek voor het model; straks weer proberen. */
export class GeenRuimte extends Error {}

const RUST = 3 * 60_000, TE_LANG = 60_000;
type Antwoord = { nr: number; v?: string; fout?: string };
let proces: ChildProcess | null = null, geladen: "beeld" | "tekst" | null = null, rust: NodeJS.Timeout | undefined, nr = 0;
const wachtend = new Map<number, { klaar: (v: Float32Array) => void; mis: (e: Error) => void }>();

export function stopProces() { clearTimeout(rust); const p = proces; proces = null; geladen = null; p?.kill("SIGKILL"); }

function start(): ChildProcess {
  if (proces) return proces;
  const p = fork(fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "./kind.ts" : "./kind.js", import.meta.url)), [JSON.stringify(bestanden())],
    { stdio: ["ignore", "ignore", "ignore", "ipc"], env: { PATH: process.env.PATH, HOME: "/tmp", MALLOC_ARENA_MAX: "2" } });
  const weg = () => { if (proces === p) { proces = null; geladen = null; } for (const [n, w] of wachtend) { wachtend.delete(n); w.mis(new GeenRuimte("Het zoekmodel stopte onverwacht")); } };
  p.on("exit", weg); p.on("error", weg);
  p.on("message", (m: Antwoord) => {
    const w = wachtend.get(m.nr); if (!w) return;
    wachtend.delete(m.nr);
    if (!m.v) return w.mis(new Error(m.fout ?? "Onbekende fout"));
    const b = Buffer.from(m.v, "base64"); w.klaar(new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer));
  });
  // De rest van je cloud gaat voor, ook als het geheugen opraakt.
  if (p.pid) {
    try { os.setPriority(p.pid, 10); } catch { /* mag niet: dan zonder */ }
    try { fs.writeFileSync(`/proc/${p.pid}/oom_score_adj`, "1000"); } catch { /* geen Linux */ }
  }
  p.unref(); p.channel?.unref();
  return (proces = p);
}

function vraag(wat: "beeld" | "tekst", bericht: { foto?: string; zin?: string }): Promise<Float32Array> {
  if (geladen !== wat && geheugen().vrij < NODIG[wat]) return Promise.reject(new GeenRuimte("Te weinig vrij geheugen"));
  const p = start(); geladen = wat;
  clearTimeout(rust); rust = setTimeout(stopProces, RUST); rust.unref();
  return new Promise<Float32Array>((klaar, mis) => {
    const n = ++nr, t = setTimeout(() => { wachtend.delete(n); stopProces(); mis(new GeenRuimte("Het zoekmodel antwoordde niet")); }, TE_LANG);
    wachtend.set(n, { klaar: (v) => { clearTimeout(t); klaar(v); }, mis: (e) => { clearTimeout(t); mis(e); } });
    p.send({ nr: n, ...bericht }, (e) => { if (e) { wachtend.delete(n); clearTimeout(t); mis(new GeenRuimte(e.message)); } });
  });
}
export const model: Kijker = { foto: (foto) => vraag("beeld", { foto }), zin: (zin) => vraag("tekst", { zin }) };
