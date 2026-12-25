/**
 * Eén opname naar tekst met whisper.cpp (spraak/bouw.sh) als kindproces: geen poort en geen netwerk. Het geluid staat in een
 * tijdelijk bestand, de tekst komt terug als JSON-bestand ernaast.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mis } from "../bak.js";
import { spraakDir } from "./model.js";

/** Eén zin: het begin in milliseconden en de tekst. */
export type Zin = [number, string];
const PROGRAMMA: Record<string, string> = { x64: "whisper-x64", arm64: "whisper-arm64" };
const programma = () => process.env.EIGEN_SPRAAK_MOTOR ?? path.join(spraakDir, PROGRAMMA[process.arch] ?? "ontbreekt");
export const kanHier = () => fs.existsSync(programma());

/** Wat het model bij stilte verzint: het leerde van ondertitels. */
const VERZONNEN = /^\W*(?:(?:ondertite(?:ls|ling|ld)|subtitles?|untertitel|sous-titr\w+)\b.*(?:amara|community|gemeenschap|door|by|von|par|tv|zdf|ard).*|tv gelderland \d{4}|(?:\[|\().{0,40}(?:\]|\))|(?:bedankt voor het kijken|thanks for watching)\W*)\W*$/i;
export function opschonen(ruw: Zin[]): Zin[] {
  const uit: Zin[] = [];
  for (const [van, t] of ruw) {
    const tekst = t.replace(/\s+/g, " ").trim();
    // Drie keer achter elkaar hetzelfde is het model dat vastloopt, niet iemand die zichzelf herhaalt.
    if (!tekst || VERZONNEN.test(tekst) || (uit.length > 1 && uit.at(-1)![1] === tekst && uit.at(-2)![1] === tekst)) continue;
    uit.push([van, tekst]);
  }
  return uit;
}

/** De kop van een wav-bestand: 16.000 metingen per seconde, 16 bits, mono. */
export function wavKop(bytes: number) {
  const b = Buffer.alloc(44), hz = 16_000;
  b.write("RIFF", 0); b.writeUInt32LE(36 + bytes, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(hz, 24); b.writeUInt32LE(hz * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(bytes, 40);
  return b;
}

let proces: ChildProcess | null = null;
export function stopLuisteren() { proces?.kill("SIGKILL"); }

export async function schrijfUit(o: { wav: string; model: string; taal: string; duur: number; voortgang: (deel: number) => void }): Promise<Zin[]> {
  const basis = o.wav.replace(/\.wav$/, "");
  // Eén kern vrijhouden voor de rest van je cloud, als er meer dan één is.
  const kernen = Math.max(1, Math.min(8, os.availableParallelism() - 1));
  // -mc 0: niet voortbouwen op de vorige zinnen. Anders blijft één slecht verstaan stuk zich door de rest van het gesprek herhalen.
  const p = spawn(programma(), ["-m", o.model, "-f", o.wav, "-l", o.taal, "-t", String(kernen), "-mc", "0", "-pp", "-oj", "-of", basis], { stdio: ["ignore", "ignore", "pipe"], env: { PATH: process.env.PATH, HOME: "/tmp" } });
  proces = p;
  // De rest van je cloud gaat voor, ook als het geheugen opraakt.
  if (p.pid) {
    try { os.setPriority(p.pid, 15); } catch { /* mag niet: dan zonder */ }
    try { fs.writeFileSync(`/proc/${p.pid}/oom_score_adj`, "1000"); } catch { /* geen Linux */ }
  }
  p.stderr!.setEncoding("utf8").on("data", (s: string) => { const m = [...s.matchAll(/progress\s*=\s*(\d+)%/g)].at(-1); if (m) o.voortgang(Math.min(1, Number(m[1]) / 100)); });
  const klok = setTimeout(() => p.kill("SIGKILL"), 20 * 60_000 + o.duur * 25);
  try {
    const code = await new Promise<number | null>((klaar, fout) => { p.on("error", fout); p.on("close", klaar); });
    if (code !== 0) throw mis("Het uitschrijven stopte halverwege", 500);
    const j = JSON.parse(fs.readFileSync(`${basis}.json`, "utf8")) as { transcription: { offsets: { from: number }; text: string }[] };
    return opschonen(j.transcription.map((s) => [s.offsets.from, s.text]));
  } finally { clearTimeout(klok); if (proces === p) proces = null; fs.rmSync(`${basis}.json`, { force: true }); }
}

/**
 * Hoeveel van zijn venster van 30 seconden het model bekijkt (1500 = alles). Een ingesproken vraag duurt een paar seconden; de rest is
 * stilte die wel rekentijd kost. Met ruimte over, want te krap laat het model woorden verzinnen (gemeten met Uitschrijf-proef).
 * Het kleinste model krijgt altijd alles: dat verstaat met een deel 29% van de woorden verkeerd in plaats van 9%, en is al snel genoeg.
 */
const KLEIN = 100e6;
export const venster = (seconden: number, modelGrootte: number) => (seconden > 20 || modelGrootte < KLEIN ? 0 : Math.max(512, Math.ceil(seconden * 50) + 256));

/**
 * Eén ingesproken vraag naar tekst, voor de assistent. Er komt niets op schijf: het geluid gaat erin via stdin en de tekst komt terug
 * via stdout (met `-otxt`: bij geluid uit stdin zwijgt whisper-cli anders). `pcm` is kaal geluid: 16.000 metingen per seconde, mono, 16 bits.
 */
export async function verstaVraag(o: { pcm: Buffer; model: string; taal: string; signaal?: AbortSignal; kernen?: number; venster?: number }): Promise<string> {
  const seconden = o.pcm.length / 32_000, kernen = o.kernen ?? Math.max(1, Math.min(8, os.availableParallelism() - 1)), ac = o.venster ?? venster(seconden, fs.statSync(o.model).size);
  const p = spawn(programma(), ["-m", o.model, "-f", "-", "-l", o.taal, "-t", String(kernen), "-mc", "0", "-np", "-nt", "-otxt", ...(ac ? ["-ac", String(ac)] : [])], { stdio: ["pipe", "pipe", "ignore"], env: { PATH: process.env.PATH, HOME: "/tmp" }, signal: o.signaal, killSignal: "SIGKILL" });
  if (p.pid) {
    try { os.setPriority(p.pid, 5); } catch { /* mag niet: dan zonder */ }
    try { fs.writeFileSync(`/proc/${p.pid}/oom_score_adj`, "1000"); } catch { /* geen Linux */ }
  }
  let uit = ""; p.stdout!.setEncoding("utf8").on("data", (s: string) => { if (uit.length < 50_000) uit += s; });
  p.stdin!.on("error", () => { /* het programma stopte al: de uitkomst zegt genoeg */ }); p.stdin!.write(wavKop(o.pcm.length)); p.stdin!.end(o.pcm);
  const klok = setTimeout(() => p.kill("SIGKILL"), 120_000 + seconden * 5000);
  try {
    const code = await new Promise<number | null>((klaar, fout) => { p.on("error", fout); p.on("close", klaar); });
    if (code !== 0) throw mis("Het verstaan lukte niet. Probeer het opnieuw.", 500);
    return opschonen(uit.split("\n").map((t, i) => [i, t])).map((z) => z[1]).join(" ");
  } finally { clearTimeout(klok); }
}
