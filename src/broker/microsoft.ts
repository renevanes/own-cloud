/**
 * Een heel bedrijf overzetten van Microsoft 365, voor de clouds van klanten. Microsoft laat daarvoor één aangemelde app toe, met een geheim dat niet
 * in openbare code mag staan. Dat staat dus hier, en niet in elke cloud (de andere kant is src/bedrijfover/viadienst.ts):
 *
 *   begin      de cloud vraagt waar de beheerder inlogt.
 *   terug      de beheerder komt hier terug. We kijken bij welk bedrijf hij hoort en of hij daar beheerder is, en laten zien naar welke cloud het
 *              gaat. Zonder die tussenstap zou iemand met een eigen cloud een beheerder zijn link kunnen sturen.
 *   akkoord    daarna geeft hij bij Microsoft toestemming voor het hele bedrijf. Terug hier staat een code, die hij in zijn cloud invult: alleen wie
 *              zowel het bedrijf als de cloud beheert, komt zo ver.
 *   afronden   de cloud stuurt de code. Vanaf dan hoort dat bedrijf bij die ene cloud.
 *   toegang    een toegang van een uur, alleen om te lezen, alleen voor het bedrijf dat bij deze cloud hoort.
 *   weg        het overzetten is klaar: de band is weg.
 *
 * Wat er in de mail en bestanden staat komt hier nooit langs. We bewaren alleen welk bedrijf (een nummer) bij welke klant hoort, zolang het duurt.
 *   https://learn.microsoft.com/en-us/entra/identity-platform/v2-admin-consent
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { BEHEERDERS, PRIVE, RECHTEN, TENANT } from "../bedrijfover/rechten.js";
import { grens } from "../grens.js";
import { fetch } from "../verkeer.js";
import { getBrand } from "./brand.js";
import { RateLimit } from "./codes.js";
import { type Ctx, DOMAIN, normDomain } from "./context.js";
import { type OrderRow, getOrder, getSetting, setSetting } from "./db.js";
import { UserError } from "./fout.js";
import { esc, toonPagina } from "./pagina.js";
import { vanCloud } from "./vancloud.js";
import { audit } from "./verslag.js";
import type { HttpError } from "./werkplek/index.js";
import { type AdminHandler, inhoud } from "./werkplek/vraag.js";

/** Alleen de test zet hier een nagebootste Microsoft neer. */
export const MICROSOFT_INLOG = { basis: "https://login.microsoftonline.com" };
const TERUG = "/microsoft/terug", GELDIG = 15 * 60_000, AAD = "microsoft-bedrijf", STAAT = "microsoft-staat", MAX_POGING = 5, JAAR = 365 * 864e5;
/** `proef`: alleen voor de cloud op dit domein, om het te proberen. */
type Stand = "uit" | "proef" | "aan";
interface Bewaard { stand: Stand; proef: string; id: string; /** Op slot met de sleutel van de Dienst. */ geheim: string }
const lees = (ctx: Ctx): Bewaard => ({ stand: "uit", proef: "", id: "", geheim: "", ...getSetting<Partial<Bewaard>>(ctx.db, "microsoft_bedrijf") });
export const microsoftAangemeld = (ctx: Ctx) => !!lees(ctx).id;
/** Kan deze cloud een bedrijf overzetten? Net als bij Google moet iemand eerst kunnen lezen wat er met zijn gegevens gebeurt. */
export function microsoftVoor(ctx: Ctx, o: OrderRow): { privacy: string } | null {
  const g = lees(ctx), privacy = getBrand(ctx).privacyUrl;
  return g.id && g.geheim && privacy && (g.stand === "aan" || (g.stand === "proef" && g.proef === o.domain)) ? { privacy } : null;
}

/** Welk bedrijf bij welke klant hoort. Een klant die weg is, of iemand die nooit afrondde, houdt een bedrijf niet vast. */
type Banden = Record<string, { o: string; sinds: number }>;
function banden(ctx: Ctx): Banden {
  const leeft = ctx.db.prepare("SELECT 1 FROM orders WHERE id = ? AND dns_token_hash IS NOT NULL");
  return Object.fromEntries(Object.entries(getSetting<Banden>(ctx.db, "microsoft_banden") ?? {}).filter(([, b]) => Date.now() - b.sinds < JAAR && leeft.get(b.o)));
}
const tenantVan = (ctx: Ctx, order: string) => Object.entries(banden(ctx)).find(([, b]) => b.o === order)?.[0];

