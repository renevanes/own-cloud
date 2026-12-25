/**
 * Offertes. Een concept wijzig je vrij; maak je hem klaar, dan krijgt hij een nummer en kan je klant antwoorden: jij noteert het zelf,
 * of je klant doet het via een link. Die pagina werkt zonder scripts en alleen als delen met een link aanstaat. Er gaat nooit een mail uit.
 * Van een offerte maak je met één tik een factuur of een project.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { esc, html, linkPaginas, linksOn, zegIn } from "../bestanden/linkslot.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { aanVan, bedrijfVan, controle, klantKeuzes, maakConcept, pdfMet, regelSchema } from "../facturen/index.js";
import { mailVan } from "../facturen/opmaak.js";
import { dagErbij, HEEL, nummerVan, telOp, type Aan, type Bedrijf, type Regel, type Stuk } from "../facturen/rekenen.js";
import { onderdeelAan } from "../gebruik/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { publicBase } from "../settingsRoutes.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { streek, taalVan } from "../taal/index.js";
import { parseDay } from "../taken/store.js";
import { getUser } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { fail, werkSetup } from "../werk/basis.js";
import { klantVan } from "../werk/klanten.js";
import { plat, zoekbron } from "../zoeken.js";

export const OFFERTES_FEATURE = "offertes-v1";
registreerVertrek({ id: "offertes", naam: "Offertes", tabellen: ["offertes"] });
registreerSoort({ id: "werk.offerte", onderdeel: "werk", naam: "Antwoord op een offerte", uitleg: "Als je klant via de link akkoord gaat of de offerte afwijst." });

interface Rij {
  id: string; user_id: number; maker: number; klant_id: string; nummer: string | null; datum: string | null; geldig: number; geldig_tot: string | null; kenmerk: string; tekst: string; taal: "nl" | "en"; regels: string; kop: string | null;
  excl: number; btw: number; incl: number; status: "concept" | "open" | "akkoord" | "nee"; token: string | null; door: string; bericht: string; antwoord: number | null; factuur_id: string | null; gemaakt: number; gewijzigd: number;
}
const dicht = () => runtime.featuresBlocked() || runtime.featureMissing(OFFERTES_FEATURE);
const WACHT = "Je servers worden nog bijgewerkt. Offertes maken kan zodra alle dataservers de nieuwste versie draaien.";
const vandaag = () => new Date().toISOString().slice(0, 10);
const rijVan = (me: number, id: string): Rij => { const r = db.prepare("SELECT * FROM offertes WHERE id = ? AND user_id = ?").get(id, me) as Rij | undefined; if (!r) throw fail(404, "Deze offerte bestaat niet meer"); return r; };
const conceptVan = (me: number, id: string) => { const r = rijVan(me, id); if (r.status !== "concept") throw fail(409, "Deze offerte is al klaar. Zet hem eerst weer open om iets te wijzigen."); return r; };

function stukVan(r: Rij): Stuk {
  const kop = r.kop ? JSON.parse(r.kop) as { bedrijf: Bedrijf; aan: Aan } : { bedrijf: bedrijfVan(r.user_id), aan: aanVan(klantVan(r.user_id, r.klant_id)) }, datum = r.datum ?? vandaag();
  return { soort: "offerte", nummer: r.nummer, datum, vervalt: r.geldig_tot ?? dagErbij(datum, r.geldig), van: null, tot: null, kenmerk: r.kenmerk, tekst: r.tekst, taal: r.taal, regels: JSON.parse(r.regels), ...kop, creditVan: null, definitief: null };
}
/** Een offerte heeft minder nodig dan een factuur: geen IBAN, KVK-nummer of adres van je klant. */
function mist(s: Stuk) {
  const uit: { waar: "bedrijf" | "offerte"; tekst: string }[] = [];
  if (!s.bedrijf.naam) uit.push({ waar: "bedrijf", tekst: "Vul de naam van je bedrijf in." });
  for (const f of controle(s).fouten) if (f.waar === "factuur" && !f.tekst.startsWith("Het totaal")) uit.push({ waar: "offerte", tekst: s.regels.length ? f.tekst : "Zet minstens één regel op de offerte." });
  return uit;
}
const linkVan = (req: FastifyRequest, r: Rij) => (r.token && linksOn() ? `${publicBase(req)}/d/offerte/${r.token}` : null);
/** Een weggegooid concept telt niet meer: dan mag je er opnieuw een maken. */
const factuurBij = (r: Rij) => (r.factuur_id && db.prepare("SELECT 1 FROM facturen WHERE id = ? AND user_id = ?").get(r.factuur_id, r.user_id) ? r.factuur_id : null);
const kort = (r: Rij) => ({ id: r.id, klant: r.klant_id, nummer: r.nummer, datum: r.datum, geldigTot: r.geldig_tot, status: r.status, excl: r.excl, incl: r.incl, factuur: factuurBij(r), gewijzigd: r.gewijzigd });
function lang(req: FastifyRequest, id: string) {
  const r = rijVan(uid(req), id), s = stukVan(r), t = telOp(s.regels, s.bedrijf.kor), link = linkVan(req, r);
  return { ...kort(r), soort: "offerte", geldig: r.geldig, kenmerk: r.kenmerk, tekst: r.tekst, taal: r.taal, regels: s.regels, aan: s.aan, kor: s.bedrijf.kor, btw: t.btw, mist: r.status === "concept" ? mist(s) : [], door: r.door, bericht: r.bericht, antwoord: r.antwoord, link, linksAan: linksOn(), mail: r.status === "concept" ? null : mailVan(s, link ?? "") };
}

