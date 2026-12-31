/**
 * Een heel bedrijf in één keer overzetten van Microsoft 365. De beheerder geeft één keer akkoord, de eigenaar kiest wie en wat er meekomt, en de
 * cloud doet de rest:
 *   lezen      wie en welke gedeelde schijven er zijn (wie.ts)
 *   kiezen     de eigenaar kiest; er wordt nog niets opgehaald
 *   loopt      mail (mail.ts), en per persoon een koppeling voor agenda's, contacten, taken en bestanden (toegang.ts). Alles wordt bijgehouden
 *   afronden   overal nog één keer kijken; agenda's worden gewone agenda's
 *   klaar      de cloud kan er niet meer bij, ook niet via de aanbieder
 * Bij Microsoft verandert er nooit iets: we lezen alleen.
 */
import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import { begin as beginBijhouden, bron as bijhoudBron, gauw as gauwBijhouden, kies as kiesPlekken, kijkNu, MAX_AAN, neemAgendaOver, plekkenVan } from "../bijhouden/index.js";
import { createFolder, freeName } from "../bestanden/store.js";
import { isNotLeader } from "../cluster/fence.js";
import { runtime } from "../cluster/runtime.js";
import { db, getSetting, setSetting } from "../db.js";
import { adem, zwaarRonde } from "../druk.js";
import { keur, maak as maakPersoon } from "../gebruikererbij.js";
import { bron as bestandBron, helemaalBinnen, kijkOpnieuw, zetAan, zetUit } from "../gdrive/index.js";
import { bijAanmelden, Later } from "../gdrive/lezer.js";
import { zetGroepsleden } from "../groepen/delen.js";
import { groep, ledenVan } from "../groepen/index.js";
import { groepsmap, maakGroep, welkom } from "../groepen/routes.js";
import { dicht, fout, veldenVan, type Koppeling, type Rij, type Velden } from "../koppelingen/basis.js";
import { koppeling } from "../koppelingen/index.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { postvak } from "../postvakken/toegang.js";
import { maakPostvak } from "../postvakken/routes.js";
import { schrijf } from "../rollen/logboek.js";
import { countUsers, doetMee, getUser, limitMessage, maxUsers, OWNER_ID } from "../users.js";
import { bestaat } from "./graph.js";
import { eenPostvak, mailAanDeBeurt, mailKlaar, mailLaatste, mailOpnieuw, mailVanVoor, vergeetMail } from "./mail.js";
import type { Recht } from "./rechten.js";
import { blocked, DAG, delenVan, DUUR, huidig, laatste, mensenVan, mensVan, schijvenVan, zetMens, zetOver, zetSchijf, zin, type Delen, type Mens, type Over, type Schijf } from "./stand.js";
import { BEDRIJF, PERSOON, vergeet } from "./toegang.js";
import { laatLos } from "./viadienst.js";
import { lees } from "./wie.js";

const MIN = 60_000, BEURT = 45_000;
/** Zo lang wachten we na het afronden hooguit op wat steeds niet lukt. */
const NIET_EEUWIG = 7 * DAG;
/** Net na het akkoord kent Microsoft de toestemming nog niet overal. Zo lang nemen we een weigering niet voor waar aan. */
export const GEDULD = { ms: 5 * MIN };
const LINK = "instellingen/bedrijfover";

/** Alleen in de lijst; wie het op zijn telefoon wil, zet dat zelf aan. */
const STIL = { telefoon: false, computer: false };
registreerSoort({ id: "cloud.overgezet", onderdeel: "cloud", naam: "Je mail en bestanden zijn overgezet", uitleg: "Als de eigenaar van je cloud je mail, agenda of bestanden van je oude werkplek hierheen haalt.",
  doen: ["Kijk wat er is overgezet en of je iets mist.", "Mis je iets? Vraag het de eigenaar van deze cloud."], knop: "Kijk wat er is overgezet", standaard: STIL });
