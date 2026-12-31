/**
 * Wat er de laatste tijd terugkwam op deze server omdat iemand het opende, per dag geteld. Zo zie je op het scherm of er te veel van een server af gaat.
 * Alleen aantallen en grootte, geen namen. Raakt dit kwijt, dan begint het tellen opnieuw; verder hangt er niets van af.
 */
import fs from "node:fs";
import path from "node:path";

const DAG = 864e5;
export const TERUG_DAGEN = 30;
export class Teruggehaald {
  /** Deze bestanden vroeg iemand net op (blobs.ts); de rest haalt de cloud zelf. */
  readonly gevraagd = new Set<string>();
  private file: string;
  private dagen: Record<string, [aantal: number, bytes: number]> = {};
  constructor(dataDir: string) {
    this.file = path.join(dataDir, "teruggehaald.json");
    try { this.dagen = JSON.parse(fs.readFileSync(this.file, "utf8")) as typeof this.dagen; } catch { /* nog niets geteld */ }
  }
  private over(nu: number) { const vanaf = Math.floor(nu / DAG) - TERUG_DAGEN; return Object.fromEntries(Object.entries(this.dagen).filter(([d]) => Number(d) > vanaf)); }
  tel(bytes: number, nu = Date.now()) {
    const d = Math.floor(nu / DAG), [n, b] = this.dagen[d] ?? [0, 0];
    this.dagen = { ...this.over(nu), [d]: [n + 1, b + bytes] };
    try { fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.dagen)); fs.renameSync(`${this.file}.tmp`, this.file); } catch { /* een volle schijf mag het openen niet tegenhouden */ }
  }
  som(nu = Date.now()) { return Object.values(this.over(nu)).reduce((a, [n, b]) => ({ aantal: a.aantal + n, bytes: a.bytes + b }), { aantal: 0, bytes: 0 }); }
}
