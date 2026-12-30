/**
 * Tickets: iets melden of vragen, en bijhouden tot het opgelost is. Voor IT, en net zo goed voor personeelszaken of het gebouw: elk heeft een eigen loket.
 * Het scherm is web/uitbreidingen/tickets.js.
 *
 * - Iedereen in de cloud meldt en volgt zijn eigen tickets. Wie achter een loket zit ziet alles van dat loket (basis.ts). De eigenaar regelt de loketten, maar
 *   leest niet mee bij een loket met een eigen groep waar hij niet in zit.
 * - Een storing, een vraag, een probleem (de oorzaak achter meer storingen) en een wijziging zijn allemaal tickets, met dezelfde schermen.
 * - Wie geen account heeft, zoals een klant, meldt iets met een link of een mail, als de eigenaar dat bij een loket openzet (buiten.ts, paginas.ts, post.ts).
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { blocked as bestandenDicht } from "../bestanden/basis.js";
import { childByName, createFolder } from "../bestanden/store.js";
import { erNog, HOE, meesturen, stuur, type Hoe, type Keuze as Mee } from "../chat/bijlagen.js";
import { FEATURES } from "../cluster/updates.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { onderdeelAan, registreerOnderdeel, requireOnderdeel } from "../gebruik/index.js";
import { alleGroepen, gast } from "../groepen/index.js";
import { perWoord, zoekbron, zoekIn } from "../zoeken.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { plat } from "../plat.js";
import { beslissers, collegas, mensen } from "../team/mensen.js";
import { OWNER_ID } from "../users.js";
import { verwijzingenNaar } from "../verwijzen.js";
import { registreerVertrek } from "../vertrek/index.js";
import { kijker, zoekWijzer } from "../wegwijzer/index.js";
import { csv } from "../werk/basis.js";
import { achter, begin, behandelaars, behandelt, DEEL, fout, IS_OPEN, isOpen, keuzes, lezers, loket, loketten, magZien, mijnLoketten, naam, OPEN, rij, SOORTEN, STANDEN, ticketsAan, ticketsDicht, TICKETS_FEATURE, wieIs, zetKeuze, zichtSql, zie, type Keuze, type Soort, type Stand, type Ticket } from "./basis.js";
import { buitenDicht, buitenVan, klantVan, maakBuiten } from "./buiten.js";
import { buitenRoutes, contact } from "./buitenroutes.js";
import { csvRijen, cijfers } from "./cijfers.js";
import { dienstWeg } from "./dienst.js";
import { dienstRoutes, dienstStand } from "./dienstroutes.js";
import { dingenBij, goed, kiesbaar, zoekDing } from "./dingen.js";
import { aanMij, beslistOver, geefAkkoord, maakTicket, melderZegt, trekAkkoordIn, vraagAkkoord, wijzig, zegIets, type Ding, type Nieuw, type Wijzig } from "./opslag.js";
import { DUREN, regels, zetRegels, type Regels } from "./tijden.js";
import { herreken, wis } from "./vanzelf.js";

FEATURES.push(TICKETS_FEATURE);
registreerOnderdeel({ id: DEEL, naam: "Tickets", uitleg: "Iets melden of vragen bij IT of een ander loket, en volgen tot het is opgelost.", voor: ["bedrijf"], icoon: "hulp", scherm: true,
  kan: ["Een storing of vraag melden en het verloop zien", "Tickets verdelen, met afgesproken tijden en akkoord", "Zien wat vaak misgaat en wat op tijd klaar is"],
  gegevens: "Alles blijft in je eigen cloud. Alleen wie achter het loket zit leest mee.",
});
registreerVertrek({ id: DEEL, naam: "Tickets", eigen: true, wissen: (wie) => {
  // Wat iemand schreef hoort bij het ticket en blijft; zijn naam gaat eraf. Wat hij nog zou oplossen, ligt weer open voor de anderen.
  db.prepare(`UPDATE tickets SET stand = 'nieuw' WHERE wie = ? AND stand = 'bezig'`).run(wie);
  for (const k of ["melder", "door", "wie", "akkoord_door"]) db.prepare(`UPDATE tickets SET ${k} = NULL WHERE ${k} = ?`).run(wie);
  db.prepare("UPDATE ticket_regels SET wie = NULL WHERE wie = ?").run(wie); db.prepare("UPDATE ticket_stappen SET door = NULL WHERE door = ?").run(wie);
  for (const t of ["ticket_mensen", "ticket_gezien"]) db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(wie);
  db.prepare("DELETE FROM ticket_bijlagen WHERE van = ?").run(wie); dienstWeg(wie);
} });

const WAAR = "instr(plat(concat_ws(' ', t.id, t.titel, t.tekst, t.oplossing, (SELECT concat_ws(' ', b.naam, b.mail, b.telefoon) FROM ticket_buiten b WHERE b.ticket_id = t.id))), ?)";
zoekbron({ soort: DEEL, zakelijk: true, titel: "Tickets", icoon: "hulp", zoek(me, woorden, aantal, vanaf) {
  if (!ticketsAan(me)) return { totaal: 0, items: [] };
  const w = perWoord(WAAR, woorden), waar = `${zichtSql(me)} AND ${w.sql}`, n = db.prepare(`SELECT COUNT(*) FROM tickets t WHERE ${waar}`).pluck().get(...w.params) as number;
  return { totaal: n, items: (db.prepare(`SELECT * FROM tickets t WHERE ${waar} ORDER BY t.stand IN ${OPEN} DESC, t.gewijzigd DESC LIMIT ? OFFSET ?`).all(...w.params, aantal, vanaf) as Ticket[]).map((t) => ({ id: t.id, titel: t.titel, sub: `${t.id}`, datum: t.gemaakt, naar: `#deel/${DEEL}/${t.id}` })) };
} });

// ───────── Laten zien ─────────
type Gelezen = Ticket & { gezien: number | null; laatst: number | null; klant: string | null; verdacht: number | null };
/** Wie het meldde. Zonder account heeft iemand geen nummer, wel een naam. */
const melderVan = (t: Ticket, klant: string | null | undefined) => (t.melder === null && klant ? { id: null, naam: klant, buiten: true } : wieIs(t.melder));
/** Het laatste wat een ander erbij schreef: is dat nieuwer dan de laatste keer dat je keek, dan valt het op in de lijst. */
const nieuwSql = (ik: number) => `(SELECT g.tijd FROM ticket_gezien g WHERE g.ticket_id = t.id AND g.user_id = ${ik}) AS gezien, (SELECT MAX(r.tijd) FROM ticket_regels r WHERE r.ticket_id = t.id AND r.wie IS NOT ${ik} AND (r.soort <> 'notitie' OR t.loket IN (${mijnLoketten(ik).join(",") || "-1"}) OR t.wie = ${ik})) AS laatst, (SELECT b.naam FROM ticket_buiten b WHERE b.ticket_id = t.id) AS klant, (SELECT b.verdacht FROM ticket_buiten b WHERE b.ticket_id = t.id) AS verdacht`;
const kort = (ik: number, nu: number) => (t: Gelezen) => ({ id: t.id, titel: t.titel, soort: t.soort, stand: t.stand, voorrang: t.voorrang, loket: loket(t.loket)?.naam ?? "", melder: melderVan(t, t.klant), ...(t.verdacht ? { verdacht: true } : {}), wie: t.wie === null ? null : wieIs(t.wie), gemaakt: t.gemaakt, gewijzigd: t.gewijzigd, klaarVoor: t.klaar_voor, laat: isOpen(t.stand) && ((t.klaar_voor !== null && t.klaar_voor < nu) || (t.reageer_voor !== null && t.reageer_voor < nu)),
  akkoord: t.akkoord, plan: t.plan_van ? { van: t.plan_van, tot: t.plan_tot } : null, nieuw: t.laatst !== null && t.laatst > (t.gezien ?? 0) && (t.melder === ik || t.wie === ik || t.gezien !== null) });