registreerSoort({ id: "cloud.bedrijfover", onderdeel: "cloud", naam: "Je bedrijf overzetten", uitleg: "Als alles binnen is, als het klaar is, of als Microsoft de toegang weigert.", eigenaar: true, standaard: STIL,
  doen: ["Kijk hoe het ervoor staat.", "Is alles binnen en werkt iedereen hier? Rond het dan af."], knop: "Naar het overzetten",
  nu: () => { const o = laatste(), f = o && rijVan(o)?.fout; return f ? { klaar: false, tekst: f } : o && huidig() ? { klaar: false, tekst: "Het overzetten loopt nog." } : { klaar: true, tekst: "Het overzetten is klaar." }; } });

const rijVan = (o: Over) => db.prepare("SELECT * FROM koppelingen WHERE id = ? AND dienst = ?").get(o.koppeling_id, BEDRIJF) as Rij | undefined;
const leeft = (id: string | null) => !!id && !!db.prepare("SELECT 1 FROM koppelingen WHERE id = ?").get(id);
/** Zoveel bestanden kwamen er mee; na het ontkoppelen is dat niet meer na te gaan. */
const aantal = (id: string | null) => (id ? db.prepare("SELECT COUNT(*) FROM gdrive_ding WHERE koppeling_id = ? AND is_map = 0 AND mee = 1 AND gezet IS NOT NULL").pluck().get(id) as number : 0);
const weg = (id: string) => db.prepare("DELETE FROM koppelingen WHERE id = ?").run(id);
/** Wat de eigenaar koos, min waar Microsoft geen toestemming voor heeft. */
const MAG: [keyof Delen, Recht][] = [["mail", "Mail.Read"], ["agenda", "Calendars.Read"], ["contacten", "Contacts.Read"], ["taken", "Tasks.Read.All"], ["bestanden", "Sites.Read.All"]];
/** Wat er niet mee kan, omdat de beheerder daar geen toestemming voor gaf. */
export const watMist = (o: Over): string[] => { const mist = JSON.parse(o.mist) as Recht[]; return [...(mist.includes("User.Read.All") ? ["mensen"] : []), ...MAG.filter(([, recht]) => mist.includes(recht)).map(([deel]) => deel)]; };
export function watKan(o: Over): Delen { const d = delenVan(o), mist = JSON.parse(o.mist) as Recht[]; return { ...d, ...Object.fromEntries(MAG.map(([deel, recht]) => [deel, d[deel] && !mist.includes(recht)])) }; }
const vanaf = (d: Delen) => (d.vanaf ? Date.parse(d.vanaf) || 0 : 0);
const vertelEigenaar = (o: Over, titel: string, tekst: string, sleutel: string) => meld(OWNER_ID, "cloud.bedrijfover", { titel, tekst, link: LINK, sleutel: `bedrijfover:${o.koppeling_id}:${sleutel}`, eigen: true });

// ───────── Beginnen ─────────

export function maakKoppeling(eigenaar: number, soort: typeof BEDRIJF | typeof PERSOON, naam: string, v: Velden): string {
  const id = crypto.randomUUID(), nu = Date.now();
  db.prepare("INSERT INTO koppelingen (id, user_id, dienst, naam, velden, gedeeld, gemaakt, gelukt, fout) VALUES (?,?,?,?,?,0,?,?,NULL)").run(id, eigenaar, soort, naam.slice(0, 80), dicht(id, v), nu, nu); return id;
}
/** Er is akkoord. Loopt er al een voor hetzelfde bedrijf, dan gaat die verder met de nieuwe toegang. */
export function koppelBedrijf(eigenaar: number, v: Velden): void {
  const o = huidig(), r = o && rijVan(o);
  if (o && r) {
    if (veldenVan(r).tenant !== v.tenant) throw fout("Er loopt al een ander bedrijf. Rond dat eerst af.", 409);
    db.prepare("UPDATE koppelingen SET velden = ?, fout = NULL, gelukt = ? WHERE id = ?").run(dicht(r.id, v), Date.now(), r.id); vergeet(r.id);
    zetOver(o.koppeling_id, { wacht: 0, fout: null, ...(o.stand === "kiezen" || o.stand === "loopt" ? { gelezen: null } : {}) });
  } else db.transaction(() => {
    const id = maakKoppeling(eigenaar, BEDRIJF, "Microsoft 365", v), nu = Date.now();
    db.prepare("INSERT INTO bedrijf_over (koppeling_id, user_id, naam, stand, delen, tot, gemaakt) VALUES (?,?,'','lezen','{}',?,?)").run(id, eigenaar, nu + DUUR, nu);
    schrijf(eigenaar, { soort: "overzet-begin" });
  })();
  gauw();
}

