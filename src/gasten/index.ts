/**
 * Gasten: iemand van buiten, zoals een klant of een freelancer, die met een eigen wachtwoord alleen ziet wat met hem gedeeld is.
 * Een gast is een rij in `users` zonder adres in deze cloud (FUNDAMENT.md) en telt niet mee als gebruiker.
 *
 * Alles is dicht tenzij het hieronder bij MAG staat. Een gast bezit niets: wat hij toevoegt komt in de map of lijst van een ander.
 * Er gaat geen mail uit; wie uitnodigt, geeft de link zelf door.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { geldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { runtime } from "../cluster/runtime.js";
import { config } from "../config.js";
import { db } from "../db.js";
import { gast } from "../groepen/index.js";
import { regels } from "../inlogregels.js";
import { schrijf } from "../rollen/logboek.js";
import { deleteUserData, getUser, INVITE_DAYS, newInviteCode, OWNER_ID, sha256, userRow } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { publicBase } from "../adres.js";
import { ECHTE_GAST, isSchaduw } from "../verbonden/schaduw.js";

export const GASTEN_CLOUD_FEATURE = "gasten-cloud-v1";
const DAG = 864e5, MAX_GASTEN = 200, EMAIL = /^[^\s@<>"',;:]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
registreerInstelling({ id: "gasten-uitnodigen", naam: "Gasten uitnodigen", icoon: "persoon-erbij", uitleg: "Iemand van buiten laten meekijken of meewerken in een map, takenlijst, agenda of album. De eigenaar van de cloud kan het altijd.", soort: "aan", vak: "toegang", standaard: false, alleenBeheer: true, recht: true, strengst: (a, b) => a && b });
// Wie uitnodigde gaat weg: de eigenaar neemt zijn gasten over, zodat er altijd iemand is die ze kan weghalen.
registreerVertrek({ id: "gasten", naam: "Gasten", tabellen: ["gasten"], eigen: true, wissen: (id) => void db.prepare("UPDATE gasten SET door = ? WHERE door = ?").run(OWNER_ID, id) });

export const magUitnodigen = (id: number) => id === OWNER_ID || (!gast(id) && geldt("gasten-uitnodigen", id).waarde === true);
const fout = (code: number, tekst: string) => Object.assign(new Error(tekst), { statusCode: code });

// ───────── De poort ─────────

// Een wijziging komt hier twee keer langs: bij het begin, nog zonder inhoud (undefined), en vlak voor de route met inhoud (src/server.ts).
type Regel = [methode: string, pad: RegExp, eis?: (req: FastifyRequest) => boolean];
const n = "[1-9]\\d{0,14}", vraag = (req: FastifyRequest) => req.query as Record<string, unknown>, inhoud = (req: FastifyRequest) => (req.body ?? {}) as Record<string, unknown>;
const pad = (s: string) => new RegExp(`^/api/${s}$`), bij = (onder: string, rest: string) => pad(`${onder}/${n}${rest}`);
const MAG: Regel[] = [
  ["GET", pad("(me|stand|security|sharing|bestanden/gedeeld|events|albums)")], ["POST", pad("logout")], ["PUT", pad("settings/taal")], ["DELETE", pad("sharing/[0-9a-f-]{36}")],
  ["POST", pad("security/mfa/(enrol|confirm|disable|recovery)")], ["POST", pad("security/sessions/revoke-others")], ["POST", pad("settings/password")],
  // Bestanden: alleen in een map van een ander, nooit "bovenaan", want dat zou van de gast zelf zijn.
  ["GET", pad("bestanden"), (r) => vraag(r).map !== undefined && !vraag(r).prullenbak && !vraag(r).q], ["GET", bij("bestanden", "(/zip|/inhoud/.*)?")],
  ["POST", pad("bestanden/upload"), (r) => vraag(r).map !== undefined], ["POST", pad("bestanden/map"), (r) => r.body === undefined || typeof inhoud(r).map === "number"],
  // Taken: in een lijst van een ander. Een taak eruit halen zou hem van de gast maken.
  ["GET", pad("taken/lijsten")], ["GET", pad("taken"), (r) => /^\d+$/.test(String(vraag(r).lijst))], ["GET", bij("taken", "(/reacties)?")],
  ["POST", pad("taken"), (r) => r.body === undefined || typeof inhoud(r).lijst === "number"], ["PATCH", pad(`taken/${n}`), (r) => !("lijst" in inhoud(r))], ["POST", pad(`taken/${n}/(klaar|reacties)`)], ["DELETE", pad(`taken/${n}/reacties/${n}`)],
  // Chat: alleen gesprekken waar iemand je bij zette (src/chat). Zelf een gesprek beginnen of er iemand bij halen kan niet.
  ["GET", pad("(lijn|chat|chat/aantal)")], ["GET", bij("chat", "")], ["GET", pad(`chat/bijlage/${n}/(klein|beeld|inhoud)`)], ["POST", pad(`chat/${n}/(berichten|gelezen|typt|leeg)`)], ["PATCH", pad(`chat/${n}/berichten/${n}`)], ["DELETE", pad(`chat/${n}/berichten/${n}`)],
  ["GET", pad("photos"), (r) => /^\d+$/.test(String(vraag(r).album)) && !vraag(r).trash && !vraag(r).person], ["GET", pad(`photos/${n}/(thumb|beeld|original|download)`)],
];
export function gastMag(req: FastifyRequest): boolean {
  const kaal = req.url.split("?")[0], methode = req.method === "HEAD" ? "GET" : req.method;
  return MAG.some(([m, p, eis]) => m === methode && p.test(kaal) && (!eis || eis(req)));
}
regels.gasten = {
  is: (id) => !!gast(id),
  verlopen: (id) => { const g = gast(id); return !!g?.tot && g.tot <= Date.now(); },
  mag: gastMag,
  wie: (id) => { const g = gast(id); return { gast: g ? { email: g.email, tot: g.tot } : undefined, gasten: magUitnodigen(id) && !runtime.featureMissing(GASTEN_CLOUD_FEATURE) || undefined }; },
  magUitnodigen,
};

// ───────── Uitnodigen en beheren ─────────

const bijEmail = (email: string) => db.prepare("SELECT g.user_id AS id, g.door FROM gasten g JOIN users u ON u.id = g.user_id AND u.status != 'removed' WHERE g.email = ?").get(email) as { id: number; door: number } | undefined;
const DAGEN = [7, 30, 90, 365, 0]; // 0 = tot je het stopt
const totVan = (dagen: number) => (dagen ? Date.now() + dagen * DAG : null);

export function gastenBeheer(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => {
    if (!magUitnodigen(uid(req))) return reply.code(403).send({ error: "Je mag hier geen gasten uitnodigen. De eigenaar van de cloud kan dat aanzetten." });
    const dicht = req.method === "GET" ? null : runtime.featuresBlocked() ?? (runtime.featureMissing(GASTEN_CLOUD_FEATURE) ? "Je servers worden nog bijgewerkt. Gasten uitnodigen kan daarna." : null);
    if (dicht) return reply.code(503).header("Retry-After", "30").send({ error: dicht });
  });
  /** Wie je uitnodigde. De eigenaar ziet alle gasten. */
  const lijst = (me: number) => (db.prepare(`SELECT g.user_id AS id, u.name AS naam, g.email, g.tot, g.door, u.status, (SELECT COUNT(*) FROM resource_shares s WHERE s.member_id = g.user_id AND s.status = 'accepted') AS gedeeld,
    (SELECT COUNT(*) FROM chat_leden c WHERE c.user_id = g.user_id) AS gesprekken,
    (SELECT MAX(last_used) FROM auth_sessions a WHERE a.user_id = g.user_id) AS laatst FROM gasten g JOIN users u ON u.id = g.user_id AND u.status != 'removed' WHERE (? = ${OWNER_ID} OR g.door = ?) AND g.${ECHTE_GAST} ORDER BY u.name COLLATE NOCASE, g.user_id`)
    .all(me, me) as { id: number; naam: string; email: string; tot: number | null; door: number; status: string; gedeeld: number; gesprekken: number; laatst: number | null }[])
    .map(({ door, ...g }) => ({ ...g, door: door === me ? null : getUser(door)?.name ?? "", verlopen: !!g.tot && g.tot <= Date.now() }));
  const eigen = (req: FastifyRequest) => {
    const id = Number((req.params as { id: string }).id), g = gast(id), me = uid(req), r = userRow(id);
    if (!g || !r || r.status === "removed" || isSchaduw(id) || (me !== OWNER_ID && g.door !== me)) throw fout(404, "Deze gast bestaat niet meer");
    return { id, ...g };
  };
  const link = (req: FastifyRequest, code: string) => `${publicBase(req)}/?uitnodiging=${code}`;

  app.get("/api/gasten", async (req) => ({ gasten: lijst(uid(req)) }));
  app.post<{ Body: { naam: string; email: string; dagen: number } }>("/api/gasten", {
    schema: { body: object({ naam: string(60), email: string(254), dagen: { enum: DAGEN } }, ["naam", "email", "dagen"]) },
  }, async (req) => {
    const naam = req.body.naam.trim(), email = req.body.email.trim().toLowerCase(), me = uid(req);
    if (!naam) throw fout(400, "Vul een naam in");
    if (!EMAIL.test(email)) throw fout(400, "Dat is geen mailadres");
    if (config.mailDomains.includes(email.split("@")[1])) throw fout(400, "Dit adres hoort bij deze cloud. Kies diegene in de lijst.");
    if (bijEmail(email)) throw fout(409, "Deze persoon is al gast. Kies diegene in de lijst, of vraag het wie de uitnodiging stuurde.");
    if ((db.prepare(`SELECT COUNT(*) FROM gasten WHERE ${ECHTE_GAST}`).pluck().get() as number) >= MAX_GASTEN) throw fout(400, `Je kunt hooguit ${MAX_GASTEN} gasten hebben`);
    const code = newInviteCode(), nu = Date.now();
    const id = db.transaction(() => {
      const id = Math.max(OWNER_ID, (db.prepare("SELECT MAX(id) FROM users").pluck().get() as number | null) ?? 0) + 1;
      db.prepare("INSERT INTO users (id, localpart, name, password_hash, status, invite_hash, invite_expires, session_gen, created, updated) VALUES (?, NULL, ?, NULL, 'invited', ?, ?, 0, ?, ?)").run(id, naam, sha256(code), nu + INVITE_DAYS * DAG, nu, nu);
      db.prepare("INSERT INTO gasten (user_id, email, tot, door, created) VALUES (?,?,?,?,?)").run(id, email, totVan(req.body.dagen), me, nu);
      schrijf(me, { soort: "gast-bij", over: id });
      return id;
    })();
    return { id, inviteUrl: link(req, code) };
  });
  app.patch<{ Params: { id: string }; Body: { dagen: number } }>("/api/gasten/:id", { schema: { body: object({ dagen: { enum: DAGEN } }, ["dagen"]) } }, async (req) => {
    const g = eigen(req);
    db.prepare("UPDATE gasten SET tot = ? WHERE user_id = ?").run(totVan(req.body.dagen), g.id);
    return { gasten: lijst(uid(req)) };
  });
  /** Een nieuwe link, bijvoorbeeld bij een vergeten wachtwoord. Het oude wachtwoord en alle sessies vervallen. */
  app.post<{ Params: { id: string } }>("/api/gasten/:id/link", async (req) => {
    const g = eigen(req), code = newInviteCode();
    db.prepare("UPDATE users SET password_hash = NULL, status = 'invited', invite_hash = ?, invite_expires = ?, session_gen = session_gen + 1, updated = ? WHERE id = ?").run(sha256(code), Date.now() + INVITE_DAYS * DAG, Date.now(), g.id);
    return { inviteUrl: link(req, code) };
  });
  /** Weg: de gast kan er meteen niet meer in. Wat hij in jullie mappen en lijsten zette, blijft daar staan. */
  app.delete<{ Params: { id: string } }>("/api/gasten/:id", async (req) => {
    const g = eigen(req), naam = getUser(g.id)!.name;
    deleteUserData(g.id);
    db.prepare("UPDATE users SET status = 'removed', name = '', password_hash = NULL, invite_hash = NULL, invite_expires = NULL, session_gen = session_gen + 1, updated = ? WHERE id = ?").run(Date.now(), g.id);
    schrijf(uid(req), { soort: "gast-weg", detail: naam });
    return { gasten: lijst(uid(req)) };
  });
}
