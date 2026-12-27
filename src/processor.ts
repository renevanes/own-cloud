/**
 * Wat voor machine dit is. Het image is er voor gewone servers (Intel, AMD) en voor ARM, zoals een Raspberry Pi. Alles werkt op beide,
 * behalve de AI-programma's (motor/ en spraak/): die gebruiken rekenopdrachten die een Raspberry Pi 3 of 4 en een oude Intel niet
 * kennen. Daar zou zo'n programma meteen omvallen, dus kijken we vooraf.
 */
import fs from "node:fs";

/** Wat motor/bouw.sh en spraak/bouw.sh van de processor vragen, met de namen uit /proc/cpuinfo. */
const NODIG: Record<string, string[]> = { arm64: ["asimddp", "asimdhp"], x64: ["avx", "avx2", "fma", "f16c"] };

const cpuinfo = () => { try { return fs.readFileSync("/proc/cpuinfo", "utf8"); } catch { return ""; } };

export function kanAi(soort: string = process.arch, info = cpuinfo()): boolean {
  const nodig = NODIG[soort], heeft = /^(?:Features|flags)\s*:\s*(.+)$/m.exec(info)?.[1].split(/\s+/);
  if (!nodig) return false;
  return !heeft || nodig.every((n) => heeft.includes(n)); // onbekend: gewoon proberen
}

/** "Raspberry Pi 5", als de machine zegt wat hij is. */
export function apparaat(info = cpuinfo()): string | undefined {
  const m = /^Model\s*:\s*(Raspberry Pi [\w +]+?)(?: Model [A-Z]\+?| Rev [\d.]+| Plus)*$/m.exec(info);
  return m?.[1].slice(0, 40);
}
