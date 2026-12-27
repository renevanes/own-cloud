/**
 * Kennismaken met iemand in een andere cloud, en daar weer mee stoppen.
 *
 * Er gaat nooit iets vanzelf: iemand maakt hier een link en geeft die zelf door, de ander plakt hem in zijn eigen cloud en zegt ja. De link werkt
 * één keer en een week lang. Daarna kennen twee mensen elkaar (niet de hele cloud) en liggen de sleutels van beide clouds vast. Delen is dan nog
 * een aparte stap, waar de ander per ding ja op zegt.
 */
import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import { geldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { FEATURES } from "../cluster/updates.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { stopEen } from "../delen/einde.js";
import type { SharedKind } from "../delen/toegang.js";
import { gast } from "../groepen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { logSoorten, schrijf } from "../rollen/logboek.js";
import { deleteUserData, getUser, OWNER_ID, sha256 } from "../users.js";
import { bijHost, stuur, veiligAdres } from "../veiligophalen.js";
import { registreerVertrek } from "../vertrek/index.js";
import { ruimDeling, type Deling } from "./delingen.js";
import { kanNaarCloud, mensenVan, type Mens } from "./schaduw.js";
import { zorgSleutel } from "./sleutel.js";
import { Daar, eigenHost, fout, hostVan, ontdek, vraag, vraagMens, zorgHost } from "./vraag.js";

export const VERBONDEN_FEATURE = "clouds-delen-v1";
FEATURES.push(VERBONDEN_FEATURE);
logSoorten("mensen", { "cloud-bij": "Kennisgemaakt met een andere cloud", "cloud-weg": "Verbinding met een andere cloud verbroken" });
export const REGEL = "delen-clouds";
registreerInstelling({ id: REGEL, naam: "Delen met andere clouds", uitleg: "Agenda's en takenlijsten delen met iemand die een eigen cloud heeft. Staat dit uit, dan stopt ook wat er al gedeeld is, tot je het weer aanzet.", soort: "aan", vak: "delen", standaard: true, strengst: (a, b) => a && b, alleenBeheer: true });
registreerSoort({ id: "delen.clouds", onderdeel: "delen", naam: "Delen met andere clouds", uitleg: "Iemand met een eigen cloud leerde je kennen, deelt iets met je, doet mee of stopt.", standaard: { telefoon: false, computer: false, belang: "stil" }, doen: ["Kijk bij Andere clouds wat er gedeeld is.", "Klopt er iets niet, verwijder diegene daar dan."], knop: "Andere clouds openen", naar: "instellingen/verbonden" });
registreerVertrek({ id: "verbonden", naam: "Delen met andere clouds", eigen: true, tabellen: ["verbonden_uitnodigingen"], wissen: (id) => { for (const m of mensenVan(id)) wisMens(m); } });

export const MAX_MENSEN = 100;
const MAX_LINKS = 20, DAGEN = 7, PAD = "/d/samen/";
export const mag = (userId: number) => getUser(userId)?.status === "active" && !gast(userId) && geldt(REGEL, userId).waarde === true;
export const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(VERBONDEN_FEATURE) ? "Je servers worden nog bijgewerkt. Delen met andere clouds kan daarna." : null);
export function eisMag(userId: number) {
  const d = dicht(); if (d) throw fout(503, d);
  if (!mag(userId)) throw fout(403, "Delen met andere clouds staat hier uit. De eigenaar van je cloud kan het aanzetten.");
}

/** Waarom dit nu niet met deze kennis gedeeld kan worden, of null. */
export const deelMis = (m: Mens, me: number, kind: SharedKind): string | null => (m.user_id !== me ? "Kies iemand die je zelf kent" : m.gestopt ? `${m.naam} heeft de verbinding verbroken. Maak opnieuw kennis om weer te delen.`
  : !kanNaarCloud(kind) ? "Dit kun je nog niet met een andere cloud delen" : dicht() ?? (mag(me) ? null : "Delen met andere clouds staat hier uit. De eigenaar van je cloud kan het aanzetten."));

// ───────── De link ─────────

