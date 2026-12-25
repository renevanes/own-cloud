/**
 * Gebruikers beheren (alleen de eigenaar) en je eigen account (iedereen).
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { object, string } from "./apiContract.js";
import { db, getSetting, setSetting } from "./db.js";
import { hashPassword, checkPasswordRules, requireAuth, requireOwner, setUserPassword, uid } from "./auth.js";
import {
  INVITE_DAYS, OWNER_ID, adresFout, countUsers, defaultCalendar, deleteUserData, getUser, limitMessage, listUsers, mailDomain, maxUsers,
  newInviteCode, sha256, storageLimit, storageUsage, userRow, usersBlocked,
} from "./users.js";
import { publicBase } from "./settingsRoutes.js";
import { postvak } from "./postvakken/toegang.js";
import { ROLLEN, rolVan, rollenDicht, zetRol, type Rol } from "./rollen/index.js";
import { alleGroepen, gast, groep, ledenVan } from "./groepen/index.js";
import { zetGroepsleden } from "./groepen/delen.js";
import { adresMis, zetAdres } from "./inloggen/bedrijf.js";
import { schrijf } from "./rollen/logboek.js";
import { VERSION } from "./version.js";

interface VeelRegel { name: string; localpart: string; bedrijf?: string; groepen?: string; rol?: string; ruimte?: string }
const ROLNAAM: Record<string, Rol> = { "": "lid", lid: "lid", member: "lid", betaler: "betaler", payer: "betaler", controleur: "controleur", auditor: "controleur" };
/** De laatste kolommen van een regel, zoals iemand ze typt: groepen bij hun naam (met een komma ertussen), de rol, en de ruimte in GB. */
function leesExtra(m: VeelRegel, alle: { id: number; naam: string }[]): { rol: Rol; groepen: number[]; ruimte: number | null; fout?: string } {
  const uit = { rol: "lid" as Rol, groepen: [] as number[], ruimte: null as number | null }, gelijk = (a: string, b: string) => a.localeCompare(b, "nl", { sensitivity: "base" }) === 0;
  const vak = m.groepen?.trim() ?? "", namen = alle.some((g) => gelijk(g.naam, vak)) ? [vak] : vak.split(/[,|+]/).map((n) => n.trim()).filter(Boolean);
  for (const n of namen) {
    const zo = alle.filter((g) => gelijk(g.naam, n));
    if (zo.length !== 1) return { ...uit, fout: zo.length ? `Er zijn meer groepen met de naam ${n}` : `Er is geen groep met de naam ${n}` };
    if (!uit.groepen.includes(zo[0].id)) uit.groepen.push(zo[0].id);
  }
  const rol = m.rol?.trim().toLowerCase() ?? "";
  if (!Object.hasOwn(ROLNAAM, rol)) return { ...uit, fout: "Kies als rol lid, betaler of controleur" };
  const gb = m.ruimte?.trim().replace(/gb$/i, "").trim().replace(",", ".") ?? "";
  if (gb && !(/^\d+(\.\d+)?$/.test(gb) && Number(gb) >= 1 && Number(gb) <= 100_000)) return { ...uit, fout: "Vul de ruimte in als een aantal GB, zoals 50" };
  return { ...uit, rol: ROLNAAM[rol], ruimte: gb ? Math.round(Number(gb) * 1e9) : null };
}

