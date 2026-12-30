/**
 * Waar een ticket over gaat: een server, een apparaat, een klant, een mail, een wikipagina of een ander ticket. We bewaren alleen de soort en het nummer
 * (src/verwijzen.ts); de naam komt van het onderdeel zelf, en alleen voor wie het daar mag zien.
 */
import { apparatenAan, leest, type Apparaat } from "../apparaten/basis.js";
import { clusterService } from "../cluster/routes.js";
import { naamVan } from "../cluster/onderdelen/namen.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { plat } from "../plat.js";
import { mijnPostvakken } from "../postvakken/toegang.js";
import { toestelKort, toestellenVan } from "../toestellen/index.js";
import { OWNER_ID } from "../users.js";
import { ding, kanVerwijzen, kent, wijstNaar, type Ding } from "../verwijzen.js";
import { zoekIn } from "../zoeken.js";
import { DEEL, magZien, mijnLoketten, rij, ticketsAan, zichtSql } from "./basis.js";
import type { Ding as Kaal } from "./opslag.js";

const helpt = (ik: number) => ik === OWNER_ID || mijnLoketten(ik).length > 0;
kanVerwijzen(DEEL, (ik, id) => { const t = ticketsAan(ik) && magZien(ik, Number(id)) ? rij(Number(id)) : undefined; return t ? { titel: t.titel, naar: `#deel/${DEEL}/${t.id}`, icoon: "hulp", sub: `${t.id}` } : null; });
wijstNaar(DEEL, (ik, soort, id) => (ticketsAan(ik) ? (db.prepare(`SELECT t.id, t.titel FROM tickets t JOIN ticket_dingen d ON d.ticket_id = t.id WHERE d.soort = ? AND d.ding = ? AND ${zichtSql(ik)} ORDER BY t.id DESC LIMIT 20`).all(soort, id) as { id: number; titel: string }[]).map((t) => ({ id: String(t.id), titel: t.titel, naar: `#deel/${DEEL}/${t.id}`, icoon: "hulp", sub: `${t.id}` })) : []));
/** Alleen wie de servers beheert kan er iets over openen; wie helpt ziet wel hoe het heet. */
kanVerwijzen("onderdelen", (ik, id) => { const r = helpt(ik) ? db.prepare("SELECT id, soort, naam, hier FROM onderdelen WHERE id = ?").get(id) as { id: string; soort: string; naam: string; hier: string | null } | undefined : undefined, svc = clusterService(); return r ? { titel: svc ? naamVan(svc, { ...r, hier: r.hier ? JSON.parse(r.hier) as { wie: string } : null }) : r.naam, naar: ik === OWNER_ID ? `#instellingen/onderdelen/${id}` : "", icoon: "server" } : null; });
kanVerwijzen("toestel", (_ik, id) => { const t = toestelKort(id); return t ? { titel: t.naam, naar: "", icoon: "telefoon" } : null; });
kanVerwijzen("bezittingen", (ik, id) => { const b = helpt(ik) ? bezit(id) : undefined; return b ? { titel: b.naam, naar: ik === OWNER_ID ? "#instellingen/compliance" : "", icoon: "computer" } : null; });
kanVerwijzen("klanten", (ik, id) => { const naam = onderdeelAan("werk", ik) ? db.prepare("SELECT naam FROM klanten WHERE id = ? AND user_id = ?").pluck().get(id, ik) as string | undefined : undefined; return naam ? { titel: naam, naar: `#werk/klant/${id}`, icoon: "bedrijf" } : null; });
kanVerwijzen("mail", (ik, id) => { const m = db.prepare(`SELECT subject, from_name, from_addr FROM messages WHERE id = ? AND user_id IN (${mijnPostvakken(ik).join(",") || "-1"})`).get(Number(id)) as { subject: string | null; from_name: string | null; from_addr: string | null } | undefined; return m ? { titel: m.subject || "(geen onderwerp)", naar: `#mail/${Number(id)}`, icoon: "mail", sub: m.from_name || m.from_addr || "" } : null; });