export function maakLink(req: FastifyRequest, me: number) {
  eisMag(me); const host = zorgHost(req), nu = Date.now(); zorgSleutel();
  if (mensenVan(me).length >= MAX_MENSEN) throw fout(400, `Je kunt hooguit ${MAX_MENSEN} mensen in andere clouds kennen`);
  db.prepare("DELETE FROM verbonden_uitnodigingen WHERE tot <= ?").run(nu);
  if ((db.prepare("SELECT COUNT(*) FROM verbonden_uitnodigingen WHERE user_id = ?").pluck().get(me) as number) >= MAX_LINKS) throw fout(400, `Je hebt al ${MAX_LINKS} links klaarstaan. Trek er eerst een in.`);
  const token = crypto.randomBytes(32).toString("base64url"), tot = nu + DAGEN * 864e5, id = crypto.randomUUID();
  db.prepare("INSERT INTO verbonden_uitnodigingen (id, user_id, token_hash, tot, gemaakt) VALUES (?,?,?,?,?)").run(id, me, sha256(token), tot, nu);
  return { id, url: `${bijHost(host)}${PAD}${token}`, tot };
}
/** Bij welke persoon hier hoort deze link? Alleen zolang hij geldt en die persoon nog mag delen. */
export function vanLink(token: unknown): { id: string; user_id: number } | undefined {
  if (typeof token !== "string" || !/^[\w-]{43}$/.test(token) || dicht()) return undefined;
  const u = db.prepare("SELECT id, user_id FROM verbonden_uitnodigingen WHERE token_hash = ? AND tot > ?").get(sha256(token), Date.now()) as { id: string; user_id: number } | undefined;
  return u && mag(u.user_id) ? u : undefined;
}
function leesLink(link: string): { host: string; token: string } {
  let u: URL; try { u = veiligAdres(link); } catch { throw fout(400, "Dit is geen link om kennis te maken. Kopieer de hele link."); }
  const token = u.pathname.startsWith(PAD) ? u.pathname.slice(PAD.length) : "", host = hostVan(u.host);
  if (!host || !/^[\w-]{43}$/.test(token)) throw fout(400, "Dit is geen link om kennis te maken. Kopieer de hele link.");
  return { host, token };
}

// ───────── Kennismaken ─────────

