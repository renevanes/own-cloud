/** Apparaten: de aanmelding als onderdeel en de adressen. Wie wat mag en het bijhouden staan in basis.ts, overnemen en inlezen in overnemen.ts. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import qrcode from "qrcode";
import { integer, list, object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { apparaatDagen } from "../bewaren.js";
import { runtime } from "../cluster/runtime.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { registreerOnderdeel, requireOnderdeel } from "../gebruik/index.js";
import { gast } from "../groepen/index.js";
import { plat } from "../plat.js";
import { fout, mensen, naam } from "../team/mensen.js";
import { taalVoor } from "../taal/gebruiker.js";
import { vertaalBericht } from "../taal/berichten.js";
import { ticketsAan } from "../tickets/basis.js";
import { verwijzingenNaar } from "../verwijzen.js";
import { registreerVertrek } from "../vertrek/index.js";
import { csv } from "../werk/basis.js";
import { perWoord, zoekbron } from "../zoeken.js";
import { apparatenAan, apparatenDicht, beheer, beheert, DEEL, KEUS, leest, looptAf, maak, SOORTEN, STANDEN, terugHalen, vooraf, VOORAF, weg, wieHeet, wijzig, wis, zetVooraf, zie, type Apparaat, type Invoer, type Stap } from "./basis.js";
import { leesIn, leesLijst, neemOver, voorstellen } from "./overnemen.js";

registreerOnderdeel({ id: DEEL, naam: "Apparaten", uitleg: "Een lijst van alles wat jullie hebben: wie het heeft, wat eraan mankeerde en tot wanneer er garantie op zit.", voor: ["bedrijf"], icoon: "computer", scherm: true,
  kan: ["Bijhouden wie welke laptop, telefoon of sleutel heeft", "Zien waar de garantie bijna van afloopt", "Een etiket met een code erop, om meteen te melden dat iets stuk is"],
  gegevens: "Alles blijft in je eigen cloud. Wat iets kostte ziet alleen wie de apparaten beheert.",
});
registreerVertrek({ id: DEEL, naam: "Apparaten", eigen: true, wissen: weg });

const WAAR = "instr(plat(concat_ws(' ', a.naam, a.model, a.serie, a.nummer, a.plek, a.bij, a.winkel, (SELECT u.name FROM users u WHERE u.id = a.user_id))), ?)";
zoekbron({ soort: DEEL, zakelijk: true, titel: "Apparaten", icoon: "computer", zoek(me, woorden, aantal, vanaf) {
  if (!apparatenAan(me)) return { totaal: 0, items: [] };
  const w = perWoord(WAAR, woorden), waar = `${leest(me) ? "1=1" : `a.user_id=${Number(me)}`} AND ${w.sql}`;
  return { totaal: db.prepare(`SELECT COUNT(*) FROM apparaten a WHERE ${waar}`).pluck().get(...w.params) as number, items: (db.prepare(`SELECT a.* FROM apparaten a WHERE ${waar} ORDER BY a.stand = 'weg', a.naam, a.id LIMIT ? OFFSET ?`).all(...w.params, aantal, vanaf) as Apparaat[]).map((a) => ({ id: a.id, titel: a.naam, sub: [wieHeet(a), a.model].filter(Boolean).join(" · "), naar: `#deel/${DEEL}/${a.id}` })) };
} });
/** Elk uur: wat al lang weg is, als daar bij Regels een tijd voor is gekozen. */
export function ruimApparaten(nu = Date.now()) { const n = apparaatDagen(); if (runtime.isLeader() && apparatenAan() && n) for (const id of db.prepare("SELECT id FROM apparaten WHERE stand = 'weg' AND weg_op < ? LIMIT 500").pluck().all(nu - n * 864e5) as number[]) wis(id); }

const kort = (a: Apparaat, nu: number) => ({ id: a.id, naam: a.naam, soort: a.soort, model: a.model, plek: a.plek, stand: a.stand, wie: a.user_id === null ? (a.bij ? { id: null, naam: a.bij } : null) : { id: a.user_id, naam: naam(a.user_id) }, terug: terugHalen(a), garantie: a.garantie, looptAf: looptAf(a, nu) });
function lang(ik: number, a: Apparaat, z: "alles" | "kort", nu = Date.now()) {
  const b = beheert(ik), tickets = ticketsAan(ik); if (z === "kort") return { id: a.id, naam: a.naam, soort: a.soort, plek: a.plek, stand: a.stand, kort: true, mag: false, meld: tickets, tickets: [] };
  const wie = (x: Stap["van"]) => (typeof x === "number" ? mensen().find((m) => m.id === x)?.naam ?? null : x ?? "");
  return { ...kort(a, nu), nummer: a.nummer, serie: a.serie, gekocht: a.gekocht, winkel: a.winkel, beveiligd: a.beveiligd, updates: a.updates, gewijzigd: a.gewijzigd, mag: b, meld: tickets, ...(leest(ik) ? { notitie: a.notitie } : {}), ...(b ? { prijs: a.prijs } : {}), voorbij: !!a.garantie && a.garantie < dagHier(nu),
    tickets: verwijzingenNaar(ik, DEEL, String(a.id)), regels: leest(ik) ? (db.prepare("SELECT door, tijd, gegevens FROM apparaat_regels WHERE apparaat_id = ? ORDER BY id DESC LIMIT 50").all(a.id) as { door: number | null; tijd: number; gegevens: string }[]).map((r) => { const s = JSON.parse(r.gegevens) as Stap; return { tijd: r.tijd, door: r.door === null ? null : naam(r.door), ...s, ...(s.veld === "wie" || s.veld === "nieuw" ? { van: wie(s.van), naar: wie(s.naar) } : {}) }; }) : [] };
}