function heel(ik: number, t: Ticket) {
  const helpt = behandelt(ik, t), l = loket(t.loket), wachten = beslistOver(t.id), r = regels(), open = isOpen(t.stand), mijn = t.melder === ik || t.door === ik, b = buitenVan(t.id);
  const bijlagen = (db.prepare("SELECT * FROM ticket_bijlagen WHERE ticket_id = ? ORDER BY id").all(t.id) as Bijlage[]).filter((b) => helpt || !b.intern).map((b) => ({ id: b.id, regel: b.regel_id, naam: b.naam, grootte: b.grootte, soort: b.soort, kijk: b.kijk, er: erNog(b as never, b.van) }));
  const zicht = (w: string, ...p: unknown[]) => (db.prepare(`SELECT id, titel, stand FROM tickets t WHERE ${w} AND ${zichtSql(ik)} ORDER BY id`).all(...p) as { id: number; titel: string; stand: Stand }[]);
  return {
    id: t.id, titel: t.titel, tekst: t.tekst, soort: t.soort, stand: t.stand, gevolg: t.gevolg, haast: t.haast, voorrang: t.voorrang, loket: { id: t.loket, naam: l?.naam ?? "" }, keuze: t.keuze === null ? null : keuzes(true).find((k) => k.id === t.keuze)?.naam ?? null, bron: t.bron,
    melder: melderVan(t, b?.naam), door: t.door === null ? null : wieIs(t.door), wie: t.wie === null ? null : wieIs(t.wie), gemaakt: t.gemaakt, gewijzigd: t.gewijzigd, opgelost: t.opgelost, gesloten: t.gesloten, oplossing: t.oplossing, cijfer: t.cijfer,
    reageerVoor: t.reageer_voor, klaarVoor: t.klaar_voor, staatStil: open && t.wacht_sinds !== null, sluitOp: t.stand === "opgelost" && r.sluitNa && t.opgelost ? t.opgelost + r.sluitNa * 864e5 : null,
    akkoord: t.akkoord ? { stand: t.akkoord, wie: wachten.map(naam), door: t.akkoord_door === null ? null : naam(t.akkoord_door), op: t.akkoord_op, reden: t.akkoord_reden } : null,
    plan: { van: t.plan_van, tot: t.plan_tot, risico: t.risico, terugweg: t.terugweg },
    regels: (db.prepare("SELECT id, soort, wie, tekst, gegevens, tijd FROM ticket_regels WHERE ticket_id = ? ORDER BY tijd, id").all(t.id) as { id: number; soort: string; wie: number | null; tekst: string; gegevens: string; tijd: number }[]).filter((x) => helpt || x.soort !== "notitie")
      .map((x) => { const g = JSON.parse(x.gegevens) as Stap & { buiten?: number; naam?: string; mail?: string }; return { id: x.id, soort: x.soort, wie: g.buiten ? { id: null, naam: g.naam || b?.naam || null, buiten: true } : wieIs(x.wie), ik: x.wie === ik, tekst: x.tekst, tijd: x.tijd, ...(helpt && g.mail ? { mail: g.mail } : {}), ...(x.soort === "stap" ? { stap: leesStap(g) } : {}) }; }),
    bijlagen, stappen: db.prepare("SELECT id, tekst, klaar FROM ticket_stappen WHERE ticket_id = ? ORDER BY volgorde, id").all(t.id) as { id: number; tekst: string; klaar: number | null }[],
    dingen: dingenBij(ik, t.id), hoortBij: t.hoort_bij ? zicht("t.id = ?", t.hoort_bij)[0] ?? null : null, eronder: zicht("t.hoort_bij = ?", t.id), genoemd: verwijzingenNaar(ik, DEEL, String(t.id)),
    volgers: (db.prepare("SELECT user_id FROM ticket_mensen WHERE ticket_id = ? AND rol = 'volgt'").pluck().all(t.id) as number[]).map(wieIs), volg: !!db.prepare("SELECT 1 FROM ticket_mensen WHERE ticket_id = ? AND user_id = ?").get(t.id, ik),
    mag: { helpen: helpt, beslissen: aanMij(ik, t), zeggen: t.stand !== "dicht" || helpt, melder: mijn, wissen: ik === OWNER_ID && helpt },
    ...(helpt && l ? { behandelaars: behandelaars(l).map(wieIs) } : {}), ...(helpt && l && b ? { buiten: contact(ik, t, b) } : {}),
  };
}
interface Bijlage { id: number; ticket_id: number; regel_id: number | null; van: number; soort: "bestand" | "foto"; ding: number; naam: string; grootte: number; kijk: string; intern: number }
interface Stap { veld: string; van: unknown; naar: unknown; wie?: number[]; [meer: string]: unknown }
/** Nummers worden namen, zoals ze nu heten. */
const leesStap = (s: Stap) => { const n = (x: unknown) => (x == null ? null : s.veld === "wie" ? naam(Number(x)) : s.veld === "oproep" ? naam(Number(x)) ?? "" : s.veld === "loket" ? loket(Number(x))?.naam ?? "" : x); return { ...s, van: n(s.van), naar: n(s.naar), ...(s.wie ? { wie: s.wie.map(naam) } : {}) }; };

