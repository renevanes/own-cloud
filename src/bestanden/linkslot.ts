/**
 * Wat elke deellink gemeen heeft, van een bestand, een map of een fotoalbum: hoe hij gemaakt wordt, het wachtwoord erop, en de
 * pagina zonder scripts voor wie hem krijgt.
 *
 * Links staan uit tot de eigenaar van de cloud ze met zijn wachtwoord aanzet. Van een link bewaren we alleen de hash.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { hashPassword, verifyPassword } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { geldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { linkDuur } from "../bewaren.js";
import { visitorKey } from "../net.js";
import { strafpunt } from "../security/blokkade.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { openbaar, PRIVACY_PAD } from "../compliance/privacystand.js";
import { opLinkpagina } from "../huisstijl/stand.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { linksOn } from "./linksaan.js";

const MAX_DAYS = 90, MAX_LINKS = 100;
export const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
registreerInstelling({
  id: "delen-buiten", naam: "Delen met een link naar buiten", icoon: "link", uitleg: "Links naar bestanden en albums, bestanden ontvangen en boekingspagina's. Staat dit uit, dan werken ook de links die er al zijn niet meer.",
  soort: "aan", vak: "delen", standaard: true, strengst: (a, b) => a && b, alleenBeheer: true, recht: true,
});
/** Mag deze persoon van de cloud en de groepen met een link delen (src/beleid)? */
export const linksMag = (userId: number) => geldt("delen-buiten", userId).waarde === true;
export const linksVan = (userId: number) => linksOn() && linksMag(userId);
/** Voor een scherm om te delen: staat het aan, en zo niet, komt dat door een regel? */
export const linkStand = (userId: number) => ({ linksAan: linksVan(userId), linksRegel: !linksMag(userId), dagen: Math.min(linkDuur(userId), linkHooguit(userId)), hooguit: linkHooguit(userId) });

/** Hoe lang een link van deze persoon hooguit mag werken (instelling "link-einddatum", src/security/eisen.ts). */
export const linkHooguit = (me: number) => Math.min(MAX_DAYS, geldt("link-einddatum", me).waarde as number);
export const linkVraag = object({ dagen: integer(1, MAX_DAYS), wachtwoord: string(200) });
const fout = (code: number, tekst: string) => Object.assign(new Error(tekst), { statusCode: code });
/** Een nieuwe link: `token` gaat één keer naar de maker, alleen de hash wordt bewaard. */
export function nieuweLink(me: number, vraag: { dagen?: number; wachtwoord?: string }) {
  const created = Date.now(), password = vraag.wachtwoord ?? "";
  if (!linksVan(me)) throw fout(403, "Delen met een link staat uit.");
  if (password && password.length < 6) throw fout(400, "Kies een wachtwoord van minstens 6 tekens");
  const aantal = db.prepare("SELECT (SELECT COUNT(*) FROM file_links WHERE user_id=? AND expires>?) + (SELECT COUNT(*) FROM album_links WHERE user_id=? AND expires>?) + (SELECT COUNT(*) FROM ontvang_links WHERE user_id=? AND expires>?)").pluck().get(me, created, me, created, me, created) as number;
  if (aantal >= MAX_LINKS) throw fout(400, `Je hebt al ${MAX_LINKS} links. Trek er eerst een in.`);
  const hooguit = linkHooguit(me), dagen = vraag.dagen ?? Math.min(linkDuur(me), hooguit);
  if (dagen > hooguit) throw fout(400, hooguit === 1 ? "Een link mag hier hooguit 1 dag werken" : `Een link mag hier hooguit ${hooguit} dagen werken`);
  const token = crypto.randomBytes(32).toString("base64url");
  return { id: crypto.randomUUID(), token, hash: sha(token), wachtwoord: password ? hashPassword(password) : null, created, expires: created + dagen * 864e5 };
}

