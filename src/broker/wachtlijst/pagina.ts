/** De openbare pagina's van de wachtlijst: inschrijven, en met een persoonlijke link bevestigen of jezelf weghalen. Zonder script. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import crypto from "node:crypto";
import type { Ctx } from "../context.js";
import { getBrand } from "../brand.js";
import { RateLimit } from "../codes.js";
import { esc, openPagina } from "../openpagina.js";
import { BASIS, isTaal, taalVan } from "../../taal/index.js";
import { VOOR, bevestig, haalWeg, kanBestellen, lees, schrijfIn, uitnodiging, vanLink, vol, vraagBevestiging } from "./kern.js";
import { getInstelling, inschrijvenOpen, magMailen, wieMagBestellen } from "./stand.js";

/** Een thuisnetwerk heeft één IPv4-adres, maar een heel blok IPv6-adressen (/64): dat telt als één bezoeker. */
export const bezoeker = (ip: string) => (ip.includes(":") && !ip.includes(".") ? ip.split("::")[0].split(":").slice(0, 4).join(":") : ip);

type Form = Record<string, string | undefined>;

export function registerWachtlijstPagina(app: FastifyInstance, ctx: Ctx) {
  const perAdres = new RateLimit(5, 3600_000), perLink = new RateLimit(60, 3600_000);
  const pagina = (req: FastifyRequest, reply: FastifyReply, status: number, inhoud: (vast: (s: unknown) => string) => string, taal?: string) => openPagina(ctx, req, reply, status, "Wachtlijst", inhoud, taal);

  // ── Ondertekend tijdstip: een programma dat formulieren vult, haalt de pagina niet eerst op of is binnen twee tellen klaar ──
  const stempel = (nu = Date.now()) => `${nu}.${ctx.secrets.hmac(`wachtlijst-form:${nu}`).slice(0, 32)}`;
  const leeftijd = (v: unknown) => {
    const [t, s] = String(v ?? "").split("."), got = Buffer.from(String(s ?? "")), want = Buffer.from(ctx.secrets.hmac(`wachtlijst-form:${t}`).slice(0, 32));
    return got.length === want.length && crypto.timingSafeEqual(got, want) ? Date.now() - Number(t) : null;
  };

  const dicht = (req: FastifyRequest, reply: FastifyReply, status: number, taal: string) => pagina(req, reply, status, (vast) => wieMagBestellen(ctx) === "iedereen"
    ? `<h1>Je hoeft niet te wachten</h1><p>Bij ${vast(getBrand(ctx).name)} kun je meteen bestellen.</p><p><a href="${esc(uitnodiging(ctx))}">Zo begin je</a></p>`
    : `<h1>De wachtlijst is nog niet open</h1><p>Je kunt je hier nu nog niet inschrijven. Kijk later nog eens.</p>`, taal);

  const formulier = (req: FastifyRequest, reply: FastifyReply, taal: string, f: Form = {}, fout = "", status = 200) => pagina(req, reply, status, (vast) => {
    const b = getBrand(ctx), keuze = (waarde: string, naam: string, nu: string | undefined) => `<option value="${esc(waarde)}"${waarde === (nu ?? "") ? " selected" : ""}>${naam}</option>`;
    // Beheerd staat voorop: dat zijn voorlopig de eerste klanten.
    const hoe = (waarde: string, naam: string, uitleg: string) => `<label class="keus"><input type="radio" name="hoe" value="${waarde}"${waarde === (f.hoe === "zelf" ? "zelf" : "beheerd") ? " checked" : ""}><span>${naam}<small>${uitleg}</small></span></label>`;
    return `<h1>Zet jezelf op de wachtlijst</h1>
<p>Wil je een eigen cloud? Je krijgt bericht als je aan de beurt bent. Je zit nergens aan vast.</p>
${fout ? `<p class="fout" role="alert">${fout}</p>` : ""}<form method="post" action="/wachtlijst">
<label>Je naam<input name="naam" autocomplete="name" required maxlength="100" value="${vast(f.naam)}"></label>
<label>Je e-mailadres<input name="email" type="email" autocomplete="email" required maxlength="254" value="${vast(f.email)}"></label>
<fieldset><legend>Hoe wil je het?</legend>${hoe("beheerd", "Regel en beheer hem voor mij", "Jij logt in, wij doen de rest.")}${hoe("zelf", "Ik doe het zelf", "Je zet hem klaar met de app.")}</fieldset>
<label>Voor wie is de cloud?<select name="voor">${Object.entries(VOOR).map(([id, naam]) => keuze(id, naam, f.voor)).join("")}</select></label>
<details${f.tekst || f.bundel ? " open" : ""}><summary>Meer vertellen, als je wilt</summary><label>Welk pakket lijkt je wat?<select name="bundel">${keuze("", "Dat weet ik nog niet", f.bundel)}${ctx.cfg.bundles.map((x) => keuze(x.id, esc(x.title), f.bundel)).join("")}</select></label>
<label>Iets erbij schrijven<textarea name="tekst" maxlength="500">${vast(f.tekst)}</textarea></label></details>
<label class="pot" aria-hidden="true">Laat dit leeg<input name="website" tabindex="-1" autocomplete="off"></label>
<input type="hidden" name="t" value="${esc(f.t ?? stempel())}"><input type="hidden" name="taal" value="${esc(taal)}">
<button>Zet me op de wachtlijst</button></form>
<p class="onder"><small>We bewaren je gegevens hooguit ${getInstelling(ctx).maanden} maanden, alleen voor de wachtlijst. <a href="${esc(b.privacyUrl)}">Lees wat we met je gegevens doen</a>.</small></p>
<p><small>${taal === BASIS ? `<a href="/wachtlijst?taal=en" lang="en">${vast("English")}</a>` : `<a href="/wachtlijst?taal=${BASIS}" lang="${BASIS}">${vast("Nederlands")}</a>`}</small></p>`;
  }, taal);

  const taalUit = (req: FastifyRequest, v: unknown) => (isTaal(v) ? v : taalVan(req));
  app.get<{ Querystring: Form }>("/wachtlijst", async (req, reply) => {
    const taal = taalUit(req, req.query.taal);
    return inschrijvenOpen(ctx) ? formulier(req, reply, taal) : dicht(req, reply, 200, taal);
  });
  app.post<{ Body: Form }>("/wachtlijst", async (req, reply) => {
    const f: Form = Object.fromEntries(Object.entries(req.body ?? {}).map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 600) : ""])), taal = taalUit(req, f.taal);
    if (!inschrijvenOpen(ctx)) return dicht(req, reply, 403, taal);
    const klaar = () => pagina(req, reply, 200, (vast) => {
      const contact = getBrand(ctx).contact.email;
      return `<h1>Je staat op de wachtlijst</h1>${magMailen(ctx)
        ? `<p>Is dit adres nieuw op de lijst? Dan krijg je zo een mail om het te bevestigen. Kijk ook bij je spam.</p><p>Ben je aan de beurt, dan krijg je bericht op dit adres. Je hoeft tot dan niets te doen.</p>`
        : `<p>Ben je aan de beurt, dan krijg je bericht op dit e-mailadres. Je hoeft tot dan niets te doen.</p>`}
<p>Wil je van de lijst af, of klopt er iets niet? Mail ${vast(contact)}.</p>`;
    }, taal);
    // Dit veld ziet een mens niet. Wie het invult, krijgt een gewoon antwoord en komt niet op de lijst.
    if (f.website) return klaar();
    const oud = leeftijd(f.t);
    if (oud === null || oud > 86400_000) return formulier(req, reply, taal, { ...f, t: undefined }, "Deze pagina stond te lang open. Kijk of alles klopt en verstuur het nog een keer.", 400);
    if (oud < 2000) return formulier(req, reply, taal, f, "Dat ging wel erg snel. Kijk of alles klopt en verstuur het nog een keer.", 400);
    const g = lees(ctx, f, taal);
    if (g.fout) return formulier(req, reply, taal, f, g.fout, 400);
    if (!perAdres.ok(bezoeker(req.ip))) return formulier(req, reply, taal, f, "Vanaf jouw internetverbinding zijn net al een paar mensen ingeschreven. Probeer het over een uur opnieuw.", 429);
    if (vol(ctx.db)) return formulier(req, reply, taal, f, "Het is nu te druk op de wachtlijst. Probeer het morgen opnieuw.", 429);
    const { rij } = schrijfIn(ctx, g, "web");
    ctx.track(vraagBevestiging(ctx, rij.id));
    return klaar();
  });

  // ── Persoonlijke link uit de mail. Openen verandert niets: mailprogramma's openen links soms zelf, om ze na te kijken ──
  const mijn = (req: FastifyRequest, reply: FastifyReply, f: Form, fn: (r: NonNullable<ReturnType<typeof vanLink>>) => unknown) => {
    const r = perLink.ok(bezoeker(req.ip)) ? vanLink(ctx, f.i, f.s) : null;
    if (!r) return pagina(req, reply, 404, () => `<h1>Deze link werkt niet meer</h1><p>Je staat niet (meer) op de wachtlijst, of de link is niet compleet.</p>${inschrijvenOpen(ctx) ? `<p><a href="/wachtlijst">Naar de wachtlijst</a></p>` : ""}`);
    return fn(r);
  };
  const toon = (req: FastifyRequest, reply: FastifyReply, f: Form) => mijn(req, reply, f, (r) => pagina(req, reply, 200, (vast) => {
    const b = getBrand(ctx), vraag = r.stand === "wacht" && !r.bevestigd_at;
    const kop = vraag ? "Klopt dit?" : r.stand === "wacht" ? "Je staat op de wachtlijst" : r.stand === "toegelaten" ? "Je bent aan de beurt" : "Er is nu geen plek voor je";
    const uitleg = vraag ? "Bevestig dat je op de wachtlijst wilt. Je zit nergens aan vast."
      : r.stand === "wacht" ? "Je krijgt bericht als je aan de beurt bent. Je hoeft tot dan niets te doen."
      : r.stand === "afgewezen" ? "We kunnen je nu niet als klant aannemen. Over een maand zijn je gegevens hier gewist."
      : r.hoe === "beheerd" ? "Wij zetten je cloud voor je klaar. Kijk in het bericht dat je kreeg wat we van je nodig hebben."
      : kanBestellen(ctx) ? "Je kunt nu je eigen cloud bestellen. Log in de app in met dit e-mailadres." : "Bestellen gaat bijna open. Je krijgt bericht zodra het kan.";
    return `<h1>${kop}</h1><p>${uitleg}</p><dl><dt>Naam</dt><dd>${vast(r.naam)}</dd><dt>E-mailadres</dt><dd>${vast(r.email)}</dd><dt>Je cloud</dt><dd>${r.hoe === "beheerd" ? "Wij regelen en beheren hem" : "Je regelt hem zelf"}</dd></dl>
${r.stand === "toegelaten" && r.hoe === "zelf" && kanBestellen(ctx) ? `<p><a href="${esc(uitnodiging(ctx))}">Zo begin je</a></p>` : ""}<form method="post" action="/wachtlijst/mijn"><input type="hidden" name="i" value="${esc(f.i)}"><input type="hidden" name="s" value="${esc(f.s)}">
${vraag ? `<button name="doe" value="ja">Ja, zet me op de wachtlijst</button>` : ""}<button class="stil" name="doe" value="weg">Haal me van de lijst</button></form>
${b.contact.email ? `<p class="onder"><small>Vragen? Mail ${vast(b.contact.email)}.</small></p>` : ""}`;
  }, r.taal));
  app.get<{ Querystring: Form }>("/wachtlijst/mijn", async (req, reply) => toon(req, reply, req.query));
  app.post<{ Body: Form }>("/wachtlijst/mijn", async (req, reply) => {
    const f = req.body ?? {};
    if (f.doe !== "weg") return mijn(req, reply, f, (r) => { if (f.doe === "ja") bevestig(ctx, r); return toon(req, reply, f); });
    return mijn(req, reply, f, (r) => { haalWeg(ctx, r, "zelf"); return pagina(req, reply, 200, () => "<h1>Je staat niet meer op de lijst</h1><p>Je gegevens van de wachtlijst zijn gewist.</p>", r.taal); });
  });
}
