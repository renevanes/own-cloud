/**
 * Sleutels waarmee een ander programma bij je cloud kan (Authorization: Bearer ec_…). Elk programma krijgt een eigen sleutel met alleen de
 * rechten die het nodig heeft, zodat je er een kunt intrekken zonder de rest te raken. Een sleutel geldt alleen voor /api/v1 (api.ts): de
 * gewone schermen, instellingen, wachtwoorden, de kluis en het beheer van de cloud kunnen er nooit mee.
 */
import crypto from "node:crypto";
import { db } from "../db.js";
import { runtime } from "../cluster/runtime.js";
import { isNotLeader } from "../cluster/fence.js";
import { getUser } from "../users.js";
import { magKoppelen } from "../rechten/doen.js";
import { registreerVertrek } from "../vertrek/index.js";

export const PLATFORM_FEATURE = "platform-v1";
export const VOOR = "ec_";
registreerVertrek({ id: "sleutels", naam: "Sleutels", tabellen: ["koppelsleutels"], eigen: true });
/** Wat een programma mag. Wijzigen houdt ook bekijken in. Versturen van mail naar buiten staat er met opzet niet bij. */
export const RECHTEN = {
  "calendar:read": "Je agenda bekijken", "calendar:write": "Afspraken maken, wijzigen en verwijderen",
  "tasks:read": "Je taken bekijken", "tasks:write": "Taken maken, afvinken en verwijderen",
  "notes:read": "Je notities lezen", "notes:write": "Notities maken, wijzigen en verwijderen",
  "contacts:read": "Je contacten bekijken", "contacts:write": "Contacten maken, wijzigen en verwijderen",
  "files:read": "Je bestanden bekijken en ophalen", "files:write": "Bestanden toevoegen, verplaatsen en verwijderen",
  "photos:read": "Je foto's bekijken en ophalen",
  "work:read": "Je klanten, uren en facturen bekijken", "work:write": "Klanten en uren bijhouden en een conceptfactuur klaarzetten",
  "team:read": "Zien wie er niet is en welke mededelingen er zijn",
  "tickets:read": "Tickets bekijken die jij ook ziet", "tickets:write": "Iets melden, antwoorden en tickets bijwerken",
  "mail:read": "Je mail lezen", "mail:draft": "Een concept klaarzetten; jij verstuurt het zelf",
  "notify:send": "Je een melding sturen",
  "webhooks:write": "Een seintje krijgen als er iets verandert waar het bij mag",
} as const;
export type Recht = keyof typeof RECHTEN;
export const ALLE = Object.keys(RECHTEN) as Recht[];
export const magDit = (rechten: readonly string[], recht: Recht) => rechten.includes(recht) || (recht.endsWith(":read") && rechten.includes(recht.replace(/read$/, "write")));

export const blocked = () => runtime.featuresBlocked()
  ?? (runtime.featureMissing(PLATFORM_FEATURE) ? "Je servers worden nog bijgewerkt. Sleutels maken kan zodra alle dataservers de nieuwste versie draaien." : null);

export interface Rij { id: string; user_id: number; naam: string; hash: string; rechten: string; generation: number; gemaakt: number; verloopt: number | null; laatst: number | null }
export interface Sleutel { id: string; userId: number; naam: string; rechten: Recht[] }

const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const werkt = (r: Rij, nu: number) => { const u = getUser(r.user_id); return u?.status === "active" && u.sessionGen === r.generation && (r.verloopt === null || r.verloopt > nu); };
/** Een recht uit een nieuwere versie van de cloud kennen we niet, en geldt dus niet. */
const rechtenVan = (r: Rij) => (JSON.parse(r.rechten) as string[]).filter((x): x is Recht => Object.hasOwn(RECHTEN, x));

export function maakSleutel(userId: number, naam: string, rechten: Recht[], verloopt: number | null, nu = Date.now()) {
  const token = VOOR + crypto.randomBytes(32).toString("base64url"), id = crypto.randomUUID();
  db.prepare("INSERT INTO koppelsleutels (id, user_id, naam, hash, rechten, generation, gemaakt, verloopt) VALUES (?,?,?,?,?,?,?,?)")
    .run(id, userId, naam, hash(token), JSON.stringify(rechten), getUser(userId)!.sessionGen, nu, verloopt);
  return { id, token };
}

/** Bij wie hoort deze sleutel? null = bestaat niet, is ingetrokken of verlopen. */
export function vindSleutel(token: string | undefined, nu = Date.now()): Sleutel | null {
  if (!token || !/^ec_[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const r = db.prepare("SELECT * FROM koppelsleutels WHERE hash = ?").get(hash(token)) as Rij | undefined;
  if (!r || !werkt(r, nu) || !magKoppelen(r.user_id)) return null;
  // Voor "laatst gebruikt" is om de vijf minuten genoeg.
  if ((r.laatst ?? 0) < nu - 5 * 60_000) try { db.prepare("UPDATE koppelsleutels SET laatst = ? WHERE id = ?").run(nu, r.id); } catch (e) { if (!isNotLeader(e)) throw e; }
  return { id: r.id, userId: r.user_id, naam: r.naam, rechten: rechtenVan(r) };
}

export const sleutelsVan = (userId: number, nu = Date.now()) => (db.prepare("SELECT * FROM koppelsleutels WHERE user_id = ? ORDER BY gemaakt DESC, id").all(userId) as Rij[])
  .map((r) => ({ id: r.id, naam: r.naam, rechten: rechtenVan(r), gemaakt: r.gemaakt, verloopt: r.verloopt, laatst: r.laatst, werkt: werkt(r, nu) }));
export const trekIn = (userId: number, id: string) => db.prepare("DELETE FROM koppelsleutels WHERE id = ? AND user_id = ?").run(id, userId).changes > 0;
