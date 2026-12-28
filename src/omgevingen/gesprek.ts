/**
 * Een mailgesprek dat in een andere omgeving hoort dan zijn postvak. De mail zelf blijft in zijn postvak: een antwoord komt dus gewoon binnen
 * en gaat van hetzelfde adres weg, en een mailprogramma merkt er niets van. Alleen waar je het ziet verandert, ook van wat er later nog bij komt.
 *
 * In `omgeving_plek` is het ding dan het nummer van het postvak, een dubbele punt en de `thread_key`.
 */
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { db } from "../db.js";
import { omgevingen, omgevingenBlocked, plekVan, zetPlek, type Omgeving } from "./index.js";

/** Losse dingen verplaatsen (breng.ts), waaronder een mailgesprek. */
export const LOS_FEATURE = "omgevingen-los-v1";
FEATURES.push(LOS_FEATURE);
export const losDicht = () => omgevingenBlocked() ?? (runtime.featureMissing(LOS_FEATURE) ? "Je servers worden nog bijgewerkt. Losse dingen verplaatsen kan zodra alle dataservers de nieuwste versie draaien." : null);

/** Voor `inOmgevingSql` en `metOmgeving` in een SELECT op messages; de eigenaar is dan `messages.user_id`. */
export const GESPREK = "messages.user_id || ':' || COALESCE(messages.thread_key, '')";
export const gesprek = (postvak: number, sleutel: string | null) => `${postvak}:${sleutel ?? ""}`;
export const plekGesprek = (me: number, postvak: number, sleutel: string | null) => plekVan(me, "gesprek", gesprek(postvak, sleutel), postvak);
/** Hoort het waar zijn postvak hoort, dan onthouden we niets: verhuist het postvak later, dan gaat het vanzelf mee. */
export function zetGesprek(me: number, postvak: number, sleutel: string | null, omgeving: number) {
  const ding = gesprek(postvak, sleutel);
  if (plekVan(me, "postvak", postvak, postvak)?.id === omgeving) db.prepare("DELETE FROM omgeving_plek WHERE user_id = ? AND soort = 'gesprek' AND ding = ?").run(me, ding);
  else zetPlek(me, "gesprek", ding, omgeving);
}

/** Wat er van één postvak in een omgeving te zien is. `thuis` = het postvak hoort daar; `los` = de berichten die daarvan afwijken, als een SELECT van nummers; `gesprekken` = hetzelfde als een SELECT van `thread_key`. */
export interface Hier { postvak: number; thuis: boolean; los: string | null; gesprekken?: string }
/** null = van dit postvak is hier niets te zien. */
export function mailHier(me: number, o: Omgeving, postvak: number): Hier | null {
  const box = Number(postvak), thuis = plekVan(me, "postvak", box, box)?.id === o.id;
  // De punt-komma komt in ASCII meteen na de dubbele punt: zo is dit een stuk uit de index.
  const welke = `SELECT substr(ding, ${String(box).length + 2}) FROM omgeving_plek WHERE user_id = ${Number(me)} AND soort = 'gesprek' AND ding >= '${box}:' AND ding < '${box};' AND omgeving_id ${thuis ? "<>" : "="} ${Number(o.id)}`;
  if (!db.prepare(`SELECT EXISTS (${welke})`).pluck().get()) return thuis ? { postvak: box, thuis, los: null } : null;
  return { postvak: box, thuis, los: `SELECT id FROM messages INDEXED BY messages_gesprek WHERE user_id = ${box} AND thread_key IN (${welke})`, gesprekken: welke };
}
/** In een WHERE op messages, naast `user_id`. `id` is de kolom, nooit invoer. */
export const hierSql = (h: Hier, id = "id") => (h.los ? `${id} ${h.thuis ? "NOT " : ""}IN (${h.los})` : "1");
/** Hetzelfde aan het gesprek te zien, voor een index waar `thread_key` in staat: dan hoeft niet elk bericht van die gesprekken te worden opgezocht. */
export const hierGesprekSql = (h: Hier) => (h.gesprekken ? (h.thuis ? `(thread_key IS NULL OR thread_key NOT IN (${h.gesprekken}))` : `thread_key IN (${h.gesprekken})`) : "1");
/** Al je postvakken bij elkaar; zonder omgeving gewoon alles. */
export function mailHierSql(me: number, omgeving: number | undefined, postvakken: number[], id = "id", wie = "user_id"): string {
  const o = omgeving ? omgevingen(me).find((x) => x.id === omgeving) : undefined; if (!o) return "1";
  const hier = postvakken.flatMap((p) => mailHier(me, o, p) ?? []); return hier.length ? `(${hier.map((h) => `(${wie} IN (${h.postvak}) AND ${hierSql(h, id)})`).join(" OR ")})` : "0";
}
