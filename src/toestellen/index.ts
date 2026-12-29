/**
 * Toestellen: op welke telefoons en computers iemand is ingelogd, en er één afsluiten.
 *
 * Een sessie duurt hooguit 30 dagen en daarna logt de app zelf opnieuw in. Daarom krijgt een toestel een eigen getal in een cookie; de cloud
 * bewaart er alleen een hash van. Een afgesloten toestel hoort bij zijn volgende vraag wie het afsloot (`afgesloten` bij een 401, of
 * GET /api/toestel/stand) en wist dan zelf wat het bewaarde: de browser met web/sw.js, de app met Toestel.java. Daarna meldt het zich nog één keer
 * (POST /api/toestel/gewist).
 *
 * De eigenaar ziet van een ander het toestel en de laatste dag dat het gebruikt is. Nooit een adres, een plek of wat iemand deed.
 */
import crypto from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { logboekDagen } from "../bewaren.js";
import { geldt, registreerInstelling } from "../beleid/index.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { db } from "../db.js";
import { gebruik } from "../gebruik/index.js";
import { oudersVan, regelsVan } from "../gezin/stil.js";
import { appNaam, regels, SESSION_DAYS, type Afgesloten, type Sessie } from "../inlogregels.js";
import { inEenKeer } from "../momentopname.js";
import { apparaat, ONDERHOUD } from "../security/logboek.js";
import { getUser, listUsers, OWNER_ID } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";

const DAG = 864e5, FEATURE = "toestellen-v1", APP_FEATURE = "toestel-apps-v1";
FEATURES.push(FEATURE, APP_FEATURE);
export const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(FEATURE) ? "Je servers worden nog bijgewerkt. Toestellen beheren kan zodra ze allemaal de nieuwste versie draaien." : null);
const magSchrijven = () => runtime.isLeader() && !dicht();

registreerInstelling({ id: "toestellen-beheer", naam: "Eigenaar ziet en sluit je toestellen", icoon: "telefoon", soort: "aan", vak: "toegang", strengst: (a, b) => a || b,
  uitleg: "De eigenaar ziet op welke telefoons en computers je bent ingelogd en op welke dag je ze het laatst gebruikte, en kan er een afsluiten. Niet wat je doet of waar je bent.",
  // In een bedrijf hoort het erbij; thuis kiest ieder zelf. Bij het laden is de database er nog niet altijd.
  get standaard() { try { return gebruik() === "bedrijf"; } catch { return false; } } });

/** Een account dat weggaat: zijn toestellen wissen zich alsnog. Daarvoor blijft alleen het getal staan, zonder te zeggen van wie het was. */
registreerVertrek({ id: "toestellen", naam: "Toestellen", eigen: true, wissen: (userId) => {
  db.prepare("UPDATE toestellen SET user_id = 0, naam = '', model = '', dicht_op = COALESCE(dicht_op, ?), dicht_door = COALESCE(dicht_door, ?) WHERE user_id = ?").run(Date.now(), OWNER_ID, userId);
  db.prepare("DELETE FROM toestel_sessies WHERE user_id = ?").run(userId);
} });

interface Rij { id: string; user_id: number; sleutel: string | null; model: string; naam: string; soort: "app" | "browser"; eerst: number; gekoppeld: number; dicht_op: number | null; dicht_door: number | null; gewist_op: number | null }
const hash = (s: string) => crypto.createHash("sha256").update(`toestel:${s}`).digest("hex");
const nieuwId = () => crypto.randomBytes(12).toString("hex");
const getal = (req: FastifyRequest) => [req.cookies?.toestel, req.headers["x-toestel"]].find((v): v is string => typeof v === "string" && /^[\w-]{43}$/.test(v));
const bijSleutel = (sleutel: string) => db.prepare("SELECT * FROM toestellen WHERE sleutel = ? ORDER BY gekoppeld DESC").all(sleutel) as Rij[];
const vanSessie = (id: string) => db.prepare("SELECT t.* FROM toestel_sessies s JOIN toestellen t ON t.id = s.toestel WHERE s.session_id = ?").get(id) as Rij | undefined;

