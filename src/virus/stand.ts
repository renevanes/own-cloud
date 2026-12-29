/** Wat de andere bestanden hier delen: wat de eigenaar koos, wat er gevonden is, en het slot op een besmet bestand. */
import path from "node:path";
import { blobSlot } from "../blobs.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { db, getSetting, setSetting } from "../db.js";
import { erger, OP_SLOT, type Soort } from "./licht.js";

const FEATURE = "virusscanner-v1";
FEATURES.push(FEATURE);
export const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra ze allemaal de nieuwste versie draaien." : null);
export const eis = () => { const d = dicht(); if (d) throw Object.assign(new Error(d), { statusCode: 409 }); };

/** vanzelf: ClamAV als de server er groot genoeg voor is, anders licht. licht: alleen de lichte controle. uit: niets. */
export interface Keuze { hoe: "vanzelf" | "licht" | "uit" }
export const keuze = (): Keuze => { try { return { hoe: "vanzelf", ...JSON.parse(getSetting("virusscanner") || "{}") }; } catch { return { hoe: "vanzelf" }; } };
export const zetKeuze = (k: Partial<Keuze>) => setSetting("virusscanner", JSON.stringify({ ...keuze(), ...k }));

/** Bijlagen en bestanden heten naar hun inhoud (mail/attachments/ab/<sha256>), dus één oordeel geldt voor elke kopie. */
export const shaVan = (p: string) => /^[0-9a-f]{64}/.exec(path.posix.basename(p))?.[0] ?? null;

export interface Vondst { sha: string; soort: Soort; naam: string | null; at: number; vrij: number | null; vrij_door: number | null }
export const vondst = (p: string | null): Vondst | null => { const sha = p && shaVan(p); return sha ? (db.prepare("SELECT * FROM virus_vondst WHERE sha=?").get(sha) as Vondst | undefined) ?? null : null; };
/** Dezelfde twee soorten als OP_SLOT, voor in een vraag aan de database. */
export const OP_SLOT_SQL = "soort IN ('virus','nep')";
export const opSlot = (v: Vondst | null) => !!v && !v.vrij && OP_SLOT.has(v.soort);

const ZIN: Record<Soort, string> = {
  virus: "In dit bestand zit een virus. Het staat op slot.",
  nep: "Dit bestand doet zich voor als een document, maar is een programma. Het staat op slot.",
  programma: "Dit is een programma. Open het alleen als je het zelf verwachtte.",
  macro: "In dit document zitten macro's: kleine programma's die meedoen als je het opent. Zet ze alleen aan als je de afzender kent.",
  wachtwoord: "Hier zit een wachtwoord op, dus je cloud kan er niet in kijken. Open het alleen als je het verwachtte.",
  zip: "In dit zipbestand zit een programma. Open het alleen als je het zelf verwachtte.",
  webpagina: "Dit is een webpagina. Vraagt die om een wachtwoord, vul het dan niet in.",
};
/** Zoals een scherm het laat zien: bij een bijlage en in Bestanden. */
export const toon = (p: string | null) => { const v = vondst(p); return v && !v.vrij ? { slot: opSlot(v), zin: ZIN[v.soort] } : null; };
/** Een heel bericht (het .eml-bestand, of wat een mailprogramma ophaalt) heeft de bijlage erin zitten, dus dat gaat mee op slot. */
export const mailOpSlot = (bericht: number): string | null => { const s = db.prepare(`SELECT v.soort FROM attachments a JOIN virus_vondst v ON v.sha = substr(a.path, -64) WHERE a.message_id=? AND v.vrij IS NULL AND v.${OP_SLOT_SQL} LIMIT 1`).pluck().get(bericht) as Soort | undefined; return s ? ZIN[s] : null; };
export const virusBij = (p: string | null) => { const v = toon(p); return v ? { virus: v } : {}; };
blobSlot.waarom = (p) => { const v = vondst(p); return opSlot(v) ? ZIN[v!.soort] : null; };

/** Onthouden wat er gevonden is. Geeft true als dit nieuw is of erger dan wat we al wisten. Wat iemand zelf van het slot haalde, blijft vrij. */
export function noteerVondst(sha: string, soort: Soort, naam: string | null = null, now = Date.now()): boolean {
  const er = db.prepare("SELECT * FROM virus_vondst WHERE sha=?").get(sha) as Vondst | undefined;
  if (er && (er.soort === soort || !erger(soort, er.soort))) return false;
  // Een programma dat iemand vrijgaf en waar ClamAV later toch een virus in vindt, gaat weer op slot.
  db.prepare("INSERT OR REPLACE INTO virus_vondst (sha, soort, naam, at) VALUES (?,?,?,?)").run(sha, soort, naam, now);
  return true;
}
/** In de rij voor ClamAV. */
export const inRij = (p: string, now = Date.now()) => { db.prepare("INSERT OR IGNORE INTO virus_wacht (path, at) VALUES (?,?)").run(p, now); };
