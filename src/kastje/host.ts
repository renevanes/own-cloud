/**
 * De lijn met het deel van een kastje dat buiten de container draait (kastje/host/kastje.py). Dat zet in de map "brug" hoe het ervoor staat, en voert de
 * paar opdrachten uit die een container zelf niet kan: een schijf aankoppelen, opnieuw starten en uitzetten.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { StoreConfig } from "../cluster/stores.js";

export interface KastjeSchijf {
  /** Het kenmerk van de schijf zelf; null als hij nog niet is ingedeeld. */
  id: string | null; naam: string; bytes: number; soort: string;
  /** Is hij te gebruiken zoals hij is? */ kan: boolean;
  /** Koos de eigenaar hem, en zit hij er nu ook echt aan? */ gekozen: boolean; aan: boolean; vrij: number | null;
}
export interface KastjeStand { adressen: string[]; naam: string; vinger: string; code: string; apparaat: string; schijven: KastjeSchijf[] }
export type Opdracht = { doe: "schijf" | "los"; schijf: string } | { doe: "herstart" | "uit" };

/** Draait deze cloud op een kastje? */
export const opKastje = () => process.env.KASTJE === "1";
const brug = () => process.env.KASTJE_BRUG ?? "/brug";
/** Waar een gekozen schijf in de container te vinden is. */
export const schijfMap = (id: string) => path.join(process.env.KASTJE_SCHIJVEN ?? "/schijven", id, "Eigen Cloud");
/** Zo heet de schijf aan je kastje tussen de back-ups. */
const VOOR = "schijf-";
export const opslagVan = (id: string): StoreConfig => ({ name: `${VOOR}${id.toLowerCase().replace(/-/g, "").slice(0, 6)}`, type: "fs", purpose: "backup", dir: schijfMap(id) });
export const vanSchijf = (s: StoreConfig) => s.type === "fs" && s.name.startsWith(VOOR);

let laatst: { mtime: number; stand: KastjeStand } | null = null;
/** Hoe het kastje ervoor staat; null als het nog niets liet horen. */
export function kastjeStand(): KastjeStand | null {
  const f = path.join(brug(), "stand.json");
  try {
    const mtime = fs.statSync(f).mtimeMs;
    if (laatst?.mtime !== mtime) laatst = { mtime, stand: JSON.parse(fs.readFileSync(f, "utf8")) as KastjeStand };
    return laatst.stand;
  } catch { return laatst?.stand ?? null; }
}

/** Wat er in de code staat waarmee een telefoon dit kastje vindt; dezelfde als op het scherm van het kastje (kastje.py, SITE). null: geen kastje. */
export function kastjeLink(): string | null {
  const s = opKastje() ? kastjeStand() : null;
  return s?.adressen[0] ? `https://renevanes.github.io/own-cloud/kastje.html#a=${s.adressen[0]}&v=${s.vinger}` : null;
}

const FOUT: Record<string, string> = {
  weg: "Deze schijf zit niet meer aan je kastje. Kijk of de stekker goed vastzit.",
  aankoppelen: "Deze schijf is niet te openen. Komt hij van een Windows-computer, sluit hem daar dan eerst netjes af en probeer het opnieuw.",
  schrijven: "Op deze schijf kan je kastje niets opslaan. Staat er een schuifje op slot, of is hij vol?",
};
let rij: Promise<unknown> = Promise.resolve();
/** Vraagt het kastje iets te doen en wacht op het antwoord. Eén tegelijk: er is maar één briefje. */
export function vraagKastje(o: Opdracht, maxMs = 45_000): Promise<void> {
  const klaar = rij.then(async () => {
    const id = crypto.randomUUID(), f = path.join(brug(), "opdracht.json");
    fs.writeFileSync(`${f}.tmp`, JSON.stringify({ id, ...o })); fs.renameSync(`${f}.tmp`, f);
    for (const tot = Date.now() + maxMs; Date.now() < tot; await new Promise((r) => setTimeout(r, 250))) {
      let u: { id?: string; ok?: boolean; fout?: string } | null = null;
      try { u = JSON.parse(fs.readFileSync(path.join(brug(), "uitslag.json"), "utf8")); } catch { /* nog geen antwoord */ }
      if (u?.id !== id) continue;
      if (u.ok) return;
      throw Object.assign(new Error(FOUT[u.fout ?? ""] ?? "Dat lukte niet op je kastje. Zet het uit en weer aan, en probeer het opnieuw."), { statusCode: 409 });
    }
    throw Object.assign(new Error("Je kastje antwoordt niet. Zet het uit en weer aan, en probeer het opnieuw."), { statusCode: 504 });
  });
  rij = klaar.catch(() => {});
  return klaar;
}
