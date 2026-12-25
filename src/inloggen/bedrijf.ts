/**
 * Inloggen met het account van je bedrijf (Microsoft, Google of een ander dat OpenID Connect kent).
 *
 * Er komt nooit vanzelf iemand bij. Een account wordt gekoppeld doordat iemand dat zelf doet terwijl hij is ingelogd, of doordat de eigenaar
 * vooraf het bedrijfsadres bij die persoon zette. Voor de eigenaar geldt alleen het eerste: wie het bedrijfsaccount beheert, wordt zo niet
 * ongemerkt eigenaar van de cloud. Uitschakelen in de cloud houdt iemand ook met een bedrijfsaccount buiten.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { regels } from "../inlogregels.js";
import { createToken, passwordHashOf, requireAuth, requireOwner, setSessionCookie, uid, verifyPassword } from "../auth.js";
import { object, string } from "../apiContract.js";
import { open, seal } from "../cluster/crypto.js";
import { runtime } from "../cluster/runtime.js";
import { config } from "../config.js";
import { db } from "../db.js";
import { visitorKey } from "../net.js";
import { postvak } from "../postvakken/toegang.js";
import { schrijf } from "../rollen/logboek.js";
import { hasMfa, secondFactor } from "../security/account.js";
import { strafpunt } from "../security/blokkade.js";
import { ingelogd, noteer } from "../security/logboek.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { publicBase } from "../settingsRoutes.js";
import { OWNER_ID, getUser, userRow } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { lees, wisselIn, zoekDeuren, type Bewijs } from "./oidc.js";

export const BEDRIJF_FEATURE = "bedrijfslogin-v1";
registreerVertrek({ id: "bedrijfslogin", naam: "Inloggen met een bedrijfsaccount", eigen: true, tabellen: ["inlog_koppelingen", "inlog_adressen", "oidc_codes", "oidc_akkoord"] });

const MIN = 60_000, MAX = 5, COOKIE = "bedrijf";
export const fout = (statusCode: number, tekst: string, extra = {}) => Object.assign(new Error(tekst), { statusCode, ...extra });
export const kan = () => !runtime.featureMissing(BEDRIJF_FEATURE);
export function eis() {
  const why = runtime.featuresBlocked() ?? (kan() ? null : "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien.");
  if (why) throw fout(503, why);
}
const sleutel = () => crypto.createHash("sha256").update(`bedrijfslogin:${config.sessionSecret}`).digest();
export const dicht = (iets: unknown, wat: string) => seal(sleutel(), JSON.stringify(iets), wat).toString("base64url");
export function openen<T>(tekst: string | undefined, wat: string): T | null { try { return JSON.parse(open(sleutel(), Buffer.from(String(tekst), "base64url"), wat).toString()) as T; } catch { return null; } }
const willekeurig = () => crypto.randomBytes(32).toString("base64url");

interface Aanbieder { id: string; soort: "microsoft" | "google" | "ander"; naam: string; adres: string; issuer: string; client_id: string; geheim: string; domein: string; tweestap: number; aan: number }
const alle = () => db.prepare("SELECT * FROM inlog_aanbieders ORDER BY created, id").all() as Aanbieder[];
const vind = (id: string) => { const a = alle().find((x) => x.id === id); if (!a) throw fout(404, "Dit bedrijfsaccount is hier niet meer ingesteld"); return a; };
/** Voor het inlogscherm; undefined als er niets is ingesteld. */
export function knoppen() { const l = kan() ? alle().filter((a) => a.aan).map((a) => ({ id: a.id, naam: a.naam })) : []; return l.length ? l : undefined; }
const terugAdres = (req: FastifyRequest) => `${publicBase(req)}/api/login/bedrijf/terug`;

/** Een adres waarvan de aanbieder instaat voor de echtheid, of null. */
export function zekerAdres(a: Pick<Aanbieder, "soort" | "domein">, b: Bewijs): string | null {
  // Bij Microsoft kan iemand `email` zelf wijzigen; de naam waarmee hij inlogt niet. Die is hooguit van dit ene bedrijf.
  const adres = a.soort === "microsoft" ? b.preferred_username : b.email_verified === true ? b.email : null;
  if (typeof adres !== "string" || !/^[^\s@]+@[^\s@]+$/.test(adres)) return null;
  if (a.soort === "google" && (!a.domein || b.hd !== a.domein)) return null;
  return adres.toLowerCase();
}

