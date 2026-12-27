/**
 * Welke mail wacht op jouw antwoord? Met vaste regels, dus zonder taalmodel en altijd hetzelfde: iemand vroeg je iets, het is het laatste
 * bericht van het gesprek, en je schreef nog niet terug. Liever één te weinig dan reclame ertussen. Klopt er toch een niet, dan haal je
 * hem weg met Hoeft niet; dat onthoudt je cloud alleen als nummer van het bericht.
 */
import { db, getSetting, setSetting } from "../db.js";
import { isMine } from "../mail/adressen.js";
import { isContact } from "../mail/gedrag.js";
import { ROBOT } from "../mail/robot.js";
import { inOmgevingSql } from "../omgevingen/index.js";
import { mijnPostvakken } from "../postvakken/toegang.js";
import { fail } from "./motor.js";

/** `bekend`: iemand uit je contacten, of met wie je in dit gesprek al schreef. */
export interface Wachtend { id: number; postvak: number; wie: string; onderwerp: string; datum: number; vraag: string; bekend: boolean }
const DAG = 864e5, TERUG = 14 * DAG, PER_POSTVAK = 80, HOOGUIT = 20;
/** Zoveel links zet een mens niet in een mail; reclame wel. */
const VEEL_LINKS = 4;

const sleutel = (me: number) => `assistent_weg:${me}`;
const weggehaald = (me: number): number[] => { try { const l = JSON.parse(getSetting(sleutel(me)) ?? "[]") as unknown; return Array.isArray(l) ? l.filter((x): x is number => Number.isInteger(x)) : []; } catch { return []; } };
export function hoeftNiet(me: number, id: number, weg: boolean) {
  const boxen = mijnPostvakken(me);
  if (!db.prepare(`SELECT 1 FROM messages WHERE id = ? AND user_id IN (${boxen.map(() => "?").join(",")})`).get(id, ...boxen)) throw fail(404, "Dit staat er niet meer");
  db.transaction(() => { const rest = weggehaald(me).filter((x) => x !== id); setSetting(sleutel(me), JSON.stringify(weg ? [...rest, id].slice(-200) : rest)); })();
}

interface Rij { id: number; user_id: number; from_addr: string | null; from_name: string | null; to_addrs: string | null; cc_addrs: string | null; subject: string | null; date: number; tekst: string | null; eerder: number }
const adressen = (json: string | null) => { try { return (JSON.parse(json || "[]") as { address?: string }[]).map((a) => (a.address ?? "").toLowerCase()).filter(Boolean); } catch { return []; } };
/** Het laatste bericht van een gesprek, niet van een lijst, niet geblokkeerd of verdacht, en niet al bij een collega. */
const VRAAG = (hier: string) => `SELECT m.id, m.user_id, m.from_addr, m.from_name, m.to_addrs, m.cc_addrs, m.subject, m.date, substr(COALESCE(m.body_text, m.snippet), 1, 8000) AS tekst,
    EXISTS (SELECT 1 FROM messages s WHERE s.user_id = m.user_id AND s.thread_key = m.thread_key AND s.folder = 'sent') AS eerder
  FROM messages m WHERE m.user_id = ? AND ${hier} AND m.folder = 'inbox' AND m.date > ?
    AND NOT EXISTS (SELECT 1 FROM messages n WHERE n.user_id = m.user_id AND n.thread_key = m.thread_key AND n.date > m.date AND n.folder NOT IN ('drafts','trash','spam'))
    AND NOT EXISTS (SELECT 1 FROM mail_lijst l WHERE l.message_id = m.id)
    AND NOT EXISTS (SELECT 1 FROM mail_afzender a WHERE a.user_id = m.user_id AND a.adres = lower(m.from_addr) AND a.geblokkeerd IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM mail_security v WHERE v.message_id = m.id AND v.details LIKE '%"Afzender%')
    AND NOT EXISTS (SELECT 1 FROM attachments b WHERE b.message_id = m.id AND b.mime = 'text/calendar')
    AND NOT EXISTS (SELECT 1 FROM gesprek_team t WHERE t.postvak_id = m.user_id AND t.thread_key = m.thread_key AND (COALESCE(t.wie, ?) != ? OR t.klaar_id >= m.id))
    AND NOT EXISTS (SELECT 1 FROM mail_outbox o JOIN mail_delivery d ON d.outbox_id = o.id WHERE o.user_id = m.user_id AND o.created > m.date AND o.status IN ('queued','retry','processing') AND d.address = lower(m.from_addr))
  ORDER BY m.date DESC, m.id DESC LIMIT ${PER_POSTVAK}`;

export async function wachtend(me: number, o: { nu?: number; omgeving?: number } = {}): Promise<Wachtend[]> {
  const { isVraag, zinnen } = await import(new URL("../../web/shared/mailidee.js", import.meta.url).href) as { isVraag: (z: string, aanJou?: boolean) => boolean; zinnen: (t: string) => string[] };
  const nu = o.nu ?? Date.now(), weg = new Set(weggehaald(me)), uit: Wachtend[] = [], vind = db.prepare(VRAAG(inOmgevingSql(me, o.omgeving, "postvak", "m.user_id", "m.user_id")));
  for (const box of mijnPostvakken(me)) {
    const rijen = vind.all(box, nu - TERUG, me, me) as Rij[], mijn = rijen.length ? isMine(box) : () => false;
    for (const m of rijen) {
      const van = (m.from_addr ?? "").toLowerCase(); if (!van || weg.has(m.id) || mijn(van) || ROBOT.test(van.split("@")[0])) continue;
      const aan = adressen(m.to_addrs), direct = aan.some(mijn), bekend = !!m.eerder || isContact(me, van);
      // Alleen in de kopie, of aan een hele groep: dan wacht niemand juist op jou. Van een onbekende alleen als hij je zelf aanschrijft.
      if (aan.length > 8 || (!direct && (!bekend || adressen(m.cc_addrs).some(mijn)))) continue;
      const tekst = m.tekst ?? ""; if (!bekend && (tekst.match(/https?:\/\//g)?.length ?? 0) >= VEEL_LINKS) continue;
      const vragen = zinnen(tekst).filter((z) => isVraag(z, !bekend)), vraag = vragen.find((z) => isVraag(z, true)) ?? vragen[0];
      if (vraag) uit.push({ id: m.id, postvak: m.user_id, wie: m.from_name?.trim() || van, onderwerp: m.subject?.trim() ?? "", datum: m.date, vraag, bekend });
    }
  }
  return uit.sort((a, b) => b.datum - a.datum || b.id - a.id).slice(0, HOOGUIT);
}