/** De mensen van een gedeelde schijf die ook meekomen. Weten we het niet, dan alleen de eigenaar: liever te weinig dan te veel. */
function ledenVoor(s: Schijf): { id: number; beheer: boolean }[] {
  const daar = JSON.parse(s.leden) as string[], l = daar.length ? (db.prepare("SELECT DISTINCT user_id FROM bedrijf_over_mens WHERE koppeling_id = ? AND user_id IS NOT NULL AND doel IN ('nieuw','bestaand') AND stand <> '' AND extern IN (SELECT value FROM json_each(?))").pluck().all(s.koppeling_id, s.leden) as number[]).filter((id) => !postvak(id) && getUser(id)) : [];
  return (l.length ? l : [OWNER_ID]).map((id) => ({ id, beheer: id === OWNER_ID }));
}
export interface Begonnen { id: number; name: string; address: string; inviteUrl: string | null }
/** Zet neer wie er gekozen is en nog niet meedeed. `proef`: alleen deze persoon. Klopt er iets niet, dan verandert er niets. */
export function begin(req: FastifyRequest, o: Over, wie: number, proef?: number): Begonnen[] {
  const r = rijVan(o); if (!r) throw fout("De koppeling met Microsoft is weg. Begin opnieuw.", 409);
  const nieuw = mensenVan(o.koppeling_id, "AND stand='' AND doel <> 'niet' ORDER BY id").filter((m) => !proef || m.id === proef), schijven = proef ? [] : schijvenVan(o.koppeling_id, "AND stand='' AND doel <> 'niet' ORDER BY id");
  if (!nieuw.length && !schijven.length) throw fout("Kies eerst wie of wat er meekomt");
  const max = maxUsers(), erbij = nieuw.filter((m) => m.doel === "nieuw").length; if (max && countUsers() + erbij > max) throw fout(limitMessage(max), 409);
  const namen = new Set<string>(), klaar: Begonnen[] = [], welkomIn: [number, number[]][] = [];
  db.transaction(() => {
    for (const m of nieuw) {
      let id = m.user_id;
      if (m.doel === "bestaand") { if (!id || !(getUser(id) || postvak(id))) throw fout(`Kies bij ${m.naam} opnieuw van wie dit hier is`); }
      else {
        const k = keur(m.naam, m.lokaal); if (k.fout !== undefined || namen.has(k.localpart)) throw fout(`${m.naam}: ${k.fout ?? "dit adres staat twee keer in de lijst"}`); namen.add(k.localpart);
        if (m.doel === "postvak") { id = maakPostvak({ name: k.name, localpart: k.localpart, kind: "adres", members: [OWNER_ID] }); schrijf(wie, { soort: "postvak-bij", over: id }); }
        else { const p = maakPersoon(req, k.name, k.localpart, ""); id = p.id; klaar.push({ id, name: k.name, address: getUser(id)!.address, inviteUrl: p.inviteUrl }); schrijf(wie, { soort: "persoon-bij", over: id }); }
      }
      zetMens(m.id, { user_id: id, stand: "bezig", fout: null, wacht: 0, gekeken: null, klaargezet: null, verteld: null }); schrijf(wie, { soort: "overzet", over: id, detail: m.adres });
    }
    for (const s of schijven) {
      let id = s.user_id; const leden = ledenVoor(s);
      if (s.doel === "groep") { if (!id || !groep(id)) throw fout(`Kies bij ${s.naam} opnieuw de groep`); }
      else { id = maakGroep({ naam: s.naam.slice(0, 60), leden }); schrijf(wie, { soort: "groep-bij", over: id }); welkomIn.push([id, []]); }
      const lezer = maakKoppeling(id, PERSOON, `OneDrive, ${s.naam}`, { bedrijf: o.koppeling_id, schijf: s.extern }), hoofd = groepsmap(id);
      zetSchijf(s.id, { user_id: id, stand: "bezig", lezer_id: lezer, fout: null }); bijAanmelden.klaar(id, lezer);
      zetAan(lezer, s.doel === "groep" ? createFolder(id, hoofd, freeName(id, hoofd, s.naam, true)).id : hoofd);
    }
    // Wie later meekomt, kan ook bij de gedeelde schijven waar die daar bij kon.
    if (nieuw.length) for (const s of schijvenVan(o.koppeling_id, "AND stand='bezig' AND doel='nieuw'")) if (s.user_id && groep(s.user_id) && s.leden !== "[]") {
      const had = ledenVan(s.user_id), extra = ledenVoor(s).filter((l) => !had.some((h) => h.id === l.id)); if (!extra.length) continue;
      zetGroepsleden(s.user_id, [...had, ...extra]); welkomIn.push([s.user_id, had.map((l) => l.id)]);
    }
    zetOver(o.koppeling_id, { stand: "loopt", gestart: o.gestart ?? Date.now(), binnen: null });
  })();
  for (const [id, had] of welkomIn) welkom(id, had, wie);
  gauw(); return klaar;
}
/** Andere keuzes terwijl het loopt gelden meteen. */
export function nieuweDelen(o: Over, d: Delen) {
  const oud = delenVan(o); zetOver(o.koppeling_id, { delen: JSON.stringify(d), binnen: null }); if (o.stand !== "loopt") return;
  if (vanaf(oud) !== vanaf(d)) mailVanVoor(o.koppeling_id);
  db.prepare("UPDATE bedrijf_over_mens SET klaargezet = NULL WHERE koppeling_id = ? AND stand = 'bezig'").run(o.koppeling_id); gauw();
}
/** Meteen overal kijken, ook naar wat eerder niet lukte. */
export function nu(o: Over) {
  const r = rijVan(o); if (r?.fout) { db.prepare("UPDATE koppelingen SET fout = NULL WHERE id = ?").run(r.id); vergeet(r.id); }
  zetOver(o.koppeling_id, { binnen: null, wacht: 0, fout: null, ...(o.stand === "afronden" ? {} : { gelezen: null }) }); mailOpnieuw(o.koppeling_id);
  db.prepare("UPDATE bedrijf_over_mens SET gekeken = CASE WHEN gekeken IS NULL THEN NULL ELSE 1 END, wacht = 0 WHERE koppeling_id = ? AND stand = 'bezig'").run(o.koppeling_id);
  for (const { lezer_id: id } of [...mensenVan(o.koppeling_id, "AND stand='bezig'"), ...schijvenVan(o.koppeling_id, "AND stand='bezig'")]) if (id) { if (bestandBron(id)) kijkOpnieuw(id); if (bijhoudBron(id)) kijkNu(id); }
  gauw();
}