const dag = { type: ["string", "null"], maxLength: 10 }, velden = { naam: string(100), soort: { enum: SOORTEN }, nummer: string(40), model: string(100), serie: string(80), user_id: { type: ["integer", "null"], minimum: 1 }, bij: string(80), plek: string(80), stand: { enum: STANDEN }, gekocht: dag, prijs: { type: ["integer", "null"], minimum: 0, maximum: 1e10 }, winkel: string(80), garantie: dag, notitie: string(4000), beveiligd: { enum: KEUS }, updates: { enum: KEUS } };
export async function apparaatRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth); app.addHook("preHandler", requireOnderdeel(DEEL));
  app.addHook("preHandler", async (req, reply) => { const why = apparatenDicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); if (gast(uid(req))) return reply.code(403).send({ error: "Als gast kun je hier niet bij" }); });
  const eis = async (req: FastifyRequest) => { if (!beheert(uid(req))) throw fout(403, "Dit kan alleen wie de apparaten beheert"); }, id = (req: FastifyRequest) => Number((req.params as { id: string }).id);
  type Id = { Params: { id: string } };

  app.get("/api/apparaten/stand", async (req) => {
    const ik = uid(req), l = leest(ik), b = beheert(ik), tel = (w: string, ...p: unknown[]) => db.prepare(`SELECT COUNT(*) FROM apparaten a WHERE ${w}`).pluck().get(...p) as number, anders = (k: string) => db.prepare(`SELECT DISTINCT ${k} FROM apparaten WHERE ${k} <> '' ORDER BY ${k} LIMIT 200`).pluck().all() as string[];
    return { beheert: b, leest: l, mijn: tel("a.user_id = ?", ik), totaal: l ? tel("NOT a.stand='weg'") : 0, tickets: ticketsAan(ik), ...(b ? { mensen: mensen(), plekken: anders("plek"), bij: anders("bij"), winkels: anders("winkel"), overnemen: voorstellen(ik).length, vooraf: vooraf(), keuzes: VOORAF } : {}) };
  });
  type Vraag = { Querystring: { van?: string; stand?: string; soort?: string; q?: string; aantal?: number; vanaf?: number } };
  app.get<Vraag>("/api/apparaten", { schema: { querystring: object({ van: { enum: ["mij", "alles"] }, stand: { enum: ["", "let", ...STANDEN] }, soort: { enum: ["", ...SOORTEN] }, q: string(200), aantal: integer(1, 200), vanaf: integer(0) }) } }, async (req) => {
    const ik = uid(req), q = req.query, nu = Date.now(), waar: string[] = [], p: unknown[] = []; if (q.van === "alles" && !leest(ik)) throw fout(403, "Dit kan alleen wie de apparaten beheert");
    if (q.van !== "alles") waar.push(`a.user_id=${Number(ik)}`); if (q.soort) { waar.push("a.soort=?"); p.push(q.soort); }
    if (q.stand && q.stand !== "let") { waar.push("a.stand=?"); p.push(q.stand); } else waar.push("a.stand!='weg'");
    if (q.stand === "let") { waar.push("(a.terug=1 OR (a.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id=a.user_id AND u.status='active')) OR (a.garantie>=? AND a.garantie<=? AND ?>0))"); p.push(dagHier(nu), dagHier(nu + vooraf() * 864e5), vooraf()); }
    if (q.q?.trim()) { const w = perWoord(WAAR, plat(q.q).split(/\s+/).filter(Boolean)); waar.push(w.sql); p.push(...w.params); }
    const w = waar.join(" AND "); return { totaal: db.prepare(`SELECT COUNT(*) FROM apparaten a WHERE ${w}`).pluck().get(...p) as number, items: (db.prepare(`SELECT a.* FROM apparaten a WHERE ${w} ORDER BY a.naam COLLATE NOCASE, a.id LIMIT ? OFFSET ?`).all(...p, q.aantal ?? 25, q.vanaf ?? 0) as Apparaat[]).map((a) => kort(a, nu)) };
  });
  app.get<Id>("/api/apparaten/:id", async (req) => { const ik = uid(req), { a, z } = zie(ik, id(req)); return lang(ik, a, z); });
  /** De code voor op een etiket: hij opent dit apparaat in je eigen cloud. */
  app.get<Id>("/api/apparaten/:id/qr.svg", { preHandler: eis }, async (req, reply) => { const { a } = zie(uid(req), id(req)); return reply.type("image/svg+xml").header("Cache-Control", "private, no-store").send(await qrcode.toString(`${req.protocol}://${req.host}/#deel/${DEEL}/${a.id}`, { type: "svg", errorCorrectionLevel: "M", margin: 1 })); });
  app.post<{ Body: Invoer & { naam: string } }>("/api/apparaten", { preHandler: eis, schema: { body: object(velden, ["naam"]) } }, async (req) => { const ik = uid(req); return lang(ik, maak(ik, req.body), "alles"); });
  app.patch<Id & { Body: Invoer & { reden?: string } }>("/api/apparaten/:id", { schema: { body: object({ ...velden, reden: string(300) }) } }, async (req) => { const ik = uid(req); return lang(ik, wijzig(ik, beheer(ik, id(req)), req.body), "alles"); });
  app.delete<Id>("/api/apparaten/:id", async (req) => { wis(beheer(uid(req), id(req)).id); return { ok: true }; });

  app.get("/api/apparaten/overnemen", { preHandler: eis }, async (req) => ({ items: voorstellen(uid(req)).map((v) => ({ id: v.id, naam: v.naam, soort: v.soort, wie: v.wie === null ? "" : naam(v.wie) })) }));
  app.post<{ Body: { ids: string[] } }>("/api/apparaten/overnemen", { preHandler: eis, schema: { body: object({ ids: list(string(120), 2000) }, ["ids"]) } }, async (req) => ({ aantal: neemOver(uid(req), req.body.ids) }));
  /** Eerst laten zien wat we ervan maken; pas met `doe` komt het in de lijst. */
  app.post<{ Body: { tekst: string; doe?: boolean } }>("/api/apparaten/inlezen", { bodyLimit: 4 * 1024 * 1024, preHandler: eis, schema: { body: object({ tekst: string(3_000_000), doe: { type: "boolean" } }, ["tekst"]) } }, async (req) => {
    const g = req.body.doe ? leesIn(uid(req), req.body.tekst) : leesLijst(req.body.tekst); return { aantal: g.goed.length, dubbel: g.dubbel, mis: g.mis.slice(0, 20), misTotaal: g.mis.length, velden: g.velden, voorbeeld: g.goed.slice(0, 5).map((v) => ({ naam: v.naam, soort: v.soort, wie: v.user_id ? naam(v.user_id) : v.bij ?? "" })) };
  });
  app.get("/api/apparaten/lijst.csv", { preHandler: eis }, async (req, reply) => {
    const t = (s: string) => vertaalBericht(taalVoor(uid(req)), s, { los: true }), geld = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2).replace(".", ","));
    const rijen = (db.prepare("SELECT * FROM apparaten ORDER BY stand = 'weg', naam COLLATE NOCASE, id").all() as Apparaat[]).map((a) => [a.naam, t(SOORT[a.soort]), a.model, a.serie, a.nummer, wieHeet(a), a.plek, t(STAND[a.stand]), a.gekocht ?? "", geld(a.prijs), a.winkel, a.garantie ?? "", a.notitie]);
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", 'attachment; filename="apparaten.csv"').header("Cache-Control", "private, no-store").send(csv([["Naam", "Soort", "Model", "Serienummer", "Nummer", "Wie", "Plek", "Stand", "Gekocht", "Prijs", "Leverancier", "Garantie", "Notitie"].map(t), ...rijen]));
  });
  app.put<{ Body: { vooraf: number } }>("/api/apparaten/instellen", { preHandler: eis, schema: { body: object({ vooraf: { enum: VOORAF } }, ["vooraf"]) } }, async (req) => { zetVooraf(req.body.vooraf); return { ok: true }; });
}
const SOORT: Record<Apparaat["soort"], string> = { laptop: "Laptop", computer: "Computer", telefoon: "Telefoon", tablet: "Tablet", scherm: "Scherm", printer: "Printer", netwerk: "Netwerk", server: "Server", gereedschap: "Gereedschap", sleutel: "Sleutel of pas", auto: "Auto of fiets", anders: "Iets anders" }, STAND: Record<Apparaat["stand"], string> = { gebruik: "In gebruik", voorraad: "Op voorraad", reparatie: "In reparatie", weg: "Weg" };
