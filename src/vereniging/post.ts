/**
 * Mail aan leden. Ieder adres krijgt een eigen bericht, dus niemand ziet de adressen van een ander, en een gezin met één adres krijgt het één keer.
 *
 * Er gaat nooit iets vanzelf weg: iemand met de juiste functie drukt op Versturen. Staat mail naar buiten uit, dan kan dat niet en blijft het bericht staan. Gaat mail
 * tijdens het versturen dicht, dan stopt het, en ook als het weer open gaat moet iemand zelf op Verder drukken. De grens per uur en per dag (src/mail/slot.ts) geldt ook hier.
 */
import crypto from "node:crypto";
import { runtime } from "../cluster/runtime.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { alleenBinnen } from "../groepen/post.js";
import { ernaast } from "../leesdraad.js";
import { enqueueMail, processOutbox } from "../mail/outbox.js";
import { mailOutOpen, mailRuimte } from "../mail/slot.js";
import { isLocalRecipient } from "../mail/send.js";
import { taalVoor } from "../taal/gebruiker.js";
import { getUser } from "../users.js";
import { boekjaar, fout, magVan, noteer, vereniging, verenigingAan, type Vereniging } from "./basis.js";
import { en_, onderaan, PROEF } from "./beginteksten.js";
import { betaalRegels, viaOuder } from "./brief.js";
import { herinnerd, openVan, rondes, type Post } from "./contributie.js";
import { adres as isAdres, heet, IS_LID, leesLid, lid, mailVan, type Lid, type LidRij } from "./leden.js";

export const POST_FEATURE = "vereniging-post-v1";
export const postDicht = () => (runtime.featureMissing(POST_FEATURE) ? "Je servers worden nog bijgewerkt. Leden schrijven kan zodra alle dataservers de nieuwste versie draaien." : null);
export const WIE = ["leden", "nieuw", "laat"] as const, SOORTEN = ["nieuws", "nodig"] as const;
export type SoortBericht = (typeof SOORTEN)[number];
/** leden: iedereen die nu lid is. nieuw: wie dit boekjaar lid werd. laat: wie te laat is met betalen. */
export interface Aan { wie: (typeof WIE)[number]; soorten: number[]; team: string }
export type StandBericht = "concept" | "bezig" | "gestopt" | "weg" | "zelf";
export interface Bericht { id: number; groep_id: number; onderwerp: string; tekst: string; aan: Aan; soort: SoortBericht; stand: StandBericht; reden: string; door: number; taal: string; basis: string; gemaakt: number; gewijzigd: number; verstuurd: number | null }
export interface AanRij { id: number; post_id: number; groep_id: number; adres: string; leden: string; stand: "wacht" | "weg" | "mislukt" | "over"; reden: string; bericht: string | null; token: string; tijd: number }

type Rij = Omit<Bericht, "aan"> & { aan: string };
const lees = (r: Rij): Bericht => ({ ...r, aan: { wie: "leden", soorten: [], team: "", ...JSON.parse(r.aan) } as Aan });
export const bericht = (id: number) => { const r = db.prepare("SELECT * FROM vereniging_post WHERE id = ?").get(id) as Rij | undefined; return r && lees(r); };
export const berichten = (v: number, n: number, vanaf = 0) => (db.prepare("SELECT * FROM vereniging_post WHERE groep_id = ? ORDER BY stand IN ('bezig', 'gestopt', 'concept') DESC, COALESCE(verstuurd, gewijzigd) DESC, id DESC LIMIT ? OFFSET ?").all(v, n, vanaf) as Rij[]).map(lees);
export type BerichtIn = Partial<Pick<Bericht, "onderwerp" | "tekst" | "aan" | "soort">>;
export function maakBericht(ik: number, v: Vereniging, w: BerichtIn): number {
  if ((db.prepare("SELECT COUNT(*) FROM vereniging_post WHERE groep_id = ? AND stand = 'concept'").pluck().get(v.id) as number) >= 50) throw fout(409, "Er staan al 50 berichten klaar. Gooi er eerst een weg.");
  const nu = Date.now(); return Number(db.prepare("INSERT INTO vereniging_post (groep_id, onderwerp, tekst, aan, soort, door, taal, gemaakt, gewijzigd) VALUES (?,?,?,?,?,?,?,?,?)").run(v.id, w.onderwerp?.trim() ?? "", w.tekst ?? "", JSON.stringify(w.aan ?? {}), w.soort ?? "nieuws", ik, taalVoor(ik), nu, nu).lastInsertRowid);
}
export function wijzigBericht(b: Bericht, w: BerichtIn) {
  if (b.stand !== "concept") throw fout(409, "Dit bericht is al verstuurd");
  db.prepare("UPDATE vereniging_post SET onderwerp = ?, tekst = ?, aan = ?, soort = ?, gewijzigd = ? WHERE id = ?").run(w.onderwerp?.trim() ?? b.onderwerp, w.tekst ?? b.tekst, JSON.stringify(w.aan ?? b.aan), w.soort ?? b.soort, Date.now(), b.id);
}
export function gooiBerichtWeg(b: Bericht) {
  if (b.stand === "bezig") throw fout(409, "Dit bericht wordt net verstuurd. Stop eerst het versturen.");
  db.transaction(() => { db.prepare("DELETE FROM vereniging_post_aan WHERE post_id = ?").run(b.id); db.prepare("DELETE FROM vereniging_post WHERE id = ?").run(b.id); })();
}

