/**
 * De deur voor andere clouds: het adres waarop ze ons vinden, kennismaken met een link, en daarna alleen verzoeken met de juiste handtekening.
 * De namen en vormen volgen Open Cloud Mesh (draft-ietf-ocm-open-cloud-mesh); wat alleen Eigen Clouds onder elkaar doen staat onder /ocm/met/.
 *
 * Wie we niet kennen krijgt niets te zien en kan niets achterlaten. Kennen betekent: iemand hier maakte een link, of zei zelf ja.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { esc, html, linkPaginas, zegIn } from "../bestanden/linkslot.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { visitorKey } from "../net.js";
import { strafpunt } from "../security/blokkade.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { getUser } from "../users.js";
import { bijHost } from "../veiligophalen.js";
import { bijExtern, nieuweDeling, ruimDeling, zetOver } from "./delingen.js";
import { laatWeten, nietMeerGedeeld, nieuwGedeeld } from "./laatweten.js";
import { daarGestopt, gebruikLink, vanLink, verhuisd } from "./mensen.js";
import { nette } from "./naam.js";
import { berichtVanBuur, buurBij, nieuwVanBuur } from "./nextcloud.js";
import { dicht, mag, soortDicht } from "./regel.js";
import { gauw } from "./ronde.js";
import { buur, kanNaarCloud, mens, SOORTEN, type Mens, type Soort } from "./schaduw.js";
import { kidVan, klopt, openbareSleutel } from "./sleutel.js";
import { PAD } from "./slot.js";
import { antwoordDaar, deelVan, isKopie, lijst, overDeel, plek, stukken, wijzig, type Deel } from "./uit.js";
import { eigenHost, hostVan, ontdek } from "./vraag.js";

declare module "fastify" { interface FastifyRequest { ruw?: Buffer } }
const nee = (statusCode: number, tekst: string, erbij: object = {}) => Object.assign(new Error(tekst), { statusCode, erbij });
const wegMens = () => nee(404, "Deze verbinding bestaat hier niet", { weg: "mens" }), wegDeling = () => nee(404, "Dit wordt niet meer gedeeld", { weg: "deling" });

const ondertekend = (req: FastifyRequest, sleutel: string, hosts: (string | null)[]) => klopt({
  methode: req.method, adressen: [...new Set(hosts.filter((h) => h !== null))].map((h) => `${bijHost(h)}${req.originalUrl}`), inhoud: req.ruw ?? Buffer.alloc(0), koppen: req.headers, sleutel,
});
/** Van welke kennis komt dit verzoek? Zonder goede handtekening gebeurt er niets. */
function wie(req: FastifyRequest, id: unknown): Mens {
  const ip = visitorKey(req.ip), m = mens(id);
  if (!m || buur(m.id)) { checkRateLimit(`ocm-onbekend:${ip}`, 60); throw wegMens(); }
  if (!ondertekend(req, m.sleutel, [eigenHost(), m.adres])) { checkRateLimit(`ocm-fout:${ip}`, 60); strafpunt(req.ip); throw nee(401, "De handtekening klopt niet"); }
  checkRateLimit(`ocm:${m.id}`, 1500);
  if (m.gestopt) throw wegMens();
  return m;
}
function eisAan(m: Mens) { if (!mag(m.user_id)) throw nee(403, "Delen met andere clouds staat hier uit", { uit: true }); }
const voor = (adres: unknown) => (typeof adres === "string" ? adres.slice(0, adres.lastIndexOf("@")) : "");