// ───────── Klaarzetten per persoon ─────────

const SOORTEN = ["agenda", "contacten", "taken"] as const;
/** Heeft deze persoon zelf al zijn Outlook of OneDrive gekoppeld, dan halen we dat niet nog een keer op. */
const doetZelf = (m: Mens, soort: "outlook" | "onedrive") => !!db.prepare("SELECT 1 FROM koppelingen WHERE user_id = ? AND dienst = ? AND instr(lower(naam), ?)").get(m.user_id, soort, m.adres);
async function zetKlaar(o: Over, k: Koppeling, m: Mens, d: Delen) {
  const klaar = () => zetMens(m.id, { klaargezet: Date.now() }); let id = m.lezer_id;
  // Een gedeeld postvak heeft hier alleen mail. En wie de koppeling zelf weghaalde, krijgt hem niet terug.
  if (postvak(m.user_id!) || (id && !leeft(id))) return klaar();
  const plekken = SOORTEN.some((s) => d[s]) && !doetZelf(m, "outlook"), bestanden = d.bestanden && !doetZelf(m, "onedrive") && (!!(id && bestandBron(id)) || await bestaat(k, `/users/${encodeURIComponent(m.extern)}/drive/root?$select=id`) === "ja");
  if (!id) { if (!plekken && !bestanden) return klaar(); db.transaction(() => { id = maakKoppeling(m.user_id!, PERSOON, `Microsoft 365, ${m.adres}`, { bedrijf: o.koppeling_id, gebruiker: m.extern }); zetMens(m.id, { lezer_id: id }); })(); }
  const waar = id!;
  if (bestanden) { if (!bestandBron(waar)) bijAanmelden.klaar(m.user_id!, waar); if (!bestandBron(waar)?.aan) zetAan(waar); } else if (bestandBron(waar)) zetUit(waar);
  if (plekken && !bijhoudBron(waar)) { beginBijhouden(m.user_id!, waar); gauwBijhouden(); }
  const b = bijhoudBron(waar); if (!b) return klaar();
  // Eerst moet er gelezen zijn welke agenda's er zijn; dat doet de ronde van bijhouden. Agenda's van een ander kiest iemand zelf.
  if (!b.gekeken) { if (b.fout) klaar(); return; }
  kiesPlekken(b, { aan: plekkenVan(waar).filter((p) => plekken && d[p.soort] && (p.voorstel || p.aan)).map((p) => p.id).slice(0, MAX_AAN) }); gauwBijhouden(); klaar();
}
/** Iedereen hoort dat zijn spullen hierheen komen, ook wie pas later voor het eerst inlogt. */
function vertelMensen(o: Over) {
  for (const m of mensenVan(o.koppeling_id, "AND stand <> '' AND verteld IS NULL AND doel IN ('nieuw','bestaand')")) if (m.user_id && !postvak(m.user_id) && getUser(m.user_id)?.status === "active") {
    meld(m.user_id, "cloud.overgezet", { titel: "Je mail en bestanden van Microsoft 365 komen hierheen", tekst: "De eigenaar van je cloud zet ze voor je over. Je hoeft niets te doen.", link: "instellingen/overgezet", sleutel: `overgezet:${m.id}`, eigen: true }); zetMens(m.id, { verteld: Date.now() });
  }
}