// ───────── Wie het krijgt ─────────
export interface Krijgt { adres: string; leden: Lid[] }
export interface Ontvangers { per: Krijgt[]; zonder: Lid[]; geenNieuws: number }
const LAAT = "EXISTS (SELECT 1 FROM vereniging_posten p WHERE p.lid_id = l.id AND p.verval < @nu AND p.bedrag - p.kwijt - p.betaald > 0)";
/** Wie te laat is krijgt een herinnering, ook als hij intussen geen lid meer is. */
export async function ontvangers(v: Vereniging, b: Pick<Bericht, "aan" | "soort">): Promise<Ontvangers> {
  const nu = dagHier(), { wie, soorten, team } = b.aan, waar = wie === "laat" ? `l.gewist IS NULL AND ${LAAT}` : wie === "nieuw" ? `l.sinds IS NOT NULL AND ${IS_LID} AND l.sinds >= @begin` : IS_LID;
  const rijen = await ernaast(`SELECT l.* FROM vereniging_leden l WHERE l.groep_id = @v AND ${waar} AND (@soorten = '[]' OR l.soort_id IN (SELECT value FROM json_each(@soorten))) AND (@team = '' OR EXISTS (SELECT 1 FROM json_each(l.teams) WHERE value = @team)) ORDER BY l.achter COLLATE NOCASE, l.voor COLLATE NOCASE, l.id`)
    .all({ v: v.id, nu, begin: boekjaar(nu, v.gegevens.boekjaar).van, soorten: JSON.stringify(soorten), team }) as LidRij[];
  const per = new Map<string, Krijgt>(), zonder: Lid[] = []; let geenNieuws = 0;
  for (const l of rijen.map(leesLid)) {
    if (b.soort === "nieuws" && !l.nieuws) { geenNieuws++; continue; }
    const adres = mailVan(l).toLowerCase(); if (!isAdres(adres)) { zonder.push(l); continue; }
    const er = per.get(adres); if (er) er.leden.push(l); else per.set(adres, { adres, leden: [l] });
  }
  return { per: [...per.values()], zonder, geenNieuws };
}

