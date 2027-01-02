/**
 * Andere programma's (een wiki, een urenprogramma) laten inloggen met het account van deze cloud. De cloud is dan de aanbieder: een
 * programma krijgt alleen wie het is, nooit een wachtwoord en nooit toegang tot mail, bestanden of iets anders hier.
 *
 * De eigenaar meldt een programma aan en kiest wie erin mag. De eerste keer vraagt het scherm of je dat wilt. Adressen onder /api/, omdat
 * die in een cluster vanzelf naar de leider gaan.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { db, getSetting, setSetting } from "../db.js";
import { groepBeslist, groepenVan } from "../groepen/index.js";
import { visitorKey } from "../net.js";
import { schrijf } from "../rollen/logboek.js";
import { strafpunt } from "../security/blokkade.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { getUser } from "../users.js";
import { dicht, eis, fout, kan, openen } from "./bedrijf.js";
import { publicBase } from "../adres.js";

const MIN = 60_000, UUR = 60 * MIN, MAX = 50, BEREIK = ["openid", "profile", "email", "groups"];
const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const gelijk = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const nu = () => Math.floor(Date.now() / 1000);

interface Rij { id: string; naam: string; geheim: string; terug: string; voor: string | null; aan: number; created: number }
const vind = (id: unknown) => (typeof id === "string" && kan() ? db.prepare("SELECT * FROM oidc_programmas WHERE id = ?").get(id) as Rij | undefined : undefined);
const mag = (p: Rij, wie: number) => !!p.aan && getUser(wie)?.status === "active" && (p.voor === null || (JSON.parse(p.voor) as number[]).includes(wie));

// ───────── Ondertekenen ─────────

/** Eén sleutel voor de hele cloud, gemaakt bij het eerste programma en versleuteld bewaard. */
function sleutel(): { prive: crypto.KeyObject; jwk: Record<string, unknown> & { kid: string } } {
  let pem = openen<string>(getSetting("oidc_sleutel"), "oidc-sleutel");
  if (!pem) {
    pem = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    setSetting("oidc_sleutel", dicht(pem, "oidc-sleutel"));
  }
  const prive = crypto.createPrivateKey(pem), { n, e } = crypto.createPublicKey(prive).export({ format: "jwk" });
  return { prive, jwk: { kty: "RSA", n, e, alg: "RS256", use: "sig", kid: hash(String(n)).slice(0, 16) } };
}
const b64 = (iets: unknown) => Buffer.from(JSON.stringify(iets)).toString("base64url");
function onderteken(inhoud: object) {
  const { prive, jwk } = sleutel(), data = `${b64({ alg: "RS256", typ: "JWT", kid: jwk.kid })}.${b64(inhoud)}`;
  return `${data}.${crypto.sign("sha256", Buffer.from(data), prive).toString("base64url")}`;
}

/** Wat een programma over iemand hoort. Een programma kan rechten geven op de naam van een groep, dus een groep die een lid zelf maakte staat er niet bij. Het nummer blijft hetzelfde als iemand een andere naam of een ander adres krijgt. */
function gegevens(wie: number, bereik: string[]) {
  const u = getUser(wie)!;
  return { sub: `u${wie}`, ...(bereik.includes("profile") ? { name: u.name, preferred_username: u.localpart } : {}), ...(bereik.includes("email") ? { email: u.address, email_verified: true } : {}), ...(bereik.includes("groups") ? { groups: groepenVan(wie).filter((g) => groepBeslist(g.id)).map((g) => g.naam) } : {}) };
}

interface Vraag { p: string; terug: string; state?: string; nonce?: string; uitdaging?: string; bereik: string[]; tot: number }
const naar = (adres: string, met: Record<string, string | undefined>) => { const u = new URL(adres); for (const [k, v] of Object.entries(met)) if (v !== undefined) u.searchParams.set(k, v); return u.href; };

export function terugAdres(s: string): string {
  let u: URL; try { u = new URL(s.trim()); } catch { throw fout(400, `Dit is geen webadres: ${s}`); }
  const thuis = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname);
  if (u.hash || u.username || u.password || (u.protocol !== "https:" && !(u.protocol === "http:" && thuis))) throw fout(400, "Gebruik een adres dat met https:// begint");
  return u.href;
}