const nr = integer(1), ja = { type: "boolean" }, leeg = (n: object) => ({ ...n, type: ["integer", "null"] }), drie = integer(1, 3), dingen = list(object({ soort: string(40), id: string(80) }, ["soort", "id"]), 20), mee = list(object({ soort: { enum: ["bestand", "foto"] }, id: nr }, ["soort", "id"]), 20);
type Id = { Params: { id: string } };
const nieuwBody = { titel: string(200), tekst: string(20_000), loket: nr, soort: { enum: SOORTEN }, keuze: leeg(nr), gevolg: drie, haast: drie, antwoorden: list(string(2000), 10), dingen, voor: nr, wie: leeg(nr), hoort_bij: leeg(nr), bijlagen: mee, bron: { enum: ["", "mail", "probleem", "api"] },
  buiten: object({ naam: { ...string(100), minLength: 1 }, mail: string(200), telefoon: string(40), klant: string(60) }, ["naam"]) };
const wijzigBody = { titel: string(200), soort: { enum: SOORTEN }, loket: nr, wie: leeg(nr), gevolg: drie, haast: drie, voorrang: integer(1, 4), stand: { enum: STANDEN }, hoort_bij: leeg(nr), plan_van: leeg(integer()), plan_tot: leeg(integer()), risico: leeg(drie), terugweg: string(5000), oplossing: string(20_000), ook: ja };

