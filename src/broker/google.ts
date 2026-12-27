/**
 * De knop "Doorgaan met Google" voor de clouds van klanten: agenda's, contacten en taken bijhouden door alleen in te loggen. Google laat daarvoor
 * één aangemelde app toe, met een geheim dat niet in openbare code mag staan en één vast adres om op terug te komen. Dat staat dus hier, en
 * niet in elke cloud (de andere kant is src/koppelingen/viadienst.ts):
 *
 *   begin     de cloud vraagt het adres bij Google. Wij bepalen wat er gevraagd wordt (googlerechten.ts), niet de cloud.
 *   terug     de browser komt hier terug, ziet naar welke cloud de gegevens gaan, en gaat daarheen verder. Zonder die tussenstap zou iemand met een
 *             eigen cloud een ander zijn link kunnen sturen: Google noemt alleen "Eigen Cloud", niet wiens cloud.
 *   toegang   de cloud ruilt de code in of vernieuwt zijn toegang. Wij voegen het geheim toe en geven het antwoord door.
 *
 * Er wordt niets van bewaard en niets van gelogd: geen code, geen toegang, geen naam. Een code is zonder het bewijs van die ene cloud niets waard.
 */
import type { FastifyInstance } from "fastify";
import { GOOGLE_VRAAGT } from "../koppelingen/googlerechten.js";
import { vertaalPagina } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { fetch } from "../verkeer.js";
import { grens } from "../grens.js";
import { getBrand } from "./brand.js";
import { RateLimit } from "./codes.js";
import { type Ctx, DOMAIN, normDomain } from "./context.js";
import { type OrderRow, getOrder, getSetting, setSetting } from "./db.js";
import { UserError } from "./fout.js";
import { vanCloud } from "./vancloud.js";
import { audit } from "./verslag.js";
import type { HttpError } from "./werkplek/index.js";
import { type AdminHandler, inhoud } from "./werkplek/vraag.js";

