/** De routes van de mail aan leden, en de pagina waarop een lid zich afmeldt voor nieuws. Alles vraagt het recht "mail"; wie te laat is met betalen ziet alleen wie ook de contributie mag zien. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { publicBase } from "../adres.js";
import { integer, list, object, string } from "../apiContract.js";
import { uid } from "../auth.js";
import { mailGrens } from "../bewaren.js";
import { esc, html, linkPaginas, zegIn } from "../bestanden/linkslot.js";
import { FEATURES } from "../cluster/updates.js";
import { runtime } from "../cluster/runtime.js";
import { dagHier } from "../dag.js";
import { mailOutOpen } from "../mail/slot.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { taalVoor } from "../taal/gebruiker.js";
import { eis, fout, magVan, mijnVerenigingen, naam, noteer, vereniging, type Vereniging } from "./basis.js";
import { beginteksten } from "./beginteksten.js";
import { ledenbrieven } from "./brief.js";
import { heet, lid } from "./leden.js";
import { afzender, bericht, berichten, gooiBerichtWeg, maakBericht, maakMail, meldAf, mislukt, ontvangers, POST_FEATURE, postDicht, proef, SOORTEN, stop, verder, verstuur, viaToken, voortgang, vulIn, WIE, wijzigBericht, zelfGedaan, type Bericht, type BerichtIn } from "./post.js";

FEATURES.push(POST_FEATURE);
const v = integer(1), id = { type: "object", properties: { id: integer(1) }, required: ["id"] }, metV = object({ v }, ["v"]);
const AAN = object({ wie: { enum: [...WIE] }, soorten: list(integer(1), 40), team: string(60) }, ["wie", "soorten", "team"]), IN = { onderwerp: string(200), tekst: string(20_000), aan: AAN, soort: { enum: [...SOORTEN] } };
type Id = { Params: { id: number } };

export async function postRoutes(app: FastifyInstance) {
  const P = "/api/vereniging/post", mag = (req: FastifyRequest, van: number) => { const dicht = postDicht(); if (dicht) throw fout(503, dicht); const ik = uid(req); return { ik, er: eis(ik, van, "mail") }; };
  const een = (req: FastifyRequest) => { const b = bericht((req.params as { id: number }).id); if (!b || !mijnVerenigingen(uid(req)).some((x) => x.id === b.groep_id)) throw fout(404, "Dit bericht is er niet meer"); return { ...mag(req, b.groep_id), b }; };
  /** Wat iemand moet betalen, staat alleen in een bericht van wie dat mag weten. */
  const eisGeld = (ik: number, er: Vereniging, b: BerichtIn) => { if ((b.aan?.wie === "laat" || /\{\s*(betalen|payment)\s*\}/i.test(`${b.onderwerp} ${b.tekst}`)) && !magVan(ik, er.id).has("geld-zien")) throw fout(403, "Alleen wie de contributie mag zien, kan leden schrijven over wat ze nog moeten betalen"); };
  const kort = (b: Bericht) => ({ id: b.id, onderwerp: b.onderwerp, stand: b.stand, reden: b.reden, soort: b.soort, aan: b.aan, door: naam(b.door), gewijzigd: b.gewijzigd, verstuurd: b.verstuurd, ...(b.stand === "concept" || b.stand === "zelf" ? {} : { tel: voortgang(b.id) }) });

  app.get<{ Querystring: { v: number; aantal?: number; vanaf?: number } }>(P, { schema: { querystring: object({ v, aantal: integer(1, 50), vanaf: integer(0) }, ["v"]) } }, async (req) => {
    const { ik, er } = mag(req, req.query.v), n = req.query.aantal ?? 10, l = berichten(er.id, n + 1, req.query.vanaf ?? 0), geld = magVan(ik, er.id).has("geld-zien");
    return { open: mailOutOpen(), van: afzender(er.id, ik).adres, grens: mailGrens(), meer: l.length > n, items: l.slice(0, n).map(kort), begin: beginteksten(taalVoor(ik), er.naam, naam(ik)).filter((b) => geld || b.wie !== "laat") };
  });
  app.post<{ Body: BerichtIn & { v: number } }>(P, { schema: { body: object({ v, ...IN }, ["v"]) } }, async (req) => { const { v: van, ...w } = req.body, { ik, er } = mag(req, van); eisGeld(ik, er, w); return { id: maakBericht(ik, er, w) }; });
  app.get<Id>(`${P}/:id`, { schema: { params: id } }, async (req) => {
    const { ik, er, b } = een(req), namen = (l: string) => (JSON.parse(l) as number[]).flatMap((x) => { const m = lid(x); return m && !m.gewist ? [{ id: x, naam: heet(m) }] : []; });
    return { ...kort(b), tekst: b.tekst, open: mailOutOpen(), van: afzender(er.id, ik).adres, grens: mailGrens(), mislukt: b.stand === "concept" ? [] : mislukt(b.id).map((m) => ({ adres: m.adres, leden: namen(m.leden), reden: m.reden })) };
  });
  app.patch<Id & { Body: BerichtIn }>(`${P}/:id`, { schema: { params: id, body: object(IN) } }, async (req) => { const { ik, er, b } = een(req); eisGeld(ik, er, { ...b, ...req.body }); wijzigBericht(b, req.body); return { ok: true }; });
  app.delete<Id>(`${P}/:id`, { schema: { params: id } }, async (req) => { gooiBerichtWeg(een(req).b); return { ok: true }; });

  /** Hoeveel mensen het krijgen, wie niet, en hoe het er bij de eerste uitziet (`nr` voor de volgende). */
  app.get<Id & { Querystring: { nr?: number } }>(`${P}/:id/voorbeeld`, { schema: { params: id, querystring: object({ nr: integer(0) }) } }, async (req) => {
    const { ik, er, b } = een(req); eisGeld(ik, er, b); const o = await ontvangers(er, b), k = o.per[Math.min(req.query.nr ?? 0, o.per.length - 1)], m = k && maakMail(er, { ...b, basis: "" }, k, "");
    return { adressen: o.per.length, leden: o.per.reduce((n, x) => n + x.leden.length, 0), geenNieuws: o.geenNieuws, zonder: { aantal: o.zonder.length, eerste: o.zonder.slice(0, 30).map((l) => ({ id: l.id, naam: heet(l) })) }, eerste: k && m ? { naar: k.leden.map(heet), adres: k.adres, onderwerp: m.onderwerp, tekst: m.tekst } : null };
  });
  app.post<Id>(`${P}/:id/proef`, { schema: { params: id } }, async (req) => { const { ik, er, b } = een(req); eisGeld(ik, er, b); checkRateLimit(`ledenpost-proef:${ik}`, 20, 3600_000); return { naar: await proef(ik, er, b) }; });
  app.post<Id>(`${P}/:id/versturen`, { schema: { params: id } }, async (req) => { const { ik, er, b } = een(req); eisGeld(ik, er, b); return { aantal: await verstuur(ik, er, b, publicBase(req)) }; });
  app.post<Id>(`${P}/:id/stop`, { schema: { params: id } }, async (req) => { stop(een(req).b); return { ok: true }; });
  app.post<Id>(`${P}/:id/verder`, { schema: { params: id } }, async (req) => { const { ik, er, b } = een(req); eisGeld(ik, er, b); verder(ik, b); return { ok: true }; });
  app.post<Id>(`${P}/:id/zelf`, { schema: { params: id } }, async (req) => { const { ik, er, b } = een(req); eisGeld(ik, er, b); await zelfGedaan(ik, er, b); return { ok: true }; });

  // ───────── Zonder mail van je cloud ─────────
  /** Alle adressen, om zelf in een mailprogramma te plakken. Dat staat in het verloop, want zo gaan ze de cloud uit. */
  app.get<Id>(`${P}/:id/adressen`, { schema: { params: id } }, async (req) => { const { ik, er, b } = een(req); eisGeld(ik, er, b); const { per } = await ontvangers(er, b); if (!per.length) throw fout(409, "Er is nog niemand die dit bericht krijgt"); noteer(er.id, ik, "adressen", { aantal: per.length }); return { adressen: per.map((k) => k.adres) }; });
  app.get<Id & { Querystring: { wie: "zonder" | "alle" } }>(`${P}/:id/brieven.pdf`, { schema: { params: id, querystring: object({ wie: { enum: ["zonder", "alle"] } }, ["wie"]) } }, async (req, reply) => {
    const { ik, er, b } = een(req); eisGeld(ik, er, b); const o = await ontvangers(er, b), lijst = [...o.zonder.map((l) => [l]), ...(req.query.wie === "alle" ? o.per.map((k) => k.leden) : [])].slice(0, 1000); if (!lijst.length) throw fout(409, "Er is niemand om een brief aan te schrijven");
    const pdf = ledenbrieven(er, lijst.map((l) => ({ lid: l[0], onderwerp: vulIn(b.onderwerp, er, b, l), tekst: vulIn(b.tekst, er, b, l) })), { taal: b.taal, nu: dagHier() });
    return reply.type("application/pdf").header("Content-Disposition", `attachment; filename="brieven-${dagHier()}.pdf"`).header("Cache-Control", "no-store").send(pdf);
  });
}