/** "Samsung SM-S911B" of "Firefox op Windows". */
export function watVoor(label: string): { soort: Rij["soort"]; model: string } {
  const app = appNaam(label)?.slice("Eigen Cloud-app op ".length, 120) ?? (/; wv\)/.test(label) ? /Android [\d.]+; ([^;()]+); wv\)/.exec(label)?.[1].split(" Build/")[0] || "Android" : undefined);
  return app ? { soort: "app", model: app[0].toUpperCase() + app.slice(1) } : { soort: "browser", model: apparaat(label) };
}
function maak(userId: number, label: string, eerst: number, gekoppeld: number): Rij {
  const r: Rij = { id: nieuwId(), user_id: userId, sleutel: null, ...watVoor(label), naam: "", eerst, gekoppeld, dicht_op: null, dicht_door: null, gewist_op: null };
  db.prepare("INSERT INTO toestellen (id,user_id,model,soort,eerst,gekoppeld) VALUES (?,?,?,?,?,?)").run(r.id, userId, r.model, r.soort, eerst, gekoppeld);
  return r;
}
const hang = (sessie: string, r: Rij) => { db.prepare("INSERT INTO toestel_sessies (session_id,user_id,toestel) VALUES (?,?,?) ON CONFLICT(session_id) DO UPDATE SET toestel = excluded.toestel").run(sessie, r.user_id, r.id); };
const zonderSessie = (id: string) => db.prepare("DELETE FROM toestellen WHERE id = ? AND dicht_op IS NULL AND NOT EXISTS (SELECT 1 FROM toestel_sessies WHERE toestel = toestellen.id)").run(id);

function koppel(req: FastifyRequest, reply: FastifyReply, sessie: Sessie | null) {
  if (!sessie || !magSchrijven()) return;
  try {
    const eigen = vanSessie(sessie.id), v = getal(req), bekend = v ? bijSleutel(hash(v)) : [], mijn = bekend.find((r) => r.user_id === sessie.user && !r.dicht_op);
    // Zonder cookies (een programma met alleen het token) is er ook niets om bij te werken als de sessie al bij een toestel hoort.
    if (eigen && !eigen.dicht_op && (eigen.id === mijn?.id || (eigen.sleutel && !req.cookies?.session))) return;
    const s = db.prepare("SELECT label, created FROM auth_sessions WHERE id = ?").get(sessie.id) as { label: string; created: number } | undefined, nu = Date.now();
    if (!s || s.label === ONDERHOUD) return;
    // Een nieuwe sessie op hetzelfde toestel, bijvoorbeeld na een nieuw wachtwoord.
    const vorige = req.sessionId && req.sessionId !== sessie.id ? vanSessie(req.sessionId) : undefined;
    db.transaction(() => {
      const ua = String(req.headers["user-agent"] ?? "") || s.label, { soort, model } = watVoor(ua); // de naam bij de sessie is afgekapt
      // Van voor deze versie: twee telefoons van hetzelfde model. Is de ander gebruikt nadat deze inlogde, dan zijn het er echt twee.
      const twee = eigen && !!db.prepare("SELECT 1 FROM toestel_sessies t JOIN auth_sessions a ON a.id = t.session_id WHERE t.toestel = ? AND a.id != ? AND a.revoked = 0 AND a.last_used > ?").get(eigen.id, sessie.id, s.created);
      let r = mijn ?? [twee ? undefined : eigen, vorige].find((x) => x && x.user_id === sessie.user && !x.dicht_op);
      if (!r) { r = maak(sessie.user, ua, s.created, nu); ruimOp(nu); }
      if (eigen?.id !== r.id) { hang(sessie.id, r); if (eigen) zonderSessie(eigen.id); }
      db.prepare("UPDATE toestellen SET gekoppeld = ?, soort = ?, model = ? WHERE id = ?").run(nu, soort, model, r.id);
      if (mijn) return;
      // Ook iemand anders logt hier in, in dezelfde browser: dan blijft het getal gelijk. Is het hier afgesloten, dan begint het opnieuw.
      const zelfde = v && bekend.length && !bekend.some((x) => x.dicht_op), waarde = zelfde ? v : crypto.randomBytes(32).toString("base64url");
      db.prepare("UPDATE toestellen SET sleutel = ? WHERE id = ?").run(hash(waarde), r.id);
      if (req.headers["x-toestel"] !== undefined) reply.header("x-toestel", waarde); // de app logt zelf in, buiten de browser om (CloudLogin.java)
      if (!zelfde) reply.setCookie("toestel", waarde, { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 400 * 86400 });
    })();
  } catch (e) { console.error("toestel onthouden:", (e as Error).message); } // inloggen gaat altijd door
}