// ───────── Afronden ─────────

export function rondAf(o: Over) {
  zetOver(o.koppeling_id, { stand: "afronden", afronden: Date.now(), wacht: 0, fout: null }); mailLaatste(o.koppeling_id);
  for (const { lezer_id: id } of [...mensenVan(o.koppeling_id, "AND stand='bezig'"), ...schijvenVan(o.koppeling_id, "AND stand='bezig'")]) if (id) { if (bestandBron(id)) kijkOpnieuw(id); if (bijhoudBron(id)) kijkNu(id); }
  gauw();
}
/** Is alles er, sinds `na`? */
function allesBinnen(m: Pick<Mens, "lezer_id">, na: number): boolean {
  const id = m.lezer_id; if (!id || !leeft(id)) return true;
  const b = bijhoudBron(id); return helemaalBinnen(id, na) && (!b || !!b.fout || plekkenVan(id).every((p) => !p.aan || p.soort === "agenda" || !!p.fout || (p.gekeken ?? 0) >= na));
}
// Bewaar alleen totalen voordat de tijdelijke wachtrijen verdwijnen. Geen namen of inhoud.
const sleutel = (id: string) => `overzet-uitval:${id}`;
export function uitval(id: string): { mail: number; bestanden: number; bronnen: number } {
  return JSON.parse(getSetting(sleutel(id)) ?? '{"mail":0,"bestanden":0,"bronnen":0}');
}
function onthoud(x: Mens | Schijf, onvolledig = false) {
  const v = uitval(x.koppeling_id), id = x.lezer_id;
  if ("gezet" in x) v.mail += db.prepare("SELECT COUNT(*) FROM bedrijf_over_mail WHERE mens_id = ?").pluck().get(x.id) as number;
  if (id) v.bestanden += db.prepare("SELECT COUNT(*) FROM gdrive_ding WHERE koppeling_id = ? AND mee = 1 AND is_map = 0 AND hier <> 'weg' AND (gezet IS NULL OR gezet <> versie OR verplaatst = 1)").pluck().get(id) as number;
  if (onvolledig || x.fout || (id && (!leeft(id) || bestandBron(id)?.fout || bijhoudBron(id)?.fout || plekkenVan(id).some((p) => p.aan && p.fout)))) v.bronnen++;
  if (v.mail || v.bestanden || v.bronnen) setSetting(sleutel(x.koppeling_id), JSON.stringify(v));
}
/** De uitleesronde kan klaar zijn terwijl er wel uitzonderingen zijn. */
export function uitzonderingen(o: Over) {
  const id = o.koppeling_id, eerder = uitval(id);
  if (eerder.bronnen || eerder.mail || eerder.bestanden || watMist(o).some((k) => k === "mensen" || delenVan(o)[k as keyof Delen])) return true;
  if (db.prepare("SELECT 1 FROM bedrijf_over_mail WHERE opnieuw >= 9e15 AND mens_id IN (SELECT id FROM bedrijf_over_mens WHERE koppeling_id = ?) LIMIT 1").get(id)) return true;
  const ids = [...mensenVan(id, "AND stand='bezig'"), ...schijvenVan(id, "AND stand='bezig'")];
  if (ids.some((x) => x.fout)) return true;
  const lezers = JSON.stringify(ids.flatMap((x) => x.lezer_id ?? []));
  return !!db.prepare(`WITH ids AS (SELECT value AS id FROM json_each(?))
    SELECT 1 FROM gdrive_ding WHERE koppeling_id IN ids AND mee = 1 AND is_map = 0 AND keer >= 6
    UNION ALL SELECT 1 FROM gdrive_bron WHERE koppeling_id IN ids AND aan = 1 AND fout IS NOT NULL
    UNION ALL SELECT 1 FROM bijhouden_bron WHERE koppeling_id IN ids AND fout IS NOT NULL
    UNION ALL SELECT 1 FROM bijhouden_plek WHERE koppeling_id IN ids AND aan = 1 AND fout IS NOT NULL
    UNION ALL SELECT 1 FROM ids WHERE id NOT IN (SELECT id FROM koppelingen) LIMIT 1`).get(lezers);
}
const mensDicht = (m: Mens, onvolledig = false) => { onthoud(m, onvolledig); zetMens(m.id, { stand: "klaar", klaar: Date.now(), aantal: aantal(m.lezer_id) }); vergeetMail(m.id); if (m.lezer_id) weg(m.lezer_id); };
const schijfDicht = (s: Schijf, onvolledig = false) => { onthoud(s, onvolledig); zetSchijf(s.id, { stand: "klaar", klaar: Date.now(), aantal: aantal(s.lezer_id) }); if (s.lezer_id) weg(s.lezer_id); };
async function mensAf(m: Mens, toch: boolean) {
  const id = m.lezer_id; let fout = toch;
  if (id && leeft(id)) {
    for (const p of plekkenVan(id)) if (p.aan && p.soort === "agenda") try { await neemAgendaOver(p); } catch (e) { if (isNotLeader(e) || (e instanceof Later && !toch)) throw e; fout = true; /* wat er al is wordt een gewone agenda zodra de koppeling weg is */ }
  }
  db.transaction(() => { mensDicht(m, fout); })();
}
function sluit(o: Over, stand: "klaar" | "gestopt") {
  const r = rijVan(o), via = r && veldenVan(r)._via === "dienst";
  db.transaction(() => {
    for (const m of mensenVan(o.koppeling_id, "AND stand='bezig'")) mensDicht(m, true);
    for (const s of schijvenVan(o.koppeling_id, "AND stand='bezig'")) schijfDicht(s, true);
    weg(o.koppeling_id); vergeet(o.koppeling_id); zetOver(o.koppeling_id, { stand, klaar: Date.now(), fout: null });
    schrijf(o.user_id, { soort: "overzet-klaar", detail: o.naam });
  })();
  if (via) void laatLos(true).catch(() => undefined);
  gauwBijhouden();
}
/** Meteen ophouden. Wat er al is blijft staan. */
export const stop = (o: Over) => sluit(o, "gestopt");
export const tochAf = (o: Over) => klaarNu(o);
function klaarNu(o: Over) {
  const mensen = mensenVan(o.koppeling_id, "AND stand <> '' AND doel IN ('nieuw','bestaand')"); sluit(o, "klaar");
  const mis = uitzonderingen(o);
  vertelEigenaar(o, mis ? "Overgezet met uitzonderingen" : "Je bedrijf is overgezet", "Je cloud kan niet meer bij Microsoft 365. Alles wat is opgehaald staat hier.", "klaar");
  for (const m of mensen) if (m.user_id && !postvak(m.user_id)) meld(m.user_id, "cloud.overgezet", { titel: "Het overzetten van Microsoft 365 is afgerond", tekst: "Kijk of je niets mist. Nieuwe mail op je oude adres komt niet meer vanzelf mee.", link: "instellingen/overgezet", sleutel: `overgezet:${m.id}:klaar`, eigen: true });
}
async function afronden(o: Over) {
  const na = o.afronden!, toch = Date.now() - na > NIET_EEUWIG, d = watKan(o);
  for (const m of mensenVan(o.koppeling_id, "AND stand='bezig'")) if (toch || ((!d.mail || !m.user_id || mailKlaar(m, na)) && allesBinnen(m, na))) { await mensAf(m, toch); await adem(); }
  for (const s of schijvenVan(o.koppeling_id, "AND stand='bezig'")) if (toch || allesBinnen(s, na)) db.transaction(() => schijfDicht(s, toch))();
  if (!mensenVan(o.koppeling_id, "AND stand='bezig' LIMIT 1").length && !schijvenVan(o.koppeling_id, "AND stand='bezig' LIMIT 1").length) klaarNu(o);
}