/** Voor een lid, zonder account: /d/afmelden/<geheim>. Openen doet nog niets, want mailscanners openen elke link; pas de knop meldt af. */
export function afmeldPaginas(app: FastifyInstance) {
  linkPaginas(app); const PAD = "/d/afmelden/:token", quiet = { logLevel: "silent" as const }; type Vraag = { Params: { token: string }; Querystring: { klaar?: string } };
  const vind = (req: FastifyRequest<Vraag>) => {
    checkRateLimit(`afmelden:${visitorKey(req.ip)}`, 60); const r = /^[\w-]{22}$/.test(req.params.token) ? viaToken(req.params.token) : undefined, er = r && vereniging(r.groep_id);
    if (!r || !er) throw fout(404, "Deze link werkt niet meer. Antwoord op het bericht dat je kreeg, dan zet de vereniging het nieuws voor je uit."); return { r, er };
  };
  app.get<Vraag>(PAD, quiet, async (req, reply) => {
    const { er } = vind(req), z = zegIn(reply); if (req.query.klaar === "1") return html(reply, z("Afgemeld"), `<h1>${z("Je bent afgemeld")}</h1><p>${esc(er.naam)}: ${z("je krijgt geen nieuws meer. Lid blijf je gewoon, en berichten die bij je lidmaatschap horen krijg je nog wel.")}</p>`);
    return html(reply, z("Afmelden voor nieuws"), `<h1>${z("Afmelden voor nieuws")}</h1><p>${esc(er.naam)}</p><p>${z("Wil je geen nieuws meer krijgen? Je blijft gewoon lid, en berichten die bij je lidmaatschap horen krijg je nog wel.")}</p><form method="post"><button>${z("Afmelden")}</button></form>`);
  });
  app.post<Vraag>(PAD, quiet, async (req, reply) => { const { r } = vind(req); if (runtime.enabled && !runtime.isLeader()) throw fout(503, "Even geduld. Probeer het over een minuut nog eens."); meldAf(r); return reply.redirect(`/d/afmelden/${req.params.token}?klaar=1`, 303); });
}