export async function ocmRoutes(app: FastifyInstance) {
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "buffer", bodyLimit: 16 * 1024 ** 2 }, (req, body, klaar) => {
    req.ruw = body as Buffer;
    try { const j = JSON.parse(body.toString("utf8")) as unknown; if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error(); klaar(null, j); } catch { klaar(nee(400, "Dit verzoek klopt niet"), undefined); }
  });
  app.setErrorHandler((e, _req, reply) => {
    const f = e as Error & { statusCode?: number; erbij?: object }, code = f.statusCode ?? 500; if (code >= 500 && !f.erbij) console.error("andere cloud:", f);
    return reply.code(code).send({ error: code >= 500 && !f.erbij ? "Er ging iets mis" : f.message, ...f.erbij });
  });
  app.addHook("onSend", async (_req, reply, payload) => { reply.header("Cache-Control", "no-store"); return payload; });
  app.addHook("preHandler", async (req) => { if (req.method === "POST") { const d = dicht(); if (d || !runtime.isLeader()) throw nee(503, d ?? "Probeer het zo opnieuw"); if (!req.body) throw nee(400, "Dit verzoek klopt niet"); } });

  // ───────── Wie wij zijn ─────────

  // Nextcloud kent als `apiVersion` alleen zijn eigen oude waarde en zet het echte nummer in `version`; oudere versies vragen het op het tweede adres.
  const VERSIE = { apiVersion: "1.0-proposal1", version: "1.2.0" };
  for (const pad of ["/.well-known/ocm", "/ocm-provider", "/ocm-provider/"]) app.get(pad, async () => {
    const host = eigenHost(), x = openbareSleutel(); if (!host || !x) return { enabled: false, ...VERSIE, endPoint: "", resourceTypes: [] };
    const basis = bijHost(host);
    return { enabled: true, ...VERSIE, endPoint: `${basis}/ocm`, provider: "Eigen Cloud", resourceTypes: SOORTEN.map((name) => ({ name, shareTypes: ["user"], protocols: { ...(name === "file" ? { webdav: PAD.file } : {}), "eigen-cloud": "/ocm/met/" } })), capabilities: ["http-sig", "invites", "notifications", "protocol-object"], jwksUri: `${basis}/ocm/jwks` };
  });
  app.get("/ocm/jwks", async () => { const host = eigenHost(), x = openbareSleutel(); return { keys: host && x ? [{ kty: "OKP", crv: "Ed25519", x, kid: kidVan(host, x), alg: "Ed25519", use: "sig" }] : [] }; });

  // ───────── Kennismaken ─────────

  const token = (req: FastifyRequest) => {
    const ip = visitorKey(req.ip); checkRateLimit(`ocm-link:${ip}`, 40);
    const t = (req.body as { token?: unknown }).token, u = vanLink(t); if (!u) { strafpunt(req.ip); throw nee(400, "Deze link werkt niet meer"); }
    return { t: t as string, u };
  };
  app.post("/ocm/uitnodiging", { bodyLimit: 4096 }, async (req) => { const p = getUser(token(req).u.user_id)!; return { naam: p.name, email: p.address ?? "" }; });
  app.post<{ Body: Record<string, unknown> }>("/ocm/invite-accepted", { bodyLimit: 16_384 }, async (req) => {
    const { t } = token(req), b = req.body, host = hostVan(b.recipientProvider);
    if (!host || host === eigenHost() || typeof b.userID !== "string" || !/^[\w.-]{8,100}$/.test(b.userID)) throw nee(400, "Dit verzoek klopt niet");
    let x; try { x = (await ontdek(host)).x; } catch (e) { throw nee(424, (e as Error).message); }
    if (!ondertekend(req, x, [eigenHost()])) throw nee(403, "De handtekening klopt niet");
    const r = gebruikLink(t, { host, extern: b.userID, naam: String(b.name ?? ""), email: String(b.email ?? ""), x }); if (!r) throw nee(409, "Deze link is al gebruikt");
    laatWeten(r.mens, (naam) => `${naam} heeft kennisgemaakt`);
    return r.ik;
  });

  // ───────── Iets nieuws, en berichten ─────────

  app.post<{ Body: Record<string, any> }>("/ocm/shares", { bodyLimit: 65_536 }, async (req, reply) => {
    const b = req.body, van = buurBij(voor(b.shareWith)); if (van) return reply.code(201).send(nieuwVanBuur(van, b));
    const m = wie(req, voor(b.shareWith)); eisAan(m);
    if (voor(b.sender) !== m.extern || typeof b.providerId !== "string" || !/^[\w.-]{1,100}$/.test(b.providerId)) throw nee(400, "Dit verzoek klopt niet");
    if (b.shareType !== "user" || !SOORTEN.includes(b.resourceType) || !b.protocol?.["eigen-cloud"]) throw nee(501, "Dit kan deze cloud nog niet ontvangen");
    const dicht = soortDicht(b.resourceType); if (dicht) throw nee(503, dicht);
    const p = b.protocol["eigen-cloud"], soort = b.resourceType as Soort, over = { naam: nette(b.name, 120, "Zonder naam"), kleur: p.kleur, rol: Array.isArray(p.permissions) && p.permissions.includes("write") ? "write" : "read", tot: p.tot };
    const er = bijExtern(m, b.providerId);
    if (er) {
      if (er.soort !== soort) throw nee(400, "Dit verzoek klopt niet");
      zetOver(er, m, over); if (er.stand === "ja") { db.prepare("UPDATE verbonden_delingen SET verteld = 0 WHERE id = ?").run(er.id); gauw(m.id); }
    } else {
      if (!nieuweDeling(m, soort, b.providerId, over)) throw nee(429, "Er staan hier al te veel uitnodigingen open");
      nieuwGedeeld(m, soort, over.naam);
    }
    return reply.code(201).send({ recipientDisplayName: getUser(m.user_id)?.name ?? "" });
  });
  app.post<{ Body: Record<string, any> }>("/ocm/notifications", { bodyLimit: 16_384 }, async (req, reply) => {
    const b = req.body, n = b.notification ?? {}; if (n.met === undefined) { const wie = berichtVanBuur(b, req.ip); if (wie) gauw(wie.id); return reply.code(201).send({}); }
    const m = wie(req, n.met), hier = () => bijExtern(m, String(n.providerId)), klaar = () => reply.code(201).send({});
    // Stoppen mag altijd, ook als delen hier uit staat.
    if (b.notificationType === "SHARE_UNSHARED") { const d = hier(); if (d) { ruimDeling(d); nietMeerGedeeld(m, d.naam); } return klaar(); }
    if (b.notificationType === "CONTACT_REMOVED") { daarGestopt(m); laatWeten(m, (naam) => `${naam} heeft de verbinding verbroken`); return klaar(); }
    if (b.notificationType === "SHARE_DECLINED") { antwoordDaar(m, n.providerId, false); return klaar(); }
    eisAan(m);
    if (b.notificationType === "SHARE_ACCEPTED") { if (!antwoordDaar(m, n.providerId, true)) throw wegDeling(); return klaar(); }
    if (b.notificationType === "SHARE_CHANGED") { gauw(m.id); return klaar(); }
    if (b.notificationType === "CONTACT_MOVED") { await verhuisd(m, n.adres); return klaar(); }
    throw nee(501, "Dit bericht kent deze cloud niet");
  });

  // ───────── Lezen en terugleggen ─────────

  const deel = (req: FastifyRequest): { m: Mens; d: Deel } => {
    const m = wie(req, (req.params as { mens: string }).mens); eisAan(m); const d = deelVan(m, (req.body as { deling?: unknown }).deling);
    if (!d || !kanNaarCloud(d.kind) || !overDeel(m, d) || !["invited", "accepted"].includes(d.status)) throw wegDeling();
    if (d.status === "invited") throw nee(409, "Dit is nog niet aangenomen", { wacht: true });
    return { m, d };
  };
  const kopie = (req: FastifyRequest) => { const { m, d } = deel(req); if (!isKopie(d)) throw nee(400, "Dit verzoek klopt niet"); return { m, d }; };
  app.post<{ Body: Record<string, unknown> }>("/ocm/met/:mens/lijst", { bodyLimit: 4096 }, async (req) => { const { m, d } = deel(req); return isKopie(d) ? lijst(m, d, req.body.merk) : plek(m, d); });
  app.post<{ Body: Record<string, unknown> }>("/ocm/met/:mens/stukken", { bodyLimit: 1024 ** 2 }, async (req) => stukken(kopie(req).d, req.body.sleutels));
  app.post<{ Body: Record<string, unknown> }>("/ocm/met/:mens/wijzig", async (req) => { const { m, d } = kopie(req); return wijzig(m, d, req.body.dingen); });
}

