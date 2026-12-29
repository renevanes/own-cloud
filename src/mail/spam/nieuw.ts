/**
 * Een nieuw bericht beoordelen, vlak voordat het een map krijgt. Gaat hier iets mis, dan komt de mail gewoon in de inbox: een filter mag nooit
 * de reden zijn dat er iets kwijt is.
 */
import type { ParsedMail } from "mailparser";
import { db } from "../../db.js";
import { ernaast } from "../../leesdraad.js";
import { leden } from "../../postvakken/team.js";
import { isContact } from "../gedrag.js";
import { adressenUit, leesBericht } from "../lezen.js";
import { linksUit, type Bericht } from "./kenmerken.js";
import { beoordeel, type Oordeel } from "./oordeel.js";
import { gemeld, keuze, modelVan } from "./stand.js";
import { bijlageSignalen } from "../../virus/signaal.js";

export interface Herkomst {
  /** Is dit bericht bewezen van dit adres? null = niet nagekeken. */
  echt: (adres: string) => boolean | null;
  /** Uit een ander postvak, waar de mail al langs een filter ging. */
  opgehaald?: boolean;
}

export function uitMail(m: ParsedMail): Bericht {
  const van = adressenUit(m.from)[0];
  return { adres: van?.address ?? "", naam: van?.name ?? "", onderwerp: m.subject ?? "", tekst: m.text ?? "", html: typeof m.html === "string" ? m.html : "", bijlagen: m.attachments.map((a) => a.filename ?? "bijlage") };
}

/** Iemand die je kent: een contact, of iemand aan wie je zelf schreef. */
export async function bekend(postvak: number, adres: string): Promise<boolean> {
  if (!adres) return false;
  if ([postvak, ...leden(postvak)].some((wie) => isContact(wie, adres))) return true;
  const zoek = JSON.stringify(adres);
  return !!await ernaast("SELECT 1 FROM (SELECT to_addrs, cc_addrs FROM messages WHERE user_id=? AND folder='sent' ORDER BY date DESC LIMIT 3000) WHERE instr(to_addrs, ?) OR instr(cc_addrs, ?) LIMIT 1").get(postvak, zoek, zoek);
}
/** Een antwoord op iets wat jij stuurde. Het nummer van dat bericht kent alleen wie het kreeg. */
function antwoord(postvak: number, m: ParsedMail): boolean {
  const ids = [m.inReplyTo, ...(Array.isArray(m.references) ? m.references : [m.references])].filter((x): x is string => !!x).slice(-20);
  return ids.some((id) => db.prepare("SELECT 1 FROM messages WHERE user_id=? AND message_id=? AND folder='sent'").get(postvak, id));
}

/** Alleen een antwoord als het bericht naar Spam moet. */
export async function naarSpam(raw: Buffer, postvak: number, h: Herkomst): Promise<Oordeel | null> {
  const k = keuze(postvak); if (!k.aan || (h.opgehaald && k.opgehaald === "nee")) return null;
  try {
    const m = await leesBericht(raw, true), b = uitMail(m), echt = h.echt(b.adres), { model } = modelVan(postvak);
    const nep = gemeld([...new Set(linksUit(b).map((l) => l.host))], b.adres, model);
    const o = beoordeel(b, {
      echt, antwoordNaar: adressenUit(m.replyTo)[0]?.address ?? null, heeftNummer: !!m.messageId, heeftDatum: m.headerLines.some((r) => r.key === "date"), heeftOntvanger: !!m.to || !!m.cc,
      lijst: m.headerLines.some((r) => r.key === "list-unsubscribe" || r.key === "list-id"),
    }, model, h.opgehaald && k.opgehaald === "duidelijk" ? "voorzichtig" : k.streng, [...(nep.size ? [{ punten: 3, zin: "Iemand in je cloud meldde eerder nepmail met deze link" }] : []), ...bijlageSignalen(m.attachments)]);
    if (!o.spam) return null;
    // Pas nu, want bijna alle mail komt hier niet. Wie je kent of vaker leest komt altijd in je inbox, tenzij een ander zijn naam gebruikt.
    if (antwoord(postvak, m) || (echt !== false && (model.vertrouwd(`van:${b.adres}`) || await bekend(postvak, b.adres)))) return null;
    return o;
  } catch (e) { console.error("spamfilter:", (e as Error).message); return null; }
}
/** Bij het bericht zetten waarom het in Spam staat. */
export const bewaarOordeel = (id: number, postvak: number, o: Oordeel, now = Date.now()) => db.prepare("INSERT OR REPLACE INTO spam_oordeel VALUES (?,?,?,?,?)").run(id, postvak, o.punten, JSON.stringify(o.redenen.slice(0, 8)), now);
