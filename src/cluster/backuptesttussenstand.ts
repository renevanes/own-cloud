/**
 * Wat de back-uptest van één opslag al heeft nagekeken. Bij een grote cloud zijn dat tienduizenden bestanden, en elke nieuwe versie start je
 * server opnieuw. Zonder dit begon de test dan steeds van voren af aan, en op een drukke dag kwam hij nooit klaar.
 *
 * Een gewoon bestand op deze server, per opdracht en per opslag, met een regel per nagekeken bestand. Na een herstart telt wat erin staat mee;
 * de database wordt wel opnieuw teruggehaald, en wat er intussen bij kwam wordt gewoon nagekeken. Neemt een andere server het over, dan
 * begint die zelf: hij heeft dit bestand niet.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { StoreConfig } from "./stores.js";

/** Ouder dan een etmaal telt niet meer mee: in die tijd kan er in de opslag iets misgegaan zijn. */
const GELDIG_MS = 24 * 3600_000;
/** Zo vaak naar de schijf. Wat er bij een herstart nog niet stond, wordt opnieuw nagekeken. */
const PER_KEER = 200;

const map = (dataDir: string) => path.join(dataDir, "backuptest");
/** Een andere plek met dezelfde naam is een andere opslag. */
const plek = ({ name, endpoint, bucket, prefix, dir }: StoreConfig) => crypto.createHash("sha256").update(JSON.stringify([name, endpoint, bucket, prefix, dir])).digest("hex").slice(0, 16);
export const tussenstandVan = (dataDir: string, opdracht: string, opslag: StoreConfig) => path.join(map(dataDir), `${opdracht}-${plek(opslag)}.txt`);
/** Weg met wat van een andere opdracht is, of zonder `opdracht` met alles. */
export function ruimTussenstand(dataDir: string, opdracht?: string) {
  let namen: string[] = []; try { namen = fs.readdirSync(map(dataDir)); } catch { /* nog nooit getest */ }
  for (const n of namen) if (!opdracht || !n.startsWith(`${opdracht}-`)) fs.rmSync(path.join(map(dataDir), n), { force: true });
}

export class Tussenstand {
  /** Pad → hoeveel bytes erin zaten. */
  private al = new Map<string, number>();
  private nieuw: string[] = [];
  private readonly begin = Date.now();
  /** Zo lang duurde de test van deze opslag al, vóór de herstart. */
  eerderMs = 0;
  /** Hoeveel bestanden al vóór de herstart waren nagekeken. */
  overgeslagen = 0;

  constructor(private file: string) {
    let tekst = "";
    try { if (Date.now() - Number(/^begonnen (\d+)\n/.exec(tekst = fs.readFileSync(file, "utf8"))?.[1] ?? 0) > GELDIG_MS) tekst = ""; } catch { /* de eerste keer */ }
    let ms = 0;
    // De laatste regel kan half zijn als de server midden in het schrijven stopte; na de laatste regelovergang telt niets mee.
    for (const r of tekst.split("\n").slice(1, -1)) {
      const m = /^(\d+) (.+)$/.exec(r), t = /^(duurt|verder) ?(\d*)$/.exec(r);
      if (m) this.al.set(m[2], Number(m[1])); else if (t?.[1] === "duurt") ms = Number(t[2]); else if (t) { this.eerderMs += ms; ms = 0; }
    }
    this.eerderMs += ms;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (tekst) fs.writeFileSync(file, `${tekst.slice(0, tekst.lastIndexOf("\n") + 1)}verder\n`); else fs.writeFileSync(file, `begonnen ${this.begin}\n`);
  }

  /** Hoeveel bytes erin zaten als dit bestand al goed was, anders `undefined`. */
  had(p: string): number | undefined { const n = this.al.get(p); if (n !== undefined) this.overgeslagen++; return n; }
  goed(p: string, bytes: number) { this.nieuw.push(`${bytes} ${p}\n`); if (this.nieuw.length >= PER_KEER) this.schrijf(); }
  /** Lukt het niet (schijf vol), dan gaat de test gewoon door zonder tussenstand. */
  schrijf() {
    const regels = this.nieuw; this.nieuw = [];
    try { fs.appendFileSync(this.file, `${regels.join("")}duurt ${Date.now() - this.begin}\n`); } catch { /* zie hierboven */ }
  }
}