/** Wat iemand zelf op de lijst met apparaten en programma's zette (Compliance). Servers en toestellen kent de cloud al. */
const bezittingen = () => (db.prepare("SELECT id, waarden FROM compliance_register WHERE soort = 'bezittingen' AND weg = 0").all() as { id: string; waarden: string }[]).map((r) => ({ id: r.id, naam: String((JSON.parse(r.waarden) as { naam?: string }).naam ?? "") })).filter((b) => b.naam && !/^(server|toestel|van|apparaat)-/.test(b.id));
/** Staan de apparaten in hun eigen lijst (src/apparaten), dan blijven hier de programma's over. */
const kiesbareBezittingen = () => { const al = apparatenAan() ? new Set(db.prepare("SELECT bezit FROM apparaten WHERE bezit IS NOT NULL").pluck().all() as string[]) : null; return al ? bezittingen().filter((b) => !al.has(b.id)) : bezittingen(); };
/** Eerst wat iemand zelf heeft; wie helpt vindt ze allemaal, en verder alleen wat van niemand in het bijzonder is. */
const apparaten = (ik: number, past: (s: string) => boolean) => (db.prepare(`SELECT * FROM apparaten WHERE stand <> 'weg' ${leest(ik) ? "" : "AND (user_id = ? OR (user_id IS NULL AND terug = 0))"} ORDER BY user_id = ? DESC, naam LIMIT 5000`).all(...(leest(ik) ? [ik] : [ik, ik])) as Apparaat[]).filter((a) => past(`${a.naam} ${a.model} ${a.nummer} ${a.plek}${leest(ik) ? ` ${a.serie} ${a.bij}` : ""}`)).map((a) => String(a.id));
const bezit = (id: string) => bezittingen().find((b) => b.id === id);

/** Waar iemand uit kan kiezen. Wie iets meldt kiest zijn eigen toestellen en wat hij toch al ziet. */
export const kiesbaar = (ik: number) => [...(helpt(ik) ? ["onderdelen", "bezittingen"] : []), "apparaten", "toestel", "wiki", "klanten", "mail", DEEL].filter((s) => kent(s) && (s !== "onderdelen" || ik === OWNER_ID) && (s !== "apparaten" || apparatenAan(ik)) && (s !== "klanten" || onderdeelAan("werk", ik)) && (s !== "wiki" || onderdeelAan("wiki", ik)));
export async function zoekDing(ik: number, soort: string, q: string): Promise<Ding[]> {
  if (!kiesbaar(ik).includes(soort)) return []; const woorden = plat(q).split(/\s+/).filter(Boolean), past = (s: string) => woorden.every((w) => plat(s).includes(w));
  const ids = soort === "toestel" ? toestellenVan(ik).filter((t) => t.ingelogd && past(t.naam)).map((t) => t.id) : soort === "apparaten" ? apparaten(ik, past) : soort === "bezittingen" ? kiesbareBezittingen().filter((b) => past(b.naam)).map((b) => b.id) : !woorden.length ? [] : (await zoekIn(soort, ik, woorden, 8)).items.map((i) => String(i.id));
  return ids.slice(0, 8).flatMap((id) => ding(ik, soort, id) ?? []);
}
/** Alleen wat deze persoon er zelf ook bij kan kiezen of zien. */
export const goed = (ik: number, l: Kaal[]) => l.filter((d) => kent(d.soort) && (d.soort === "toestel" ? toestellenVan(ik).some((t) => t.id === d.id) : !!ding(ik, d.soort, d.id)));
export const dingenBij = (ik: number, id: number) => (db.prepare("SELECT soort, ding AS id FROM ticket_dingen WHERE ticket_id = ? ORDER BY rowid").all(id) as Kaal[]).flatMap((d) => ding(ik, d.soort, d.id) ?? []);