interface Staat { o: string; t: number; /** Bewijs en eenmalig getal van het inloggen. */ v?: string; n?: string; /** Het bedrijf waar iemand beheerder van is. */ b?: string }
interface Wie { aud?: string; iss?: string; tid?: string; nonce?: string; exp?: number; wids?: string[] }
/** Komt rechtstreeks van Microsoft over https; dan hoeft de handtekening niet nagekeken (OpenID Connect Core, 3.1.3.7). */
const wieVan = (token: unknown): Wie | null => { try { return JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString("utf8")) as Wie; } catch { return null; } };

export function registerMicrosoft(app: FastifyInstance, ctx: Ctx, admin: AdminHandler, httpError: HttpError) {
  const limiet = { begin: new RateLimit(20, 60_000), toegang: new RateLimit(60, 60_000), terug: new RateLimit(30, 60_000), code: new RateLimit(10, 60_000) }, terugAdres = `${ctx.cfg.publicUrl}${TERUG}`;
  /** De code die op het scherm van de beheerder staat, per klant. Alleen in het geheugen: hij geldt maar even. */
  const codes = new Map<string, { code: string; tenant: string; tot: number; poging: number }>();
  type Id = { Params: { id: string }; Body: unknown };
  /** De cloud van een klant; anders is er al geantwoord. Wie al bezig is mag het afmaken, ook als het intussen dicht ging. */
  const wie = (req: Parameters<typeof vanCloud>[1], reply: Parameters<HttpError>[0], l: RateLimit, open: boolean) => {
    const o = vanCloud(ctx, req);
    if (!o) { httpError(reply, 403, "Geen geldige toegang"); return null; }
    if (!l.ok(o.id)) { httpError(reply, 429, "Te veel verzoeken"); return null; }
    if (open && !microsoftVoor(ctx, o)) { httpError(reply, 404, "Een bedrijf overzetten staat uit"); return null; }
    return o;
  };
  const geheim = () => ctx.secrets.open<string>(Buffer.from(lees(ctx).geheim, "base64"), AAD)!, dicht = (s: Staat) => ctx.secrets.seal(s, STAAT).toString("base64url");
  async function token(tenant: string, wat: Record<string, string>): Promise<{ status: number; a: Record<string, unknown> }> {
    const r = await fetch(`${MICROSOFT_INLOG.basis}/${tenant}/oauth2/v2.0/token`, { method: "POST", signal: grens(15_000), redirect: "error", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams({ ...wat, client_id: lees(ctx).id, client_secret: geheim() }).toString() });
    return { status: r.status, a: await r.json() as Record<string, unknown> };
  }

  app.post<Id>("/v1/orders/:id/microsoft/begin", async (req, reply) => {
    const o = wie(req, reply, limiet.begin, true); if (!o) return reply;
    const v = crypto.randomBytes(48).toString("base64url"), n = crypto.randomBytes(16).toString("base64url"), u = new URL(`${MICROSOFT_INLOG.basis}/organizations/oauth2/v2.0/authorize`);
    const vraag = { client_id: lees(ctx).id, redirect_uri: terugAdres, response_type: "code", response_mode: "query", scope: "openid", prompt: "select_account", nonce: n, state: dicht({ o: o.id, t: Date.now() + GELDIG, v, n }), code_challenge: crypto.createHash("sha256").update(v).digest("base64url"), code_challenge_method: "S256" };
    for (const [naam, w] of Object.entries(vraag)) u.searchParams.set(naam, w);
    return { adres: u.href };
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string; tenant?: string; admin_consent?: string } }>(TERUG, async (req, reply) => {
    const toon = (code: number, titel: string, tekst: string) => toonPagina(req, reply, code, titel, tekst), q = req.query;
    if (!limiet.terug.ok(req.ip)) return toon(429, "Even wachten", "<p>Er zijn te veel pogingen gedaan. Probeer het over een minuut opnieuw.</p>");
    let s: Staat | null = null; try { s = ctx.secrets.open(Buffer.from(String(q.state ?? ""), "base64url"), STAAT); } catch { /* niet van ons */ }
    const o = s && s.t > Date.now() ? getOrder(ctx.db, s.o) : undefined;
    if (!s || !o || !microsoftVoor(ctx, o)) return toon(400, "Dit duurde te lang", "<p>Sluit deze pagina en begin opnieuw in Eigen Cloud.</p>");
    const nietGegeven = () => toon(400, "Er is geen toestemming gegeven", "<p>Er wordt niets opgehaald. Wil je het toch, sluit dan deze pagina en begin opnieuw in Eigen Cloud.</p>");
    if (s.b) {
      // Terug van het akkoord. Het bedrijf moet hetzelfde zijn als waar deze persoon net beheerder van bleek.
      if (q.error || String(q.admin_consent).toLowerCase() !== "true" || String(q.tenant).toLowerCase() !== s.b) return nietGegeven();
      const code = String(crypto.randomInt(1_000_000)).padStart(6, "0"); codes.set(o.id, { code, tenant: s.b, tot: Date.now() + GELDIG, poging: 0 });
      return toon(200, "Bijna klaar", `<p>Vul deze code in bij Een bedrijf overzetten in Eigen Cloud:</p><p class="code">${code.slice(0, 3)} ${code.slice(3)}</p><p>Geef de code aan niemand anders. Hij geldt een kwartier.</p>`);
    }
    if (q.error || typeof q.code !== "string" || !/^[\x21-\x7e]{1,4000}$/.test(q.code) || !s.v) return nietGegeven();
    let w: Wie | null = null;
    try {
      const { status, a } = await token("organizations", { grant_type: "authorization_code", code: q.code, redirect_uri: terugAdres, code_verifier: s.v, scope: "openid" });
      if (status === 200) w = wieVan(a.id_token); else console.error(`[dienst] Microsoft weigert het inloggen (${status}, ${String(a.error ?? "").slice(0, 40)})`);
    } catch (e) { console.error(`[dienst] Microsoft niet bereikbaar: ${(e as Error).message}`); }
    const b = w?.tid?.toLowerCase() ?? "";
    if (!w || w.aud !== lees(ctx).id || w.nonce !== s.n || !((w.exp ?? 0) * 1000 > Date.now() - 5 * 60_000) || !TENANT.test(b) || w.iss !== `${MICROSOFT_INLOG.basis}/${b}/v2.0`) return toon(502, "Inloggen lukte niet", "<p>Microsoft gaf geen goed antwoord. Sluit deze pagina en begin opnieuw in Eigen Cloud.</p>");
    if (b === PRIVE) return toon(400, "Dit is een privéaccount", "<p>Log in met het account waarmee je Microsoft 365 van je bedrijf beheert.</p><p>Sluit deze pagina en begin opnieuw in Eigen Cloud.</p>");
    if (!w.wids?.some((r) => BEHEERDERS.includes(r))) return toon(403, "Je bent hier geen beheerder van Microsoft 365", "<p>Alleen een globale beheerder van Microsoft 365 kan toestemming geven voor het hele bedrijf. Vraag die persoon om in te loggen.</p><p>Sluit deze pagina en begin opnieuw in Eigen Cloud.</p>");
    const u = new URL(`${MICROSOFT_INLOG.basis}/${b}/adminconsent`), host = `cloud.${o.domain}`; for (const [naam, x] of Object.entries({ client_id: lees(ctx).id, redirect_uri: terugAdres, state: dicht({ o: o.id, t: Date.now() + GELDIG, b }) })) u.searchParams.set(naam, x);
    return toon(200, "Is dit jouw cloud?", `<p>De mail, agenda's, contacten, taken en bestanden van je hele bedrijf gaan naar deze cloud:</p><p class="cloud">${esc(host)}</p><p>Hierna vraagt Microsoft je toestemming, alleen om te lezen. Bij Microsoft verandert er niets.</p><p><a class="knop" href="${esc(u.href)}" rel="noreferrer">Ja, ga verder</a></p><p>Ken je dit adres niet? Sluit dan deze pagina. Er wordt dan niets opgehaald.</p>`);
  });

  app.post<Id>("/v1/orders/:id/microsoft/afronden", async (req, reply) => {
    const o = wie(req, reply, limiet.code, true); if (!o) return reply;
    const c = codes.get(o.id), code = String(inhoud(req).code ?? "");
    if (!c || c.tot < Date.now() || ++c.poging > MAX_POGING) { codes.delete(o.id); return httpError(reply, 400, "Deze code klopt niet of is verlopen"); }
    if (code.length !== 6 || !crypto.timingSafeEqual(Buffer.from(c.code), Buffer.from(code.padEnd(6).slice(0, 6)))) return httpError(reply, 400, "Deze code klopt niet of is verlopen");
    codes.delete(o.id);
    const l = banden(ctx), er = l[c.tenant]; if (er && er.o !== o.id) return httpError(reply, 409, "Dit bedrijf hoort nu bij een andere cloud");
    // Eén bedrijf tegelijk per cloud.
    setSetting(ctx.db, "microsoft_banden", { ...Object.fromEntries(Object.entries(l).filter(([, b]) => b.o !== o.id)), [c.tenant]: { o: o.id, sinds: Date.now() } } satisfies Banden);
    return { tenant: c.tenant };
  });
  app.post<Id>("/v1/orders/:id/microsoft/toegang", async (req, reply) => {
    const o = wie(req, reply, limiet.toegang, false); if (!o) return reply;
    const tenant = tenantVan(ctx, o.id); if (!tenant || !lees(ctx).geheim) return httpError(reply, 404, "Er hoort geen bedrijf bij deze cloud");
    let r: Awaited<ReturnType<typeof token>>;
    try { r = await token(tenant, { grant_type: "client_credentials", scope: "https://graph.microsoft.com/.default" }); } catch (e) { console.error(`[dienst] Microsoft niet bereikbaar: ${(e as Error).message}`); return httpError(reply, 502, "Microsoft is nu niet te bereiken"); }
    // Klopt ons eigen geheim niet, dan is het akkoord van de klant nog goed. Dat mag er niet door vervallen.
    if (r.status >= 500 || r.a.error === "invalid_client") { console.error(`[dienst] Microsoft weigert de aanmelding van de Dienst (${r.status}, ${String(r.a.error ?? "").slice(0, 40)})`); return httpError(reply, 502, "Microsoft neemt de aanmelding van de Dienst nu niet aan"); }
    reply.header("cache-control", "no-store");
    return { status: r.status, antwoord: Object.fromEntries(["access_token", "expires_in", "error", "error_codes"].filter((n) => r.a[n] !== undefined).map((n) => [n, r.a[n]])) };
  });
  app.post<Id>("/v1/orders/:id/microsoft/weg", async (req, reply) => {
    const o = wie(req, reply, limiet.begin, false); if (!o) return reply;
    codes.delete(o.id); setSetting(ctx.db, "microsoft_banden", Object.fromEntries(Object.entries(banden(ctx)).filter(([, b]) => b.o !== o.id))); return { ok: true };
  });

  // ── Beheer: Aanbod ──
  const beeld = () => { const { stand, proef, id, geheim: g } = lees(ctx); return { stand, proef, id, heeftGeheim: !!g, terug: terugAdres, privacy: getBrand(ctx).privacyUrl, vraagt: RECHTEN, bezig: Object.keys(banden(ctx)).length }; };
  app.get("/v1/admin/microsoft", admin("offering", async () => beeld()));
  app.put<{ Body: unknown }>("/v1/admin/microsoft", admin<{ Body: unknown }>("offering", async (s, req) => {
    const b = inhoud(req), oud = lees(ctx), id = String(b.id ?? "").trim().toLowerCase(), nieuw = String(b.geheim ?? "").trim(), stand = b.stand as Stand, proef = b.proef ? normDomain(String(b.proef)).replace(/^cloud\./, "") : "";
    if (!["uit", "proef", "aan"].includes(stand)) throw new UserError(400, "Kies voor wie dit is");
    if (id && !TENANT.test(id)) throw new UserError(400, "Dit is geen toepassings-ID van Microsoft");
    if (nieuw && !/^[\x21-\x7e]{8,200}$/.test(nieuw)) throw new UserError(400, "Dit is geen clientgeheim van Microsoft");
    // Een geheim hoort bij één toepassing.
    const op = nieuw ? ctx.secrets.seal(nieuw, AAD).toString("base64") : id === oud.id ? oud.geheim : "";
    if (stand !== "uit" && (!id || !op)) throw new UserError(400, "Vul eerst de toepassings-ID en het clientgeheim van Microsoft in");
    if (stand !== "uit" && !getBrand(ctx).privacyUrl) throw new UserError(400, "Publiceer eerst je privacyverklaring. Een bedrijf moet die kunnen lezen voordat het toestemming geeft.");
    if (stand === "proef" && !DOMAIN.test(proef)) throw new UserError(400, "Vul het domein in van de cloud waarmee je het probeert");
    setSetting(ctx.db, "microsoft_bedrijf", { stand, proef, id, geheim: op } satisfies Bewaard); audit(ctx, s, "microsoft-bedrijf", null, { stand, proef, id, geheimGewijzigd: !!nieuw });
    return beeld();
  }));
}
