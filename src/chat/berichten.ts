/** Berichten schrijven, lezen en opruimen. Wie wat mag zien staat in wie.ts. */
import { viewType } from "../bestanden/store.js";
import { chatDagen } from "../bewaren.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { magDelen } from "../gezin/kinderen.js";
import { gast } from "../groepen/index.js";
import { aantalLijnen, lijnenVan, stuurAan } from "../lijn/index.js";
import { meld } from "../meldingen/index.js";
import { getUser } from "../users.js";
import { erNog, meesturen, type Bijlage, type Keuze } from "./bijlagen.js";
import { bestaatNog, chatDicht, fout, heet, kanChatten, maakLos, type Gesprek, type Lid } from "./wie.js";

export const LANGST = 10_000, BIJLAGEN = 20;
const DAG = 864e5, PER_KEER = 5_000;
/** Wat er in een gesprek gebeurde. De app maakt er een zin van; in `tekst` staan de nummers van wie het betreft, of de nieuwe naam. */
type Wat = "begin" | "erbij" | "eruit" | "verliet" | "naam";
export interface Rij { id: number; gesprek_id: number; nr: number; user_id: number; tekst: string; wat: Wat | null; antwoord_op: number | null; sleutel: string; gemaakt: number; gewijzigd: number | null; weg: number }

// ───────── Lezen ─────────

const opNr = (g: Gesprek, nr: unknown) => db.prepare("SELECT * FROM chat_berichten WHERE gesprek_id = ? AND nr = ?").get(g.id, Number(nr)) as Rij | undefined;
const bijlagenVan = (id: number) => db.prepare("SELECT * FROM chat_bijlagen WHERE bericht_id = ? ORDER BY id").all(id) as Bijlage[];
export const bijlage = (id: unknown) => db.prepare("SELECT b.*, r.gesprek_id AS gesprek, r.nr, r.user_id AS van, r.weg FROM chat_bijlagen b JOIN chat_berichten r ON r.id = b.bericht_id WHERE b.id = ?").get(Number(id)) as (Bijlage & { gesprek: number; nr: number; van: number; weg: number }) | undefined;
const kort = (r: Rij) => r.tekst.replace(/\s+/g, " ").trim().slice(0, 160) || bijlagenVan(r.id).map((b) => b.naam).join(", ").slice(0, 160);

export function toon(g: Gesprek, r: Rij, ik: Lid) {
  if (r.wat) return { nr: r.nr, van: r.user_id, op: r.gemaakt, wat: r.wat, ...(r.wat === "naam" ? { naam: r.tekst } : { wie: r.tekst.split(",").filter(Boolean).map(Number) }) };
  if (r.weg) return { nr: r.nr, van: r.user_id, op: r.gemaakt, weg: true };
  // Kwam je er later bij, dan zie je ook in een antwoord niet wat er daarvoor geschreven is.
  const o = r.antwoord_op !== null && r.antwoord_op > ik.vanaf ? opNr(g, r.antwoord_op) : undefined;
  return { nr: r.nr, van: r.user_id, op: r.gemaakt, tekst: r.tekst, sleutel: r.user_id === ik.user_id ? r.sleutel : undefined, gewijzigd: !!r.gewijzigd, antwoord: r.antwoord_op === null ? undefined : { nr: o ? o.nr : null, van: o?.user_id ?? null, tekst: o && !o.weg ? kort(o) : "" },
    bijlagen: bijlagenVan(r.id).map((b) => ({ id: b.id, naam: b.naam, grootte: b.grootte, kijk: b.kijk, foto: b.soort === "foto", soort: b.soort === "foto" ? (b.kijk === "film" ? "video/mp4" : "image/jpeg") : viewType(b.naam), weg: !erNog(b, r.user_id) })) };
}
/** Hoeveel er nieuw is voor deze persoon. */
export const nieuwIn = (g: Gesprek, ik: Lid) => (g.nr <= ik.gelezen ? 0 : db.prepare("SELECT COUNT(*) FROM chat_berichten WHERE gesprek_id = ? AND nr > ? AND user_id <> ? AND weg = 0 AND wat IS NULL").pluck().get(g.id, Math.max(ik.gelezen, ik.vanaf), ik.user_id) as number);
/** Een blad berichten: de laatste, die voor of na een nummer, of die rond een nummer (uit de zoekbalk). */
export function blad(g: Gesprek, ik: Lid, v: { voor?: number; na?: number; rond?: number; aantal: number }) {
  const rijen = (waar: "<" | ">", op: string, aantal: number, nr: number) => db.prepare(`SELECT * FROM chat_berichten WHERE gesprek_id = ? AND nr > ? AND nr ${waar} ? ORDER BY nr ${op} LIMIT ?`).all(g.id, ik.vanaf, nr, aantal) as Rij[];
  const half = Math.ceil(v.aantal / 2), voor = (nr: number, n: number) => rijen("<", "DESC", n, nr).reverse(), na = (nr: number, n: number) => rijen(">", "ASC", n, nr);
  const r = v.na !== undefined ? na(v.na, v.aantal) : v.rond !== undefined ? [...voor(v.rond, half), ...na(v.rond - 1, half)] : voor(v.voor ?? Number.MAX_SAFE_INTEGER, v.aantal);
  return { berichten: r.map((x) => toon(g, x, ik)), eerder: !!r.length && voor(r[0].nr, 1).length > 0, later: !!r.length && na(r.at(-1)!.nr, 1).length > 0 };
}
/** Het laatste wat deze persoon in de lijst ziet. */
export function laatste(g: Gesprek, ik: Lid) {
  const r = db.prepare("SELECT * FROM chat_berichten WHERE gesprek_id = ? AND nr > ? ORDER BY (wat IS NOT NULL), nr DESC LIMIT 1").get(g.id, ik.vanaf) as Rij | undefined;
  return r ? { van: r.user_id, naam: heet(r.user_id), op: r.gemaakt, ...(r.wat ? { wat: r.wat } : r.weg ? { weg: true } : { tekst: kort(r) }) } : null;
}