/** Welke versie van de app dit vraagt. Een pagina in de app zegt dat achter de naam van de browser (Assets.java). */
const appVersie = (req: FastifyRequest) => / EigenCloudApp\/(\d[\w.-]{0,30}) /.exec(String(req.headers["user-agent"] ?? ""))?.[1];
/** Bij het openen van de app: alleen iets opschrijven als hij intussen is bijgewerkt. */
function onthoudVersie(req: FastifyRequest, sessie: Sessie | null) {
  const versie = appVersie(req); if (!versie || !sessie || !magSchrijven() || runtime.featureMissing(APP_FEATURE)) return;
  try {
    const r = vanSessie(sessie.id); if (!r || r.dicht_op) return;
    if (db.prepare("SELECT versie FROM toestel_apps WHERE toestel = ?").pluck().get(r.id) !== versie) db.prepare("INSERT INTO toestel_apps (toestel,versie) VALUES (?,?) ON CONFLICT(toestel) DO UPDATE SET versie = excluded.versie").run(r.id, versie);
  } catch (e) { console.error("versie van de app onthouden:", (e as Error).message); }
}

/** Het toestel dat dit vraagt: van zijn sessie, en anders van wie er het laatst op inlogde. */
function vanVraag(req: FastifyRequest, sessie: Sessie | null): Rij | undefined {
  const v = getal(req);
  return (sessie && vanSessie(sessie.id)) ?? (v ? bijSleutel(hash(v)).find((r) => !sessie || r.user_id === 0 || r.user_id === sessie.user) : undefined);
}
/** Het toestel van deze sessie, voor een onderdeel dat iets aan een toestel hangt (src/cluster/telefoon). */
export const toestelVan = (req: FastifyRequest): string | undefined => (req.sessionId ? vanSessie(req.sessionId)?.id : undefined);
const zeg = (r: Rij | undefined): Afgesloten => (r?.dicht_op ? { afgesloten: { door: r.dicht_door === null ? "" : getUser(r.dicht_door)?.name ?? "", op: r.dicht_op } } : {});
export function stand(req: FastifyRequest, sessie: Sessie | null): Afgesloten {
  try { return zeg(vanVraag(req, sessie)); } catch { return {}; } // een server die de tabel nog niet heeft
}
/** Het toestel heeft gewist wat het bewaarde. */
export function gewist(req: FastifyRequest, sessie: Sessie | null): boolean {
  const r = vanVraag(req, sessie); if (!r?.dicht_op) return false;
  if (!r.gewist_op && magSchrijven()) db.prepare("UPDATE toestellen SET gewist_op = ? WHERE id = ?").run(Date.now(), r.id);
  return true;
}
/** Een app van voor deze versie zegt niet welk toestel hij is. Dan telt het model, zolang het afgesloten toestel nog niet gewist is. */
function zelfInloggen(req: FastifyRequest, userId: number): Afgesloten {
  const ua = String(req.headers["user-agent"] ?? ""); if (!ua.startsWith("Eigen Cloud-app op ")) return {};
  try {
    const v = getal(req); if (v) return zeg(bijSleutel(hash(v)).find((r) => r.user_id === userId));
    return req.headers["x-toestel"] !== undefined ? {} : zeg(db.prepare("SELECT * FROM toestellen WHERE user_id = ? AND soort = 'app' AND model = ? AND dicht_op IS NOT NULL AND gewist_op IS NULL ORDER BY dicht_op DESC").get(userId, watVoor(ua).model) as Rij | undefined);
  } catch { return {}; }
}
/** Zelf uitgelogd: dan wist het toestel zichzelf en hoort het niet meer in de lijst. Een oudere sessie van hetzelfde toestel stopt ook. */
function uitgelogd(sessie: Sessie | null) {
  if (!sessie || !magSchrijven()) return;
  try {
    const r = vanSessie(sessie.id); if (!r || r.dicht_op) return;
    db.transaction(() => {
      db.prepare("UPDATE auth_sessions SET revoked = 1 WHERE id IN (SELECT session_id FROM toestel_sessies WHERE toestel = ?)").run(r.id);
      db.prepare("DELETE FROM toestel_sessies WHERE toestel = ?").run(r.id); db.prepare("DELETE FROM toestellen WHERE id = ?").run(r.id);
    })();
  } catch (e) { console.error("toestel uitloggen:", (e as Error).message); }
}
regels.toestellen = { koppel: (req, reply, sessie) => { koppel(req, reply, sessie); onthoudVersie(req, sessie); }, stand, zelfInloggen, uitgelogd };

