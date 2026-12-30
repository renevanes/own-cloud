/** Het bestuur: welke functies er zijn, wie ze heeft of had, en wie wanneer aftreedt. Wat iemand mag volgt hieruit (basis.ts). */
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { zetGroepsleden } from "../groepen/delen.js";
import { ledenVan } from "../groepen/index.js";
import { groepMetRechten } from "../rechten/stand.js";
import { vertaalBericht } from "../taal/berichten.js";
import { mensen } from "../team/mensen.js";
import { OWNER_ID } from "../users.js";
import { fout, isDag, MAG, naam, noteer, regelt, uitgebreid, type Mag } from "./basis.js";

export interface Functie { id: number; groep_id: number; naam: string; mag: Mag[]; volgorde: number; weg: number }
export interface Termijn { id: number; groep_id: number; functie_id: number; user_id: number | null; naam: string; van: string; tot: string | null; einde: string | null }

/** Waar een bestuur mee begint. Alles is te wijzigen. */
export const BEGIN: [naam: string, mag: Mag[]][] = [
  ["Voorzitter", ["leden-zien", "geld-zien", "mail", "bestuur"]], ["Secretaris", ["leden", "mail", "bestuur"]], ["Penningmeester", ["leden-zien", "geld", "mail"]],
  ["Ledenadministratie", ["leden"]], ["Bestuurslid", ["leden-zien"]], ["Kascommissie", ["geld-zien"]],
];
const leesFunctie = (r: Omit<Functie, "mag"> & { mag: string }): Functie => ({ ...r, mag: JSON.parse(r.mag) as Mag[] });
export const functies = (v: number, ook = false) => (db.prepare(`SELECT * FROM vereniging_functies WHERE groep_id = ? ${ook ? "" : "AND weg=0"} ORDER BY volgorde, id`).all(v) as (Omit<Functie, "mag"> & { mag: string })[]).map(leesFunctie);
export const functie = (id: number) => { const r = db.prepare("SELECT * FROM vereniging_functies WHERE id = ?").get(id) as (Omit<Functie, "mag"> & { mag: string }) | undefined; return r && leesFunctie(r); };
export const termijn = (id: number) => db.prepare("SELECT * FROM vereniging_termijnen WHERE id = ?").get(id) as Termijn | undefined;
/** Wie nu een functie heeft. */
export const zittend = (v: number, functieId?: number) => db.prepare(`SELECT * FROM vereniging_termijnen WHERE groep_id = ? AND einde IS NULL ${functieId ? "AND functie_id = ?" : ""} ORDER BY van, id`).all(...(functieId ? [v, functieId] : [v])) as Termijn[];
export const eerder = (v: number) => db.prepare("SELECT * FROM vereniging_termijnen WHERE groep_id = ? AND einde IS NOT NULL ORDER BY einde DESC, id DESC LIMIT 200").all(v) as Termijn[];
export const mijnFuncties = (ik: number, v: number) => zittend(v).filter((t) => t.user_id === ik && t.van <= dagHier()).map((t) => functie(t.functie_id)!).filter(Boolean);

export function maakFuncties(v: number, t: (s: string) => string) { BEGIN.forEach(([n, mag], i) => db.prepare("INSERT INTO vereniging_functies (groep_id, naam, mag, volgorde) VALUES (?,?,?,?)").run(v, t(n), JSON.stringify(mag), i)); }
export function zetFunctie(v: number, wat: { naam: string; mag: Mag[] }, id?: number): number {
  const mag = JSON.stringify(MAG.filter((m) => wat.mag.includes(m))), n = wat.naam.trim(); if (!n) throw fout(400, "Geef de functie een naam");
  if (id === undefined) { if (functies(v).length >= 30) throw fout(400, "Er zijn al 30 functies"); return Number(db.prepare("INSERT INTO vereniging_functies (groep_id, naam, mag, volgorde) VALUES (?,?,?,?)").run(v, n, mag, 100).lastInsertRowid); }
  const er = functie(id); if (!er || er.groep_id !== v || er.weg) throw fout(404, "Deze functie is er niet meer");
  db.transaction(() => { db.prepare("UPDATE vereniging_functies SET naam = ?, mag = ? WHERE id = ?").run(n, mag, id); zetBeheer(v); })(); return id;
}
export function sluitFunctie(id: number) {
  const f = functie(id); if (!f || f.weg) throw fout(404, "Deze functie is er niet meer"); if (zittend(f.groep_id, id).length) throw fout(409, "Iemand heeft deze functie nog. Stop die eerst, of draag hem over.");
  db.prepare("UPDATE vereniging_functies SET weg = 1 WHERE id = ?").run(id);
}

