/**
 * Computers waarop het programma Eigen Cloud draait (map computer/ in deze repository). Dat houdt mappen gelijk, ook als er even geen
 * verbinding is. Hier staat wie er gekoppeld is; koppelen zelf staat in koppelen.ts en wat het programma vraagt in routes.ts.
 *
 * Een computer logt in met een eigen sleutel: een app-wachtwoord met alleen het recht "bestanden". Intrekken, alles uitloggen of een
 * nieuw wachtwoord maakt hem meteen los. Wat op de computer staat blijft daar gewoon staan.
 */
import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { db } from "../db.js";
import { visitorKey } from "../net.js";
import { strafpunt } from "../security/blokkade.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { getUser } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";

export const COMPUTERS_FEATURE = "computers-v1";
FEATURES.push(COMPUTERS_FEATURE);
registreerVertrek({ id: "computers", naam: "Gekoppelde computers", tabellen: ["computers"], eigen: true });

const DAG = 864e5, UUR = 3600e3;
/** Een computer die je gebruikt blijft gekoppeld; na een jaar zonder gebruik vervalt hij. */
export const GELDIG = 365 * DAG;
export const MAX_COMPUTERS = 20;
export const SYSTEMEN = ["windows", "mac", "linux"] as const;
export const FASEN = ["gelijk", "bezig", "vraag", "pauze", "probleem"] as const;
export interface Stand { fase: (typeof FASEN)[number]; bestanden: number; bezig: number; mislukt: number; mappen: string[] }
export interface Computer { id: string; user_id: number; sleutel: string; naam: string; systeem: string; versie: string; stand: string; gezien: number; created: number }

export const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export const computersDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(COMPUTERS_FEATURE) ? "Je servers worden nog bijgewerkt. Een computer koppelen kan zodra alle dataservers de nieuwste versie draaien." : null);

/** Van wie de sleutel nog werkt: hetzelfde als bij elk ander app-wachtwoord (security/appCredentials.ts). */
const GEKOPPELD = "FROM computers c JOIN app_credentials a ON a.id = c.sleutel AND a.user_id = c.user_id WHERE a.expires > ? AND a.generation = ?";
export const computersVan = (user: number, nu = Date.now()) => (runtime.featureMissing(COMPUTERS_FEATURE) ? [] : db.prepare(`SELECT c.* ${GEKOPPELD} AND c.user_id = ? ORDER BY c.created, c.id`).all(nu, getUser(user)?.sessionGen ?? -1, user) as Computer[]);

/** Welke computer vraagt dit? null = niet (meer) gekoppeld. */
export function wieVraagt(req: FastifyRequest): Computer | null {
  const kop = String(req.headers.authorization ?? ""), m = /^Bearer pc-([\da-f-]{36})\.([\w-]{43})$/.exec(kop), nu = Date.now();
  const c = m && !runtime.featureMissing(COMPUTERS_FEATURE) ? db.prepare("SELECT c.*, a.hash, a.expires, a.generation FROM computers c JOIN app_credentials a ON a.id = c.sleutel AND a.user_id = c.user_id WHERE c.id = ?").get(m[1]) as (Computer & { hash: string; expires: number; generation: number }) | undefined : undefined;
  const user = c && getUser(c.user_id);
  if (c && user?.status === "active" && c.expires > nu && c.generation === user.sessionGen && crypto.timingSafeEqual(Buffer.from(c.hash), Buffer.from(hash(m![2])))) {
    if (c.expires < nu + GELDIG - 30 * DAG && !computersDicht()) db.prepare("UPDATE app_credentials SET expires = ? WHERE id = ?").run(nu + GELDIG, c.sleutel);
    return c;
  }
  strafpunt(req.ip, 1, kop.slice(0, 200)); checkRateLimit(`computer:${visitorKey(req.ip)}`, 60); // alleen mislukte pogingen
  return null;
}

/** Wat elke computer het laatst zei. In het geheugen, want het verandert elke paar seconden; in de database komt alleen het grote geheel. */
export const levend = new Map<string, { op: number; stand: Stand; versie: string }>();
export function hoorVan(c: Computer, stand: Stand, versie: string, nu = Date.now()) {
  levend.set(c.id, { op: nu, stand, versie });
  const oud = JSON.parse(c.stand) as Partial<Stand>, anders = oud.fase !== stand.fase || c.versie !== versie || oud.mislukt !== stand.mislukt || oud.mappen?.join("\n") !== stand.mappen.join("\n");
  if (!computersDicht() && (nu - c.gezien > UUR || (anders && nu - c.gezien > 60_000))) db.prepare("UPDATE computers SET stand = ?, versie = ?, gezien = ? WHERE id = ?").run(JSON.stringify(stand), versie, nu, c.id);
}

export function koppelLos(c: Computer) {
  db.transaction(() => { db.prepare("DELETE FROM computers WHERE id = ?").run(c.id); db.prepare("DELETE FROM app_credentials WHERE id = ? AND user_id = ?").run(c.sleutel, c.user_id); })();
  levend.delete(c.id);
}