// ───────── Bekijken en afsluiten ─────────

/** Sessies van deze persoon die nu nog werken: zijn huidige generatie, en later verlopen dan dit. */
const geldig = (userId: number, nu = Date.now()) => ({ gen: getUser(userId)?.sessionGen ?? -1, na: nu + Math.max(0, SESSION_DAYS - regels.eisen.dagen(userId)) * DAG });

/** Wie al was ingelogd voordat er toestellen waren, krijgt er alsnog een. Volgen sessies van dezelfde app elkaar op, dan is het één telefoon. */
function vulAan() {
  if (!magSchrijven()) return;
  const los = db.prepare("SELECT id, user_id, generation, label, created, last_used FROM auth_sessions WHERE revoked = 0 AND expires > ? AND label != ? AND id NOT IN (SELECT session_id FROM toestel_sessies) ORDER BY created").all(Date.now(), ONDERHOUD) as { id: string; user_id: number; generation: number; label: string; created: number; last_used: number }[];
  if (!los.length) return;
  db.transaction(() => {
    const apps = new Map<string, { r: Rij; tot: number }>();
    for (const s of los) {
      if (getUser(s.user_id)?.sessionGen !== s.generation) continue;
      const { soort, model } = watVoor(s.label), k = `${s.user_id}|${model}`, was = apps.get(k), r = was && was.tot < s.created ? was.r : maak(s.user_id, s.label, s.created, s.last_used);
      if (soort === "app") apps.set(k, { r, tot: s.last_used });
      hang(s.id, r);
    }
  })();
}
/** Een afgesloten toestel blijft net zo lang staan als het logboek van de cloud; wat al zo lang niet is gebruikt gaat ook weg. */
function ruimOp(nu = Date.now()) {
  const grens = nu - logboekDagen() * DAG;
  db.prepare("DELETE FROM toestellen WHERE dicht_op < ? OR (dicht_op IS NULL AND gekoppeld < ? AND id NOT IN (SELECT s.toestel FROM toestel_sessies s JOIN auth_sessions a ON a.id = s.session_id WHERE a.last_used >= ?))").run(grens, grens, grens);
  db.prepare("DELETE FROM toestel_sessies WHERE toestel NOT IN (SELECT id FROM toestellen)").run();
  if (!runtime.featureMissing(APP_FEATURE)) db.prepare("DELETE FROM toestel_apps WHERE toestel NOT IN (SELECT id FROM toestellen)").run();
}

