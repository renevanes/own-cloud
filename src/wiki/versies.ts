/**
 * Eerdere versies van een pagina, net als bij een notitie (src/taken/versies.ts): gaat iemand verder in iets wat al even hetzelfde was, dan bewaren we eerst hoe het was.
 * Wie een half uur doortypt maakt dus geen dertig versies. Hoe lang en hoeveel kiest wie de ruimte heeft, bij Regels.
 */
import { versieAantal, versieDagen } from "../bewaren.js";
import { db } from "../db.js";
import { mens, ruimteRij, type Pagina } from "./basis.js";

const KEER = 10 * 60_000, UUR = 6 * KEER, DAG = 864e5;
export interface Versie { id: number; pagina_id: number; titel: string; tekst: string; versie: number; gemaakt: number; door: string }
const namen = (r: { door: string }[]) => new Set(r.flatMap((v) => JSON.parse(v.door) as number[]));

/** Vlak voordat de tekst verandert, in dezelfde transactie. `door` = wie er iets aan veranderden. Gaat een ander verder, dan staat wat jij schreef er ook als versie bij. */
export function onthoudVersie(p: Pagina, door: number[], nu = Date.now(), altijd = false) {
  if (!p.titel.trim() && !p.tekst.trim()) return;
  const net = db.prepare("SELECT id, door FROM wiki_versies WHERE pagina_id = ? AND gemaakt > ? ORDER BY id DESC").all(p.id, nu - UUR) as Versie[];
  const wie = net.length ? namen(net) : new Set(nu - p.gemaakt < UUR ? [p.maker] : []);
  if (!altijd && nu - p.gewijzigd < KEER && door.every((d) => wie.has(d))) {
    if (net.length && door.some((d) => !namen(net.slice(0, 1)).has(d))) db.prepare("UPDATE wiki_versies SET door = ? WHERE id = ?").run(JSON.stringify([...new Set([...namen([net[0]]), ...door])]), net[0].id);
    return;
  }
  db.prepare("INSERT INTO wiki_versies (pagina_id, titel, tekst, versie, gemaakt, door) VALUES (?,?,?,?,?,?)").run(p.id, p.titel, p.tekst, p.gewijzigd, nu, JSON.stringify(door));
  db.prepare("DELETE FROM wiki_versies WHERE pagina_id = ? AND id NOT IN (SELECT id FROM wiki_versies WHERE pagina_id = ? ORDER BY id DESC LIMIT ?)").run(p.id, p.id, versieAantal(ruimteRij(p.ruimte_id)?.user_id ?? p.maker));
}
/** Elke dag: wat te oud is gaat weg. */
export function ruimVersies(nu = Date.now()) {
  for (const u of db.prepare("SELECT DISTINCT user_id FROM wiki_ruimtes").pluck().all() as number[])
    db.prepare("DELETE FROM wiki_versies WHERE gemaakt < ? AND pagina_id IN (SELECT p.id FROM wiki_paginas p JOIN wiki_ruimtes r ON r.id = p.ruimte_id WHERE r.user_id = ?)").run(nu - versieDagen(u) * DAG, u);
}

/** Met wie de ruimte gedeeld is ziet geen versies van voor het delen: daar kan iets in staan wat er eerst uit moest. */
const vanaf = (p: Pagina, ik: number) => (ruimteRij(p.ruimte_id)?.user_id === ik ? 0 : db.prepare("SELECT created FROM resource_shares WHERE kind = 'wiki' AND resource_id = ? AND member_id = ? AND status = 'accepted'").pluck().get(p.ruimte_id, ik) as number ?? Infinity);
/** Versie `i` is hoe het was vóórdat `door` er iets aan veranderde; wie de versie zelf schreef staat dus bij de vorige. */
export function lijstVersies(p: Pagina, ik: number) {
  const grens = vanaf(p, ik), rijen = db.prepare("SELECT id, titel, versie, door FROM wiki_versies WHERE pagina_id = ? AND versie >= ? ORDER BY id DESC LIMIT 200").all(p.id, grens) as Versie[];
  const wie = (i: number) => (i < rijen.length ? JSON.parse(rijen[i].door) as number[] : []).map((d) => mens(d, ik));
  return { dagen: versieDagen(ruimteRij(p.ruimte_id)?.user_id ?? ik), gedeeldVanaf: grens && Number.isFinite(grens) ? grens : null, nu: { op: p.gewijzigd, door: rijen.length ? wie(0) : [mens(p.door, ik)] }, items: rijen.map((v, i) => ({ id: v.id, titel: v.titel, op: v.versie, door: wie(i + 1) })) };
}
export const versie = (p: Pagina, id: unknown, ik: number) => db.prepare("SELECT * FROM wiki_versies WHERE id = ? AND pagina_id = ? AND versie >= ?").get(Number(id), p.id, vanaf(p, ik)) as Versie | undefined;