const dag = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, uuid = { type: "string", pattern: "^[0-9a-f-]{36}$" };
type Id = { Params: { id: string } };
export async function offerteRoutes(app: FastifyInstance) {
  await app.register(async (s) => beheer(s));
  await app.register(async (s) => pagina(s));
}
function beheer(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (req, reply) => { if (!["GET", "HEAD"].includes(req.method) && dicht()) return reply.code(503).header("Retry-After", "30").send({ error: WACHT }); });

  app.get<{ Querystring: { klant?: string; vanaf?: number; aantal?: number } }>("/api/offertes", { schema: { querystring: object({ klant: uuid, vanaf: integer(0), aantal: integer(1, 200) }) } }, async (req) => {
    const me = uid(req), q = req.query, waar = `user_id = ?${q.klant ? " AND klant_id = ?" : ""}`, p = [me, ...(q.klant ? [q.klant] : [])];
    return { items: (db.prepare(`SELECT * FROM offertes WHERE ${waar} ORDER BY status = 'concept' DESC, status = 'open' DESC, COALESCE(datum, '9999') DESC, gemaakt DESC LIMIT ? OFFSET ?`).all(...p, q.aantal ?? 50, q.vanaf ?? 0) as Rij[]).map(kort),
      stand: db.prepare(`SELECT COUNT(*) AS alles, COALESCE(SUM(status = 'open'),0) AS open, COALESCE(SUM(CASE WHEN status = 'open' THEN incl END),0) AS bedrag, COALESCE(SUM(status = 'akkoord' AND NOT EXISTS (SELECT 1 FROM facturen f WHERE f.id = factuur_id)),0) AS akkoord FROM offertes WHERE ${waar}`).get(...p) };
  });
  app.post<{ Body: { klant: string } }>("/api/offertes", { schema: { body: object({ klant: uuid }, ["klant"]) } }, async (req) => {
    const me = uid(req), k = klantVan(me, req.body.klant), x = klantKeuzes(k), id = crypto.randomUUID(), nu = Date.now();
    db.prepare("INSERT INTO offertes (id,user_id,maker,klant_id,kenmerk,taal,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?,?)").run(id, me, me, k.id, x.kenmerk, x.taal, nu, nu); return lang(req, id);
  });
  app.get<Id>("/api/offertes/:id", async (req) => lang(req, req.params.id));
  app.patch<Id & { Body: { geldig?: number; kenmerk?: string; tekst?: string; taal?: "nl" | "en"; regels?: Regel[] } }>("/api/offertes/:id", { schema: { body: object({ geldig: integer(1, 365), kenmerk: string(200), tekst: string(4000), taal: { enum: ["nl", "en"] }, regels: list(regelSchema, 500) }) } }, async (req) => {
    const me = uid(req), r = conceptVan(me, req.params.id), b = req.body, regels = b.regels ? b.regels.map(({ bron: _, ...x }) => ({ ...x, tekst: x.tekst.trim() })) : JSON.parse(r.regels) as Regel[], t = telOp(regels, bedrijfVan(me).kor);
    if (Math.abs(t.incl) > 1e11) throw fail(400, "Dit bedrag is te hoog voor één offerte");
    db.prepare("UPDATE offertes SET geldig=?, kenmerk=?, tekst=?, taal=?, regels=?, excl=?, btw=?, incl=?, gewijzigd=? WHERE id=?").run(b.geldig ?? r.geldig, b.kenmerk?.trim() ?? r.kenmerk, b.tekst?.trim() ?? r.tekst, b.taal ?? r.taal, JSON.stringify(regels), t.excl, t.btw, t.incl, Date.now(), r.id);
    return lang(req, r.id);
  });
  app.delete<Id>("/api/offertes/:id", async (req) => { db.prepare("DELETE FROM offertes WHERE id = ?").run(rijVan(uid(req), req.params.id).id); return { ok: true }; });

  /** Klaar om te sturen. Stond hij al eens klaar, dan houdt hij zijn nummer. */
  app.post<Id & { Body: { vandaag: string } }>("/api/offertes/:id/klaar", { schema: { body: object({ vandaag: dag }, ["vandaag"]) } }, async (req) => {
    const me = uid(req), nu = req.body.vandaag; parseDay(nu);
    db.transaction(() => {
      const r = conceptVan(me, req.params.id), s = stukVan({ ...r, datum: nu }), m = mist(s); if (m.length) throw fail(400, m[0].tekst);
      const reeks = `O${nu.slice(0, 4)}-`, volg = (db.prepare("SELECT COALESCE(MAX(volg),0) FROM offertes WHERE maker = ? AND reeks = ?").pluck().get(me, reeks) as number) + 1, t = telOp(s.regels, s.bedrijf.kor);
      if (r.nummer) db.prepare("UPDATE offertes SET datum=? WHERE id=?").run(nu, r.id); else db.prepare("UPDATE offertes SET nummer=?, reeks=?, volg=?, datum=? WHERE id=?").run(nummerVan(reeks, volg, 4), reeks, volg, nu, r.id);
      db.prepare("UPDATE offertes SET status='open', geldig_tot=?, kop=?, token=?, excl=?, btw=?, incl=?, gewijzigd=? WHERE id=?").run(dagErbij(nu, r.geldig), JSON.stringify({ bedrijf: s.bedrijf, aan: s.aan }), crypto.randomBytes(24).toString("base64url"), t.excl, t.btw, t.incl, Date.now(), r.id);
    })();
    return lang(req, req.params.id);
  });
  /** Weer een concept. De oude link werkt dan niet meer: je klant gaat nooit akkoord met iets wat daarna verandert. */
  app.post<Id>("/api/offertes/:id/open", async (req) => {
    const r = rijVan(uid(req), req.params.id); if (factuurBij(r)) throw fail(409, "Van deze offerte is al een factuur gemaakt");
    db.prepare("UPDATE offertes SET status='concept', kop=NULL, geldig_tot=NULL, token=NULL, door='', bericht='', antwoord=NULL, factuur_id=NULL, gewijzigd=? WHERE id=?").run(Date.now(), r.id); return lang(req, r.id);
  });
  /** Alleen de link intrekken; de offerte blijft staan. */
  app.delete<Id>("/api/offertes/:id/link", async (req) => { const r = rijVan(uid(req), req.params.id); db.prepare("UPDATE offertes SET token=NULL, gewijzigd=? WHERE id=?").run(Date.now(), r.id); return lang(req, r.id); });
  app.post<Id & { Body: { akkoord: boolean | null } }>("/api/offertes/:id/antwoord", { schema: { body: object({ akkoord: { type: ["boolean", "null"] } }, ["akkoord"]) } }, async (req) => {
    const r = rijVan(uid(req), req.params.id), a = req.body.akkoord; if (r.status === "concept") throw fail(400, "Maak de offerte eerst klaar"); if (factuurBij(r)) throw fail(409, "Van deze offerte is al een factuur gemaakt");
    db.prepare("UPDATE offertes SET status=?, door='', bericht='', antwoord=?, gewijzigd=? WHERE id=?").run(a === null ? "open" : a ? "akkoord" : "nee", a === null ? null : Date.now(), Date.now(), r.id); return lang(req, r.id);
  });
  app.post<Id>("/api/offertes/:id/factuur", async (req) => {
    const me = uid(req), r = rijVan(me, req.params.id); if (r.status === "concept") throw fail(400, "Maak de offerte eerst klaar");
    const al = factuurBij(r); if (al) return { factuur: al };
    return db.transaction(() => { const factuur = maakConcept(me, r.klant_id, { regels: JSON.parse(r.regels), kenmerk: r.kenmerk || r.nummer! }); db.prepare("UPDATE offertes SET factuur_id=?, status='akkoord', antwoord=COALESCE(antwoord, ?), gewijzigd=? WHERE id=?").run(factuur, Date.now(), Date.now(), r.id); return { factuur }; })();
  });
  /** De uren op de offerte worden het budget van het project. */
  app.post<Id>("/api/offertes/:id/project", async (req) => {
    const me = uid(req), r = rijVan(me, req.params.id), regels = JSON.parse(r.regels) as Regel[], uren = regels.filter((x) => x.eenheid === "uur"), prijzen = new Set(uren.map((x) => x.prijs)), id = crypto.randomUUID(); klantVan(me, r.klant_id);
    const naam = (regels[0]?.tekst.split("\n")[0] || r.nummer || "").slice(0, 100) || "Offerte";
    db.prepare("INSERT INTO klant_projecten (id,user_id,klant_id,naam,tarief,budget,gemaakt) VALUES (?,?,?,?,?,?,?)").run(id, me, r.klant_id, naam, prijzen.size === 1 ? uren[0].prijs : null, uren.length ? Math.round((uren.reduce((n, x) => n + x.aantal, 0) * 60) / HEEL) : null, Date.now());
    return { project: id, naam };
  });
  app.get<Id & { Querystring: { download?: string } }>("/api/offertes/:id/pdf", { schema: { querystring: object({ download: string(1) }) } }, async (req, reply) => {
    const r = rijVan(uid(req), req.params.id); return stuurPdf(reply, r, !!req.query.download);
  });
}
const stuurPdf = (reply: FastifyReply, r: Rij, download: boolean) => reply.type("application/pdf").header("Content-Disposition", `${download ? "attachment" : "inline"}; filename="${r.nummer ?? "offerte"}.pdf"`).header("Cache-Control", "private, no-store").send(pdfMet(stukVan(r), r.maker));

