/** Bestelformulieren maken en bestellingen afhandelen, binnen Werk. De pagina's voor bezoekers staan in pagina.ts. */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import qrcode from "qrcode";
import { publicBase } from "../adres.js";
import { uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { linkStand } from "../bestanden/linkslot.js";
import { db } from "../db.js";
import { EENHEDEN } from "../facturen/rekenen.js";
import { onderdeelAan } from "../gebruik/index.js";
import { magDelen } from "../gezin/kinderen.js";
import { hier, maakt, meerZaken, moetZaak } from "../omgevingen/zaken.js";
import { MAX_OPTIES, SOORTEN, leesVragen, type Vraag } from "../vragenlijsten/vragen.js";
import { stuurPdf } from "../werk/akkoord.js";
import { fail, werkSetup } from "../werk/basis.js";
import { zoekbron } from "../zoeken.js";
import { BEDENKTIJD, FORMULIER_BTW, leesInhoud, MAX_DINGEN, MAX_LEVEREN, MAX_VRAGEN, nieuwFormulier, VELD, type Inhoud } from "./formulier.js";
import { bestellingVan, dicht, formulierVan, inhoudVan, magStoppen, mist, nieuwToken, STATUS, tokenVan, vastVan, werkt, zaakGegevens, type Formulier, type Rij, type Status } from "./opslag.js";
import { bestelPaginas, bestelPdf } from "./pagina.js";
import { factuurVan, gekoppeld, koppelKlant, lijktOp, naarFactuur, naarOfferte, offerteVan } from "./verwerken.js";

const MAX_FORMULIEREN = 20;
/** Wat er op jou wacht. */
const DOEN = "status IN ('nieuw','herroepen')";

export async function bestelRoutes(app: FastifyInstance) {
  await app.register(async (s) => beheer(s));
  await app.register(async (s) => bestelPaginas(s));
}

const ja = { type: "boolean" }, uuid = { type: "string", pattern: "^[0-9a-f-]{36}$" }, geld = integer(0, 1e9), kies = (l: readonly string[]) => ({ enum: l });
const dingSchema = object({ id: { type: "string", pattern: "^[0-9a-f]{8}$" }, naam: string(120), uitleg: string(300), prijs: { type: ["integer", "null"], minimum: 0, maximum: 1e9 }, btw: kies(FORMULIER_BTW), eenheid: kies(Object.keys(EENHEDEN)), max: integer(1, 9999), op: ja }, ["id", "naam", "uitleg", "prijs", "btw", "eenheid", "max", "op"]);
const vraagSchema = object({ soort: kies(SOORTEN), tekst: string(500), verplicht: ja, opties: list(string(200), MAX_OPTIES), tot: integer(5, 10) }, ["soort", "tekst", "verplicht"]);
const inhoudSchema = {
  wie: kies(["iedereen", "bedrijven"]), uitleg: string(2000), dingen: list(dingSchema, MAX_DINGEN), vragen: list(vraagSchema, MAX_VRAGEN), velden: object({ telefoon: kies(VELD), adres: kies(VELD), bedrijf: kies(VELD) }, ["telefoon", "adres", "bedrijf"]),
  leveren: list(object({ naam: string(120), prijs: geld, adres: ja }, ["naam", "prijs", "adres"]), MAX_LEVEREN), voorwaarden: string(20_000), bedenktijd: ja, perDag: integer(1, 500), daarna: string(500),
};
type Id = { Params: { id: string } };
type Klant = { Body: { klant?: string | null } };
const klantBody = { schema: { body: object({ klant: { ...uuid, type: ["string", "null"] } }) } };

const bedrijfBij = (r: Pick<Rij, "user_id" | "maker">) => { const l = meerZaken(r.user_id); return l.length ? { bedrijf: (l.find((z) => z.maker === r.maker) ?? l[0]).id } : {}; };
const tel = (sql: string, ...p: unknown[]) => db.prepare(`SELECT COUNT(*) FROM bestellingen WHERE ${sql}`).pluck().get(...p) as number;
const formulierKort = (req: FastifyRequest, f: Formulier) => ({ ...bedrijfBij(f), id: f.id, titel: f.titel, soort: inhoudVan(f).soort, aan: !!f.aan, werkt: werkt(f), aantal: tel("formulier_id = ? AND status != 'verdacht'", f.id), url: `${publicBase(req)}/d/bestellen/${f.token}` });
const formulierLang = (req: FastifyRequest, f: Formulier) => { const b = zaakGegevens(f); return { ...formulierKort(req, f), ...linkStand(f.user_id), ...inhoudVan(f), mist: mist(f), kor: b.kor, standaardBtw: (FORMULIER_BTW as readonly string[]).includes(b.standaardBtw) ? b.standaardBtw : "hoog", afzender: b.naam }; };
const kort = (r: Rij) => ({ ...bedrijfBij(r), id: r.id, nummer: r.nummer, soort: r.soort, titel: r.titel, status: r.status, naam: r.naam, bedrijfsnaam: vastVan(r).bedrijf, incl: r.incl, open: vastVan(r).open, klant: r.klant_id, gemaakt: r.gemaakt });
function lang(req: FastifyRequest, r: Rij) {
  const v = vastVan(r), k = gekoppeld(r), op = lijktOp(r), token = tokenVan(r), offerte = offerteVan(r);
  return { ...kort(r), ...v, mail: r.mail, excl: r.excl, btw: r.btw, klant: k?.id ?? null, klantnaam: k?.naam ?? null, lijktOp: op ? { id: op.id, naam: op.naam } : null, toon: !!r.toon, bericht: r.bericht, klaarOp: r.klaar_op, herroepen: r.herroepen, herroepTekst: r.herroep_tekst, gewijzigd: r.gewijzigd,
    offerte, factuur: factuurVan(r) ?? (offerte ? db.prepare("SELECT o.factuur_id FROM offertes o JOIN facturen f ON f.id = o.factuur_id WHERE o.id = ?").pluck().get(offerte) as string | undefined ?? null : null), herroepbaar: magStoppen(r, BEDENKTIJD), url: token ? `${publicBase(req)}/d/bestelling/${token}` : null };
}

function beheer(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (req, reply) => { const waarom = ["GET", "HEAD"].includes(req.method) ? null : dicht(); if (waarom) return reply.code(503).header("Retry-After", "30").send({ error: waarom }); });

  // ───────── Formulieren ─────────
  const mijn = (req: FastifyRequest<Id>) => formulierVan(uid(req), req.params.id);
  app.get("/api/bestelformulieren", async (req) => { const me = uid(req); return { ...linkStand(me), items: (db.prepare(`SELECT * FROM bestelformulieren WHERE user_id = ?${hier(me, "maker", "maker")} ORDER BY gemaakt, id`).all(me) as Formulier[]).map((f) => formulierKort(req, f)) }; });
  /** Een nieuw formulier staat uit tot je het zelf aanzet. */
  app.post<{ Body: { soort: Inhoud["soort"]; titel: string } }>("/api/bestelformulieren", { schema: { body: object({ soort: kies(["bestelling", "aanvraag"]), titel: string(100) }, ["soort", "titel"]) } }, async (req) => {
    const me = uid(req), id = crypto.randomUUID(), nu = Date.now(), titel = req.body.titel.trim(); moetZaak(me); magDelen(me, "bestelformulier:0", ""); if (!titel) throw fail(400, "Geef het formulier een naam");
    if ((db.prepare("SELECT COUNT(*) FROM bestelformulieren WHERE user_id = ?").pluck().get(me) as number) >= MAX_FORMULIEREN) throw fail(400, `Je kunt hooguit ${MAX_FORMULIEREN} formulieren maken`);
    db.prepare("INSERT INTO bestelformulieren (id,user_id,maker,token,titel,aan,inhoud,gemaakt,gewijzigd) VALUES (?,?,?,?,?,0,?,?,?)").run(id, me, maakt(me), nieuwToken(), titel, JSON.stringify(nieuwFormulier(req.body.soort)), nu, nu); return formulierLang(req, formulierVan(me, id));
  });
  app.get<Id>("/api/bestelformulieren/:id", async (req) => formulierLang(req, mijn(req)));
  app.patch<Id & { Body: Partial<Inhoud> & { titel?: string; aan?: boolean } }>("/api/bestelformulieren/:id", { bodyLimit: 512 * 1024, schema: { body: object({ ...inhoudSchema, titel: string(100), aan: ja }) } }, async (req) => {
    const f = mijn(req), { titel = f.titel, aan = !!f.aan, ...rest } = req.body, i = leesInhoud({ ...inhoudVan(f), ...rest, ...(rest.vragen ? { vragen: leesVragen(rest.vragen as Vraag[]) } : {}) }); if (!titel.trim()) throw fail(400, "Geef het formulier een naam");
    if (aan && !f.aan) { magDelen(f.user_id, `bestelformulier:${f.id}`, titel); if (!linkStand(f.user_id).linksAan) throw fail(403, "Delen met een link staat uit."); const m = mist({ ...f, inhoud: JSON.stringify(i) }); if (m.length) throw fail(400, m[0].tekst); }
    db.prepare("UPDATE bestelformulieren SET titel = ?, aan = ?, inhoud = ?, gewijzigd = ? WHERE id = ?").run(titel.trim(), Number(aan), JSON.stringify(i), Date.now(), f.id); return formulierLang(req, mijn(req));
  });
  /** Een ander adres, als er te veel rommel binnenkomt. Het oude werkt dan meteen niet meer. */
  app.post<Id>("/api/bestelformulieren/:id/adres", async (req) => { const f = mijn(req); db.prepare("UPDATE bestelformulieren SET token = ?, gewijzigd = ? WHERE id = ?").run(nieuwToken(), Date.now(), f.id); return formulierLang(req, mijn(req)); });
  app.get<Id>("/api/bestelformulieren/:id/qr.svg", async (req, reply) => reply.type("image/svg+xml").header("Cache-Control", "private, no-store").send(await qrcode.toString(formulierKort(req, mijn(req)).url, { type: "svg", errorCorrectionLevel: "M", margin: 2 })));
  /** Wat er binnenkwam, blijft staan. */
  app.delete<Id>("/api/bestelformulieren/:id", async (req) => { db.prepare("DELETE FROM bestelformulieren WHERE id = ?").run(mijn(req).id); return { ok: true }; });

  // ───────── Bestellingen ─────────
  const van = (req: FastifyRequest<Id>) => bestellingVan(uid(req), req.params.id);
  app.get<{ Querystring: { wat?: "doen" | "alles" | "spam"; vanaf?: number; aantal?: number } }>("/api/bestellingen", { schema: { querystring: object({ wat: kies(["doen", "alles", "spam"]), vanaf: integer(0), aantal: integer(1, 200) }) } }, async (req) => {
    const me = uid(req), q = req.query, basis = `user_id = ?${hier(me, "maker", "maker")}`, waar = `${basis} AND ${q.wat === "spam" ? "status = 'verdacht'" : q.wat === "doen" ? DOEN : "status != 'verdacht'"}`;
    return { items: (db.prepare(`SELECT * FROM bestellingen WHERE ${waar} ORDER BY ${DOEN} DESC, gemaakt DESC, id LIMIT ? OFFSET ?`).all(me, q.aantal ?? 50, q.vanaf ?? 0) as Rij[]).map(kort), totaal: tel(waar, me),
      stand: { doen: tel(`${basis} AND ${DOEN}`, me), spam: tel(`${basis} AND status = 'verdacht'`, me), alles: tel(`${basis} AND status != 'verdacht'`, me), formulieren: db.prepare(`SELECT COUNT(*) FROM bestelformulieren WHERE ${basis}`).pluck().get(me) as number } };
  });
  app.get<Id>("/api/bestellingen/:id", async (req) => lang(req, van(req)));
  app.patch<Id & { Body: { status?: Exclude<Status, "verdacht" | "herroepen">; bericht?: string; toon?: boolean } }>("/api/bestellingen/:id", { schema: { body: object({ status: kies(STATUS.filter((s) => s !== "verdacht" && s !== "herroepen")), bericht: string(2000), toon: ja }) } }, async (req) => {
    const r = van(req), b = req.body, nu = Date.now(), status = b.status ?? r.status;
    // Wat een klant herriep, blijft herroepen; jij zegt alleen of je het hebt afgehandeld.
    if (b.status && r.herroepen ? !["terug"].includes(status) : b.status === "terug") throw fail(409, r.herroepen ? "Je klant heeft dit herroepen" : "Dit is niet herroepen");
    db.prepare("UPDATE bestellingen SET status = ?, bericht = ?, toon = ?, klaar_op = ?, gewijzigd = ? WHERE id = ?").run(status, b.bericht?.trim() ?? r.bericht, Number(b.toon ?? !!r.toon), status === "klaar" ? r.klaar_op ?? nu : r.herroepen ? r.klaar_op : null, nu, r.id); return lang(req, van(req));
  });
  app.post<Id & Klant>("/api/bestellingen/:id/klant", klantBody, async (req) => { const r = van(req); db.transaction(() => koppelKlant(r, req.body.klant))(); return lang(req, van(req)); });
  app.post<Id & Klant>("/api/bestellingen/:id/factuur", klantBody, async (req) => ({ factuur: naarFactuur(van(req), req.body.klant) }));
  app.post<Id & Klant>("/api/bestellingen/:id/offerte", klantBody, async (req) => ({ offerte: naarOfferte(van(req), req.body.klant) }));
  app.get<Id>("/api/bestellingen/:id/pdf", async (req, reply) => { const r = van(req); return stuurPdf(reply, bestelPdf(r), r.nummer); });
  /** De klant, de offerte en de factuur blijven. De pagina van je klant werkt daarna niet meer. */
  app.delete<Id>("/api/bestellingen/:id", async (req) => { db.prepare("DELETE FROM bestellingen WHERE id = ?").run(van(req).id); return { ok: true }; });
}

const ZOEKTEKST = "plat(concat_ws(' ', nummer, naam, mail, titel, json_extract(inhoud, '$.bedrijf'), json_extract(inhoud, '$.opmerking'), (SELECT group_concat(json_extract(value, '$.tekst'), ' ') FROM json_each(inhoud, '$.regels'))))";
zoekbron({ soort: "bestellingen", zakelijk: true, titel: "Bestellingen", icoon: "koop", zoek(me, woorden, aantal, vanaf) {
  if (!onderdeelAan("werk", me)) return { totaal: 0, items: [] };
  const waar = `user_id = ? AND status != 'verdacht'${hier(me, "maker", "maker")}${woorden.map(() => ` AND instr(${ZOEKTEKST}, ?)`).join("")}`;
  return { totaal: tel(waar, me, ...woorden), items: (db.prepare(`SELECT * FROM bestellingen WHERE ${waar} ORDER BY gemaakt DESC, id LIMIT ? OFFSET ?`).all(me, ...woorden, aantal, vanaf) as Rij[]).map((r) => ({ id: r.id, titel: r.nummer, sub: `${r.naam} · ${r.titel}`, naar: `#werk/bestelling/${r.id}` })) };
} });