export interface Toestel { id: string; naam: string; model: string; soort: "app" | "browser"; sinds: number; laatst: number | null; ingelogd: boolean; dit: boolean; dicht: { door: string; op: number; gewist: boolean } | null }
export interface Programma { id: string; naam: string; wat: string[]; sinds: number }
/** Een browser waarin iemand niet meer is ingelogd staat er niet bij. De app wel: die kan zelf weer inloggen. */
export function toestellenVan(userId: number, sessie?: string): Toestel[] {
  vulAan();
  const { gen, na } = geldig(userId);
  return (db.prepare(`SELECT t.*, MAX(a.last_used) AS laatst, MAX(a.revoked = 0 AND a.generation = ? AND a.expires > ?) AS live, MAX(s.session_id = ?) AS dit
      FROM toestellen t LEFT JOIN toestel_sessies s ON s.toestel = t.id LEFT JOIN auth_sessions a ON a.id = s.session_id WHERE t.user_id = ? GROUP BY t.id
      HAVING t.dicht_op IS NOT NULL OR t.soort = 'app' OR live = 1 ORDER BY t.dicht_op IS NOT NULL, t.dicht_op DESC, laatst DESC`).all(gen, na, sessie ?? "", userId) as (Rij & { laatst: number | null; live: number | null; dit: number | null })[])
    .map((r) => ({ id: r.id, naam: r.naam || r.model, model: r.model, soort: r.soort, sinds: r.eerst, laatst: r.laatst, ingelogd: !r.dicht_op && !!r.live, dit: !!r.dit, dicht: r.dicht_op ? { ...zeg(r).afgesloten!, gewist: !!r.gewist_op } : null }));
}
export interface AppVersie { naam: string; versie: string | null; laatst: number | null; dit: boolean }
/** Op welke eigen telefoons de app staat, en welke versie. Null: hij is nog niet geopend sinds de cloud dit bijhoudt. */
export function appsVan(userId: number, sessie?: string): AppVersie[] {
  const versies = new Map((db.prepare("SELECT toestel, versie FROM toestel_apps").all() as { toestel: string; versie: string }[]).map((r) => [r.toestel, r.versie]));
  return toestellenVan(userId, sessie).filter((t) => t.soort === "app" && t.ingelogd).map((t) => ({ naam: t.naam, versie: versies.get(t.id) ?? null, laatst: t.laatst, dit: t.dit }));
}
/** Naam, versie van de app en wanneer het laatst gebruikt, voor een onderdeel dat iets aan een toestel hangt (src/zekerheid/apparaten.ts). */
export function toestelKort(id: string): { naam: string; versie: string | null; laatst: number | null } | null {
  try {
    return db.prepare(`SELECT COALESCE(NULLIF(t.naam, ''), t.model) AS naam, (SELECT versie FROM toestel_apps WHERE toestel = t.id) AS versie,
      (SELECT MAX(a.last_used) FROM toestel_sessies s JOIN auth_sessions a ON a.id = s.session_id WHERE s.toestel = t.id) AS laatst FROM toestellen t WHERE t.id = ? AND t.dicht_op IS NULL`).get(id) as { naam: string; versie: string | null; laatst: number | null } | undefined ?? null;
  } catch { return null; } // een server die de tabellen nog niet heeft
}
/** Een app-wachtwoord zit in een programma op een toestel: de agenda van een iPhone, een mailprogramma, een map op je computer. */
export const programmasVan = (userId: number): Programma[] => (db.prepare("SELECT id, label, scopes, created FROM app_credentials WHERE user_id = ? AND generation = ? AND expires > ? ORDER BY created DESC").all(userId, geldig(userId).gen, Date.now()) as { id: string; label: string; scopes: string; created: number }[])
  .map((c) => ({ id: c.id, naam: c.label, wat: JSON.parse(c.scopes), sinds: c.created }));

const dag = (t: number | null) => t && Math.floor(t / DAG) * DAG;
/** Wat een ander ervan ziet: de dag en niet het uur. */
export const voorAnder = (l: Toestel[]) => l.map((t) => ({ ...t, sinds: dag(t.sinds)!, laatst: dag(t.laatst), dit: false }));