// ───────── Invullen ─────────
const VELD = /\{\s*([a-z]+(?: [a-z]+)?)\s*\}/gi;
const WAT: Record<string, "voornaam" | "naam" | "lidnummer" | "betalen"> = { voornaam: "voornaam", firstname: "voornaam", "first name": "voornaam", naam: "naam", name: "naam", lidnummer: "lidnummer", number: "lidnummer", betalen: "betalen", payment: "betalen" };
/** Woorden tussen accolades die je cloud niet kent: dan gaat er iets geks de deur uit. */
export const onbekend = (tekst: string) => [...new Set([...tekst.matchAll(VELD)].filter((m) => !(m[1].toLowerCase() in WAT)).map((m) => m[0]))];
/** Wat iemand zelf nog moest invullen, zoals [datum]. */
export const nogInvullen = (tekst: string) => [...new Set([...tekst.matchAll(/\[[^\][\n]{2,60}\]/g)].map((m) => m[0]))];
export function postenVan(v: number, leden: number[], laat: boolean) {
  const namen = new Map(rondes(v).map((r) => [r.id, r.naam]));
  return (db.prepare(`SELECT * FROM vereniging_posten WHERE lid_id IN (SELECT value FROM json_each(?)) ${laat ? "AND verval < ?" : "AND ? IS NOT NULL"} ORDER BY verval, id`).all(JSON.stringify(leden), dagHier()) as Post[]).filter((p) => openVan(p) > 0).map((p) => ({ ...p, ronde: namen.get(p.ronde_id) ?? "" }));
}
/** Gaat het naar het adres van een ouder, dan spreken we de ouder aan. */
const spreekAan = (l: Lid) => (viaOuder(l) && l.oudermail && mailVan(l) === l.oudermail.trim() ? l.ouder.trim().split(/\s+/)[0] : l.voor || heet(l));
export function vulIn(tekst: string, v: Vereniging, b: Pick<Bericht, "taal" | "aan">, leden: Lid[]): string {
  const samen = (l: string[]) => en_(b.taal, [...new Set(l.filter(Boolean))]);
  return tekst.replace(VELD, (heel, w: string) => {
    const wat = WAT[w.toLowerCase()]; if (!wat) return heel;
    return wat === "voornaam" ? samen(leden.map(spreekAan)) : wat === "naam" ? samen(leden.map(heet)) : wat === "lidnummer" ? samen(leden.map((l) => String(l.nummer))) : betaalRegels(v, postenVan(v.id, leden.map((l) => l.id), b.aan.wie === "laat"), b.taal);
  }).replace(/\n{4,}/g, "\n\n\n");
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** Een adres in de tekst wordt een link; een punt of haakje erachter hoort bij de zin. */
const metLinks = (s: string) => esc(s).replace(/https?:\/\/[^\s<]+/g, (u) => { let n = u.length; while (n && ".,;:!?)".includes(u[n - 1])) n--; const a = u.slice(0, n); return `<a href="${a}">${a}</a>${u.slice(n)}`; });
/** Het bericht zoals het bij iemand aankomt. */
export function maakMail(v: Vereniging, b: Bericht, k: Krijgt, token: string) {
  const onderwerp = vulIn(b.onderwerp, v, b, k.leden).replace(/\s+/g, " ").trim(), tekst = vulIn(b.tekst, v, b, k.leden).trim(), o = onderaan(b.taal, v.naam, b.soort, b.basis && token ? `${b.basis}/d/afmelden/${token}` : "");
  const voet = [o.waarom, [o.af, o.link].filter(Boolean).join(" ")].filter(Boolean).join("\n");
  return { onderwerp, tekst: `${tekst}\n\n-- \n${voet}`, voet, html: `<div style="font-family:sans-serif;font-size:15px;line-height:1.5">${tekst.split(/\n{2,}/).map((a) => `<p>${metLinks(a).replaceAll("\n", "<br>")}</p>`).join("")}<p style="color:#666;font-size:13px">${metLinks(voet).replaceAll("\n", "<br>")}</p></div>`, link: o.link };
}

// ───────── Versturen ─────────
/** Vanaf het adres van het bestuur als leden daarop kunnen antwoorden, en anders vanaf je eigen adres. */
export function afzender(v: number, ik: number): { postvak: number; adres: string } {
  const g = getUser(v); return g?.address && g.status === "active" && !alleenBinnen(v) ? { postvak: v, adres: g.address } : { postvak: ik, adres: getUser(ik)?.address ?? "" };
}
/** Een deel van de grens blijft over voor de gewone mail van wie dit verstuurt. */
const vrij = (ik: number) => { const r = mailRuimte(ik); return Math.max(0, Math.min(r.uur, r.dag) - 10); };
const koppen = (v: Vereniging, link: string, van: string): Record<string, string> => ({ Precedence: "bulk", ...(link ? { "List-Unsubscribe": `<${link}>${van ? `, <mailto:${van}?subject=afmelden>` : ""}`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {}) });

export function eisKlaar(b: Pick<Bericht, "onderwerp" | "tekst">) {
  if (!b.onderwerp.trim() || !b.tekst.trim()) throw fout(400, "Vul een onderwerp en een tekst in");
  const mist = [...onbekend(b.onderwerp), ...onbekend(b.tekst), ...nogInvullen(b.onderwerp), ...nogInvullen(b.tekst)]; if (mist.length) throw fout(400, `Hier moet nog iets komen te staan: ${mist.slice(0, 5).join(", ")}`);
}
/** Eén bericht naar jezelf, om te zien hoe het aankomt. */
export async function proef(ik: number, v: Vereniging, b: Bericht) {
  const naar = getUser(ik)?.address; if (!naar) throw fout(409, "Je hebt nog geen mailadres in deze cloud"); if (!b.onderwerp.trim() || !b.tekst.trim()) throw fout(400, "Vul een onderwerp en een tekst in");
  if (!mailOutOpen() && !(await isLocalRecipient(naar))) throw fout(409, "Mail naar buiten staat uit, en jouw adres is niet van deze cloud");
  const { per } = await ontvangers(v, b), k = per[0]; if (!k) throw fout(409, "Er is nog niemand die dit bericht krijgt"); const m = maakMail(v, b, k, "");
  const r = await enqueueMail({ to: [naar], subject: PROEF(b.taal) + m.onderwerp, text: m.tekst, html: m.html, auto: true }, ik); void processOutbox(r.id).catch((e) => console.error("proefbericht aan jezelf:", (e as Error).message)); return naar;
}
export async function verstuur(ik: number, v: Vereniging, b: Bericht, basis: string): Promise<number> {
  if (b.stand !== "concept") throw fout(409, "Dit bericht is al verstuurd"); eisKlaar(b);
  if (!mailOutOpen()) throw fout(409, "Mail naar buiten staat uit in deze cloud. Je bericht blijft hier klaarstaan."); if (!afzender(v.id, ik).adres) throw fout(409, "Je hebt nog geen mailadres in deze cloud");
  const { per } = await ontvangers(v, b); if (!per.length) throw fout(409, "Er is nog niemand die dit bericht krijgt");
  db.transaction(() => {
    if (bericht(b.id)?.stand !== "concept") throw fout(409, "Dit bericht is al verstuurd");
    const zet = db.prepare("INSERT INTO vereniging_post_aan (post_id, groep_id, adres, leden, token, tijd) VALUES (?,?,?,?,?,?)"), nu = Date.now();
    for (const k of per) zet.run(b.id, v.id, k.adres, JSON.stringify(k.leden.map((l) => l.id)), crypto.randomBytes(16).toString("base64url"), nu);
    db.prepare("UPDATE vereniging_post SET stand = 'bezig', reden = '', door = ?, basis = ?, gewijzigd = ? WHERE id = ?").run(ik, basis, nu, b.id); noteer(v.id, ik, "mail", { onderwerp: b.onderwerp.slice(0, 80), aantal: per.length });
  })();
  void verstuurRonde().catch((e) => console.error("mail aan leden:", (e as Error).message)); return per.length;
}
const zetStand = (id: number, stand: StandBericht, reden = "") => db.prepare("UPDATE vereniging_post SET stand = ?, reden = ?, gewijzigd = ?, verstuurd = CASE WHEN ? IN ('weg', 'zelf') THEN ? ELSE verstuurd END WHERE id = ?").run(stand, reden, Date.now(), stand, Date.now(), id);
export function stop(b: Bericht) { if (b.stand !== "bezig") throw fout(409, "Dit bericht wordt nu niet verstuurd"); zetStand(b.id, "gestopt", "zelf"); }
export function verder(ik: number, b: Bericht) {
  if (b.stand !== "gestopt") throw fout(409, "Dit bericht wordt nu niet verstuurd"); if (!mailOutOpen()) throw fout(409, "Mail naar buiten staat uit in deze cloud. Je bericht blijft hier klaarstaan.");
  db.prepare("UPDATE vereniging_post SET door = ? WHERE id = ?").run(ik, b.id); zetStand(b.id, "bezig"); void verstuurRonde().catch((e) => console.error("mail aan leden:", (e as Error).message));
}
/** Verstuurd met een eigen mailprogramma of op papier: dan weet het bestuur later nog dat het gebeurd is. */
export async function zelfGedaan(ik: number, v: Vereniging, b: Bericht) {
  if (b.stand !== "concept") throw fout(409, "Dit bericht is al verstuurd"); if (!b.onderwerp.trim()) throw fout(400, "Vul een onderwerp en een tekst in"); const wie = await ontvangers(v, b);
  db.transaction(() => { zetStand(b.id, "zelf"); noteer(v.id, ik, "mail-zelf", { onderwerp: b.onderwerp.slice(0, 80) }); if (b.aan.wie === "laat") herinner(v.id, [...wie.per.flatMap((k) => k.leden), ...wie.zonder].map((l) => l.id)); })();
}
const herinner = (v: number, leden: number[]) => herinnerd(postenVan(v, leden, true).map((p) => p.id));

const PER_KEER = 25;
let loopt = false;
/** Elke paar minuten: van elk bericht dat onderweg is de volgende adressen, zolang de grens het toelaat. */
export async function verstuurRonde(): Promise<void> {
  if (loopt || !runtime.isLeader() || !verenigingAan() || postDicht()) return; loopt = true;
  try {
    for (const b of (db.prepare("SELECT * FROM vereniging_post WHERE stand = 'bezig' ORDER BY id").all() as Rij[]).map(lees)) {
      const v = vereniging(b.groep_id); if (!v) continue;
      if (!mailOutOpen()) { zetStand(b.id, "gestopt", "dicht"); continue; }
      // Wie het bericht verstuurde, zit misschien niet meer in het bestuur.
      if (!magVan(b.door, v.id).has("mail") || getUser(b.door)?.status !== "active") { zetStand(b.id, "gestopt", "functie"); continue; }
      await stukje(v, b);
    }
  } finally { loopt = false; }
}
async function stukje(v: Vereniging, b: Bericht) {
  const klaar = db.prepare("UPDATE vereniging_post_aan SET stand = ?, reden = ?, bericht = ?, tijd = ? WHERE id = ?"), van = afzender(v.id, b.door);
  for (const r of db.prepare("SELECT * FROM vereniging_post_aan WHERE post_id = ? AND stand = 'wacht' ORDER BY id LIMIT ?").all(b.id, Math.min(PER_KEER, vrij(b.door))) as AanRij[]) {
    if (!runtime.isLeader() || bericht(b.id)?.stand !== "bezig") return;
    // Tussendoor kan iemand gewist zijn, een ander adres hebben of het nieuws hebben uitgezet.
    const leden = (JSON.parse(r.leden) as number[]).flatMap((id) => { const l = lid(id); return l && !l.gewist && mailVan(l).toLowerCase() === r.adres && (b.soort !== "nieuws" || l.nieuws) ? [l] : []; });
    if (!leden.length) { klaar.run("over", "", null, Date.now(), r.id); continue; }
    const m = maakMail(v, b, { adres: r.adres, leden }, r.token);
    try {
      const uit = await enqueueMail({ to: [r.adres], subject: m.onderwerp, text: m.tekst, html: m.html, auto: true, by: b.door, headers: koppen(v, m.link, van.adres) }, van.postvak, `vereniging-post:${b.id}:${r.id}`);
      db.transaction(() => { klaar.run("weg", "", uit.id, Date.now(), r.id); if (b.aan.wie === "laat") herinner(v.id, leden.map((l) => l.id)); })(); await processOutbox(uit.id);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode ?? 500; if (code === 429 || code >= 500) return; // de grens is bereikt, of er is even iets mis: straks verder
      if (!mailOutOpen()) return; klaar.run("mislukt", (e as Error).message.slice(0, 300), null, Date.now(), r.id);
    }
  }
  if (!db.prepare("SELECT 1 FROM vereniging_post_aan WHERE post_id = ? AND stand = 'wacht' LIMIT 1").get(b.id)) zetStand(b.id, "weg");
}
export interface Voortgang { adressen: number; weg: number; wacht: number; mislukt: number }
/** Hoe ver het is. Mail die de deur niet uit kwam, telt als mislukt. */
export const voortgang = (id: number) => db.prepare(`SELECT COUNT(*) AS adressen, COALESCE(SUM(a.stand = 'weg' AND COALESCE(o.status, '') <> 'failed'), 0) AS weg, COALESCE(SUM(a.stand = 'wacht'), 0) AS wacht, COALESCE(SUM(a.stand = 'mislukt' OR o.status = 'failed'), 0) AS mislukt
  FROM vereniging_post_aan a LEFT JOIN mail_outbox o ON o.id = a.bericht WHERE a.post_id = ? AND a.stand <> 'over'`).get(id) as Voortgang;
export const mislukt = (id: number) => (db.prepare(`SELECT a.adres, a.leden, CASE WHEN a.reden <> '' THEN a.reden ELSE COALESCE((SELECT error FROM mail_delivery WHERE outbox_id = a.bericht LIMIT 1), '') END AS reden FROM vereniging_post_aan a LEFT JOIN mail_outbox o ON o.id = a.bericht WHERE a.post_id = ? AND (a.stand = 'mislukt' OR o.status = 'failed') ORDER BY a.id LIMIT 50`).all(id) as { adres: string; leden: string; reden: string }[]);

// ───────── Afmelden ─────────
export const viaToken = (token: string) => db.prepare("SELECT * FROM vereniging_post_aan WHERE token = ?").get(token) as AanRij | undefined;
export const meldAf = db.transaction((r: AanRij) => {
  for (const id of JSON.parse(r.leden) as number[]) { const l = lid(id); if (!l || l.gewist || !l.nieuws) continue; db.prepare("UPDATE vereniging_leden SET nieuws = 0, gewijzigd = ? WHERE id = ?").run(Date.now(), id); noteer(r.groep_id, null, "afgemeld", {}, id); }
});
