/** Wat een bijlage zegt over de mail waar hij in zit, voor het spamfilter. */
import crypto from "node:crypto";
import type { Attachment } from "mailparser";
import { db } from "../db.js";
import { erger, licht, stukkenVan, type Soort } from "./licht.js";
import { dicht, keuze } from "./stand.js";

const PUNTEN: Partial<Record<Soort, { punten: number; zin: string }>> = {
  virus: { punten: 10, zin: "In een bijlage zit een virus" }, nep: { punten: 8, zin: "Een bijlage doet zich voor als een document, maar is een programma" },
  programma: { punten: 3, zin: "Er zit een programma bij" }, zip: { punten: 2.5, zin: "Er zit een programma in een zipbestand" },
  webpagina: { punten: 1.5, zin: "Er zit een webpagina bij" }, macro: { punten: 1, zin: "Er zit een document met macro's bij" }, wachtwoord: { punten: 1, zin: "Er zit een bestand met een wachtwoord bij" },
};
/** Alleen de ergste bijlage telt. Wat ClamAV eerder in een ander exemplaar vond, weten we meteen. */
export function bijlageSignalen(bijlagen: Attachment[]) {
  if (!bijlagen.length || keuze().hoe === "uit" || dicht()) return [];
  const eerder = db.prepare("SELECT soort FROM virus_vondst WHERE sha=? AND vrij IS NULL").pluck(); let ergst: Soort | null = null;
  for (const a of bijlagen.slice(0, 50)) {
    const s = (eerder.get(crypto.createHash("sha256").update(a.content).digest("hex")) as Soort | undefined) ?? licht(stukkenVan(a.content), a.filename ?? "");
    if (s && (!ergst || erger(s, ergst))) ergst = s;
  }
  return ergst ? [PUNTEN[ergst]!] : [];
}
