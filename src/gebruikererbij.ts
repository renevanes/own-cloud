/** Iemand een account geven: één voor één, met een lijst (usersRoutes.ts), of een heel bedrijf tegelijk (bedrijfover). */
import type { FastifyRequest } from "fastify";
import { publicBase } from "./adres.js";
import { hashPassword } from "./auth.js";
import { db, setSetting } from "./db.js";
import { zetGroepsleden } from "./groepen/delen.js";
import { ledenVan } from "./groepen/index.js";
import { zetRol, type Rol } from "./rollen/index.js";
import { INVITE_DAYS, OWNER_ID, adresFout, defaultCalendar, mailDomain, newInviteCode, sha256 } from "./users.js";

/** Controleert naam en adres, en geeft het deel vóór de @. */
export const keur = (naam: unknown, adres: unknown) => {
  const name = String(naam ?? "").trim().slice(0, 60);
  let localpart = String(adres ?? "").trim().toLowerCase();
  if (localpart.includes("@")) {
    const [l, d] = localpart.split("@");
    if (d !== mailDomain()) return { fout: `Het adres moet eindigen op @${mailDomain()}` };
    localpart = l;
  }
  if (!name) return { fout: "Vul een naam in" };
  const wrong = adresFout(localpart);
  return wrong ? { fout: wrong } : { name, localpart };
};
/** Zonder wachtwoord komt er een uitnodigingslink, die diegene zelf een wachtwoord laat kiezen. */
export const maak = (req: FastifyRequest, name: string, localpart: string, password: string, { rol = "lid", groepen = [], ruimte }: { rol?: Rol; groepen?: number[]; ruimte?: number | null } = {}) => {
  const code = password ? null : newInviteCode(), now = Date.now();
  const id = db.transaction(() => {
    const next = Math.max(OWNER_ID, (db.prepare("SELECT MAX(id) AS m FROM users").get() as { m: number | null }).m ?? 0) + 1;
    db.prepare(`INSERT INTO users (id, localpart, name, password_hash, status, invite_hash, invite_expires, session_gen, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`).run(next, localpart, name, password ? hashPassword(password) : null, password ? "active" : "invited",
      code ? sha256(code) : null, code ? now + INVITE_DAYS * 864e5 : null, now, now);
    defaultCalendar(next);
    if (rol !== "lid") zetRol(next, rol, null);
    if (ruimte) setSetting(`storage_limit:${next}`, String(ruimte));
    for (const g of groepen) zetGroepsleden(g, [...ledenVan(g), { id: next, beheer: false }]);
    return next;
  })();
  return { id, inviteUrl: code ? `${publicBase(req)}/?uitnodiging=${code}` : null };
};