export async function programmaRoutes(app: FastifyInstance) {
  // Ook het programma zelf praat met deze adressen; dat heeft een ander formaat dan onze eigen schermen.
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string", bodyLimit: 16 * 1024 }, (_r, body, done) => done(null, Object.fromEntries(new URLSearchParams(String(body)))));

  app.get("/.well-known/openid-configuration", async (req, reply) => {
    const b = publicBase(req), a = `${b}/api/login/oidc`;
    return reply.header("Access-Control-Allow-Origin", "*").send({
      issuer: b, authorization_endpoint: `${a}/start`, token_endpoint: `${a}/token`, userinfo_endpoint: `${a}/wie`, jwks_uri: `${a}/sleutels`,
      response_types_supported: ["code"], response_modes_supported: ["query"], grant_types_supported: ["authorization_code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"],
      token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"], scopes_supported: BEREIK, code_challenge_methods_supported: ["S256"],
      claims_supported: ["sub", "name", "preferred_username", "email", "email_verified", "groups"],
    });
  });
  app.get("/api/login/oidc/sleutels", async (_req, reply) => reply.header("Access-Control-Allow-Origin", "*").send({ keys: kan() && getSetting("oidc_sleutel") ? [sleutel().jwk] : [] }));

  /** Het programma stuurt iemand hierheen. Klopt het programma of het adres niet, dan gaat er niets terug: dat adres vertrouwen we dan niet. */
  app.get<{ Querystring: Record<string, string> }>("/api/login/oidc/start", { logLevel: "silent" }, async (req, reply) => {
    const q = req.query, p = vind(q.client_id), terug = typeof q.redirect_uri === "string" ? q.redirect_uri : "";
    if (!p?.aan || !(JSON.parse(p.terug) as string[]).includes(terug)) return reply.redirect("/#oidc?fout=1");
    const stop = (error: string) => reply.redirect(naar(terug, { error, state: q.state })), bereik = String(q.scope ?? "").split(" ").filter((s) => BEREIK.includes(s));
    if (q.response_type !== "code") return stop("unsupported_response_type");
    if (!bereik.includes("openid")) return stop("invalid_scope");
    if (q.code_challenge !== undefined && (q.code_challenge_method !== "S256" || !/^[\w-]{43}$/.test(q.code_challenge))) return stop("invalid_request");
    if ([q.state, q.nonce].some((s) => s !== undefined && (typeof s !== "string" || s.length > 1000))) return stop("invalid_request");
    if (q.prompt === "none") return stop("interaction_required"); // of iemand is ingelogd, weet alleen ons eigen scherm
    const v: Vraag = { p: p.id, terug, state: q.state, nonce: q.nonce, uitdaging: q.code_challenge, bereik, tot: Date.now() + 15 * MIN };
    return reply.redirect(`/#oidc?v=${dicht(v, "oidc-vraag")}`);
  });

  /** Ingewisseld door het programma zelf. Een code werkt één keer. */
  app.post<{ Body: Record<string, string> }>("/api/login/oidc/token", { logLevel: "silent" }, async (req, reply) => {
    reply.header("Pragma", "no-cache");
    checkRateLimit(`oidc:${visitorKey(req.ip)}`, 600);
    const nee = (error: string, code = 400) => reply.code(code).send({ error }), b = req.body ?? {};
    let id = b.client_id, geheim = b.client_secret; const kop = /^Basic (.+)$/i.exec(req.headers.authorization ?? "");
    if (kop) try { const [a, ...rest] = Buffer.from(kop[1], "base64").toString().split(":"); id = decodeURIComponent(a); geheim = decodeURIComponent(rest.join(":")); } catch { return nee("invalid_request"); }
    const p = vind(id);
    if (!p?.aan || typeof geheim !== "string" || !gelijk(hash(geheim), p.geheim)) { strafpunt(req.ip, 1, `oidc|${id}`); return nee("invalid_client", 401); }
    if (b.grant_type !== "authorization_code") return nee("unsupported_grant_type");
    eis();
    const c = db.prepare("DELETE FROM oidc_codes WHERE hash = ? RETURNING *").get(hash(String(b.code ?? ""))) as { programma: string; user_id: number; inhoud: string; tot: number } | undefined;
    const v = c && JSON.parse(c.inhoud) as Vraag & { sinds: number };
    if (!c || !v || c.tot < Date.now() || c.programma !== p.id || v.terug !== b.redirect_uri || !mag(p, c.user_id)) return nee("invalid_grant");
    if (v.uitdaging ? !gelijk(crypto.createHash("sha256").update(String(b.code_verifier ?? "")).digest("base64url"), v.uitdaging) : b.code_verifier !== undefined) return nee("invalid_grant");
    const t = nu(), wie = gegevens(c.user_id, v.bereik);
    return {
      token_type: "Bearer", expires_in: 3600, scope: v.bereik.join(" "), access_token: dicht({ p: p.id, wie: c.user_id, gen: getUser(c.user_id)!.sessionGen, bereik: v.bereik, tot: Date.now() + UUR }, "oidc-toegang"),
      id_token: onderteken({ iss: publicBase(req), aud: p.id, iat: t, exp: t + 3600, auth_time: v.sinds, ...(v.nonce ? { nonce: v.nonce } : {}), ...wie }),
    };
  });
  const wie = async (req: FastifyRequest) => {
    const t = openen<{ p: string; wie: number; gen: number; bereik: string[]; tot: number }>(/^Bearer (.+)$/i.exec(req.headers.authorization ?? "")?.[1], "oidc-toegang"), p = vind(t?.p);
    if (!t || t.tot < Date.now() || !p || !mag(p, t.wie) || getUser(t.wie)!.sessionGen !== t.gen) throw fout(401, "Niet ingelogd");
    return gegevens(t.wie, t.bereik);
  };
  app.get("/api/login/oidc/wie", wie); app.post("/api/login/oidc/wie", wie);

  // ───────── Ons eigen scherm ─────────

  await app.register(async (s) => {
    s.addHook("preHandler", requireAuth);
    const lees = (req: FastifyRequest) => {
      eis(); const v = openen<Vraag>((req.body as { v: string }).v, "oidc-vraag"), p = vind(v?.p);
      if (!v || v.tot < Date.now() || !p?.aan) throw fout(400, "Deze vraag is verlopen. Ga terug naar het programma en probeer het opnieuw.");
      return { v, p, me: uid(req) };
    };
    const schema = { body: object({ v: string(8000) }, ["v"]) };
    s.post("/api/oidc/vraag", { schema }, async (req) => {
      const { v, p, me } = lees(req), u = getUser(me)!;
      return { naam: p.naam, host: new URL(v.terug).host, mag: mag(p, me), akkoord: !!db.prepare("SELECT 1 FROM oidc_akkoord WHERE user_id = ? AND programma = ?").get(me, p.id), ziet: { naam: u.name, adres: v.bereik.includes("email") ? u.address : null, groepen: v.bereik.includes("groups") } };
    });
    s.post("/api/oidc/akkoord", { schema }, async (req) => {
      const { v, p, me } = lees(req); if (!mag(p, me)) throw fout(403, "Dit programma staat voor jou niet open. Vraag het aan de eigenaar van de cloud.");
      const code = crypto.randomBytes(32).toString("base64url"), sinds = req.sessionId ? db.prepare("SELECT created FROM auth_sessions WHERE id = ?").pluck().get(req.sessionId) as number | undefined : undefined;
      db.transaction(() => {
        db.prepare("DELETE FROM oidc_codes WHERE tot < ?").run(Date.now());
        db.prepare("INSERT INTO oidc_codes VALUES (?,?,?,?,?)").run(hash(code), p.id, me, JSON.stringify({ ...v, sinds: Math.floor((sinds ?? Date.now()) / 1000) }), Date.now() + MIN);
        db.prepare("INSERT OR IGNORE INTO oidc_akkoord VALUES (?,?,?)").run(me, p.id, Date.now());
      })();
      return { url: naar(v.terug, { code, state: v.state }) };
    });
    s.post("/api/oidc/weiger", { schema }, async (req) => { const { v } = lees(req); return { url: naar(v.terug, { error: "access_denied", state: v.state }) }; });
  });

  // ───────── Aanmelden (eigenaar) ─────────

  await app.register(async (s) => {
    s.addHook("preHandler", requireOwner);
    const toon = (req: FastifyRequest) => ({ adres: publicBase(req), programmas: kan() ? (db.prepare("SELECT * FROM oidc_programmas ORDER BY naam COLLATE NOCASE, id").all() as Rij[]).map((p) => ({ id: p.id, naam: p.naam, terug: JSON.parse(p.terug), voor: p.voor ? JSON.parse(p.voor) : null, aan: !!p.aan })) : [] });
    const velden = { naam: string(60), terug: list(string(500), 10), voor: { anyOf: [list(integer(1), 1000), { type: "null" }] }, aan: { type: "boolean" }, geheim: { type: "boolean" } };
    interface Body { naam?: string; terug?: string[]; voor?: number[] | null; aan?: boolean; /** een nieuw geheim maken */ geheim?: boolean }
    const adressen = (r: string[]) => { const l = [...new Set(r.filter((x) => x.trim()).map(terugAdres))]; if (!l.length) throw fout(400, "Vul het adres in waar het programma je na het inloggen verwacht"); return JSON.stringify(l); };
    s.get("/api/inloggen/programmas", async (req) => toon(req));
    /** Het geheim staat alleen in dit antwoord. */
    s.post<{ Body: Body }>("/api/inloggen/programmas", { schema: { body: object(velden, ["naam", "terug"]) } }, async (req) => {
      eis(); const b = req.body, id = crypto.randomBytes(12).toString("hex"), geheim = crypto.randomBytes(32).toString("base64url"), naam = b.naam!.trim(); if (!naam) throw fout(400, "Geef een naam");
      if ((db.prepare("SELECT COUNT(*) FROM oidc_programmas").pluck().get() as number) >= MAX) throw fout(400, `Je kunt er hooguit ${MAX} instellen`);
      sleutel(); db.prepare("INSERT INTO oidc_programmas (id, naam, geheim, terug, voor, created) VALUES (?,?,?,?,?,?)").run(id, naam, hash(geheim), adressen(b.terug!), b.voor ? JSON.stringify(b.voor) : null, Date.now());
      schrijf(uid(req), { soort: "programma-bij", detail: naam });
      return { ...toon(req), id, geheim };
    });
    s.patch<{ Params: { id: string }; Body: Body }>("/api/inloggen/programmas/:id", { schema: { body: object(velden) } }, async (req) => {
      eis(); const p = vind(req.params.id), b = req.body, geheim = b.geheim ? crypto.randomBytes(32).toString("base64url") : null; if (!p) throw fout(404, "Dit programma bestaat niet meer");
      db.prepare("UPDATE oidc_programmas SET naam = ?, terug = ?, voor = ?, aan = ?, geheim = ? WHERE id = ?").run(b.naam?.trim() || p.naam, b.terug ? adressen(b.terug) : p.terug, b.voor === undefined ? p.voor : b.voor && JSON.stringify(b.voor), Number(b.aan ?? p.aan), geheim ? hash(geheim) : p.geheim, p.id);
      if (b.aan !== undefined && Number(b.aan) !== p.aan) schrijf(uid(req), { soort: b.aan ? "programma-bij" : "programma-weg", detail: p.naam });
      return { ...toon(req), id: p.id, geheim };
    });
    s.delete<{ Params: { id: string } }>("/api/inloggen/programmas/:id", async (req) => {
      eis(); const p = vind(req.params.id); if (!p) throw fout(404, "Dit programma bestaat niet meer");
      db.transaction(() => { for (const t of ["oidc_codes", "oidc_akkoord"]) db.prepare(`DELETE FROM ${t} WHERE programma = ?`).run(p.id); db.prepare("DELETE FROM oidc_programmas WHERE id = ?").run(p.id); })();
      schrijf(uid(req), { soort: "programma-weg", detail: p.naam });
      return toon(req);
    });
  });
}