// ───────── Schrijven ─────────

/** Vertelt open apps dat er iets is, zodra het ook op een tweede plek staat. De app haalt het dan zelf op, met de rechten van dat moment. */
export async function vertel(wie: number[], o: object) {
  if (aantalLijnen() && await runtime.waitDurable().catch(() => false)) for (const id of new Set(wie)) stuurAan(id, { chat: o });
}
/** Binnen een transactie. */
function zetErbij(g: Gesprek, wie: number, b: { tekst: string; wat?: Wat; antwoord?: number; sleutel: string }, nu: number): number {
  g.nr = db.prepare("UPDATE chat_gesprekken SET nr = nr + 1, laatst = ? WHERE id = ? RETURNING nr").pluck().get(nu, g.id) as number;
  db.prepare("INSERT INTO chat_berichten (gesprek_id, nr, user_id, tekst, wat, antwoord_op, sleutel, gemaakt) VALUES (?,?,?,?,?,?,?,?)").run(g.id, g.nr, wie, b.tekst, b.wat ?? null, b.antwoord ?? null, b.sleutel, nu);
  db.prepare("UPDATE chat_leden SET gelezen = ? WHERE gesprek_id = ? AND user_id = ?").run(g.nr, g.id, wie);
  return g.nr;
}
/** Wat er gebeurde, als regel in het gesprek. */
export const gebeurde = (g: Gesprek, wie: number, wat: Wat, tekst: string | number[], nu = Date.now()) => zetErbij(g, wie, { wat, tekst: String(tekst), sleutel: `${wat}:${g.id}:${g.nr + 1}` }, nu);

