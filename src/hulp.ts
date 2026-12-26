/** Hulpprogramma's (ffmpeg, tesseract, de assistent): met lage voorrang, en als eerste weg als het geheugen opraakt. Los van druk.ts, want bijna alles gebruikt dit. */
import { execFile, type ChildProcess, type ExecFileOptions } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { promisify } from "node:util";

/** Wat er nu draait, met een naam voor het logboek. druk.ts stopt het zwaarste als het geheugen opraakt. */
export const hulpjes = new Map<ChildProcess, string>();
/** Een hulpprogramma aanmelden: de rest van je cloud gaat voor, en raakt het geheugen op, dan stopt dit programma en niet je mail. */
export function hulp<P extends ChildProcess>(p: P, naam: string, nice = 15): P {
  if (!p.pid) return p;
  try { os.setPriority(p.pid, nice); } catch { /* al klaar, of het mag hier niet */ }
  try { fs.writeFileSync(`/proc/${p.pid}/oom_score_adj`, "1000"); } catch { /* geen Linux */ }
  hulpjes.set(p, naam); p.once("exit", () => hulpjes.delete(p));
  return p;
}
/** Een programma uitvoeren als hulpprogramma. */
export const hulpProgramma = (naam: string) => (programma: string, opties: string[], o: ExecFileOptions = {}): Promise<{ stdout: string; stderr: string }> => {
  const bezig = promisify(execFile)(programma, opties, { ...o, encoding: "utf8" });
  hulp(bezig.child, naam);
  return bezig;
};
/** Geheugen van een programma, in bytes. */
export const inGebruik = (pid: number) => { try { return Number(fs.readFileSync(`/proc/${pid}/statm`, "utf8").split(" ")[1]) * 4096; } catch { return 0; } };
