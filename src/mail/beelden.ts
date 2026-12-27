/**
 * Plaatjes in de tekst van een bericht. Een mailprogramma stuurt die mee als bijlage, met een naam (cid) waar de opmaak naar verwijst. Zo'n
 * plaatje laten we zien waar het hoort. Een klein plaatje, zoals een logo in een ondertekening, telt ook niet als bijlage: anders heeft elke
 * mail met een logo eronder een paperclip. Een groter plaatje, zoals een schermafdruk, staat er ook gewoon bij, zodat je het kunt bewaren en doorsturen.
 */
import type { ParsedMail } from "mailparser";
import { FEATURES } from "../cluster/updates.js";
import { runtime } from "../cluster/runtime.js";
import { leesLokaal } from "../blobs.js";
import { db } from "../db.js";

const FEATURE = "beeld-in-mail-v1";
FEATURES.push(FEATURE);
/** Wat een browser zonder gevaar toont. Een svg kan meer zijn dan een plaatje, dus die blijft een bijlage. */
const SOORTEN = ["image/png", "image/jpeg", "image/gif", "image/webp"], KLEIN = 50_000, MAX_EEN = 1_000_000, MAX_SAMEN = 3_000_000;
type Bijlage = ParsedMail["attachments"][number];
const inTekst = (att: Bijlage, html: ParsedMail["html"]) => !!att.cid && att.cid.length <= 200 && !!html && SOORTEN.includes(att.contentType) && att.size <= MAX_EEN && html.includes(`cid:${att.cid}`);
/** Heeft dit bericht echte bijlagen, dus meer dan een logo? */
export const heeftBijlage = (m: ParsedMail) => m.attachments.some((a) => a.size > KLEIN || !inTekst(a, m.html));

/** Bij het bewaren: dit is een plaatje uit de tekst. */
export function onthoudBeeld(bijlage: number, att: Bijlage, html: ParsedMail["html"]) {
  if (inTekst(att, html) && !runtime.featureMissing(FEATURE)) db.prepare("INSERT OR IGNORE INTO bijlage_beeld (attachment_id, cid) VALUES (?,?)").run(bijlage, att.cid);
}
/** Voor in een vraag over `attachments a`: alleen echte bijlagen. */
export const GEEN_BEELD = `(a.size > ${KLEIN} OR NOT EXISTS (SELECT 1 FROM bijlage_beeld b WHERE b.attachment_id = a.id))`;

/** De opmaak met de plaatjes erin, en welke bijlagen daardoor niet in de rij hoeven. Wat er niet in past of er (nog) niet is, blijft daar staan. */
export async function metBeelden(bericht: number, html: string | null): Promise<{ html: string | null; erin: Set<number> }> {
  const erin = new Set<number>(); if (!html) return { html, erin };
  let samen = 0;
  for (const b of db.prepare("SELECT a.id, a.mime, a.path, b.cid FROM attachments a JOIN bijlage_beeld b ON b.attachment_id = a.id WHERE a.message_id = ? ORDER BY length(b.cid) DESC, a.id LIMIT 50").all(bericht) as { id: number; mime: string; path: string; cid: string }[]) {
    const data = SOORTEN.includes(b.mime) ? await leesLokaal(b.path, { stil: true }).catch(() => null) : null;
    if (!data) continue;
    // Het telt voor elke keer dat het in de opmaak staat: anders maakt een klein bericht dat er duizend keer naar verwijst een reus. Het langste
    // eerst, want "cid:foto1" staat ook in "cid:foto10".
    const delen: string[] = html.split(`cid:${b.cid}`), erbij = data.length * (delen.length - 1); if (!erbij || samen + erbij > MAX_SAMEN) continue;
    samen += erbij; html = delen.join(`data:${b.mime};base64,${data.toString("base64")}`); if (data.length <= KLEIN) erin.add(b.id);
  }
  return { html, erin };
}
