/**
 * Vereniging: de leden, het bestuur, de contributie en berichten aan de leden. Het scherm is web/uitbreidingen/vereniging.js.
 *
 * - Een vereniging hangt aan een groep. Wat iemand mag volgt uit zijn functie in het bestuur (basis.ts, bestuur.ts).
 * - Gegevens van leden ziet alleen wie dat voor zijn functie nodig heeft. De eigenaar van de cloud niet, tenzij hij zelf in het bestuur zit.
 * - Wie weg is, blijft zo lang staan als bij Regels is gekozen; daarna wist de cloud zijn gegevens (ruim.ts).
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { FEATURES } from "../cluster/updates.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { ibanGoed, ibanSchoon } from "../facturen/rekenen.js";
import { registreerOnderdeel, requireOnderdeel } from "../gebruik/index.js";
import { alleGroepen, groep, ledenVan } from "../groepen/index.js";
import { groepenBlocked, maakGroep, welkom } from "../groepen/routes.js";
import { taalVoor } from "../taal/gebruiker.js";
import { mensen } from "../team/mensen.js";
import { OWNER_ID } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { csv } from "../werk/basis.js";
import { zoekbron } from "../zoeken.js";
import { boekjaar, DEEL, eindeNa, eis, fout, GELD_WAT, LEEG, logboek, magVan, MAG, mijnVerenigingen, naam, noteer, regelt, VERENIGING_FEATURE, vereniging, verenigingAan, verenigingDicht, zetVereniging, type Gegevens, type Mag } from "./basis.js";
import { benoem, eerder, functie, functies, maakFuncties, mijnFuncties, sluitFunctie, stopTermijn, vertaler, wijzigTermijn, zetFunctie, zittend } from "./bestuur.js";
import { lidMagWeg } from "./contributie.js";
import { contributieRoutes } from "./geldroutes.js";
import { leesIn } from "./inlezen.js";
import { blijft, gooiWeg, heet, kortLid, leesLid, lid, maakLid, sluitSoort, soorten, teamsVan, telLeden, toonLid, TOON, wijzigLid, zegOp, zetSoort, zoekLeden, type Lid, type LidIn, type LidRij, type SoortIn, type Toon } from "./leden.js";
import { afmeldPaginas, postRoutes } from "./postroutes.js";
import { aftredend, laatGaan, lopend, om, rol } from "./overdracht.js";
import { spullenVan } from "./spullen.js";
import { wisselRoutes } from "./wisselroutes.js";
import { wisVereniging } from "./ruim.js";

FEATURES.push(VERENIGING_FEATURE);
registreerOnderdeel({ id: DEEL, naam: "Vereniging", uitleg: "De ledenlijst, het bestuur en wat er elk jaar terugkomt, voor een club of stichting.", voor: ["vereniging"], icoon: "personen", scherm: true,
  kan: ["Leden bijhouden, met soorten, teams en opzeggen", "Elke functie in het bestuur ziet alleen wat nodig is", "Een lijst uit een ander programma inlezen"],
  gegevens: "Alles blijft in je eigen cloud. Alleen het bestuur ziet de leden, ieder wat bij zijn functie hoort.",
});
registreerVertrek({ id: DEEL, naam: "Vereniging", eigen: true, wissen: (wie) => {
  // De groep van een vereniging gaat pas weg als de vereniging zelf is gesloten: anders is met één knop de hele ledenlijst weg.
  const v = vereniging(wie); if (v) throw fout(409, `Dit is het bestuur van ${v.naam}. Sluit eerst de vereniging, bij de instellingen van Vereniging.`);
  db.prepare("UPDATE vereniging_termijnen SET einde = COALESCE(einde, ?), user_id = NULL WHERE user_id = ?").run(dagHier(), wie);
} });
zoekbron({ soort: DEEL, titel: "Leden", icoon: "personen", async zoek(me, woorden, aantal, vanaf) {
  if (!verenigingAan(me)) return { totaal: 0, items: [] };
  const van = mijnVerenigingen(me).filter((v) => magVan(me, v.id).has("leden-zien")), uit = await Promise.all(van.map((v) => zoekLeden(v, { q: woorden.join(" "), aantal: aantal + vanaf, vanaf: 0 })));
  return { totaal: uit.reduce((n, u) => n + u.totaal, 0), items: uit.flatMap((u, i) => u.items.map((l) => ({ id: l.id, titel: heet(l), sub: van.length > 1 ? van[i].naam : l.plaats, naar: `#deel/${DEEL}/leden/${l.id}` }))).slice(vanaf, vanaf + aantal) };
} });

// ───────── Wat er binnenkomt ─────────
const dag = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, magLeeg = (s: object) => ({ ...s, nullable: true /* met anyOf maakt Fastify van niets een 0 */ }), v = integer(1), ja = { type: "boolean" };
const LID = { nummer: integer(1, 999_999_999), voor: string(100), tussen: string(30), achter: string(100), geboren: magLeeg(dag), mail: string(200), telefoon: string(40), ouder: string(100), oudermail: string(200), oudertelefoon: string(40), straat: string(200), postcode: string(12), plaats: string(100), land: string(60),
  soort_id: magLeeg(integer(1)), teams: list(string(60), 20), sinds: dag, iban: string(50), tenaam: string(70), wijze: { enum: ["zelf", "incasso"] }, mandaat: string(35), mandaat_op: magLeeg(dag), nieuws: ja, notitie: string(4000), velden: { type: "object", maxProperties: 30, additionalProperties: string(300) } };