// ───────── De ronde ─────────

let loopt: Promise<void> | null = null, nogEens = false, gekeurd = 0;
/** Eén ronde tegelijk. Loopt er al een, dan komt er meteen nog een achteraan. */
export function bedrijfRonde(): Promise<void> {
  if (loopt) { nogEens = true; return loopt; }
  return (loopt = (async () => { try { do { nogEens = false; await ronde(); } while (nogEens); } finally { loopt = null; } })());
}
export function gauw() { gekeurd = 0; setTimeout(() => void bedrijfRonde().catch((e) => console.error("bedrijf overzetten:", (e as Error).message)), 50).unref(); }
/** Meteen doen, vanaf het scherm Op de achtergrond. */
export function kickBedrijf() { const o = huidig(); if (o) nu(o); }

const metMail = (o: Over) => mensenVan(o.koppeling_id, "AND stand='bezig' AND user_id IS NOT NULL ORDER BY beurt, id").filter((m) => doetMee(m.user_id!, true));
function werkTeDoen(o: Over, t: number): boolean {
  return o.stand === "lezen" || o.stand === "afronden" || t > o.tot || ((o.stand === "loopt" || o.stand === "kiezen") && o.gelezen === null) || (o.stand === "loopt" && (!o.binnen || t - gekeurd > 10 * MIN || metMail(o).some((m) => !m.klaargezet || !m.verteld || (watKan(o).mail && mailAanDeBeurt(m, t)))));
}
async function ronde() {
  if (!runtime.isLeader() || blocked()) return;
  await laatLos();
  const o = huidig(), r = o && rijVan(o); if (!o) return;
  if (!r) return sluit(o, "gestopt"); // bij Koppelingen weggehaald
  vertelMensen(o);
  if (r.fout ? Date.now() > o.tot : o.wacht <= Date.now() && werkTeDoen(o, Date.now())) await zwaarRonde("bedrijfover", () => werk(o.koppeling_id));
}
async function werk(id: string) {
  const o = huidig(), r = o && rijVan(o); if (!o || !r || o.koppeling_id !== id) return;
  try {
    // De tijd is om. Wie nog niet begon is klaar; wie bezig is wordt netjes afgerond.
    if (Date.now() > o.tot && o.stand !== "afronden") { if (o.stand === "loopt" && !r.fout) rondAf(o); else sluit(o, "gestopt"); return; }
    if (r.fout) { if (Date.now() - o.tot > NIET_EEUWIG) sluit(o, "gestopt"); return; }
    const k = koppeling(o.user_id, id); await k.dienst.toegang!(id, k.velden); gekeurd = Date.now();
    if (o.gelezen === null && o.stand !== "afronden") {
      await lees(o, k, Date.now() - o.gemaakt < GEDULD.ms); zetOver(id, { fout: null });
    }
    if (o.stand === "lezen" || o.stand === "kiezen") return;
    const d = watKan(o), tot = Date.now() + 10 * MIN;
    if (o.stand === "loopt") for (const m of metMail(o)) if (!m.klaargezet) { try { await zetKlaar(o, k, m, d); } catch (e) { if (isNotLeader(e) || e instanceof Later || (e as { statusCode?: number }).statusCode === 401) throw e; zetMens(m.id, { fout: zin(e) }); } await adem(); }
    if (d.mail) for (const { id: wie } of metMail(o)) {
      const m = mensVan(wie); if (!m || m.stand !== "bezig" || !mailAanDeBeurt(m) || Date.now() > tot) continue;
      if (!runtime.isLeader() || huidig()?.stand !== o.stand) break;
      zetMens(m.id, { beurt: Date.now() }); await eenPostvak(k, m, { vanaf: vanaf(d), duur: BEURT });
      // Is iemand voor het eerst helemaal gelezen, dan is er voor die persoon nog veel te halen: meteen door met de volgende ronde.
      await adem();
    }
    const n = huidig(); if (!n || n.koppeling_id !== id) return;
    if (n.stand === "afronden") await afronden(n);
    else if (n.stand === "loopt" && !n.binnen && isBinnen(n, d)) { zetOver(id, { binnen: Date.now() }); const mis = uitzonderingen(n); vertelEigenaar(n, mis ? "Controleer je overstap" : "Alles van je bedrijf is binnen", mis ? "Er zijn uitzonderingen. Kijk wat er ontbreekt voordat je afrondt." : "Je cloud houdt het bij tot je het afrondt. Doe dat als iedereen hier werkt.", `binnen:${n.gestart}`); }
    if (n.fout) zetOver(id, { fout: null });
    if (n.stand === "loopt" && n.tot - Date.now() < 14 * DAG) vertelEigenaar(n, "Het overzetten stopt over twee weken", "Daarna kan je cloud niet meer bij Microsoft 365. Heb je langer nodig? Dan kun je het verlengen.", `bijna:${n.tot}`);
    if (d.mail && metMail(n).some((m) => mailAanDeBeurt(m))) nogEens = true;
  } catch (e) {
    if (isNotLeader(e)) throw e;
    if ((e as { statusCode?: number }).statusCode === 401 && Date.now() - o.gemaakt < GEDULD.ms) return zetOver(id, { wacht: Date.now() + 20_000 });
    if ((e as { pakket?: number }).pakket === 401) {
      if (db.prepare("UPDATE koppelingen SET fout = ? WHERE id = ? AND fout IS NULL").run((e as Error).message, id).changes) vertelEigenaar(o, "Microsoft laat je cloud er niet meer bij", (e as Error).message, `weg:${Date.now()}`); return;
    }
    zetOver(id, { wacht: Date.now() + (e instanceof Later ? e.seconden * 1000 : 10 * MIN), fout: zin(e) });
  }
}
/** Alles een keer binnen: elk postvak, elke agenda en elk bestand. */
function isBinnen(o: Over, d: Delen): boolean {
  const mensen = mensenVan(o.koppeling_id, "AND stand='bezig'"), schijven = schijvenVan(o.koppeling_id, "AND stand='bezig'");
  return (mensen.length > 0 || schijven.length > 0) && mensen.every((m) => !!m.klaargezet && (!d.mail || mailKlaar(m, 1)) && allesBinnen(m, 1)) && schijven.every((s) => allesBinnen(s, 1));
}