// ───────── De pagina ─────────

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const size = (n: number) => (n < 1000 ? `${n} bytes` : n < 1e6 ? `${Math.round(n / 1e3)} kB` : n < 1e9 ? `${(n / 1e6).toFixed(1).replace(".", ",")} MB` : `${(n / 1e9).toFixed(1).replace(".", ",")} GB`);
const CSP = "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; media-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
export const zegIn = (reply: FastifyReply) => { const taal = taalVan(reply.request); return (s: string) => vertaalBericht(taal, s, { los: true }); };
/** Gewone html met een eigen, strenge regel. Zonder scripts, behalve als de pagina er zelf één van ons noemt. */
export const html = (reply: FastifyReply, title: string, body: string, soort = "", script = "") => { const huis = opLinkpagina(reply.request); return reply.type("text/html; charset=utf-8").header("Content-Security-Policy", script ? `${CSP}; script-src 'self'; connect-src 'self'` : CSP).send(`<!doctype html><html lang="${taalVan(reply.request)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="icon" href="${huis.logo ?? "/icon.svg"}"><link rel="stylesheet" href="/shared/tokens.css"><link rel="stylesheet" href="/huisstijl.css"><link rel="stylesheet" href="/deel.css">${script ? `<script src="${script}" type="module"></script>` : ""}</head><body><main${soort ? ` class="${soort}"` : ""}>${huis.naam ? `<p class="huis"><img class="logo" src="${huis.logo}" alt="" width="48" height="48"><span><b>${esc(huis.naam)}</b>${zegIn(reply)("Werkt op Eigen Cloud")}</span></p>` : `<img class="logo" src="${huis.logo ?? "/icon.svg"}" alt="" width="48" height="48">`}${body}${soort !== "privacy" && openbaar().pagina ? `<p class="klein"><a href="${PRIVACY_PAD}">${zegIn(reply)("Privacyverklaring")}</a></p>` : ""}</main></body></html>`); };

/** Formulieren, foutpagina's en niets bewaren in de browser: voor elke groep pagina's achter een link. */
export function linkPaginas(app: FastifyInstance) {
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string", bodyLimit: 4096 }, (_r, body, done) => done(null, Object.fromEntries(new URLSearchParams(String(body)))));
  app.setErrorHandler((err, _req, reply) => {
    const code = (err as { statusCode?: number }).statusCode ?? 500;
    if (code >= 500) console.error(err);
    const z = zegIn(reply);
    return html(reply.code(code), z("Niet beschikbaar"), `<h1>${z("Niet beschikbaar")}</h1><p>${esc(z(code >= 500 ? "Er ging iets mis. Probeer het later opnieuw." : (err as Error).message))}</p>`);
  });
  app.addHook("onSend", async (_req, reply, payload) => { reply.header("Cache-Control", "private, no-store"); return payload; });
}

// ───────── Het wachtwoord ─────────

export interface Slot { id: string; token_hash: string; password_hash: string | null; expires: number }
const cookieName = (l: Slot) => `deel_${l.id.slice(0, 8)}`;
const proof = (l: Slot, until: number) => `${until}.${crypto.createHmac("sha256", l.password_hash!).update(`deel:${l.id}:${until}`).digest("base64url")}`;
export function unlocked(req: FastifyRequest, l: Slot): boolean {
  if (!l.password_hash) return true;
  const given = req.cookies[cookieName(l)] ?? "", until = Number(given.split(".")[0]);
  if (!(until > Date.now())) return false;
  const a = Buffer.from(given), b = Buffer.from(proof(l, until));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export const ask = (reply: FastifyReply, wrong = false, z = zegIn(reply)) => html(reply.code(wrong ? 403 : 200), z("Wachtwoord nodig"), `<h1>${z("Wachtwoord nodig")}</h1><p>${z("Vraag het wachtwoord aan degene die je deze link stuurde.")}</p><form method="post"><label>${z("Wachtwoord")}<input type="password" name="wachtwoord" required autofocus autocomplete="off"></label>${wrong ? `<p class="fout" role="alert">${z("Dat wachtwoord klopt niet.")}</p>` : ""}<button>${z("Openen")}</button></form>`);
/** Klopt het ingestuurde wachtwoord, dan onthoudt deze browser dat een dag voor deze ene link. */
export function ontgrendel(req: FastifyRequest<{ Body: { wachtwoord?: string } }>, reply: FastifyReply, link: Slot, pad: string): boolean {
  if (!link.password_hash) return true;
  checkRateLimit(`deelslot:${visitorKey(req.ip)}`, 10); checkRateLimit(`deelslot:${link.id}`, 50, 3600_000);
  if (!verifyPassword(String(req.body?.wachtwoord ?? "").slice(0, 200), link.password_hash)) { strafpunt(req.ip, 1, `link|${link.id}|${req.body?.wachtwoord ?? ""}`); return false; }
  const until = Math.min(link.expires, Date.now() + 864e5);
  reply.setCookie(cookieName(link), proof(link, until), { path: pad, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", expires: new Date(until) });
  return true;
}