const SOORT = { naam: string(60), bedrag: integer(0, 1e7), vanaf: magLeeg(integer(0, 120)), tot: magLeeg(integer(0, 120)) };
const GEGEVENS = { kvk: string(12), mail: string(200), telefoon: string(40), site: string(200), straat: string(200), postcode: string(12), plaats: string(100), iban: string(50), tenaam: string(70), incassant: string(35), boekjaar: integer(1, 12),
  opzeg: object({ weken: integer(0, 26), einde: { enum: ["boekjaar", "maand", "direct"] } }, ["weken", "einde"]), velden: list(object({ id: string(12), naam: string(40) }, ["naam"]), 20) };
const FUNCTIE = { naam: string(60), mag: list({ enum: [...MAG] }, MAG.length) };
type Id = { Params: { id: number } };
const id = { type: "object", properties: { id: integer(1) }, required: ["id"] };

export async function verenigingRoutes(app: FastifyInstance) {
  await app.register(async (s) => afmeldPaginas(s));
  await app.register(beheer);
}

async function beheer(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", requireOnderdeel(DEEL));
  app.addHook("preHandler", async (_req, reply) => { const why = verenigingDicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });
  const metV = object({ v }, ["v"]);

  /** Welke verenigingen er zijn, en alles wat het scherm van de open vereniging nodig heeft. */
  app.get<{ Querystring: { v?: number } }>("/api/vereniging", { schema: { querystring: object({ v }) } }, async (req) => {
    const ik = uid(req), eigenaar = ik === OWNER_ID, lijst = mijnVerenigingen(ik), er = lijst.find((x) => x.id === req.query.v) ?? lijst.find((x) => magVan(ik, x.id).size) ?? lijst[0], basis = { lijst: lijst.map(({ id: i, naam: n }) => ({ id: i, naam: n })), eigenaar };
    if (!er) return { ...basis, deze: null, ...(eigenaar ? { mensen: mensen(), groepen: alleGroepen().filter((g) => g.soort !== "gezin").map((g) => ({ id: g.id, naam: g.naam })), ik } : {}) };
    const mag = magVan(ik, er.id), t = mag.has("leden-zien") ? await telLeden(er) : null;
    return { ...basis, deze: { id: er.id, naam: er.naam, mag: [...mag], regelt: regelt(ik, er.id), functies: mijnFuncties(ik, er.id).map((f) => f.naam), wissel: lopend(er.id).filter((o) => rol(ik, o)).map((o) => { const { van, naar, f } = om(o); return { id: o.id, functie: f.naam, van: van.naam, naar: naar.naam, rol: rol(ik, o), dag: o.dag, weg: !!van.einde }; }), aftredend: mag.has("bestuur") ? aftredend(er.id).map((t) => ({ functie: functie(t.functie_id)?.naam ?? "", naam: t.naam, tot: t.tot })) : [], boekjaar: boekjaar(dagHier(), er.gegevens.boekjaar), gegevens: veilig(er.gegevens, mag), soorten: soorten(er.id), teams: t ? await teamsVan(er) : [], tel: t, vandaag: dagHier() } };
  });
  /** Het nummer van de rekening is alleen voor wie erover gaat. */
  const veilig = (g: Gegevens, mag: Set<Mag>) => (mag.has("geld-zien") || mag.has("bestuur") ? g : { ...g, iban: "", tenaam: "", incassant: "" });

  app.post<{ Body: { naam: string; groep?: number; bestuur: { wie: number; functie: number }[] } }>("/api/vereniging", { preHandler: requireOwner, schema: { body: object({ naam: string(80), groep: integer(1), bestuur: list(object({ wie: integer(1), functie: integer(0, 10) }, ["wie", "functie"]), 20) }, ["naam", "bestuur"]) } }, async (req) => {
    const ik = uid(req), b = req.body, n = b.naam.trim(), t = vertaler(taalVoor(ik)), dicht = groepenBlocked(); if (dicht) throw fout(503, dicht); if (!n) throw fout(400, "Geef de vereniging een naam");
    if (b.groep !== undefined && (!groep(b.groep) || vereniging(b.groep))) throw fout(409, "Deze groep is er niet meer, of hoort al bij een vereniging"); if (!b.bestuur.length && b.groep === undefined) throw fout(400, "Kies minstens één persoon voor het bestuur");
    const kan = new Set(mensen().map((m) => m.id)); if (b.bestuur.some((x) => !kan.has(x.wie))) throw fout(400, "Kies mensen met een account in deze cloud");
    const had = b.groep === undefined ? [] : ledenVan(b.groep).map((l) => l.id), nieuw = db.transaction(() => {
      const g = b.groep ?? maakGroep({ naam: n, soort: "groep", leden: [...new Set(b.bestuur.map((x) => x.wie))].map((wie) => ({ id: wie, beheer: false })), delen: ["file", "calendar"] }), nu = Date.now();
      db.prepare("INSERT INTO verenigingen (groep_id, naam, gegevens, gemaakt, gewijzigd) VALUES (?,?,?,?,?)").run(g, n, JSON.stringify({}), nu, nu); maakFuncties(g, t);
      for (const [naam_, bedrag, vanaf, tot] of [["Lid", 0, 18, null], ["Jeugdlid", 0, null, 17], ["Erelid", 0, null, null]] as const) zetSoort(g, { naam: t(naam_), bedrag, vanaf, tot });
      noteer(g, ik, "gemaakt"); const f = functies(g); for (const x of b.bestuur) if (f[x.functie] && !zittend(g, f[x.functie].id).some((y) => y.user_id === x.wie)) benoem(ik, g, { functie: f[x.functie].id, wie: x.wie }); return g;
    })();
    welkom(nieuw, had, ik); return { id: nieuw };
  });
  app.patch<{ Body: { v: number; naam?: string; gegevens?: Partial<Omit<Gegevens, "velden"> & { velden: { id?: string; naam: string }[] }> } }>("/api/vereniging", { schema: { body: object({ v, naam: string(80), gegevens: object(GEGEVENS) }, ["v"]) } }, async (req) => {
    const ik = uid(req), er = eis(ik, req.body.v), mag = magVan(ik, er.id), g = req.body.gegevens ?? {}, geld = ["iban", "tenaam", "incassant"], anders = Object.keys(g);
    if (!mag.has("bestuur") && (req.body.naam !== undefined || anders.some((k) => !geld.includes(k)) || !mag.has("geld"))) throw fout(403, "Met jouw functie in het bestuur wijzig je dit niet");
    const n = req.body.naam === undefined ? er.naam : req.body.naam.trim(); if (!n) throw fout(400, "Geef de vereniging een naam");
    if (g.iban !== undefined) { g.iban = ibanSchoon(g.iban); if (g.iban && !ibanGoed(g.iban)) throw fout(400, "Dit IBAN klopt niet. Kijk het nog eens na."); }
    if (g.incassant !== undefined) { g.incassant = ibanSchoon(g.incassant); if (g.incassant && !/^NL\d{2}ZZZ\d{12}$/.test(g.incassant)) throw fout(400, "Een incassant-ID uit Nederland begint met NL, dan twee cijfers, ZZZ en nog twaalf cijfers. Hij staat in je contract met de bank."); }
    const velden = g.velden?.map((x) => ({ id: er.gegevens.velden.find((y) => y.id === x.id)?.id ?? Math.random().toString(36).slice(2, 10), naam: x.naam.trim() })).filter((x) => x.naam);
    const straks = { ...LEEG, ...er.gegevens, ...Object.fromEntries(Object.entries(g).map(([k, w]) => [k, typeof w === "string" ? w.trim() : w])), ...(velden ? { velden } : {}) } as Gegevens;
    db.transaction(() => { zetVereniging(er.id, n, straks); if (straks.iban !== er.gegevens.iban) noteer(er.id, ik, "rekening"); })(); return { ok: true };
  });
  /** Alles van de vereniging weg: leden, functies en contributie. De groep zelf blijft, met zijn mappen en agenda's. */
  app.delete<{ Body: { v: number; confirm: string } }>("/api/vereniging", { schema: { body: object({ v, confirm: string(120) }, ["v", "confirm"]) } }, async (req) => {
    const ik = uid(req), er = eis(ik, req.body.v); if (!regelt(ik, er.id)) throw fout(403, "Met jouw functie in het bestuur wijzig je dit niet"); if (req.body.confirm.trim().toLowerCase() !== er.naam.toLowerCase()) throw fout(400, `Typ ter bevestiging de naam ${er.naam}`);
    wisVereniging(er.id); return { ok: true };
  });

  // ───────── Leden ─────────
  app.get<{ Querystring: { v: number; toon?: Toon; q?: string; soort?: number; team?: string; aantal?: number; vanaf?: number } }>("/api/vereniging/leden", { schema: { querystring: object({ v, toon: { enum: [...TOON] }, q: string(200), soort: integer(1), team: string(60), aantal: integer(1, 100), vanaf: integer(0) }, ["v"]) } }, async (req) => {
    const er = eis(uid(req), req.query.v, "leden-zien"), r = await zoekLeden(er, { ...req.query, aantal: req.query.aantal ?? 25, vanaf: req.query.vanaf ?? 0 }), s = soorten(er.id, true); return { totaal: r.totaal, items: r.items.map((l) => kortLid(l, s)) };
  });
  const eenLid = (req: FastifyRequest, wil: Mag = "leden"): { ik: number; l: Lid; er: ReturnType<typeof eis> } => { const ik = uid(req), l = lid((req.params as { id: number }).id); if (!l || !mijnVerenigingen(ik).some((x) => x.id === l.groep_id)) throw fout(404, "Dit lid is er niet meer"); return { ik, l, er: eis(ik, l.groep_id, wil) }; };
  const heel = (ik: number, l: Lid) => ({ ...toonLid(l, magVan(ik, l.groep_id), soorten(l.groep_id, true)), eindeBij: eindeNa(dagHier(), vereniging(l.groep_id)!.gegevens), logboek: magVan(ik, l.groep_id).has("leden") ? logboek(l.groep_id, l.id, 20).filter((r) => !GELD_WAT.has(r.wat) || magVan(ik, l.groep_id).has("geld-zien")).slice(0, 8) : [] });
  app.post<{ Body: LidIn & { v: number } }>("/api/vereniging/leden", { schema: { body: object({ v, ...LID }, ["v"]) } }, async (req) => {
    const ik = uid(req), { v: van, ...w } = req.body, er = eis(ik, van, "leden"); return db.transaction(() => { const nieuw = maakLid(er, w); noteer(er.id, ik, "nieuw", {}, nieuw); return heel(ik, lid(nieuw)!); })();
  });
  app.get<Id>("/api/vereniging/leden/:id", { schema: { params: id } }, async (req) => { const { ik, l } = eenLid(req, "leden-zien"); return heel(ik, l); });
  app.patch<Id & { Body: LidIn }>("/api/vereniging/leden/:id", { schema: { params: id, body: object(LID) } }, async (req) => {
    const { ik, l, er } = eenLid(req); if (l.gewist) throw fout(409, "De gegevens van dit lid zijn al gewist");
    db.transaction(() => { const w = wijzigLid(er, l, req.body); if (w.length) noteer(er.id, ik, "gewijzigd", { velden: w }, l.id); })(); return heel(ik, lid(l.id)!);
  });
  app.delete<Id>("/api/vereniging/leden/:id", { schema: { params: id } }, async (req) => { const { ik, l } = eenLid(req); db.transaction(() => { lidMagWeg(l.id); gooiWeg(ik, l); })(); return { ok: true }; });
  app.post<Id & { Body: { op: string; tot?: string; reden?: string } }>("/api/vereniging/leden/:id/opzeggen", { schema: { params: id, body: object({ op: dag, tot: dag, reden: string(300) }, ["op"]) } }, async (req) => { const { ik, l } = eenLid(req); if (l.gewist) throw fout(409, "De gegevens van dit lid zijn al gewist"); zegOp(ik, l, req.body); return heel(ik, lid(l.id)!); });
  app.post<Id & { Body: { sinds?: string } }>("/api/vereniging/leden/:id/blijft", { schema: { params: id, body: object({ sinds: dag }) } }, async (req) => { const { ik, l } = eenLid(req); blijft(ik, l, req.body.sinds); return heel(ik, lid(l.id)!); });
  /** Wanneer het lidmaatschap stopt als de opzegging op deze dag kwam. */
  app.get<Id & { Querystring: { op: string } }>("/api/vereniging/leden/:id/einde", { schema: { params: id, querystring: object({ op: dag }, ["op"]) } }, async (req) => { const { er } = eenLid(req); return { tot: eindeNa(req.query.op, er.gegevens) }; });
  /** Iedereen van wie de leeftijd niet meer bij de soort past, in één keer goed. */
  app.post<{ Body: { v: number } }>("/api/vereniging/leeftijden", { schema: { body: metV } }, async (req) => {
    const ik = uid(req), er = eis(ik, req.body.v, "leden"), alle = soorten(er.id), { items } = await zoekLeden(er, { toon: "nakijken", aantal: 5000, vanaf: 0 }); let n = 0;
    db.transaction(() => { for (const l of items) { if (!kortLid(l, alle).mist.includes("leeftijd")) continue; const soort = alle.find((s) => passend(s, l)); if (soort) { wijzigLid(er, l, { soort_id: soort.id }); noteer(er.id, ik, "soort", { naam: soort.naam }, l.id); n++; } } })(); return { aantal: n };
  });
  const passend = (s: { vanaf: number | null; tot: number | null; id: number }, l: Lid) => (s.vanaf !== null || s.tot !== null) && !kortLid({ ...l, soort_id: s.id }, soorten(l.groep_id)).mist.includes("leeftijd");
  app.post<{ Body: { v: number; tekst: string; bewaar?: boolean } }>("/api/vereniging/inlezen", { bodyLimit: 12 * 1024 ** 2, schema: { body: object({ v, tekst: { type: "string", minLength: 1, maxLength: 6_000_000 }, bewaar: ja }, ["v", "tekst"]) } }, async (req) => { const ik = uid(req); return leesIn(ik, eis(ik, req.body.v, "leden"), req.body.tekst, req.body.bewaar === true); });
  /** De hele lijst als bestand. Dat staat in het logboek: het is het meest gevoelige wat een vereniging heeft. */
  app.get<{ Querystring: { v: number; oud?: "1" } }>("/api/vereniging/leden.csv", { schema: { querystring: object({ v, oud: { enum: ["1"] } }, ["v"]) } }, async (req, reply) => {
    const ik = uid(req), er = eis(ik, req.query.v, "leden"), z = vertaler(taalVoor(ik)), s = new Map(soorten(er.id, true).map((x) => [x.id, x.naam]));
    const l = (db.prepare(`SELECT * FROM vereniging_leden WHERE groep_id = ? AND gewist IS NULL ${req.query.oud ? "" : "AND (tot IS NULL OR tot >= ?)"} ORDER BY achter COLLATE NOCASE, voor COLLATE NOCASE, id`).all(...(req.query.oud ? [er.id] : [er.id, dagHier()])) as LidRij[]).map(leesLid); noteer(er.id, ik, "lijst-opgehaald", { aantal: l.length });
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="leden-${dagHier()}.csv"`).header("Cache-Control", "no-store").send(csv([
      [z("Lidnummer"), z("Voornaam"), z("Tussenvoegsel"), z("Achternaam"), z("Geboortedatum"), z("E-mailadres"), z("Telefoon"), z("Ouder"), z("E-mailadres ouder"), z("Telefoon ouder"), z("Straat"), z("Postcode"), z("Plaats"), z("Land"), z("Soort lid"), z("Teams"), z("Lid sinds"), z("Lid tot"), "IBAN", z("Tenaamstelling"), z("Betaalwijze"), z("Machtiging"), z("Datum machtiging"), z("Notitie"), ...er.gegevens.velden.map((x) => x.naam)],
      ...l.map((x) => [x.nummer, x.voor, x.tussen, x.achter, x.geboren ?? "", x.mail, x.telefoon, x.ouder, x.oudermail, x.oudertelefoon, x.straat, x.postcode, x.plaats, x.land, s.get(x.soort_id ?? 0) ?? "", x.teams.join(", "), x.sinds, x.tot ?? "", x.iban, x.tenaam, x.wijze === "incasso" ? z("Incasso") : z("Zelf overmaken"), x.mandaat, x.mandaat_op ?? "", x.notitie, ...er.gegevens.velden.map((f) => x.velden[f.id] ?? "")])]));
  });
  app.post<{ Body: SoortIn & { v: number } }>("/api/vereniging/soorten", { schema: { body: object({ v, ...SOORT }, ["v", "naam", "bedrag", "vanaf", "tot"]) } }, async (req) => { const { v: van, ...s } = req.body, er = magSoort(req, van); return { id: zetSoort(er.id, s) }; });
  app.put<Id & { Body: SoortIn & { v: number } }>("/api/vereniging/soorten/:id", { schema: { params: id, body: object({ v, ...SOORT }, ["v", "naam", "bedrag", "vanaf", "tot"]) } }, async (req) => { const { v: van, ...s } = req.body, er = magSoort(req, van); zetSoort(er.id, s, req.params.id); return { ok: true }; });
  app.delete<Id & { Body: { v: number } }>("/api/vereniging/soorten/:id", { schema: { params: id, body: metV } }, async (req) => { sluitSoort(magSoort(req, req.body.v).id, req.params.id); return { ok: true }; });
  /** Wat lid zijn kost gaat over geld en over leden: wie een van de twee doet, mag het aanpassen. */
  const magSoort = (req: FastifyRequest, van: number) => { const ik = uid(req), er = eis(ik, van), m = magVan(ik, van); if (!m.has("geld") && !m.has("leden") && !m.has("bestuur")) throw fout(403, "Met jouw functie in het bestuur wijzig je dit niet"); return er; };

  await contributieRoutes(app);
  await postRoutes(app);
  await wisselRoutes(app);

  // ───────── Bestuur ─────────
  app.get<{ Querystring: { v: number } }>("/api/vereniging/bestuur", { schema: { querystring: metV } }, async (req) => {
    const ik = uid(req), er = eis(ik, req.query.v), r = regelt(ik, er.id), f = functies(er.id), z = zittend(er.id), kan = new Set(mensen().map((m) => m.id)), in_ = new Set(ledenVan(er.id).map((l) => l.id)), wissels = lopend(er.id).filter((o) => rol(ik, o));
    const toon = (t: (typeof z)[number]) => ({ id: t.id, functie: t.functie_id, wie: t.user_id, naam: t.user_id === null ? t.naam : naam(t.user_id), van: t.van, tot: t.tot, einde: t.einde, ik: t.user_id === ik, wissel: wissels.find((o) => o.van_termijn === t.id || o.naar_termijn === t.id)?.id ?? null, ...(r && !t.einde && t.user_id !== null ? { deelt: spullenVan(er.id, t.user_id).length } : {}) });
    return { regelt: r, functies: f.map((x) => ({ id: x.id, naam: x.naam, mag: x.mag, wie: z.filter((t) => t.functie_id === x.id).map(toon) })), eerder: eerder(er.id).slice(0, 30).map((t) => ({ ...toon(t), functienaam: functie(t.functie_id)?.naam ?? "" })), zonder: ledenVan(er.id).filter((l) => !z.some((t) => t.user_id === l.id)).map((l) => ({ id: l.id, naam: naam(l.id) })), mensen: r ? mensen().filter((m) => kan.has(m.id)).map((m) => ({ ...m, erin: in_.has(m.id) })) : [], logboek: r && magVan(ik, er.id).size ? logboek(er.id).filter((x) => LOG_BESTUUR.has(x.wat)).slice(0, 20) : [] };
  });
  const LOG_BESTUUR = new Set(["functie-bij", "functie-af", "overgedragen", "gemaakt", "rekening", "ingelezen", "lijst-opgehaald", "lid-weg", "gewist"]);
  app.post<{ Body: { v: number; functie: number; wie: number; van?: string; tot?: string | null } }>("/api/vereniging/bestuur", { schema: { body: object({ v, functie: integer(1), wie: integer(1), van: dag, tot: magLeeg(dag) }, ["v", "functie", "wie"]) } }, async (req) => {
    const ik = uid(req), er = eis(ik, req.body.v), had = ledenVan(er.id).map((l) => l.id), nieuw = benoem(ik, er.id, req.body); welkom(er.id, had, ik); return { id: nieuw };
  });
  app.patch<Id & { Body: { van?: string; tot?: string | null } }>("/api/vereniging/bestuur/:id", { schema: { params: id, body: object({ van: dag, tot: magLeeg(dag) }) } }, async (req) => { wijzigTermijn(uid(req), req.params.id, req.body); return { ok: true }; });
  app.post<Id & { Body: { uit?: boolean; bewaar?: boolean } }>("/api/vereniging/bestuur/:id/stop", { schema: { params: id, body: object({ uit: ja, bewaar: ja }) } }, async (req) => { const { uit, bewaar } = req.body; if (uit) laatGaan(uid(req), req.params.id, bewaar !== false, true); else stopTermijn(uid(req), req.params.id); return { ok: true }; });
  const magRegelen = (req: FastifyRequest, van: number) => { const ik = uid(req), er = eis(ik, van); if (!regelt(ik, er.id)) throw fout(403, "Met jouw functie in het bestuur wijzig je dit niet"); return er; };
  app.post<{ Body: { v: number; naam: string; mag: Mag[] } }>("/api/vereniging/functies", { schema: { body: object({ v, ...FUNCTIE }, ["v", "naam", "mag"]) } }, async (req) => ({ id: zetFunctie(magRegelen(req, req.body.v).id, req.body) }));
  app.put<Id & { Body: { v: number; naam: string; mag: Mag[] } }>("/api/vereniging/functies/:id", { schema: { params: id, body: object({ v, ...FUNCTIE }, ["v", "naam", "mag"]) } }, async (req) => { zetFunctie(magRegelen(req, req.body.v).id, req.body, req.params.id); return { ok: true }; });
  app.delete<Id & { Body: { v: number } }>("/api/vereniging/functies/:id", { schema: { params: id, body: metV } }, async (req) => { const er = magRegelen(req, req.body.v); if (functie(req.params.id)?.groep_id !== er.id) throw fout(404, "Deze functie is er niet meer"); sluitFunctie(req.params.id); return { ok: true }; });
}