/** Alleen de test zet hier een nagebootste Google neer. */
export const GOOGLE = { aanmelden: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token" };
const TERUG = "/google/terug", GELDIG = 10 * 60_000, AAD = "google-knop", STAAT = "google-staat";
/** `proef`: alleen voor de cloud op dit domein, om hem te proberen en de video voor Google te maken. */
type Stand = "uit" | "proef" | "aan";
interface Bewaard { stand: Stand; proef: string; id: string; /** Op slot met de sleutel van de Dienst. */ geheim: string }
const lees = (ctx: Ctx): Bewaard => ({ stand: "uit", proef: "", id: "", geheim: "", ...getSetting<Partial<Bewaard>>(ctx.db, "google_knop") });
/** Dan hoort er een stuk over Google in de privacyverklaring (juridisch.ts), al voordat de knop open mag. */
export const googleAangemeld = (ctx: Ctx) => !!lees(ctx).id;

/** Is de knop open voor deze cloud? Google eist dat iemand eerst kan lezen wat er met zijn gegevens gebeurt: zonder privacytekst blijft hij dicht. */
export function googleVoor(ctx: Ctx, o: OrderRow): { privacy: string } | null {
  const g = lees(ctx), privacy = getBrand(ctx).privacyUrl;
  return g.id && g.geheim && privacy && (g.stand === "aan" || (g.stand === "proef" && g.proef === o.domain)) ? { privacy } : null;
}

const pagina = (titel: string, tekst: string) => `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${titel}</title><style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:12vh auto;padding:0 1.25rem;line-height:1.5;color:#1c2430;background:#f7f8fa;overflow-wrap:anywhere}
h1{font-size:1.6rem}p{font-size:1.1rem}.cloud{font-weight:600;font-size:1.25rem}.knop{display:inline-block;padding:.75rem 1.25rem;border-radius:.6rem;background:#0c6b4e;color:#fff;text-decoration:none;font-weight:600}
@media (prefers-color-scheme:dark){body{background:#12161c;color:#e7ebf0}}</style></head>
<body><h1>${titel}</h1>${tekst}</body></html>`;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function registerGoogle(app: FastifyInstance, ctx: Ctx, admin: AdminHandler, httpError: HttpError) {
  const limiet = { begin: new RateLimit(20, 60_000), toegang: new RateLimit(120, 60_000), terug: new RateLimit(30, 60_000) }, terugAdres = `${ctx.cfg.publicUrl}${TERUG}`;
  type Id = { Params: { id: string }; Body: unknown };
  /** De cloud van een klant voor wie de knop open is; anders is er al geantwoord. */
  const wie = (req: Parameters<typeof vanCloud>[1], reply: Parameters<HttpError>[0], l: RateLimit) => {
    const o = vanCloud(ctx, req);
    if (!o) { httpError(reply, 403, "Geen geldige toegang"); return null; }
    if (!l.ok(o.id)) { httpError(reply, 429, "Te veel verzoeken"); return null; }
    if (!googleVoor(ctx, o)) { httpError(reply, 404, "Inloggen bij Google staat uit"); return null; }
    return o;
  };
  const kort = (x: unknown, re = /^[\x21-\x7e]{1,4000}$/) => (typeof x === "string" && re.test(x) ? x : null);

  app.post<Id>("/v1/orders/:id/google/begin", async (req, reply) => {
    const o = wie(req, reply, limiet.begin); if (!o) return reply;
    const b = inhoud(req), staat = kort(b.staat, /^[\w-]{16,100}$/), bewijs = kort(b.bewijs, /^[\w-]{43}$/);
    if (!staat || !bewijs) return httpError(reply, 400, "Dit verzoek klopt niet");
    const u = new URL(GOOGLE.aanmelden), dicht = ctx.secrets.seal({ o: o.id, s: staat, t: Date.now() + GELDIG }, STAAT).toString("base64url");
    // Zonder offline en consent geeft Google geen toegang die blijft werken.
    const vraag = { client_id: lees(ctx).id, redirect_uri: terugAdres, response_type: "code", scope: GOOGLE_VRAAGT, access_type: "offline", prompt: "select_account consent", state: dicht, code_challenge: bewijs, code_challenge_method: "S256" };
    for (const [n, w] of Object.entries(vraag)) u.searchParams.set(n, w);
    return { adres: u.href };
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(TERUG, async (req, reply) => {
    const toon = (code: number, titel: string, tekst: string) => reply.code(code).type("text/html; charset=utf-8").header("cache-control", "no-store").header("referrer-policy", "no-referrer").header("x-content-type-options", "nosniff")
      .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'").send(vertaalPagina(taalVan(req), pagina(titel, tekst)));
    if (!limiet.terug.ok(req.ip)) return toon(429, "Even wachten", "<p>Er zijn te veel pogingen gedaan. Probeer het over een minuut opnieuw.</p>");
    let w: { o: string; s: string; t: number } | null = null; try { w = ctx.secrets.open(Buffer.from(String(req.query.state ?? ""), "base64url"), STAAT); } catch { /* niet van ons */ }
    const o = w && w.t > Date.now() ? getOrder(ctx.db, w.o) : undefined;
    if (!w || !o || !googleVoor(ctx, o)) return toon(400, "Dit duurde te lang", "<p>Sluit deze pagina en begin opnieuw in Eigen Cloud.</p>");
    const code = kort(req.query.code);
    if (!code || req.query.error) return toon(400, "Er is geen toestemming gegeven", "<p>Er wordt niets opgehaald. Wil je het toch, sluit dan deze pagina en begin opnieuw in Eigen Cloud.</p>");
    const host = `cloud.${o.domain}`, naar = `https://${host}/api/koppelingen/terug?${new URLSearchParams({ code, state: w.s })}`;
    return toon(200, "Is dit jouw cloud?", `<p>Je agenda's, contacten en taken van Google gaan naar deze cloud:</p><p class="cloud">${esc(host)}</p><p><a class="knop" href="${esc(naar)}" rel="noreferrer">Ja, ga verder</a></p><p>Ken je dit adres niet? Sluit dan deze pagina. Er wordt dan niets opgehaald.</p>`);
  });

  app.post<Id>("/v1/orders/:id/google/toegang", async (req, reply) => {
    const o = wie(req, reply, limiet.toegang); if (!o) return reply;
    const b = inhoud(req), g = lees(ctx), geheim = ctx.secrets.open<string>(Buffer.from(g.geheim, "base64"), AAD)!, code = kort(b.code), bewijs = kort(b.code_verifier, /^[\w.~-]{43,128}$/), vernieuw = kort(b.refresh_token);
    const wat: Record<string, string> | null = b.grant_type === "authorization_code" && code && bewijs ? { code, code_verifier: bewijs, redirect_uri: terugAdres } : b.grant_type === "refresh_token" && vernieuw ? { refresh_token: vernieuw } : null;
    if (!wat) return httpError(reply, 400, "Dit verzoek klopt niet");
    let status = 0, a: Record<string, unknown> = {};
    try {
      const r = await fetch(GOOGLE.token, { method: "POST", signal: grens(15_000), redirect: "error", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams({ ...wat, grant_type: String(b.grant_type), client_id: g.id, client_secret: geheim }).toString() });
      status = r.status; a = await r.json() as typeof a;
    } catch (e) { console.error(`[dienst] Google niet bereikbaar: ${(e as Error).message}`); return httpError(reply, 502, "Google is nu niet te bereiken"); }
    // Klopt ons eigen geheim niet, dan is de aanmelding van de klant nog goed. Die mag er niet door vervallen.
    if (status >= 500 || a.error === "invalid_client") { console.error(`[dienst] Google weigert de aanmelding van de Dienst (${status}, ${String(a.error ?? "").slice(0, 40)})`); return httpError(reply, 502, "Google neemt de aanmelding van de Dienst nu niet aan"); }
    reply.header("cache-control", "no-store");
    return { status, antwoord: Object.fromEntries(["access_token", "refresh_token", "expires_in", "scope", "id_token", "error"].filter((n) => a[n] !== undefined).map((n) => [n, a[n]])) };
  });

  // ── Beheer: Aanbod ──
  const beeld = () => { const { stand, proef, id, geheim } = lees(ctx); return { stand, proef, id, heeftGeheim: !!geheim, terug: terugAdres, privacy: getBrand(ctx).privacyUrl, vraagt: GOOGLE_VRAAGT.split(" ") }; };
  app.get("/v1/admin/google", admin("offering", async () => beeld()));
  app.put<{ Body: unknown }>("/v1/admin/google", admin<{ Body: unknown }>("offering", async (s, req) => {
    const b = inhoud(req), oud = lees(ctx), id = String(b.id ?? "").trim(), nieuw = String(b.geheim ?? "").trim(), stand = b.stand as Stand, proef = b.proef ? normDomain(String(b.proef)).replace(/^cloud\./, "") : "";
    if (!["uit", "proef", "aan"].includes(stand)) throw new UserError(400, "Kies voor wie de knop is");
    if (id && !/^[\w.-]{5,200}$/.test(id)) throw new UserError(400, "Dit is geen Client ID van Google");
    if (nieuw && !/^[\x21-\x7e]{8,200}$/.test(nieuw)) throw new UserError(400, "Dit is geen Client secret van Google");
    // Een geheim hoort bij één Client ID.
    const geheim = nieuw ? ctx.secrets.seal(nieuw, AAD).toString("base64") : id === oud.id ? oud.geheim : "";
    if (stand !== "uit" && (!id || !geheim)) throw new UserError(400, "Vul eerst de Client ID en het Client secret van Google in");
    if (stand !== "uit" && !getBrand(ctx).privacyUrl) throw new UserError(400, "Publiceer eerst je privacyverklaring. Google eist dat iemand die kan lezen voordat hij inlogt.");
    if (stand === "proef" && !DOMAIN.test(proef)) throw new UserError(400, "Vul het domein in van de cloud waarmee je het probeert");
    setSetting(ctx.db, "google_knop", { stand, proef, id, geheim } satisfies Bewaard); audit(ctx, s, "google-knop", null, { stand, proef, id, geheimGewijzigd: !!nieuw });
    return beeld();
  }));
}