/** Een naam van buiten: één regel, zonder tekens die de tekst omdraaien of iets verbergen. */
export const nette = (s: unknown, max = 60, anders = "") => (typeof s === "string" ? s.normalize("NFC").replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).trim() : "") || anders;
const EMAIL = /^[^\s@<>"',;:]{1,64}@[a-z0-9.-]{1,190}$/i;
const roepnaam = (naam: string, host: string) => `${naam} (${host})`;

function nieuweMens(me: number, m: { id: string; host: string; extern: string; naam: string; email: string; sleutel: string; adres: string }): number {
  const nu = Date.now(), schaduw = Math.max(OWNER_ID, (db.prepare("SELECT MAX(id) FROM users").pluck().get() as number | null) ?? 0) + 1;
  db.prepare("INSERT INTO users (id, localpart, name, password_hash, status, session_gen, created, updated) VALUES (?, NULL, ?, NULL, 'active', 0, ?, ?)").run(schaduw, roepnaam(m.naam, m.host), nu, nu);
  db.prepare("INSERT INTO gasten (user_id, email, tot, door, created) VALUES (?,?,NULL,?,?)").run(schaduw, `${m.id}@${m.host}`, me, nu);
  db.prepare("INSERT INTO verbonden_mensen (id, user_id, schaduw, host, extern, naam, email, sleutel, adres, gezien, gemaakt) VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(m.id, me, schaduw, m.host, m.extern, m.naam, m.email, m.sleutel, m.adres, nu, nu);
  schrijf(me, { soort: "cloud-bij", over: schaduw, detail: roepnaam(m.naam, m.host) });
  return schaduw;
}
const wieBenIk = (me: number) => { const u = getUser(me)!; return { name: u.name, email: u.address ?? "" }; };

/** Van wie is deze link? Er verandert nog niets. */
export async function bekijk(me: number, link: string) {
  eisMag(me); const { host, token } = leesLink(link);
  if (host === eigenHost()) throw fout(400, "Deze link is van je eigen cloud. Geef hem aan iemand met een andere cloud.");
  let r; try { r = await vraagZonder(host, "/ocm/uitnodiging", { token }); } catch (e) { throw fout(400, (e as Error).message); }
  if (r.status !== 200 || !r.json) throw fout(400, "Deze link werkt niet meer. Vraag om een nieuwe.");
  return { host, naam: nette(r.json.naam, 60, "Iemand"), email: EMAIL.test(r.json.email) ? String(r.json.email) : "" };
}
/** Nog geen handtekening: de ander kent ons nog niet. */
async function vraagZonder(host: string, pad: string, body: unknown) {
  const r = await stuur(`${bijHost(host)}${pad}`, { methode: "POST", inhoud: JSON.stringify(body), kop: { "Content-Type": "application/json", Accept: "application/json" }, max: 64 * 1024, tijd: 15_000 });
  let json: any = null; try { json = JSON.parse(r.data.toString("utf8")); } catch { /* geen cloud */ }
  return { status: r.status, json };
}

/** Ja zeggen tegen een link: beide clouds leggen elkaars sleutel vast. */
export async function neemAan(req: FastifyRequest, me: number, link: string): Promise<{ id: string; naam: string }> {
  eisMag(me); const { host, token } = leesLink(link), eigen = zorgHost(req); zorgSleutel();
  if (host === eigen) throw fout(400, "Deze link is van je eigen cloud. Geef hem aan iemand met een andere cloud.");
  if (mensenVan(me).length >= MAX_MENSEN) throw fout(400, `Je kunt hooguit ${MAX_MENSEN} mensen in andere clouds kennen`);
  const { x } = await ontdek(host), id = crypto.randomUUID();
  let r; try { r = await vraag(host, "/ocm/invite-accepted", { recipientProvider: eigen, token, userID: id, ...wieBenIk(me) }, eigen); } catch (e) { throw fout(400, (e as Error).message); }
  if (r.status !== 200 || typeof r.json?.userID !== "string" || !/^[\w.-]{8,100}$/.test(r.json.userID)) throw fout(400, r.status === 409 || r.status === 400 ? "Deze link werkt niet meer. Vraag om een nieuwe." : r.status === 424 ? "De andere cloud kan jouw cloud niet bereiken. Controleer of je cloud via internet te openen is." : "Kennismaken lukte niet. Probeer het later opnieuw.");
  const naam = nette(r.json.name, 60, "Iemand"), extern = r.json.userID as string;
  db.transaction(() => nieuweMens(me, { id, host, extern, naam, email: EMAIL.test(r.json.email) ? r.json.email : "", sleutel: x, adres: eigen }))();
  return { id, naam };
}
/** De andere kant: iemand gebruikt een link die hier gemaakt is. `x` = de sleutel die op zijn adres staat. */
export function gebruikLink(token: string, wie: { host: string; extern: string; naam: string; email: string; x: string }): { mens: Mens; ik: { userID: string; name: string; email: string } } | null {
  return db.transaction(() => {
    const u = vanLink(token), adres = eigenHost(); if (!u || !adres || mensenVan(u.user_id).length >= MAX_MENSEN) return null;
    db.prepare("DELETE FROM verbonden_uitnodigingen WHERE id = ?").run(u.id);
    const id = crypto.randomUUID();
    nieuweMens(u.user_id, { id, host: wie.host, extern: wie.extern, naam: nette(wie.naam, 60, "Iemand"), email: EMAIL.test(wie.email) ? wie.email : "", sleutel: wie.x, adres });
    return { mens: mensenVan(u.user_id).find((m) => m.id === id)!, ik: { userID: id, ...wieBenIk(u.user_id) } };
  })();
}

// ───────── Stoppen ─────────

/** Alles wat jullie over en weer deelden stopt hier. De rij van de kennis blijft staan. */
export function stopAlles(m: Mens) {
  for (const id of db.prepare("SELECT id FROM resource_shares WHERE member_id = ?").pluck().all(m.schaduw) as string[]) stopEen(id);
  for (const d of db.prepare("SELECT * FROM verbonden_delingen WHERE mens_id = ?").all(m.id) as Deling[]) ruimDeling(d);
  db.prepare("DELETE FROM verbonden_uit WHERE mens_id = ?").run(m.id);
}
function wisMens(m: Mens) {
  db.transaction(() => {
    stopAlles(m); db.prepare("DELETE FROM verbonden_mensen WHERE id = ?").run(m.id); deleteUserData(m.schaduw);
    db.prepare("UPDATE users SET status = 'removed', name = '', updated = ? WHERE id = ?").run(Date.now(), m.schaduw);
  })();
}
/** Iemand niet meer kennen. Hier is het meteen klaar; de andere cloud hoort het als hij bereikbaar is, en merkt het anders bij zijn volgende verzoek. */
export function vergeet(m: Mens) {
  wisMens(m); schrijf(m.user_id, { soort: "cloud-weg", detail: roepnaam(m.naam, m.host) });
  if (!m.gestopt) void vraagMens(m, "/ocm/notifications", { notificationType: "CONTACT_REMOVED", senderDomain: m.adres, resourceType: "contact", shareType: "user", notification: { met: m.extern } }).catch(() => {});
}
/** De andere kant stopte. Je ziet nog wie het was; weghalen doe je zelf. */
export function daarGestopt(m: Mens) {
  if (m.gestopt) return;
  db.transaction(() => { stopAlles(m); db.prepare("UPDATE verbonden_mensen SET gestopt = 1, fout = NULL WHERE id = ?").run(m.id); })(); m.gestopt = 1;
}
/** De andere cloud heeft een nieuw adres. Alleen aannemen als daar dezelfde sleutel staat. */
export async function verhuisd(m: Mens, naar: unknown) {
  const host = hostVan(naar); if (!host || host === m.host) return;
  if ((await ontdek(host)).x !== m.sleutel) throw new Daar("Op het nieuwe adres staat een andere sleutel");
  db.transaction(() => {
    db.prepare("UPDATE verbonden_mensen SET host = ? WHERE id = ?").run(host, m.id); db.prepare("UPDATE gasten SET email = ? WHERE user_id = ?").run(`${m.id}@${host}`, m.schaduw);
    db.prepare("UPDATE users SET name = ?, updated = ? WHERE id = ?").run(roepnaam(m.naam, host), Date.now(), m.schaduw);
  })();
}