// ───────── Voor je klant ─────────

const schoon = (s: unknown, max: number) => String(s ?? "").replace(/[\0-\x09\x0b-\x1f\x7f]/g, " ").trim().slice(0, max);
function pagina(app: FastifyInstance) {
  linkPaginas(app);
  type Vraag = { Params: { token: string }; Body: { naam?: string; bericht?: string; antwoord?: string; website?: string } };
  const quiet = { logLevel: "silent" as const };
  const vind = (req: FastifyRequest<Vraag>) => {
    checkRateLimit(`offerte:${visitorKey(req.ip)}`, 120);
    const r = /^[\w-]{32}$/.test(req.params.token) ? db.prepare("SELECT * FROM offertes WHERE token = ?").get(req.params.token) as Rij | undefined : undefined;
    if (!r || r.status === "concept" || !linksOn() || getUser(r.user_id)?.status !== "active" || !onderdeelAan("werk", r.user_id)) throw fail(404, "Deze link werkt niet (meer). Vraag een nieuwe aan degene die hem stuurde.");
    return r;
  };
  app.get<Vraag>("/d/offerte/:token", quiet, async (req, reply) => {
    const r = vind(req), s = stukVan(r), z = zegIn(reply), taal = streek(taalVan(req)), pad = `/d/offerte/${r.token}`, geld = (c: number) => (c / 100).toLocaleString(taal, { style: "currency", currency: "EUR" }), dagTekst = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(taal, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
    const kop = `<h1>${z("Offerte")} ${esc(r.nummer)}</h1><p>${z("Van")} ${esc(s.bedrijf.naam)}, ${z("voor")} ${esc(s.aan.naam)}</p><p><b>${esc(geld(r.incl))}</b> ${r.btw ? z("met btw") : ""}<br>${z(`Geldig tot en met ${dagTekst(r.geldig_tot!)}`)}</p><p class="knoppen"><a class="knop licht" href="${pad}/offerte.pdf">${z("Offerte bekijken")}</a></p>`;
    if (r.status !== "open") return html(reply, r.nummer!, `${kop}<p>${r.status === "akkoord" ? z("Je bent akkoord gegaan met deze offerte.") : z("Deze offerte is afgewezen.")}</p>`);
    if (r.geldig_tot! < vandaag()) return html(reply, r.nummer!, `${kop}<p class="fout">${z("Deze offerte is verlopen. Vraag een nieuwe aan.")}</p>`);
    return html(reply, r.nummer!, `${kop}<form method="post" action="${pad}"><label>${z("Je naam")}<input name="naam" required maxlength="100" autocomplete="name"></label><label>${z("Opmerking (mag leeg blijven)")}<textarea name="bericht" maxlength="1000" rows="3"></textarea></label>
      <label class="vang" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><button name="antwoord" value="ja">${z("Ik ga akkoord")}</button> <button name="antwoord" value="nee" class="licht">${z("Nee, bedankt")}</button></form>`);
  });
  app.get<Vraag>("/d/offerte/:token/offerte.pdf", quiet, async (req, reply) => stuurPdf(reply, vind(req), false));
  app.post<Vraag>("/d/offerte/:token", { ...quiet, bodyLimit: 8192 }, async (req, reply) => {
    const r = vind(req), b = req.body ?? {}, naam = schoon(b.naam, 100).replace(/\s+/g, " "); if (dicht()) throw fail(503, "Dit is niet gelukt. Probeer het opnieuw.");
    if (b.website || !["ja", "nee"].includes(b.antwoord ?? "")) throw fail(400, "Dit is niet gelukt. Probeer het opnieuw.");
    if (!naam) throw fail(400, "Vul je naam in.");
    checkRateLimit(`offerte-antwoord:${visitorKey(req.ip)}`, 10, 3600_000);
    const ja = b.antwoord === "ja", bericht = schoon(b.bericht, 1000);
    // Eén antwoord telt; tegelijk of nog eens sturen verandert niets.
    if (r.geldig_tot! >= vandaag() && db.prepare("UPDATE offertes SET status=?, door=?, bericht=?, antwoord=?, gewijzigd=? WHERE id=? AND status='open' AND token=?").run(ja ? "akkoord" : "nee", naam, bericht, Date.now(), Date.now(), r.id, r.token).changes) {
      const taal = taalVoor(r.user_id); meld(r.user_id, "werk.offerte", { titel: vertaalBericht(taal, ja ? "Akkoord op je offerte" : "Je offerte is afgewezen", { los: true }), tekst: `${naam}, ${r.nummer}`, vertaald: true, link: `werk/offerte/${r.id}`, sleutel: `offerte:${r.id}:${r.token!.slice(0, 8)}` });
      if (runtime.enabled && !(await runtime.waitDurable())) throw fail(503, "We konden dit nog niet zeker opslaan. Open de link over een minuut nog eens.");
    }
    return reply.redirect(`/d/offerte/${r.token}`, 303);
  });
}

zoekbron({ soort: "offertes", titel: "Offertes", icoon: "tekst", zoek(me, woorden, aantal, vanaf) {
  if (!onderdeelAan("werk", me) || !getUser(me)) return { totaal: 0, items: [] };
  const raak = (db.prepare("SELECT o.*, k.naam FROM offertes o JOIN klanten k ON k.id = o.klant_id WHERE o.user_id = ? AND o.nummer IS NOT NULL ORDER BY o.datum DESC").all(me) as (Rij & { naam: string })[]).filter((r) => { const t = plat(`${r.nummer} ${r.naam} ${r.kenmerk} ${(JSON.parse(r.regels) as Regel[]).map((x) => x.tekst).join(" ")}`); return woorden.every((w) => t.includes(w)); });
  return { totaal: raak.length, items: raak.slice(vanaf, vanaf + aantal).map((r) => ({ id: r.id, titel: r.nummer!, sub: `${r.naam} · ${r.datum}`, naar: `#werk/offerte/${r.id}` })) };
} });