export function usersRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  const view = () => {
    const usage = storageUsage();
    const rows = new Map((db.prepare("SELECT id, invite_expires, created FROM users").all() as { id: number; invite_expires: number | null; created: number }[]).map((r) => [r.id, r]));
    const max = maxUsers();
    const count = countUsers();
    const blocked = usersBlocked();
    return {
      domain: mailDomain(),
      max,
      count,
      canAdd: !blocked && (!max || count < max),
      reason: blocked ?? (max && count >= max ? limitMessage(max) : null),
      users: listUsers().map((u) => ({
        id: u.id, name: u.name, address: u.address, owner: u.owner, status: u.status,
        inviteExpires: u.status === "invited" ? rows.get(u.id)?.invite_expires ?? null : null,
        created: rows.get(u.id)?.created ?? null, ...rolVan(u.id),
        storage: usage.get(u.id) ?? { mail: 0, photos: 0, files: 0, total: 0 },
        limit: storageLimit(u.id), ownLimit: getSetting(`storage_limit:${u.id}`) !== undefined,
      })),
      defaultLimit: Number(getSetting("storage_limit_bytes") ?? 0),
    };
  };

  // ───────── Beheer (eigenaar) ─────────

  app.get("/api/users", { preHandler: requireOwner }, async () => view());

  /** Controleert naam en adres, en geeft het deel vóór de @. */
  const keur = (naam: unknown, adres: unknown) => {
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
  const maak = (req: FastifyRequest, name: string, localpart: string, password: string, { rol = "lid", groepen = [], ruimte }: { rol?: Rol; groepen?: number[]; ruimte?: number | null } = {}) => {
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

  app.post<{ Body: { name?: string; localpart?: string; password?: string; invite?: boolean; rol?: Rol; groepen?: number[]; ruimte?: number | null } }>("/api/users", { preHandler: requireOwner }, async (req, reply) => {
    const bad = (error: string, code = 400) => reply.code(code).send({ error });
    const k = keur(req.body?.name, req.body?.localpart);
    if (k.fout !== undefined) return bad(k.fout);
    const blocked = usersBlocked();
    if (blocked) return bad(blocked, 409);
    const max = maxUsers();
    if (max && countUsers() >= max) return bad(limitMessage(max), 409);
    const password = req.body?.password ? String(req.body.password) : "";
    if (!password && !req.body?.invite) return bad("Kies een eerste wachtwoord of maak een uitnodigingslink");
    if (password) { try { checkPasswordRules(password); } catch (e) { return bad((e as Error).message); } }
    const { rol = "lid", ruimte } = req.body, groepen = [...new Set(req.body.groepen ?? [])], dicht = rol === "lid" ? null : rollenDicht();
    if (!ROLLEN.includes(rol)) return bad("Deze rol bestaat niet");
    if (dicht) return bad(dicht, 409);
    if (groepen.some((g) => !groep(g))) return bad("Deze groep bestaat niet meer");
    const { id, inviteUrl } = maak(req, k.name, k.localpart, password, { rol, groepen, ruimte }), u = getUser(id)!;
    return { user: { id: u.id, name: u.name, address: u.address, status: u.status }, inviteUrl };
  });

  /**
   * Veel mensen tegelijk, met voor elk een uitnodigingslink. Met `proef` alleen nakijken. Klopt er één regel niet, dan komt er niemand bij:
   * zo hoeft de eigenaar niet uit te zoeken wie er al in staat. Er gaat geen mail uit; de eigenaar deelt de links zelf.
   */
  app.post<{ Body: { mensen: VeelRegel[]; proef?: boolean } }>("/api/users/veel", {
    preHandler: requireOwner, schema: { body: object({ mensen: { type: "array", minItems: 1, maxItems: 200, items: object({ name: string(200), localpart: string(254), bedrijf: string(254), groepen: string(500), rol: string(40), ruimte: string(20) }, ["name", "localpart"]) }, proef: { type: "boolean" } }, ["mensen"]) },
  }, async (req, reply) => {
    const gezien = new Set<string>(), bedrijven = new Set<string>(), alle = alleGroepen(), geenRol = rollenDicht();
    const rijen = req.body.mensen.map((m) => {
      const k = keur(m.name, m.localpart), bedrijf = m.bedrijf?.trim().toLowerCase() ?? "", extra = leesExtra(m, alle);
      const fout = k.fout ?? (gezien.has(k.localpart) ? "Dit adres staat twee keer in de lijst" : bedrijf && bedrijven.has(bedrijf) ? "Dit bedrijfsadres staat twee keer in de lijst" : adresMis(bedrijf)) ?? extra.fout ?? (extra.rol !== "lid" ? geenRol : null);
      if (k.localpart) gezien.add(k.localpart); if (bedrijf) bedrijven.add(bedrijf);
      return { regel: { name: k.name ?? m.name, localpart: k.localpart ?? m.localpart, bedrijf, groepen: m.groepen?.trim() ?? "", rol: m.rol?.trim() ?? "", ruimte: m.ruimte?.trim() ?? "", fout: fout ?? null }, extra };
    });
    const max = maxUsers(), mis = usersBlocked() ?? (max && countUsers() + rijen.length > max ? limitMessage(max) : null), regels = rijen.map((r) => r.regel);
    if (req.body.proef || mis || regels.some((r) => r.fout)) return req.body.proef ? { rijen: regels, fout: mis } : reply.code(mis ? 409 : 400).send({ error: mis ?? "Nog niet elke regel klopt. Er is niemand toegevoegd.", rijen: regels });
    const klaar = db.transaction(() => rijen.map(({ regel: r, extra }) => {
      const { id, inviteUrl } = maak(req, r.name, r.localpart, "", extra); if (r.bedrijf) zetAdres(id, r.bedrijf);
      schrijf(uid(req), { soort: "persoon-bij", over: id });
      if (extra.rol !== "lid") schrijf(uid(req), { soort: "rol", over: id, detail: extra.rol });
      return { id, name: r.name, address: getUser(id)!.address, inviteUrl };
    }))();
    return { mensen: klaar };
  });

  const target = (id: string) => {
    const n = Number(id);
    if (n === OWNER_ID) return { error: "Dit is je eigen account. Dat regel je bij Account." };
    const r = Number.isInteger(n) ? userRow(n) : undefined;
    if (!r || r.status === "removed" || postvak(n) || gast(n)) return { error: "Deze gebruiker bestaat niet" };
    return { row: r };
  };

  /** Nieuw wachtwoord instellen, of een nieuwe uitnodigingslink waarmee de gebruiker zelf een wachtwoord kiest. */
  app.post<{ Params: { id: string }; Body: { password?: string } }>("/api/users/:id/reset", { preHandler: requireOwner }, async (req, reply) => {
    const t = target(req.params.id);
    if (!t.row) return reply.code(400).send({ error: t.error });
    if (req.body?.password) {
      try { setUserPassword(t.row.id, String(req.body.password)); } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
      return { ok: true, inviteUrl: null };
    }
    const code = newInviteCode();
    db.prepare(`UPDATE users SET password_hash = NULL, status = CASE WHEN status = 'disabled' THEN 'disabled' ELSE 'invited' END,
      invite_hash = ?, invite_expires = ?, session_gen = session_gen + 1, updated = ? WHERE id = ?`).run(sha256(code), Date.now() + INVITE_DAYS * 864e5, Date.now(), t.row.id);
    return { ok: true, inviteUrl: `${publicBase(req)}/?uitnodiging=${code}` };
  });

  app.patch<{ Params: { id: string }; Body: { name?: string; disabled?: boolean } }>("/api/users/:id", { preHandler: requireOwner }, async (req, reply) => {
    const t = target(req.params.id);
    if (!t.row) return reply.code(400).send({ error: t.error });
    const b = req.body ?? {};
    if (b.name !== undefined) {
      const name = String(b.name).trim().slice(0, 60);
      if (!name) return reply.code(400).send({ error: "Vul een naam in" });
      db.prepare("UPDATE users SET name = ?, updated = ? WHERE id = ?").run(name, Date.now(), t.row.id);
    }
    if (b.disabled === true && t.row.status !== "disabled") {
      db.prepare("UPDATE users SET status = 'disabled', session_gen = session_gen + 1, updated = ? WHERE id = ?").run(Date.now(), t.row.id);
    } else if (b.disabled === false && t.row.status === "disabled") {
      db.prepare("UPDATE users SET status = CASE WHEN password_hash IS NULL THEN 'invited' ELSE 'active' END, updated = ? WHERE id = ?").run(Date.now(), t.row.id);
    }
    return { ok: true, user: view().users.find((u) => u.id === t.row!.id) };
  });

  /** Verwijderen: alle mail, agenda's en foto's van deze gebruiker. Ter bevestiging moet het adres meekomen. */
  app.delete<{ Params: { id: string }; Body: { confirm?: string } }>("/api/users/:id", { preHandler: requireOwner }, async (req, reply) => {
    const t = target(req.params.id);
    if (!t.row) return reply.code(400).send({ error: t.error });
    const u = getUser(t.row.id)!;
    const confirm = String(req.body?.confirm ?? "").trim().toLowerCase();
    if (confirm !== u.address && confirm !== u.localpart) return reply.code(400).send({ error: `Typ ter bevestiging het adres ${u.address}` });
    const deleted = deleteUserData(u.id);
    db.prepare(`UPDATE users SET status = 'removed', localpart = NULL, name = '', password_hash = NULL, invite_hash = NULL, invite_expires = NULL,
      session_gen = session_gen + 1, updated = ? WHERE id = ?`).run(Date.now(), u.id);
    return { ok: true, deleted };
  });

  // ───────── Eigen account (iedereen) ─────────

  app.get("/api/account", async (req) => {
    const u = getUser(uid(req))!;
    return { id: u.id, name: u.name, address: u.address, owner: u.owner, storage: storageUsage().get(u.id) ?? { mail: 0, photos: 0, files: 0, total: 0 }, limit: storageLimit(u.id) };
  });

  app.put<{ Body: { name?: string } }>("/api/account", async (req, reply) => {
    const name = String(req.body?.name ?? "").trim().slice(0, 60);
    if (!name) return reply.code(400).send({ error: "Vul een naam in" });
    const id = uid(req);
    if (id === OWNER_ID) setSetting("owner_name", name);
    else db.prepare("UPDATE users SET name = ?, updated = ? WHERE id = ?").run(name, Date.now(), id);
    return { ok: true };
  });

  /** Voor de aanbieder (later: gezondheidsrapport). Alleen cijfers, geen inhoud. */
  app.get("/api/admin/summary", { preHandler: requireOwner }, async () => {
    let storageUsedBytes = 0;
    for (const u of storageUsage().values()) storageUsedBytes += u.total;
    return { users: countUsers(), storageUsedBytes, version: VERSION() };
  });
}