// ───────── Inloggen ─────────

interface Poging { a: string; state: string; nonce: string; bewijs: string; wie: number; tot: number }
async function begin(req: FastifyRequest, reply: FastifyReply, a: Aanbieder, wie: number) {
  const d = await zoekDeuren(a.adres, a.issuer), p: Poging = { a: a.id, state: willekeurig(), nonce: willekeurig(), bewijs: willekeurig(), wie, tot: Date.now() + 10 * MIN };
  reply.setCookie(COOKIE, dicht(p, "poging"), { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/api/login/bedrijf", maxAge: 600 });
  const u = new URL(d.authorization_endpoint);
  for (const [k, v] of Object.entries({ response_type: "code", client_id: a.client_id, redirect_uri: terugAdres(req), scope: ["openid", "email", "profile"].join(" "), state: p.state, nonce: p.nonce, code_challenge: crypto.createHash("sha256").update(p.bewijs).digest("base64url"), code_challenge_method: "S256", ...(a.domein ? { hd: a.domein } : {}) })) u.searchParams.set(k, v);
  return { url: u.href };
}

/** Wie er bij dit account hoort. Koppelt de eerste keer als de eigenaar het bedrijfsadres al bij iemand zette. */
function zoekWie(a: Aanbieder, b: Bewijs): number {
  const had = db.prepare("SELECT user_id FROM inlog_koppelingen WHERE aanbieder_id = ? AND sub = ?").pluck().get(a.id, b.sub) as number | undefined;
  if (had !== undefined) return had;
  const adres = zekerAdres(a, b), wie = adres ? db.prepare("SELECT user_id FROM inlog_adressen WHERE adres = ?").pluck().get(adres) as number | undefined : undefined;
  if (wie === undefined || wie === OWNER_ID || db.prepare("SELECT 1 FROM inlog_koppelingen WHERE aanbieder_id = ? AND user_id = ?").get(a.id, wie))
    throw fout(403, "Dit account hoort nog bij niemand in deze cloud. Log in met je wachtwoord en koppel het bij Beveiliging, of vraag het aan de eigenaar.");
  koppel(a, b, wie);
  return wie;
}
function koppel(a: Aanbieder, b: Bewijs, wie: number) {
  const account = zekerAdres(a, b) ?? String(b.email ?? b.preferred_username ?? b.name ?? "").slice(0, 200);
  db.prepare("INSERT INTO inlog_koppelingen (aanbieder_id, sub, user_id, account, created) VALUES (?,?,?,?,?)").run(a.id, b.sub, wie, account, Date.now());
}

function binnen(req: FastifyRequest, reply: FastifyReply, wie: number, a: Aanbieder) {
  const u = getUser(wie);
  if (!u || u.status === "disabled" || u.status === "removed") throw fout(403, "Je account is uitgeschakeld. Vraag de eigenaar van de cloud om hulp.");
  db.transaction(() => {
    // Een uitgenodigde hoeft zo geen wachtwoord te kiezen; de uitnodigingslink vervalt.
    if (u.status === "invited") db.prepare("UPDATE users SET status = 'active', invite_hash = NULL, invite_expires = NULL, updated = ? WHERE id = ? AND status = 'invited'").run(Date.now(), wie);
    db.prepare("UPDATE inlog_koppelingen SET laatst = ? WHERE aanbieder_id = ? AND user_id = ?").run(Date.now(), a.id, wie);
  })();
  const ua = String(req.headers["user-agent"] ?? "Browser of app"), token = createToken(getUser(wie)!, `${a.naam} · ${ua}`);
  setSessionCookie(reply, token);
  ingelogd(wie, { ip: req.ip, ua, sessie: token.split(".")[2], hoe: "Met een bedrijfsaccount" });
  return { token };
}

export async function bedrijfRoutes(app: FastifyInstance) {
  app.post<{ Params: { id: string } }>("/api/login/bedrijf/:id/begin", async (req, reply) => {
    eis(); checkRateLimit(`bedrijf:${visitorKey(req.ip)}`, 300); // een heel kantoor zit achter één adres
    const a = vind(req.params.id); if (!a.aan) throw fout(404, "Dit bedrijfsaccount is hier niet meer ingesteld");
    return begin(req, reply, a, 0);
  });
  /** De aanbieder stuurt de browser hierheen. De webapp maakt het af, zodat de code in geen enkel logboek van een volgende pagina komt. */
  app.get<{ Querystring: Record<string, string> }>("/api/login/bedrijf/terug", { logLevel: "silent" }, async (req, reply) => {
    const q = req.query, door = new URLSearchParams(); for (const k of ["code", "state", "error"]) if (typeof q[k] === "string") door.set(k, q[k].slice(0, 4000));
    return reply.redirect(`/#bedrijf?${door}`);
  });
  app.post<{ Body: { code: string; state: string } }>("/api/login/bedrijf", { schema: { body: object({ code: string(4000), state: string(200) }, ["code", "state"]) } }, async (req, reply) => {
    eis(); checkRateLimit(`bedrijf:${visitorKey(req.ip)}`, 300); // een heel kantoor zit achter één adres
    const p = openen<Poging>(req.cookies?.[COOKIE], "poging"); reply.clearCookie(COOKIE, { path: "/api/login/bedrijf" });
    if (!p || p.tot < Date.now() || p.state !== req.body.state) throw fout(400, "Deze poging is verlopen. Probeer het opnieuw.");
    const a = vind(p.a), d = await zoekDeuren(a.adres, a.issuer);
    const b = await lees(d, await wisselIn(d, { client: a.client_id, geheim: openen<string>(a.geheim, `geheim:${a.id}`) ?? "", code: req.body.code, terug: terugAdres(req), bewijs: p.bewijs }), { client: a.client_id, nonce: p.nonce });
    if (p.wie) {
      const van = db.prepare("SELECT user_id FROM inlog_koppelingen WHERE aanbieder_id = ? AND sub = ?").pluck().get(a.id, b.sub) as number | undefined;
      if (van !== undefined && van !== p.wie) throw fout(409, "Dit account is al van iemand anders in deze cloud");
      db.transaction(() => { db.prepare("DELETE FROM inlog_koppelingen WHERE aanbieder_id = ? AND user_id = ?").run(a.id, p.wie); koppel(a, b, p.wie); })();
      noteer(p.wie, "bedrijf-bij", { ip: req.ip, ua: req.headers["user-agent"], detail: a.naam });
      return { gekoppeld: true };
    }
    if (!a.aan) throw fout(404, "Dit bedrijfsaccount is hier niet meer ingesteld");
    let wie: number;
    try { wie = db.transaction(() => zoekWie(a, b))(); } catch (e) { strafpunt(req.ip, 1, `bedrijf|${b.sub}`); throw e; }
    if (!a.tweestap && hasMfa(wie)) return reply.code(401).send({ error: "Vul de code uit je authenticator-app of een herstelcode in.", mfaRequired: true, vraag: dicht({ a: a.id, wie, tot: Date.now() + 5 * MIN }, "tweede") });
    return binnen(req, reply, wie, a);
  });
  app.post<{ Body: { vraag: string; code: string } }>("/api/login/bedrijf/code", { schema: { body: object({ vraag: string(1000), code: string(100) }, ["vraag", "code"]) } }, async (req, reply) => {
    eis(); const v = openen<{ a: string; wie: number; tot: number }>(req.body.vraag, "tweede");
    if (!v || v.tot < Date.now()) throw fout(400, "Deze poging is verlopen. Probeer het opnieuw.");
    checkRateLimit(`bedrijf-code:${v.wie}`, 10);
    if (!secondFactor(v.wie, req.body.code)) { strafpunt(req.ip, 1, `bedrijf-code|${v.wie}|${req.body.code}`); noteer(v.wie, "mislukt", { ip: req.ip, ua: req.headers["user-agent"], detail: "Bedrijfsaccount goed, tweede code fout" }); throw fout(401, "Deze code klopt niet"); }
    return binnen(req, reply, v.wie, vind(v.a));
  });

  // ───────── Voor jezelf ─────────

  await app.register(async (s) => {
    s.addHook("preHandler", requireAuth);
    s.get("/api/security/bedrijf", async (req) => ({ accounts: kan() ? alle().filter((a) => a.aan).map((a) => {
      const k = db.prepare("SELECT account, laatst FROM inlog_koppelingen WHERE aanbieder_id = ? AND user_id = ?").get(a.id, uid(req)) as { account: string; laatst: number | null } | undefined;
      return { id: a.id, naam: a.naam, gekoppeld: !!k, account: k?.account ?? "", laatst: k?.laatst ?? null };
    }) : [] }));
    s.post<{ Params: { id: string }; Body: { password: string; code?: string } }>("/api/security/bedrijf/:id/begin", { schema: { body: object({ password: string(1024), code: string(100) }, ["password"]) } }, async (req, reply) => {
      eis(); const id = uid(req), stored = passwordHashOf(id); checkRateLimit(`security:${id}`);
      if (!stored || !verifyPassword(req.body.password, stored) || !secondFactor(id, req.body.code ?? "")) throw fout(400, "Controleer je wachtwoord en tweede inlogcode");
      return begin(req, reply, vind(req.params.id), id);
    });
    s.delete<{ Params: { id: string } }>("/api/security/bedrijf/:id", async (req) => {
      eis(); const id = uid(req);
      if (!passwordHashOf(id) && !db.prepare("SELECT 1 FROM passkeys WHERE user_id = ?").get(id)) throw fout(409, "Zonder dit account kun je niet meer inloggen. Vraag de eigenaar eerst om een wachtwoord.");
      if (db.prepare("DELETE FROM inlog_koppelingen WHERE aanbieder_id = ? AND user_id = ?").run(req.params.id, id).changes) noteer(id, "bedrijf-weg", { ip: req.ip, ua: req.headers["user-agent"] });
      return { ok: true };
    });
  });

  // ───────── Instellen (eigenaar) ─────────

  await app.register(async (s) => {
    s.addHook("preHandler", requireOwner);
    const toon = (req: FastifyRequest) => ({
      terug: terugAdres(req), blokkade: runtime.featuresBlocked() ?? (kan() ? null : "Je servers worden nog bijgewerkt. Dit kan daarna."),
      aanbieders: kan() ? alle().map(({ geheim: _g, issuer: _i, ...a }) => ({ ...a, tweestap: !!a.tweestap, aan: !!a.aan, mensen: db.prepare("SELECT COUNT(*) FROM inlog_koppelingen WHERE aanbieder_id = ?").pluck().get(a.id) as number })) : [],
      adressen: kan() ? db.prepare("SELECT user_id AS id, adres FROM inlog_adressen").all() as { id: number; adres: string }[] : [],
    });
    s.get("/api/inloggen/bedrijf", async (req) => toon(req));
    const velden = { soort: { enum: ["microsoft", "google", "ander"] }, naam: string(60), waar: string(300), client_id: string(300), geheim: string(1000), tweestap: { type: "boolean" }, aan: { type: "boolean" } };
    s.post<{ Body: { soort: Aanbieder["soort"]; naam?: string; waar: string; client_id: string; geheim: string; tweestap?: boolean } }>("/api/inloggen/bedrijf", { schema: { body: object(velden, ["soort", "waar", "client_id", "geheim"]) } }, async (req) => {
      eis(); const b = req.body, waar = b.waar.trim().toLowerCase(), id = crypto.randomBytes(8).toString("hex");
      if (alle().length >= MAX) throw fout(400, `Je kunt er hooguit ${MAX} instellen`);
      if (!b.client_id.trim() || !b.geheim.trim()) throw fout(400, "Vul het nummer en het geheim van de app in");
      if (b.soort !== "ander" && !/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(waar)) throw fout(400, b.soort === "google" ? "Vul het domein van je bedrijf in, zoals bedrijf.nl" : "Vul het nummer van je organisatie of het domein in, zoals bedrijf.nl");
      if (b.soort === "microsoft" && ["common", "organizations", "consumers"].includes(waar)) throw fout(400, "Vul het nummer van je eigen organisatie in: anders kan elk bedrijf inloggen");
      const adres = b.soort === "microsoft" ? `https://login.microsoftonline.com/${waar}/v2.0` : b.soort === "google" ? "https://accounts.google.com" : b.waar.trim().replace(/\/\.well-known\/openid-configuration$/, "");
      const d = await zoekDeuren(adres);
      db.prepare("INSERT INTO inlog_aanbieders (id, soort, naam, adres, issuer, client_id, geheim, domein, tweestap, created) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .run(id, b.soort, b.naam?.trim() || { microsoft: "Microsoft", google: "Google", ander: "Bedrijfsaccount" }[b.soort], adres, d.issuer, b.client_id.trim(), dicht(b.geheim.trim(), `geheim:${id}`), b.soort === "google" ? waar : "", Number(b.tweestap ?? false), Date.now());
      schrijf(uid(req), { soort: "inlog-bij", detail: vind(id).naam });
      return toon(req);
    });
    s.patch<{ Params: { id: string }; Body: { naam?: string; geheim?: string; tweestap?: boolean; aan?: boolean } }>("/api/inloggen/bedrijf/:id", { schema: { body: object({ naam: velden.naam, geheim: velden.geheim, tweestap: velden.tweestap, aan: velden.aan }) } }, async (req) => {
      eis(); const a = vind(req.params.id), b = req.body;
      db.prepare("UPDATE inlog_aanbieders SET naam = ?, geheim = ?, tweestap = ?, aan = ? WHERE id = ?").run(b.naam?.trim() || a.naam, b.geheim?.trim() ? dicht(b.geheim.trim(), `geheim:${a.id}`) : a.geheim, Number(b.tweestap ?? a.tweestap), Number(b.aan ?? a.aan), a.id);
      if (b.aan !== undefined && Number(b.aan) !== a.aan) schrijf(uid(req), { soort: b.aan ? "inlog-bij" : "inlog-weg", detail: a.naam });
      return toon(req);
    });
    s.delete<{ Params: { id: string } }>("/api/inloggen/bedrijf/:id", async (req) => {
      eis(); const a = vind(req.params.id);
      db.transaction(() => { db.prepare("DELETE FROM inlog_koppelingen WHERE aanbieder_id = ?").run(a.id); db.prepare("DELETE FROM inlog_aanbieders WHERE id = ?").run(a.id); })();
      schrijf(uid(req), { soort: "inlog-weg", detail: a.naam });
      return toon(req);
    });
    s.put<{ Params: { id: string }; Body: { adres: string } }>("/api/users/:id/bedrijfsadres", { schema: { body: object({ adres: string(254) }, ["adres"]) } }, async (req) => {
      eis(); const id = Number(req.params.id), r = userRow(id);
      if (id === OWNER_ID || !r || r.status === "removed" || postvak(id) || regels.gasten.is(id)) throw fout(400, "Bij deze persoon kan dat niet");
      zetAdres(id, req.body.adres); return toon(req);
    });
  });
}

/** Waarom dit bedrijfsadres niet bij iemand kan, of null. */
export function adresMis(adres: string, id = 0): string | null {
  if (!adres) return null;
  if (!kan()) return "Je servers worden nog bijgewerkt. Een bedrijfsadres invullen kan daarna.";
  if (adres.length > 320 || !/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(adres)) return `Dit is geen e-mailadres: ${adres}`;
  return db.prepare("SELECT 1 FROM inlog_adressen WHERE adres = ? AND user_id <> ?").get(adres, id) ? `${adres} staat al bij iemand anders` : null;
}
/** Leeg haalt het weg. Een bestaande koppeling blijft: die hangt aan het account zelf, niet aan het adres. */
export function zetAdres(id: number, invoer: string) {
  const adres = invoer.trim().toLowerCase(), mis = adresMis(adres, id);
  if (mis) throw fout(400, mis);
  if (!adres) db.prepare("DELETE FROM inlog_adressen WHERE user_id = ?").run(id);
  else db.prepare("INSERT INTO inlog_adressen VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET adres = excluded.adres").run(id, adres);
}