export async function ticketRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", requireOnderdeel(DEEL));
  app.addHook("preHandler", async (req, reply) => { const why = ticketsDicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); if (gast(uid(req))) return reply.code(403).send({ error: "Als gast kun je hier niet bij" }); });
  const id = (req: FastifyRequest) => Number((req.params as { id: string }).id), toon = (ik: number, n: number) => (magZien(ik, n) ? heel(ik, rij(n)!) : { weg: true });

  /** Alles wat het scherm vooraf wil weten: de loketten, waar je uit kiest, en hoeveel er op je wacht. */
  app.get("/api/tickets/stand", async (req) => {
    begin(); const ik = uid(req), mijn = mijnLoketten(ik), nu = Date.now(), tel = (w: string, ...p: unknown[]) => db.prepare(`SELECT COUNT(*) FROM tickets t WHERE ${w}`).pluck().get(...p) as number, bij = mijn.join(",") || "-1", r = regels();
    return { eigenaar: ik === OWNER_ID, helpt: mijn.length > 0 || tel(`t.wie = ? AND t.stand IN ${OPEN}`, ik) > 0, loketten: loketten().map((l) => ({ id: l.id, naam: l.naam, uitleg: l.uitleg, mijn: mijn.includes(l.id) })), keuzes: keuzes().filter((k) => loket(k.loket)?.weg === 0).map(({ volgorde: _v, weg: _w, stappen: _s, ...k }) => k),
      tel: { mijn: tel(`t.melder = ? AND t.stand IN ${OPEN}`, ik), antwoord: tel("t.melder = ? AND t.stand IN ('wacht','opgelost')", ik), vrij: tel(`t.loket IN (${bij}) AND t.wie IS NULL AND t.stand IN ${OPEN}`), vanMij: tel(`t.wie = ? AND t.stand IN ${OPEN}`, ik), laat: tel(`(t.wie = ? OR (t.wie IS NULL AND t.loket IN (${bij}))) AND t.stand IN ${OPEN} AND t.klaar_voor < ?`, ik, nu), akkoord: akkoordVoor(ik).length },
      kiesbaar: kiesbaar(ik), klaar: r.klaar, reageer: r.reageer, wiki: onderdeelAan("wiki", ik), ...dienstStand(ik, nu), mensen: mensen().filter((m) => m.id !== ik) };
  });

  type Vraag = { Querystring: { van?: string; stand?: string; loket?: number; soort?: Soort; q?: string; aantal?: number; vanaf?: number; sorteer?: string } };
  app.get<Vraag>("/api/tickets", { schema: { querystring: object({ van: { enum: ["mij", "loket", "vrij", "opmij", "volg", "akkoord", "alles"] }, stand: { enum: ["open", "klaar", "alles", "gepland"] }, loket: nr, soort: { enum: SOORTEN }, q: string(200), aantal: integer(1, 200), vanaf: integer(0), sorteer: { enum: ["", "nieuw"] } }) } }, async (req) => {
    const ik = uid(req), q = req.query, nu = Date.now(), waar: string[] = [zichtSql(ik)], p: unknown[] = [], bij = mijnLoketten(ik).join(",") || "-1";
    if (q.van === "mij") waar.push(`(t.melder=${ik} OR t.door=${ik})`); else if (q.van === "loket") waar.push(`(t.loket IN (${bij}) OR t.wie = ${ik})`); else if (q.van === "vrij") waar.push(`t.loket IN (${bij}) AND t.wie IS NULL`); else if (q.van === "opmij") waar.push(`t.wie=${ik}`);
    else if (q.van === "volg") waar.push(`EXISTS (SELECT 1 FROM ticket_mensen v WHERE v.ticket_id = t.id AND v.user_id = ${ik} AND v.rol = 'volgt')`); else if (q.van === "akkoord") waar.push(`t.akkoord = 'gevraagd' AND t.stand IN ${OPEN} AND EXISTS (SELECT 1 FROM ticket_mensen v WHERE v.ticket_id = t.id AND v.user_id = ${ik} AND v.rol = 'akkoord')`);
    const stand = q.stand ?? "open"; if (stand === "open") waar.push(IS_OPEN); if (stand === "klaar") waar.push(`NOT ${IS_OPEN}`); if (stand === "gepland") { waar.push("t.plan_van IS NOT NULL AND COALESCE(t.plan_tot, t.plan_van) > ? AND t.stand <> 'dicht'"); p.push(nu); }
    if (q.loket) { waar.push("t.loket = ?"); p.push(q.loket); } if (q.soort) { waar.push("t.soort = ?"); p.push(q.soort); }
    const w = perWoord(WAAR, plat(q.q ?? "").split(/\s+/).filter(Boolean)); if (w.params.length) { waar.push(w.sql); p.push(...w.params); }
    // Wat het eerst klaar moet staat bovenaan; wat stilstaat (wacht op de melder) komt daarna.
    const orde = stand === "gepland" ? "t.plan_van" : stand === "klaar" || q.sorteer === "nieuw" ? "t.gewijzigd DESC" : q.van === "mij" ? "(t.stand IN ('wacht','opgelost')) DESC, t.gewijzigd DESC" : "t.klaar_voor IS NULL, t.voorrang, t.klaar_voor, t.gemaakt";
    const items = db.prepare(`SELECT t.*, ${nieuwSql(ik)} FROM tickets t WHERE ${waar.join(" AND ")} ORDER BY ${orde}, t.id LIMIT ? OFFSET ?`).all(...p, q.aantal ?? 50, q.vanaf ?? 0) as Gelezen[];
    return { totaal: db.prepare(`SELECT COUNT(*) FROM tickets t WHERE ${waar.join(" AND ")}`).pluck().get(...p) as number, items: items.map(kort(ik, nu)) };
  });
  /** Terwijl iemand typt wat er aan de hand is: staat het antwoord al ergens? Uitleg van de app zelf, pagina's uit de wiki en wat al gemeld is. */
  app.get<{ Querystring: { q: string } }>("/api/tickets/helpt", { schema: { querystring: object({ q: string(300) }, ["q"]) } }, async (req) => {
    const ik = uid(req), woorden = [...new Set(plat(req.query.q).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3))].slice(0, 6); if (!woorden.length) return { items: [] };
    const per = new Map<string, { titel: string; naar: string; icoon: string; sub: string; n: number }>();
    if (onderdeelAan("wiki", ik)) for (const w of woorden) for (const x of (await zoekIn("wiki", ik, [w], 5)).items) { const k = `wiki:${x.id}`, er = per.get(k); if (er) er.n++; else per.set(k, { titel: x.titel, naar: x.naar ?? `#deel/wiki/${x.id}`, icoon: "boek", sub: "Wiki", n: 1 }); }
    // Een pagina telt mee als er genoeg woorden in staan; anders staat er bij elke vraag wel iets.
    const wiki = [...per.values()].filter((x) => x.n >= Math.min(2, woorden.length)).sort((a, b) => b.n - a.n).slice(0, 3);
    const hulp = zoekWijzer(req.query.q, kijker(ik), true).slice(0, 2).map(({ w }) => ({ titel: w.titel, naar: w.naar, icoon: "vraagteken", sub: "Uitleg" })).filter((x) => x.naar);
    return { items: [...wiki.map(({ n: _n, ...x }) => x), ...hulp].slice(0, 4) };
  });
  app.get<{ Querystring: { soort: string; q?: string } }>("/api/tickets/dingen", { schema: { querystring: object({ soort: string(40), q: string(200) }, ["soort"]) } }, async (req) => ({ items: await zoekDing(uid(req), req.query.soort, req.query.q ?? "") }));

  app.post<{ Body: Nieuw & { bijlagen?: Mee[]; bron?: "" | "mail" | "probleem" | "api"; buiten?: { naam: string; mail?: string; telefoon?: string; klant?: string } } }>("/api/tickets", { schema: { body: object(nieuwBody, ["titel"]) } }, async (req) => {
    begin(); const ik = uid(req), { bijlagen, bron, buiten: w, ...n } = req.body, dingen_ = goed(ik, n.dingen ?? []);
    // Voor iemand zonder account: alleen achter het loket, want die krijgt er een eigen pagina bij.
    const voorKlant = () => { const why = buitenDicht(); if (why) throw fout(503, why); const l = loket(n.loket ?? keuzes().find((k) => k.id === n.keuze)?.loket ?? loketten()[0].id); if (!l || l.weg || !mijnLoketten(ik).includes(l.id)) throw fout(403, "Voor een ander melden kan wie achter het loket zit"); return maakBuiten(l, { naam: w!.naam, mail: w!.mail ?? "", telefoon: w!.telefoon, klant: klantVan(ik, w!.klant) ?? klantVan(ik, dingen_.find((d) => d.soort === "klanten")?.id), via: "hand" }, { ...n, dingen: dingen_ }, { door: ik }); };
    const t = w ? voorKlant() : maakTicket(ik, { ...n, dingen: dingen_ }, { bron: bron ?? "" });
    if (bijlagen?.length) hang(ik, t, bijlagen, null, false); db.prepare("INSERT OR REPLACE INTO ticket_gezien (ticket_id, user_id, tijd) VALUES (?,?,?)").run(t.id, ik, Date.now()); return heel(ik, rij(t.id)!);
  });
  app.get<Id>("/api/tickets/:id", async (req) => heel(uid(req), zie(uid(req), id(req))));
  app.post<Id>("/api/tickets/:id/gezien", async (req) => { const t = zie(uid(req), id(req)); db.prepare("INSERT INTO ticket_gezien (ticket_id, user_id, tijd) VALUES (?,?,?) ON CONFLICT(ticket_id, user_id) DO UPDATE SET tijd = excluded.tijd WHERE tijd < excluded.tijd").run(t.id, uid(req), t.gewijzigd); return { ok: true }; });
  app.patch<Id & { Body: Wijzig }>("/api/tickets/:id", { schema: { body: object(wijzigBody) } }, async (req) => {
    const ik = uid(req), t = achter(ik, id(req)); if (req.body.hoort_bij) zie(ik, req.body.hoort_bij); wijzig(ik, t.id, req.body); return toon(ik, t.id);
  });
  /** Een antwoord of een notitie, met wat er daarna gebeurt: meteen oplossen of wachten op de melder scheelt een tik. */
  app.post<Id & { Body: { tekst?: string; intern?: boolean; daarna?: "" | "wacht" | "extern" | "opgelost"; ook?: boolean; bijlagen?: Mee[] } }>("/api/tickets/:id/regels", { schema: { body: object({ tekst: string(20_000), intern: ja, daarna: { enum: ["", "wacht", "extern", "opgelost"] }, ook: ja, bijlagen: mee }) } }, async (req) => {
    const ik = uid(req), b = req.body, t = zie(ik, id(req)), daarna = b.daarna && behandelt(ik, t) && !b.intern ? b.daarna : null;
    db.transaction(() => {
      if (daarna === "opgelost") { wijzig(ik, t.id, { stand: "opgelost", oplossing: b.tekst, ook: b.ook }); if (b.bijlagen?.length) hang(ik, t, b.bijlagen, null, false); return; }
      const r = zegIets(ik, t.id, b.tekst ?? "", !!b.intern, Date.now(), !!b.bijlagen?.length); if (b.bijlagen?.length) hang(ik, t, b.bijlagen, r, !!b.intern); if (daarna) wijzig(ik, t.id, { stand: daarna });
    })();
    return toon(ik, t.id);
  });
  app.post<Id & { Body: { doe: "klaar" | "open" | "goed" | "beter"; tekst?: string } }>("/api/tickets/:id/melder", { schema: { body: object({ doe: { enum: ["klaar", "open", "goed", "beter"] }, tekst: string(20_000) }, ["doe"]) } }, async (req) => { const ik = uid(req), t = zie(ik, id(req)); melderZegt(ik, t.id, req.body.doe, req.body.tekst); return toon(ik, t.id); });

  // ───────── Akkoord ─────────
  app.post<Id & { Body: { wie?: number[]; terug?: boolean } }>("/api/tickets/:id/akkoord/vraag", { schema: { body: object({ wie: list(nr, 5), terug: ja }) } }, async (req) => {
    const ik = uid(req), t = achter(ik, id(req)); if (req.body.terug) { trekAkkoordIn(t, ik); return toon(ik, t.id); } if (!isOpen(t.stand)) throw fout(409, "Dit ticket is al klaar");
    const wie = req.body.wie?.length ? collegas(req.body.wie) : t.melder ? beslissers(t.melder) : [OWNER_ID]; if (!wie.length || (wie.length === 1 && wie[0] === ik)) throw fout(400, "Kies iemand anders om het te vragen"); vraagAkkoord(t, ik, wie); return toon(ik, t.id);
  });
  app.post<Id & { Body: { goed: boolean; reden?: string } }>("/api/tickets/:id/akkoord", { schema: { body: object({ goed: ja, reden: string(1000) }, ["goed"]) } }, async (req) => { const ik = uid(req), t = zie(ik, id(req)); geefAkkoord(ik, t.id, req.body.goed, req.body.reden ?? ""); return { ...toon(ik, t.id), volgende: akkoordVoor(ik)[0] ?? null }; });

  // ───────── Wat erbij hoort ─────────
  app.put<Id & { Body: { dingen: Ding[] } }>("/api/tickets/:id/dingen", { schema: { body: object({ dingen }, ["dingen"]) } }, async (req) => {
    const ik = uid(req), t = zie(ik, id(req)); if (!behandelt(ik, t) && t.melder !== ik) throw fout(403, "Dit kan alleen wie het meldde of oplost");
    // Wat deze persoon niet ziet, laat hij staan: anders haalt de melder ongemerkt de server weg die het loket erbij zette.
    const ziet = new Set(dingenBij(ik, t.id).map((d) => `${d.soort}:${d.id}`)), er = db.prepare("SELECT soort, ding AS id FROM ticket_dingen WHERE ticket_id = ?").all(t.id) as Ding[], nieuw = req.body.dingen.filter((d) => ziet.has(`${d.soort}:${d.id}`) || goed(ik, [d]).length);
    db.transaction(() => { for (const d of er) if (ziet.has(`${d.soort}:${d.id}`) && !nieuw.some((n) => n.soort === d.soort && n.id === d.id)) db.prepare("DELETE FROM ticket_dingen WHERE ticket_id = ? AND soort = ? AND ding = ?").run(t.id, d.soort, d.id); for (const d of nieuw) db.prepare("INSERT OR IGNORE INTO ticket_dingen (ticket_id, soort, ding) VALUES (?,?,?)").run(t.id, d.soort, d.id); db.prepare("UPDATE tickets SET gewijzigd = ? WHERE id = ?").run(Date.now(), t.id); })();
    return toon(ik, t.id);
  });
  app.put<Id & { Body: { stappen: { id?: number; tekst: string; klaar: boolean }[] } }>("/api/tickets/:id/stappen", { schema: { body: object({ stappen: list(object({ id: nr, tekst: { ...string(300), minLength: 1 }, klaar: ja }, ["tekst", "klaar"]), 50) }, ["stappen"]) } }, async (req) => {
    const ik = uid(req), t = achter(ik, id(req)), nu = Date.now(), er = db.prepare("SELECT id, klaar FROM ticket_stappen WHERE ticket_id = ?").all(t.id) as { id: number; klaar: number | null }[];
    db.transaction(() => {
      for (const s of er) if (!req.body.stappen.some((n) => n.id === s.id)) db.prepare("DELETE FROM ticket_stappen WHERE id = ?").run(s.id);
      req.body.stappen.forEach((s, i) => { const was = er.find((e) => e.id === s.id), klaar = s.klaar ? was?.klaar ?? nu : null; if (was) db.prepare("UPDATE ticket_stappen SET tekst = ?, klaar = ?, door = ?, volgorde = ? WHERE id = ?").run(s.tekst.trim(), klaar, s.klaar ? ik : null, i, was.id); else db.prepare("INSERT INTO ticket_stappen (ticket_id, tekst, klaar, door, volgorde) VALUES (?,?,?,?,?)").run(t.id, s.tekst.trim(), klaar, s.klaar ? ik : null, i); });
      db.prepare("UPDATE tickets SET gewijzigd = ? WHERE id = ?").run(nu, t.id);
    })(); return toon(ik, t.id);
  });
  app.post<Id & { Body: { wie?: number[]; ik?: boolean } }>("/api/tickets/:id/volgers", { schema: { body: object({ wie: list(nr, 50), ik: ja }) } }, async (req) => {
    const ik = uid(req), t = zie(ik, id(req)), zet = (w: number) => db.prepare("INSERT OR IGNORE INTO ticket_mensen (ticket_id, user_id, rol) VALUES (?,?,'volgt')").run(t.id, w), weg = (w: number) => db.prepare("DELETE FROM ticket_mensen WHERE ticket_id = ? AND user_id = ? AND rol = 'volgt'").run(t.id, w);
    if (req.body.ik !== undefined) { if (req.body.ik) zet(ik); else weg(ik); }
    if (req.body.wie) { if (!behandelt(ik, t) && t.melder !== ik) throw fout(403, "Dit kan alleen wie het meldde of oplost"); const wie = collegas(req.body.wie); db.transaction(() => { for (const o of db.prepare("SELECT user_id FROM ticket_mensen WHERE ticket_id = ? AND rol = 'volgt'").pluck().all(t.id) as number[]) if (!wie.includes(o)) weg(o); wie.forEach(zet); })(); }
    db.prepare("UPDATE tickets SET gewijzigd = ? WHERE id = ?").run(Date.now(), t.id); return toon(ik, t.id);
  });
  app.delete<Id>("/api/tickets/:id", { preHandler: requireOwner }, async (req) => { const t = achter(uid(req), id(req)); wis(t.id); return { ok: true }; });

  // ───────── Bijlagen ─────────
  app.post("/api/tickets/map", async (req) => { const why = bestandenDicht(); if (why) throw fout(503, why); const ik = uid(req), er = childByName(ik, null, "Tickets"); return { map: (er?.is_folder ? er : createFolder(ik, null, "Tickets")).id }; });
  app.get<Id & { Params: { hoe: Hoe }; Querystring: { download?: string } }>("/api/tickets/bijlage/:id/:hoe", { schema: { params: object({ id: nr, hoe: { enum: HOE } }), querystring: object({ download: string(5) }) } }, async (req, reply) => {
    const ik = uid(req), b = db.prepare("SELECT * FROM ticket_bijlagen WHERE id = ?").get(id(req)) as Bijlage | undefined, t = b && zie(ik, b.ticket_id); if (!b || !t || (b.intern && !behandelt(ik, t))) throw fout(404, "Deze bijlage is er niet meer");
    return stuur(req, reply, b as never, b.van, req.params.hoe, !!req.query.download);
  });

  buitenRoutes(app, id, toon); dienstRoutes(app, id);

  // ───────── Cijfers ─────────
  const periode = object({ dagen: integer(7, 1100), loket: nr });
  app.get<{ Querystring: { dagen?: number; loket?: number } }>("/api/tickets/cijfers", { schema: { querystring: periode } }, async (req) => { const ik = uid(req); if (ik !== OWNER_ID && !mijnLoketten(ik).length) throw fout(403, "Dit is voor wie achter een loket zit"); return cijfers(ik, req.query.dagen ?? 90, req.query.loket ?? null); });
  app.get<{ Querystring: { dagen?: number } }>("/api/tickets/export.csv", { schema: { querystring: periode } }, async (req, reply) => {
    const ik = uid(req), t = (s: string) => vertaalBericht(taalVoor(ik), s, { los: true }), dag = (ms: number | null) => (ms === null ? "" : dagHier(ms)), rijen = csvRijen(ik, Date.now() - (req.query.dagen ?? 365) * 864e5); if (!rijen.length) throw fout(404, "In deze periode staat niets");
    const JANEE = (n: number | null) => (n === null ? "" : t(n ? "Ja" : "Nee"));
    reply.header("Content-Type", "text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="tickets-${dagHier()}.csv"`);
    return csv([["Nummer", "Loket", "Soort", "Stand", "Onderwerp", "Gemeld door", "Opgelost door", "Voorrang", "Gemeld op", "Eerste reactie", "Opgelost op", "Uren", "Op tijd", "Goed geholpen"].map(t), ...rijen.map((r) => [r.id, r.loket, t(SOORT[r.soort as Soort]), t(STAND[r.stand as Stand]), r.titel, r.melder, r.wie, r.voorrang, dag(r.gemaakt), dag(r.gereageerd), dag(r.opgelost), r.duur === null ? "" : Math.round(r.duur / 6) / 10, JANEE(r.op_tijd), JANEE(r.cijfer)])]);
  });

  // ───────── Instellen, voor de eigenaar ─────────
  app.get("/api/tickets/instellen", { preHandler: requireOwner }, async () => { begin(); return { regels: regels(), duren: DUREN, loketten: loketten().map((l) => ({ ...l, wie: behandelaars(l).map(naam), open: db.prepare(`SELECT COUNT(*) FROM tickets WHERE loket = ? AND stand IN ${OPEN}`).pluck().get(l.id) as number })), keuzes: keuzes(), groepen: alleGroepen().map(({ id: g, naam: n }) => ({ id: g, naam: n })) }; });
  const duren = { type: "array", minItems: 4, maxItems: 4, items: { enum: [...DUREN, null] } };
  app.put<{ Body: Partial<Regels> }>("/api/tickets/regels", { preHandler: requireOwner, schema: { body: object({ dagen: { ...list(integer(1, 7), 7), minItems: 1, uniqueItems: true }, van: integer(0, 1430), tot: integer(10, 1440), dagEnNacht: ja, reageer: duren, klaar: duren, sluitNa: integer(0, 90), vanzelf: ja, vanzelfLoket: leeg(nr) }) } }, async (req) => {
    const n = { ...regels(), ...req.body }; if (n.tot <= n.van) throw fout(400, "De werkdag eindigt voor hij begint"); const r = zetRegels(req.body); herreken(); return r;
  });
  type LB = { Body: { naam: string; uitleg?: string; groep_id: number | null } };
  const loketBody = { schema: { body: object({ naam: { ...string(60), minLength: 1 }, uitleg: string(200), groep_id: leeg(nr) }, ["naam", "groep_id"]) }, preHandler: requireOwner };
  const loketGoed = (b: LB["Body"], er?: number) => { const n = b.naam.replace(/\s+/g, " ").trim(); if (!n) throw fout(400, "Geef het loket een naam"); if (b.groep_id !== null && !alleGroepen().some((g) => g.id === b.groep_id)) throw fout(400, "Deze groep is er niet meer"); if (loketten().some((l) => l.id !== er && plat(l.naam) === plat(n))) throw fout(409, "Er is al een loket met deze naam"); return n; };
  app.post<LB>("/api/tickets/loketten", loketBody, async (req) => { const n = loketGoed(req.body); if (loketten().length >= 30) throw fout(400, "Er kunnen hooguit 30 loketten zijn"); return { id: Number(db.prepare("INSERT INTO ticket_loketten (naam, uitleg, groep_id, volgorde, gemaakt) VALUES (?,?,?,?,?)").run(n, req.body.uitleg?.trim() ?? "", req.body.groep_id, loketten().length, Date.now()).lastInsertRowid) }; });
  app.put<Id & LB>("/api/tickets/loketten/:id", loketBody, async (req) => { if (!loket(id(req)) || loket(id(req))!.weg) throw fout(404, "Dit loket is er niet meer"); db.prepare("UPDATE ticket_loketten SET naam = ?, uitleg = ?, groep_id = ? WHERE id = ?").run(loketGoed(req.body, id(req)), req.body.uitleg?.trim() ?? "", req.body.groep_id, id(req)); return { ok: true }; });
  /** Een loket sluiten: de tickets blijven, en wie erachter zat kan ze nog lezen en afmaken. */
  app.delete<Id>("/api/tickets/loketten/:id", { preHandler: requireOwner }, async (req) => { if (loketten().length < 2) throw fout(409, "Er moet minstens één loket zijn"); db.transaction(() => { db.prepare("UPDATE ticket_loketten SET weg = 1 WHERE id = ?").run(id(req)); db.prepare("UPDATE ticket_keuzes SET weg = 1 WHERE loket = ?").run(id(req)); })(); return { ok: true }; });
  type KB = { Body: Omit<Keuze, "id" | "weg"> };
  const keuzeBody = { preHandler: requireOwner, schema: { body: object({ loket: nr, naam: { ...string(80), minLength: 1 }, uitleg: string(200), soort: { enum: SOORTEN }, gevolg: drie, haast: drie, akkoord: { enum: ["", "leiding", "eigenaar"] }, vragen: list({ ...string(200), minLength: 1 }, 8), stappen: list({ ...string(300), minLength: 1 }, 30), volgorde: integer(0, 1000) }, ["loket", "naam", "uitleg", "soort", "gevolg", "haast", "akkoord", "vragen", "stappen", "volgorde"]) } };
  const keuzeGoed = (b: KB["Body"]) => { if (!loketten().some((l) => l.id === b.loket)) throw fout(400, "Dit loket is er niet meer. Kies een ander."); if (!b.naam.trim()) throw fout(400, "Geef de keuze een naam"); return { ...b, naam: b.naam.trim() }; };
  app.post<KB>("/api/tickets/keuzes", keuzeBody, async (req) => { if (keuzes().length >= 100) throw fout(400, "Er kunnen hooguit 100 keuzes zijn"); return { id: zetKeuze(keuzeGoed(req.body)) }; });
  app.put<Id & KB>("/api/tickets/keuzes/:id", keuzeBody, async (req) => ({ id: zetKeuze(keuzeGoed(req.body), id(req)) }));
  app.delete<Id>("/api/tickets/keuzes/:id", { preHandler: requireOwner }, async (req) => { db.prepare("UPDATE ticket_keuzes SET weg = 1 WHERE id = ?").run(id(req)); return { ok: true }; });
}
export const SOORT: Record<Soort, string> = { storing: "Storing", vraag: "Vraag", probleem: "Probleem", wijziging: "Wijziging" };
export const STAND: Record<Stand, string> = { nieuw: "Nieuw", bezig: "In behandeling", wacht: "Wacht op de melder", extern: "Wacht op een ander", opgelost: "Opgelost", dicht: "Dicht" };
export const akkoordVoor = (ik: number) => db.prepare(`SELECT t.id FROM tickets t JOIN ticket_mensen m ON m.ticket_id = t.id WHERE m.user_id = ? AND m.rol = 'akkoord' AND t.akkoord = 'gevraagd' AND t.stand IN ${OPEN} ORDER BY t.gemaakt`).pluck().all(ik) as number[];

/** Een bestand of foto erbij: het blijft staan waar het staat, bij wie het toevoegde. */
function hang(ik: number, t: Ticket, l: Mee[], regel: number | null, intern: boolean) {
  const wie = lezers(rij(t.id)!); if ((db.prepare("SELECT COUNT(*) FROM ticket_bijlagen WHERE ticket_id = ?").pluck().get(t.id) as number) + l.length > 100) throw fout(400, "Er kunnen hooguit 100 bestanden bij een ticket");
  for (const k of l) { const b = meesturen(ik, k, wie); db.prepare("INSERT INTO ticket_bijlagen (ticket_id, regel_id, van, soort, ding, naam, grootte, kijk, intern) VALUES (?,?,?,?,?,?,?,?,?)").run(t.id, regel, ik, b.soort, b.ding, b.naam, b.grootte, b.kijk, Number(intern)); }
}
