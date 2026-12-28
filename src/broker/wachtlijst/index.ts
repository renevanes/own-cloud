/** De wachtlijst: de routes voor de app, het beheer en de openbare pagina. Wat er gebeurt staat in kern.ts, wie mag bestellen in stand.ts. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Ctx } from "../context.js";
import { type CustomerRow, setSetting } from "../db.js";
import { RateLimit } from "../codes.js";
import { UserError } from "../fout.js";
import { plat } from "../../plat.js";
import { bestelSlot } from "../gereed.js";
import { taalKlant } from "../taal.js";
import { isTaal } from "../../taal/index.js";
import { audit } from "../verslag.js";
import { eerderGekozen } from "../beheerd/kern.js";
import { type AdminHandler, inhoud } from "../werkplek/vraag.js";
import { type Rij, berichtTekst, eersten, haalWeg, kanBestellen, lees, needRij, schrijfIn, wachtenden, wachtlijstBij, zetStand } from "./kern.js";
import { registerWachtlijstPagina } from "./pagina.js";
import { eisen, getInstelling, inschrijvenOpen, magMailen, standVan, wieMagBestellen } from "./stand.js";

/** Zoveel mensen tegelijk toelaten kan; meer is waarschijnlijk een vergissing. */
const MAX = 500;

export function registerWachtlijst(app: FastifyInstance, ctx: Ctx, admin: AdminHandler) {
  registerWachtlijstPagina(app, ctx);
  type Id = { Params: { id: string }; Body: any };
  type Lijst = { Querystring: { stand?: string; q?: string } };

  // Heeft iemand besteld, dan staat dat erbij: zo zie je wie van de lijst klant is geworden.
  const KLANT = "EXISTS (SELECT 1 FROM orders o JOIN customers c ON c.id = o.customer_id WHERE c.email = w.email AND o.paid_at IS NOT NULL) AS klant";
  const view = (r: Rij & { klant: number }) => ({
    id: r.id, email: r.email, naam: r.naam, hoe: r.hoe, voor: r.voor, bundel: ctx.cfg.bundles.find((b) => b.id === r.bundel)?.title ?? null, tekst: r.tekst, taal: r.taal, via: r.via, stand: r.stand,
    sinds: r.created_at, bevestigd: !!r.bevestigd_at, besluitAt: r.besluit_at, berichtAt: r.bericht_at, klant: !!r.klant,
  });
  const beeld = (stand?: string, q?: string) => {
    const zoek = plat(q).trim(), keuze = stand === "toegelaten" || stand === "afgewezen" ? stand : "wacht";
    const rijen = ctx.db.prepare(`SELECT w.*, ${KLANT} FROM wachtlijst w WHERE w.stand = ? AND instr(plat(concat_ws(' ', w.email, w.naam)), ?) ORDER BY CASE w.stand WHEN 'wacht' THEN w.created_at ELSE -w.besluit_at END, w.id LIMIT ?`)
      .all(keuze, zoek, MAX) as (Rij & { klant: number })[];
    const telling = Object.fromEntries((ctx.db.prepare("SELECT stand, COUNT(*) AS n FROM wachtlijst GROUP BY stand").all() as { stand: string; n: number }[]).map((r) => [r.stand, r.n]));
    return {
      stand: keuze, rijen: rijen.map(view), telling: { wacht: 0, toegelaten: 0, afgewezen: 0, ...telling }, instelling: getInstelling(ctx), eisen: eisen(ctx), open: inschrijvenOpen(ctx),
      url: `${ctx.cfg.publicUrl}/wachtlijst`, wie: wieMagBestellen(ctx), kanBestellen: kanBestellen(ctx), mailKan: !!ctx.cfg.smtpUrl, mailGaat: magMailen(ctx),
    };
  };

  app.get<Lijst>("/v1/admin/wachtlijst", admin<Lijst>("invites", async (_s, req) => beeld(req.query.stand, req.query.q)));
  // Het formulier openzetten en mail versturen raakt mensen buiten de Dienst: dat beslist de eigenaar.
  app.put<{ Body: any }>("/v1/admin/wachtlijst/instelling", admin<{ Body: any }>("staff", async (s, req) => {
    const b = inhoud(req), nu = getInstelling(ctx), n = { open: b.open === undefined ? nu.open : b.open === true, mail: b.mail === undefined ? nu.mail : b.mail === true, maanden: Number(b.maanden ?? nu.maanden) };
    if (!Number.isInteger(n.maanden) || n.maanden < 1 || n.maanden > 24) throw new UserError(400, "Kies 1 tot en met 24 maanden");
    const e = eisen(ctx);
    if (n.open && !nu.open && !(e.bedrijf && e.contact && e.privacy)) throw new UserError(409, "Eerst moeten je bedrijfsnaam, een e-mailadres voor vragen en je privacyverklaring er staan");
    if (n.mail && !nu.mail && !ctx.cfg.smtpUrl) throw new UserError(409, "Je Dienst kan nog geen mail versturen. Stel dat eerst in.");
    setSetting(ctx.db, "wachtlijst", n); audit(ctx, s, "wachtlijst-instelling", null, n);
    return beeld();
  }));
  /** Iemand erbij zetten. Met `toelaten` is hij meteen aan de beurt, ook als hij al op de lijst stond; `id` is dan de weg naar het bericht. */
  app.post<{ Body: any }>("/v1/admin/wachtlijst", admin<{ Body: any }>("invites", async (s, req) => {
    const b = inhoud(req), g = lees(ctx, b, isTaal(b.taal) ? b.taal : "nl"), meteen = b.toelaten === true;
    if (g.fout) throw new UserError(400, g.fout);
    const { rij, nieuw } = schrijfIn(ctx, g, "beheer");
    if (!nieuw && !meteen) throw new UserError(409, "Dit adres staat al op de lijst");
    if (nieuw) audit(ctx, s, "wachtlijst-erbij", rij.id);
    if (meteen && zetStand(ctx, s, [rij.id], "toegelaten").length) { audit(ctx, s, "wachtlijst-toegelaten", rij.id); ctx.track(wachtlijstBij(ctx)); }
    return { id: rij.id, ...beeld() };
  }));
  /** `ids` voor deze mensen, `eerste` voor de zoveel die het langst wachten. */
  app.post<{ Body: any }>("/v1/admin/wachtlijst/toelaten", admin<{ Body: any }>("invites", async (s, req) => {
    const b = inhoud(req), n = Number(b.eerste ?? 0);
    if (b.ids === undefined && (!Number.isInteger(n) || n < 1 || n > MAX)) throw new UserError(400, `Kies hoeveel mensen je toelaat, van 1 tot en met ${MAX}`);
    const gezet = zetStand(ctx, s, Array.isArray(b.ids) ? b.ids.slice(0, MAX).map(String) : eersten(ctx.db, n), "toegelaten");
    for (const id of gezet) audit(ctx, s, "wachtlijst-toegelaten", id);
    if (gezet.length) ctx.track(wachtlijstBij(ctx));
    return { aantal: gezet.length, ...beeld() };
  }));
  for (const [pad, stand, actie] of [["afwijzen", "afgewezen", "wachtlijst-afgewezen"], ["terug", "wacht", "wachtlijst-terug"]] as const) app.post<Id>(`/v1/admin/wachtlijst/:id/${pad}`, admin<Id>("invites", async (s, req) => {
    const r = needRij(ctx.db, req.params.id);
    if (zetStand(ctx, s, [r.id], stand).length) audit(ctx, s, actie, r.id);
    return beeld(r.stand);
  }));
  app.put<Id>("/v1/admin/wachtlijst/:id/hoe", admin<Id>("invites", async (s, req) => {
    const r = needRij(ctx.db, req.params.id), hoe = inhoud(req).hoe;
    if (hoe !== "beheerd" && hoe !== "zelf") throw new UserError(400, "Kies wie de cloud beheert");
    ctx.db.prepare("UPDATE wachtlijst SET hoe = ? WHERE id = ?").run(hoe, r.id); audit(ctx, s, "wachtlijst-beheer", r.id, { hoe });
    return een(r.id);
  }));
  app.delete<Id>("/v1/admin/wachtlijst/:id", admin<Id>("invites", async (s, req) => {
    const r = needRij(ctx.db, req.params.id);
    haalWeg(ctx, r, "beheer"); audit(ctx, s, "wachtlijst-weg", r.id);
    return beeld(r.stand);
  }));
  const een = (id: string) => {
    needRij(ctx.db, id);
    const r = ctx.db.prepare(`SELECT w.*, ${KLANT} FROM wachtlijst w WHERE w.id = ?`).get(id) as Rij & { klant: number };
    return { rij: view(r), kanBestellen: kanBestellen(ctx), mailGaat: magMailen(ctx), bericht: r.stand === "toegelaten" ? berichtTekst(ctx, r) : null };
  };
  app.get<Id>("/v1/admin/wachtlijst/:id", admin<Id>("invites", async (_s, req) => een(req.params.id)));
  // Het bericht "je bent aan de beurt": de Dienst mailt het, of je stuurt het zelf en geeft dat hier aan.
  app.post<Id>("/v1/admin/wachtlijst/:id/bericht", admin<Id>("invites", async (s, req) => {
    const r = needRij(ctx.db, req.params.id), zelf = inhoud(req).zelf === true;
    if (r.stand !== "toegelaten") throw new UserError(409, "Laat deze persoon eerst toe");
    if (!zelf && !magMailen(ctx)) throw new UserError(409, "De Dienst stuurt nu geen mail naar de wachtlijst. Stuur het bericht zelf, of zet dat aan.");
    if (!zelf && !kanBestellen(ctx)) throw new UserError(409, "Bestellen is nog dicht. Het bericht gaat vanzelf zodra je het opent voor de wachtlijst.");
    ctx.db.prepare("UPDATE wachtlijst SET bericht_at = ?, pogingen = 0, next_at = 0 WHERE id = ?").run(zelf ? Date.now() : null, r.id);
    audit(ctx, s, "wachtlijst-bericht", r.id, { zelf });
    if (!zelf) await wachtlijstBij(ctx);
    return een(r.id);
  }));
}

