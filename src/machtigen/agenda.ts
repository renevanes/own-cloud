/**
 * De agenda van een ander bijhouden. De toegang is een gewone deling (een rij in `resource_shares` met id "namens:…", meteen aangenomen),
 * dus elk scherm en elk agendaprogramma snapt het. Wat er bij komt: gasten uitnodigen en uitnodigingen beantwoorden voor die ander.
 */
import { db } from "../db.js";
import { uitGroep, werkBij } from "../groepen/delen.js";
import { schrijf } from "../rollen/logboek.js";
import { defaultCalendar } from "../users.js";
import { isNamens } from "./post.js";
import { machtiging } from "./stand.js";

interface Deling { id: string; resource_id: number; role: string; status: string; created: number }
const begin = (gever: number, wie: number) => `namens:${gever}:${wie}:`;
/** Een deling die hierbij hoort: die stop je bij Namens jou. */
export const uitNamens = (id: string) => id.startsWith("namens:");

/** Van welke van deze agenda's is de toegang er nog? Wie iets deelt, kan dat ook bij Samen stoppen. */
export const nogOpen = (wie: number, agendas: number[]) => agendas.filter((k) => db.prepare("SELECT 1 FROM resource_shares WHERE kind='calendar' AND resource_id=? AND member_id=? AND status='accepted' AND role='write'").get(k, wie));
/** Houdt `wie` deze agenda van een ander bij? */
const houdtBij = (gever: number, wie: number, agenda: number) => gever !== wie && !!machtiging(gever, wie)?.agendas.includes(agenda) && nogOpen(wie, [agenda]).length > 0;

/** In wiens agenda komt het antwoord op een uitnodiging in dit postvak? null: je leest de mail van een ander, maar houdt zijn agenda niet bij. */
export const agendaBij = (box: number, wie: number): number | null => (!isNamens(box, wie) ? wie : houdtBij(box, wie, defaultCalendar(box)) ? box : null);
/** Voor wie nodigt `wie` bij deze afspraak gasten uit: voor zichzelf, of voor degene wiens agenda hij bijhoudt. */
export const organisator = (e: { user_id: number; calendar_id: number }, wie: number): number | null => (e.user_id === wie || houdtBij(e.user_id, wie, e.calendar_id) ? e.user_id : null);

/** Na elke wijziging in een agenda. Houd je die voor een ander bij, dan komt het in het logboek: één regel per kwartier, en niet wát er veranderde. */
export function noteerAgenda(agenda: number, wie: number) {
  const gever = db.prepare("SELECT user_id FROM calendars WHERE id=?").pluck().get(agenda) as number | undefined;
  if (gever === undefined || !houdtBij(gever, wie, agenda) || db.prepare("SELECT 1 FROM cloud_log WHERE over=? AND at>? AND soort='namens-agenda' AND wie=?").get(gever, Date.now() - 9e5, wie)) return;
  schrijf(wie, { soort: "namens-agenda", over: gever });
}

export type Eerder = Record<string, { id: string; created: number }>;
/** Zet de delingen gelijk aan `wil`. Binnen een transactie, met de rij in `machtigingen` er al in (of net weg, met `eerder` van toen). */
export function zetAgendas(gever: number, wie: number, wil: number[], eerder: Eerder): Eerder {
  const uit = { ...eerder }, weg = db.prepare("DELETE FROM resource_shares WHERE id=?"), had = db.prepare("SELECT id, resource_id FROM resource_shares WHERE kind='calendar' AND substr(id,1,?)=?").all(begin(gever, wie).length, begin(gever, wie)) as { id: string; resource_id: number }[];
  const erbij = db.prepare("INSERT INTO resource_shares (id, kind, resource_id, owner_id, member_id, role, status, created) VALUES (?,'calendar',?,?,?,?,'accepted',?)");
  const vanGever = (k: number) => db.prepare("SELECT 1 FROM calendars WHERE id=? AND user_id=?").get(k, gever);
  for (const r of had) if (!wil.includes(r.resource_id)) {
    const toen = uit[r.resource_id]; delete uit[r.resource_id]; weg.run(r.id);
    if (toen && vanGever(r.resource_id)) erbij.run(toen.id, r.resource_id, gever, wie, "read", toen.created);
    werkBij("calendar", r.resource_id); // zat het ook in een gedeelde groep, dan komt dat weer terug
  }
  for (const k of wil) {
    if (had.some((r) => r.resource_id === k)) continue;
    const er = db.prepare("SELECT * FROM resource_shares WHERE kind='calendar' AND resource_id=? AND member_id=?").get(k, wie) as Deling | undefined;
    // Mag diegene het al, los hiervan? Dan blijft dat zo. Kwam het uit een groep, dan niet: wie uit de groep gaat, zou dit ook kwijt zijn.
    if (er?.status === "accepted" && er.role === "write" && !uitGroep(er.id)) continue;
    // Een deling met een einddatum komt niet terug: dan zou hij daarna zonder einde zijn.
    if (er && er.status === "accepted" && !uitGroep(er.id) && !db.prepare("SELECT 1 FROM deling_einde WHERE deling_id=?").get(er.id)) uit[k] = { id: er.id, created: er.created };
    if (er) weg.run(er.id);
    erbij.run(begin(gever, wie) + k, k, gever, wie, "write", Date.now());
  }
  return uit;
}
