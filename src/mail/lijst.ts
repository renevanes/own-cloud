/**
 * Mail voor een lijst, zonder de tekst van die mails te lezen.
 *
 * In de tabel met berichten staan datum, gelezen, ster en postvak achter de tekst. Wie ze daar ophaalt, leest dus van elke regel in de lijst eerst de hele
 * mail van de schijf: bij vijftig mails al gauw 2 MB in honderden stukjes, en zolang staat de cloud stil. Daarom komt hier uit de tabel alleen wat vóór de tekst staat,
 * en de rest uit de kleine indexen (src/userSchema.ts), die de server in het geheugen houdt (src/warm.ts).
 */
import { GEEN_BEELD } from "./beelden.js";
import { SNOOZE_COLS } from "./snooze.js";

/**
 * De regels voor een lijst. `kies` is een SELECT die `id` en `date` geeft van berichten uit dit ene postvak; die vraag mag zelf ook geen hele berichten lezen.
 * `eind` is de volgorde en eventueel een LIMIT; de gekozen berichten heten daar `k`.
 */
export const lijstSql = (postvak: number, kies: string, eind = "ORDER BY k.date DESC, k.id DESC") => `WITH k AS MATERIALIZED (${kies})
  SELECT messages.id, messages.thread_key, messages.folder, messages.labels, messages.from_addr, messages.from_name, messages.to_addrs, messages.subject, messages.snippet, k.date,
    (SELECT t.is_read FROM messages t INDEXED BY messages_tellen WHERE t.user_id = ${Number(postvak)} AND t.folder = messages.folder AND t.date = k.date AND t.id = k.id) AS is_read,
    EXISTS (SELECT 1 FROM messages t INDEXED BY messages_ster WHERE t.user_id = ${Number(postvak)} AND t.is_starred = 1 AND t.date = k.date AND t.id = k.id) AS is_starred,
    ${Number(postvak)} AS postvak, (SELECT COUNT(*) FROM attachments a WHERE a.message_id = messages.id AND ${GEEN_BEELD}) AS attachment_count, ${SNOOZE_COLS}
  FROM k CROSS JOIN messages ON messages.id = k.id ${eind}`;

/** Voor `kies`: berichten waarvan je het nummer al hebt (een lijstje, of een SELECT). De datum komt uit de index op gesprek; wat in een ander postvak staat valt af. */
export const kiesNummers = (postvak: number, nummers: string, ook = "1") => `SELECT messages.id, t.date FROM messages CROSS JOIN messages t INDEXED BY messages_gesprek
  ON t.user_id = ${Number(postvak)} AND t.thread_key IS messages.thread_key AND t.id = messages.id WHERE messages.id IN (${nummers}) AND ${ook}`;