/** Wie de link opent in een browser leest hier wat het is. De pagina zelf doet niets: ja zeggen gebeurt in je eigen cloud. */
export async function kennisPaginas(app: FastifyInstance) {
  linkPaginas(app);
  app.get<{ Params: { token: string } }>("/d/samen/:token", async (req, reply) => {
    checkRateLimit(`samen:${visitorKey(req.ip)}`, 60);
    const u = vanLink(req.params.token), host = eigenHost(), z = zegIn(reply); if (!u || !host) { strafpunt(req.ip); throw nee(404, "Deze link werkt niet meer. Vraag om een nieuwe."); }
    const naam = esc(getUser(u.user_id)?.name ?? ""), link = `${bijHost(host)}/d/samen/${req.params.token}`;
    return html(reply, z("Kennismaken met een andere cloud"), `<h1>${z("Kennismaken met een andere cloud")}</h1><p>${z(`${naam} wil agenda's, takenlijsten, mappen en albums met je delen, van de ene cloud naar de andere.`)}</p>
      <ol class="stappen"><li>${z("Open je eigen cloud en zoek bij Instellingen naar Andere clouds.")}</li><li>${z("Tik op Ik heb een link.")}</li><li>${z("Plak daar de link hieronder.")}</li></ol><p class="kopieer">${esc(link)}</p>
      <p>${z("Heb je zelf geen eigen cloud? Vraag dan of je als gast mee mag doen.")}</p>`);
  });
}