/** Wie over het bestuur gaat, beheert ook de groep: dan kan hij er mensen bij zetten. */
function zetBeheer(v: number) {
  const nu = new Map(ledenVan(v).map((l) => [l.id, l.beheer])), wil = new Map(nu);
  for (const l of nu.keys()) wil.set(l, zittend(v).some((t) => t.user_id === l && uitgebreid(functie(t.functie_id)?.mag ?? []).has("bestuur")));
  if (![...wil.values()].some(Boolean)) return; // dan regelt de eigenaar van de cloud het, en blijft de groep zoals hij is
  if ([...wil].some(([id, b]) => nu.get(id) !== b)) zetGroepsleden(v, [...wil].map(([id, beheer]) => ({ id, beheer })));
}
/** Mag deze persoon wie er in de groep zit veranderen? Hangen er rechten in de cloud aan, dan beslist de eigenaar daarover. */
function magGroep(ik: number, v: number) { if (ik !== OWNER_ID && groepMetRechten(v)) throw fout(403, "Aan deze groep hangen rechten in de cloud. Alleen de eigenaar van de cloud verandert wie erin zit."); }

export interface Benoem { functie: number; wie: number; van?: string; tot?: string | null }
/** Geeft iemand een functie, en zet hem in de groep als hij er nog niet in zit. */
export function benoem(ik: number, v: number, b: Benoem): number {
  if (!regelt(ik, v)) throw fout(403, "Wie welke functie heeft, regelt iemand van het bestuur of de eigenaar van de cloud");
  const f = functie(b.functie), van = b.van ?? dagHier(); if (!f || f.weg || f.groep_id !== v) throw fout(404, "Deze functie is er niet meer");
  if (!mensen().some((m) => m.id === b.wie)) throw fout(400, "Kies iemand met een account in deze cloud"); if (!isDag(van) || (b.tot && (!isDag(b.tot) || b.tot <= van))) throw fout(400, "Het einde ligt voor het begin");
  if (zittend(v, f.id).some((t) => t.user_id === b.wie)) throw fout(409, `${naam(b.wie)} heeft deze functie al`);
  return db.transaction(() => {
    const leden = ledenVan(v); if (!leden.some((l) => l.id === b.wie)) { magGroep(ik, v); zetGroepsleden(v, [...leden, { id: b.wie, beheer: false }]); }
    const id = Number(db.prepare("INSERT INTO vereniging_termijnen (groep_id, functie_id, user_id, naam, van, tot) VALUES (?,?,?,?,?,?)").run(v, f.id, b.wie, naam(b.wie), van, b.tot ?? null).lastInsertRowid);
    zetBeheer(v); noteer(v, ik, "functie-bij", { functie: f.naam, naam: naam(b.wie) }); return id;
  })();
}
export function wijzigTermijn(ik: number, id: number, w: { van?: string; tot?: string | null }) {
  const t = termijn(id); if (!t || !regelt(ik, t.groep_id)) throw fout(404, "Deze functie is er niet meer"); const van = w.van ?? t.van, tot = w.tot === undefined ? t.tot : w.tot;
  if (!isDag(van) || (tot && (!isDag(tot) || tot <= van))) throw fout(400, "Het einde ligt voor het begin"); db.prepare("UPDATE vereniging_termijnen SET van = ?, tot = ? WHERE id = ?").run(van, tot, id);
}
/** Iemand stopt met een functie en kan er vanaf nu niet meer bij. `uit`: ook uit de groep, dus ook niet meer bij de mappen en agenda's van het bestuur. */
export function stopTermijn(ik: number, id: number, uit = false) {
  const t = termijn(id); if (!t || (!regelt(ik, t.groep_id) && t.user_id !== ik)) throw fout(404, "Deze functie is er niet meer"); if (t.einde) throw fout(409, "Deze functie is al gestopt");
  db.transaction(() => {
    db.prepare("UPDATE vereniging_termijnen SET einde = ? WHERE id = ?").run(dagHier(), id); noteer(t.groep_id, ik, "functie-af", { functie: functie(t.functie_id)?.naam ?? "", naam: t.naam });
    const over = ledenVan(t.groep_id).filter((l) => l.id !== t.user_id);
    if (uit && t.user_id !== null && over.length && !zittend(t.groep_id).some((x) => x.user_id === t.user_id)) { magGroep(ik, t.groep_id); zetGroepsleden(t.groep_id, over); }
    zetBeheer(t.groep_id);
  })();
}
export const vertaler = (taal: string) => (s: string) => vertaalBericht(taal, s, { los: true });
