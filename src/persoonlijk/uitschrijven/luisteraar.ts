/**
 * Eén opname naar tekst met whisper.cpp (motor/bouw-whisper.sh) als kindproces: geen poort en geen netwerk. Het geluid staat in een
 * tijdelijk bestand, de tekst komt terug als JSON-bestand ernaast.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { motorDir } from "../../assistent/modellen.js";
import { mis } from "../bak.js";

/** Eén zin: het begin in milliseconden en de tekst. */
export type Zin = [number, string];
const PROGRAMMA: Record<string, string> = { x64: "linux-x64/whisper", arm64: "linux-arm64/whisper" };
const programma = () => process.env.EIGEN_SPRAAK_MOTOR ?? path.join(motorDir, PROGRAMMA[process.arch] ?? "ontbreekt");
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

let proces: ChildProcess | null = null;
export function stopLuisteren() { proces?.kill("SIGKILL"); }

export async function schrijfUit(o: { wav: string; model: string; taal: string; duur: number; voortgang: (deel: number) => void }): Promise<Zin[]> {
  const basis = o.wav.replace(/\.wav$/, "");
  // Eén kern vrijhouden voor de rest van je cloud, als er meer dan één is.
  const kernen = Math.max(1, Math.min(8, os.availableParallelism() - 1));
  const p = spawn(programma(), ["-m", o.model, "-f", o.wav, "-l", o.taal, "-t", String(kernen), "-pp", "-oj", "-of", basis], { stdio: ["ignore", "ignore", "pipe"], env: { PATH: process.env.PATH, HOME: "/tmp" } });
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