/** In de app, ingelogd met een code per mail: het adres is dus zeker van deze persoon. */
export function registerWachtlijstApp(app: FastifyInstance, ctx: Ctx, needAuth: (req: FastifyRequest, reply: FastifyReply) => CustomerRow | null) {
  const limiet = new RateLimit(10, 3600_000);
  const stand = (c: CustomerRow) => {
    const reden = bestelSlot(ctx, c.email);
    return { mag: !reden, reden, wachtlijst: { open: inschrijvenOpen(ctx), stand: standVan(ctx, c.email) }, hoe: eerderGekozen(ctx, c.email) ?? null, bundel: ctx.db.prepare("SELECT bundel FROM wachtlijst WHERE email = ?").pluck().get(c.email) ?? null };
  };
  app.get("/v1/bestellen", async (req, reply) => { const c = needAuth(req, reply); return c ? stand(c) : undefined; });
  app.post<{ Body: Record<string, unknown> }>("/v1/wachtlijst", async (req, reply) => {
    const c = needAuth(req, reply); if (!c) return;
    if (!limiet.ok(c.id)) return reply.code(429).send({ error: "Je hebt dit net al een paar keer gedaan. Probeer het later opnieuw." });
    if (!inschrijvenOpen(ctx)) return reply.code(409).send({ error: "De wachtlijst is nog niet open" });
    // Eén tik is genoeg: zonder naam nemen we het deel voor het apenstaartje.
    const deel = c.email.split("@")[0], naam = String(req.body?.naam ?? "").trim() || (deel.length > 1 ? deel : c.email);
    const g = lees(ctx, { ...req.body, naam, email: c.email }, taalKlant(req));
    if (g.fout) return reply.code(400).send({ error: g.fout });
    schrijfIn(ctx, g, "app");
    return stand(c);
  });
}
export { wachtenden, wachtlijstBij };