export function schrijf(g: Gesprek, ik: Lid, leden: Lid[], b: { tekst: string; sleutel: string; antwoord?: number; bijlagen?: Keuze[] }, nu = Date.now()) {
  const al = db.prepare("SELECT * FROM chat_berichten WHERE user_id = ? AND sleutel = ?").get(ik.user_id, b.sleutel) as Rij | undefined;
  if (al) { if (al.gesprek_id !== g.id) throw fout(409, "Dit bericht staat al in een ander gesprek"); return toon(g, al, ik); }
  const tekst = b.tekst.trim(), kies = b.bijlagen ?? [], mensen = leden.map((l) => l.user_id), anderen = mensen.filter((m) => m !== ik.user_id);
  if (!tekst && !kies.length) throw fout(400, "Schrijf eerst iets");
  if (g.soort === "mens" && g.sleutel !== `mens:${ik.user_id}:${ik.user_id}` && !anderen.some(kanChatten)) throw fout(409, "Diegene gebruikt Chat hier niet meer. Je bericht komt niet aan.");
  if (b.antwoord !== undefined && (b.antwoord <= ik.vanaf || !opNr(g, b.antwoord))) throw fout(404, "Het bericht waar je op antwoordt is er niet meer");
  // Wat een kind aan een gast laat zien, gaat de cloud uit.
  if (kies.length && anderen.some((m) => gast(m))) magDelen(ik.user_id, `chat:${g.id}`, mensen.map(heet).join(", "));
  const mee = kies.map((k) => meesturen(ik.user_id, k, anderen));
  const nr = db.transaction(() => {
    const nr = zetErbij(g, ik.user_id, { tekst, antwoord: b.antwoord, sleutel: b.sleutel }, nu), id = opNr(g, nr)!.id;
    for (const m of mee) db.prepare("INSERT INTO chat_bijlagen (bericht_id, soort, ding, naam, grootte, kijk) VALUES (?,?,?,?,?,?)").run(id, m.soort, m.ding, m.naam, m.grootte, m.kijk);
    return nr;
  })();
  void vertel(mensen, { id: g.id, nr });
  // Heeft iemand de app open, dan ziet hij het daar al. En zolang iemand meldingen voor Chat niet zelf aanzet, doet dit niets.
  const van = heet(ik.user_id), r = opNr(g, nr)!;
  for (const l of leden) if (l.user_id !== ik.user_id && !l.stil && !gast(l.user_id) && !lijnenVan(l.user_id).length)
    meld(l.user_id, "chat.bericht", { vertaald: true, titel: g.soort === "mens" || !g.naam ? van : `${van} · ${g.naam}`, tekst: kort(r), link: `deel/chat/${g.id}`, sleutel: `chat:${g.id}:${nr}` });
  return toon(g, r, ik);
}
/** Aan een eerder bericht veranderde iets: dan is wat een toestel van dit gesprek bewaarde oud. */
const anders = (g: Gesprek) => db.prepare("UPDATE chat_gesprekken SET anders = anders + 1 WHERE id = ?").run(g.id);
const eigen = (g: Gesprek, ik: Lid, nr: unknown) => {
  const r = opNr(g, nr); if (!r || r.nr <= ik.vanaf || r.weg || r.wat) throw fout(404, "Dit bericht is er niet meer");
  if (r.user_id !== ik.user_id) throw fout(403, "Dit bericht is van een ander"); return r;
};
export function wijzig(g: Gesprek, ik: Lid, leden: Lid[], nr: unknown, tekst: string) {
  const r = eigen(g, ik, nr), nieuw = tekst.trim(); if (!nieuw && !bijlagenVan(r.id).length) throw fout(400, "Schrijf eerst iets");
  if (nieuw !== r.tekst) { db.transaction(() => { db.prepare("UPDATE chat_berichten SET tekst = ?, gewijzigd = ? WHERE id = ?").run(nieuw, Date.now(), r.id); anders(g); })(); void vertel(leden.map((l) => l.user_id), { id: g.id, nr: r.nr, anders: true }); }
  return toon(g, opNr(g, r.nr)!, ik);
}
/** De tekst en wat erbij zat zijn dan echt weg, bij iedereen. Dat er iets stond blijft te zien. */
export function haalWeg(g: Gesprek, ik: Lid, leden: Lid[], nr: unknown) {
  const r = eigen(g, ik, nr);
  db.transaction(() => { db.prepare("DELETE FROM chat_bijlagen WHERE bericht_id = ?").run(r.id); db.prepare("UPDATE chat_berichten SET tekst = '', weg = 1, gewijzigd = ? WHERE id = ?").run(Date.now(), r.id); anders(g); })();
  void vertel(leden.map((l) => l.user_id), { id: g.id, nr: r.nr, anders: true });
}

// ───────── Opruimen ─────────

/** Elk uur: wat ouder is dan de eigenaar bij Regels koos, gesprekken zonder iemand erin, en gesprekken over iets wat weg is. */
export function ruimChat(nu = Date.now()) {
  if (!runtime.isLeader() || chatDicht()) return;
  const dagen = chatDagen(); if (dagen) db.prepare("DELETE FROM chat_berichten WHERE id IN (SELECT id FROM chat_berichten WHERE gemaakt < ? ORDER BY gemaakt LIMIT ?)").run(nu - dagen * DAG, PER_KEER);
  for (const g of db.prepare("SELECT * FROM chat_gesprekken WHERE ding IS NOT NULL").all() as Gesprek[]) if (!bestaatNog(g)) maakLos(g);
  db.prepare("DELETE FROM chat_gesprekken WHERE ding IS NULL AND gemaakt < ? AND id NOT IN (SELECT gesprek_id FROM chat_leden)").run(nu - DAG);
}
/** Iemand gaat weg. Wat hij aan anderen schreef blijft bij hen staan, zoals een verstuurde mail. Bij een groep blijft het gesprek van wie erin zaten. */
export function vertrek(id: number) {
  for (const g of db.prepare("SELECT * FROM chat_gesprekken WHERE soort = 'groep' AND ding = ?").all(String(id)) as Gesprek[]) maakLos(g, getUser(id)?.name || g.naam);
  db.prepare("DELETE FROM chat_leden WHERE user_id = ?").run(id);
  db.prepare("DELETE FROM chat_gesprekken WHERE id NOT IN (SELECT gesprek_id FROM chat_leden)").run();
}