/** Mag deze persoon de toestellen van een ander zien en afsluiten? Bij een kind de ouders; verder alleen de eigenaar, als dat voor die ander aan staat. */
export function beheert(door: number, wie: number): boolean {
  if (door === wie) return true;
  const u = getUser(wie); if (!u || (door !== OWNER_ID && getUser(door)?.status !== "active")) return false;
  if (regelsVan(wie)) return oudersVan(wie).includes(door);
  return door === OWNER_ID && (u.status === "disabled" || geldt("toestellen-beheer", wie).waarde === true);
}
/** Wie er bij jouw toestellen kan, met namen. */
export const beheerdersVan = (wie: number): string[] => (regelsVan(wie) ? oudersVan(wie) : [OWNER_ID]).filter((id) => id !== wie && beheert(id, wie)).map((id) => getUser(id)?.name ?? "").filter(Boolean);

export interface Mens { id: number; naam: string; adres: string; mag: boolean; uit: boolean; aantal: number; laatst: number | null }
/** Voor de eigenaar iedereen, voor een ouder de kinderen. Wie het zelf regelt staat erbij zonder aantal. */
export function mensenVoor(door: number): Mens[] {
  vulAan();
  return inEenKeer(() => {
    const live = db.prepare("SELECT s.toestel, a.user_id, a.generation, a.expires, a.last_used FROM toestel_sessies s JOIN auth_sessions a ON a.id = s.session_id JOIN toestellen t ON t.id = s.toestel WHERE a.revoked = 0 AND a.expires > ? AND t.dicht_op IS NULL").all(Date.now()) as { toestel: string; user_id: number; generation: number; expires: number; last_used: number }[];
    const per = new Map<number, typeof live>(); for (const r of live) per.set(r.user_id, [...(per.get(r.user_id) ?? []), r]);
    const apps = new Map((db.prepare("SELECT user_id, generation, COUNT(*) AS n FROM app_credentials WHERE expires > ? GROUP BY user_id, generation").all(Date.now()) as { user_id: number; generation: number; n: number }[]).map((r) => [`${r.user_id}|${r.generation}`, r.n]));
    return listUsers().filter((u) => u.id !== door && u.status !== "invited").flatMap((u) => {
      const mag = beheert(door, u.id); if (!mag && door !== OWNER_ID) return [];
      const { gen, na } = geldig(u.id), mijn = mag ? (per.get(u.id) ?? []).filter((r) => r.generation === gen && r.expires > na) : [];
      return [{ id: u.id, naam: u.name, adres: u.address, mag, uit: u.status === "disabled", aantal: new Set(mijn.map((r) => r.toestel)).size + (mag ? apps.get(`${u.id}|${gen}`) ?? 0 : 0), laatst: dag(mijn.reduce((m, r) => Math.max(m, r.last_used), 0)) || null }];
    });
  });
}

/** Sluit toestellen van iemand af: meteen uitgelogd, en zodra het toestel zich meldt wist het zichzelf. Zonder `ids` alles, behalve waar deze sessie op loopt. */
export function sluit(userId: number, door: number, ids?: string[], behalve?: string) {
  vulAan();
  db.transaction(() => {
    const nu = Date.now(), houd = behalve ? vanSessie(behalve)?.id : undefined;
    const weg = (db.prepare("SELECT * FROM toestellen WHERE user_id = ? AND dicht_op IS NULL").all(userId) as Rij[]).filter((r) => r.id !== houd && (!ids || ids.includes(r.id)));
    for (const r of weg) {
      db.prepare("UPDATE toestellen SET dicht_op = ?, dicht_door = ? WHERE id = ?").run(nu, door, r.id);
      db.prepare("UPDATE auth_sessions SET revoked = 1 WHERE id IN (SELECT session_id FROM toestel_sessies WHERE toestel = ?)").run(r.id);
      // De sleutel waarmee deze telefoon inloggen goedkeurt. Heb je er nog zo een, dan is niet te zien welke van de twee het is.
      if (r.soort === "app" && !db.prepare("SELECT 1 FROM toestellen WHERE user_id = ? AND soort = 'app' AND model = ? AND dicht_op IS NULL").get(userId, r.model)) db.prepare("DELETE FROM telefoon_sleutels WHERE user_id = ? AND label = ? COLLATE NOCASE").run(userId, r.model);
    }
    ruimOp(nu);
  })();
}
