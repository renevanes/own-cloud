/**
 * Filters in de zoekbalk van Mail, zoals van:jan, aan:"bram de boer", onderwerp:factuur, heeft:bijlage, is:ongelezen, is:ster, na:2026-01-31 en voor:2026-12-31.
 * Ook met de Engelse woorden. Wat we niet herkennen, blijft gewoon een zoekwoord. Een dag loopt van middernacht tot middernacht in Nederland.
 */
import { wallToUtc } from "../calendar/recurrence.js";
import { plat } from "../plat.js";
import { GEEN_BEELD } from "./beelden.js";

const STUK = /(^|\s)([a-z]+):("[^"]*"|\S+)/gi;
const dag = (w: string, erbij: number) => {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(w), ms = m ? Date.UTC(+m[1], +m[2] - 1, +m[3] + erbij) : NaN;
  return Number.isNaN(ms) ? null : wallToUtc(ms, "Europe/Amsterdam");
};
export function zoekfilter(q: string): { woorden: string; where: string[]; params: unknown[] } {
  const where: string[] = [], params: unknown[] = [];
  const bij = (sql: string, ...p: unknown[]) => { where.push(sql); params.push(...p); return " "; };
  const woorden = q.replace(STUK, (heel, _voor: string, sleutel: string, ruw: string) => {
    const w = ruw.replace(/"/g, "").trim(), l = w.toLowerCase(); if (!w) return " ";
    switch (sleutel.toLowerCase()) {
      case "van": case "from": return bij("instr(plat(concat_ws(' ', from_addr, from_name)), ?)", plat(w));
      case "aan": case "to": return bij("instr(plat(to_addrs), ?)", plat(w));
      case "onderwerp": case "subject": return bij("instr(plat(subject), ?)", plat(w));
      case "heeft": case "has": return ["bijlage", "attachment"].includes(l) ? bij(`EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = messages.id AND ${GEEN_BEELD})`) : heel;
      case "is": return ["ongelezen", "unread"].includes(l) ? bij("is_read = 0") : ["gelezen", "read"].includes(l) ? bij("is_read = 1") : ["ster", "starred"].includes(l) ? bij("is_starred = 1") : heel;
      case "na": case "after": { const ms = dag(w, 0); return ms === null ? heel : bij("date >= ?", ms); }
      case "voor": case "before": { const ms = dag(w, 1); return ms === null ? heel : bij("date < ?", ms); }
      default: return heel;
    }
  }).trim();
  return { woorden, where, params };
}
