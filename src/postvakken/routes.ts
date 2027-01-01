import type { FastifyInstance } from "fastify";
import { hierGesprekSql, mailHier } from "../omgevingen/gesprek.js";
import { omgevingen } from "../omgevingen/index.js";
import { db } from "../db.js";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { accountVast } from "../bewaartermijn/vast.js";
import { runtime } from "../cluster/runtime.js";
import { bronnen, wieVan } from "../mail/kopie.js";
import { gmailConfig } from "../gmail/sync.js";
import { OWNER_ID, adresFout, deleteUserData, getUser, listUsers, mailDomain, storageUsage, usersBlocked } from "../users.js";
import { groep } from "../groepen/index.js";
import { extraAdressen } from "../domeinen/index.js";
import { geldig, machtigingen } from "../machtigen/stand.js";
import { POSTVAKKEN_FEATURE, allePostvakken, isLid, postvak, postvakkenVan, type Postvak, type PostvakSoort } from "./toegang.js";
import { uitPostvak } from "./team.js";

const MAX_POSTVAKKEN = 50;
export const postvakkenBlocked = () => usersBlocked() ?? runtime.featuresBlocked()
  ?? (runtime.featureMissing(POSTVAKKEN_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
const fail = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });

/** Maakt een postvak. Het nummer komt uit dezelfde reeks als gebruikers en wordt nooit opnieuw gebruikt. */
export function maakPostvak(b: { name: string; localpart?: string; kind: PostvakSoort; address?: string; members: number[] }): number {
  const why = postvakkenBlocked();
  if (why) throw fail(why, 409);
  return db.transaction(() => {
    if (allePostvakken().length >= MAX_POSTVAKKEN) throw fail(`Je kunt hooguit ${MAX_POSTVAKKEN} extra postvakken hebben`);
    const id = Math.max(OWNER_ID, (db.prepare("SELECT MAX(id) FROM users").pluck().get() as number | null) ?? 0) + 1, now = Date.now();
    db.prepare("INSERT INTO users (id, localpart, name, status, session_gen, created, updated) VALUES (?,?,?,'active',0,?,?)").run(id, b.localpart ?? null, b.name, now, now);
    db.prepare("INSERT INTO postvakken (user_id, kind, address, created) VALUES (?,?,?,?)").run(id, b.kind, b.address ?? null, now);
    zetLeden(id, b.members);
    return id;
  })();
}

function zetLeden(id: number, members: number[]) {
  const allowed = new Set(listUsers().filter((u) => u.status !== "disabled").map((u) => u.id)), had = db.prepare("SELECT user_id FROM postvak_leden WHERE postvak_id = ?").pluck().all(id) as number[];
  const next = [...new Set(members)];
  if (!next.length) throw fail("Kies minstens één persoon voor dit postvak");
  // Wie er al in zat en nu uitgeschakeld is, mag blijven staan.
  if (next.some((m) => !allowed.has(m) && !had.includes(m))) throw fail("Kies mensen met een account in deze cloud");
  for (const m of had) if (!next.includes(m)) { db.prepare("DELETE FROM postvak_leden WHERE postvak_id = ? AND user_id = ?").run(id, m); uitPostvak(m, id); }
  for (const m of next) if (!had.includes(m)) db.prepare("INSERT INTO postvak_leden (postvak_id, user_id, notify, created) VALUES (?,?,1,?)").run(id, m, Date.now());
}

/** Mail van elders die nu tussen de eigen mail van de eigenaar staat, en die een eigen postvak kan krijgen. */
const doorElkaar = () => {
  const g = gmailConfig();
  return [...(g.mode === "naast" && !g.postvak ? [{ id: "gmail", address: g.address }] : []), ...bronnen().filter((b) => b.on && !b.postvak && wieVan(b) === OWNER_ID).map((b) => ({ id: b.id, address: b.address }))];
};

/** Kopieert er nog iets naar dit postvak? */
const bronVan = (id: number) => bronnen().find((b) => b.postvak === id)?.address ?? (gmailConfig().postvak === id && gmailConfig().mode !== "uit" ? gmailConfig().address : undefined);

export function postvakRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  // Met de index erbij genoemd: anders kan de database er een kiezen waarin ook alles staat wat al gelezen is.
  const unread = (id: number, hier = "1") => db.prepare(`SELECT COUNT(*) FROM messages INDEXED BY messages_ongelezen WHERE user_id = ? AND folder = 'inbox' AND is_read = 0 AND ${hier}`).pluck().get(id) as number;
  /** Staan er gesprekken uit dit postvak in een andere omgeving (src/omgevingen/gesprek.ts), dan ook per omgeving hoeveel er ongelezen is. */
  const perOmgeving = (me: number, id: number) => {
    const alle = omgevingen(me), hier = alle.map((o) => mailHier(me, o, id)); if (!hier.some((h) => h?.los)) return {};
    return { per: Object.fromEntries(alle.map((o, i) => { const h = hier[i]; return [o.id, h ? unread(id, hierGesprekSql(h)) : 0]; })) };
  };
  function overview(me: number) {
    const mine = new Set(postvakkenVan(me).map((p) => p.id)), owner = me === OWNER_ID, self = getUser(me)!, usage = owner ? storageUsage() : null;
    const show = (p: Postvak) => ({
      id: p.id, name: p.name, kind: p.kind, address: p.kind === "kopie" ? p.address : `${p.localpart}@${mailDomain()}`, member: mine.has(p.id), adressen: extraAdressen(p.id), groep: !!groep(p.id),
      members: (db.prepare("SELECT user_id FROM postvak_leden WHERE postvak_id = ? ORDER BY user_id").pluck().all(p.id) as number[]).map((id) => ({ id, name: getUser(id)?.name ?? "Onbekend" })),
      // Hoeveel er ongelezen is, gaat alleen de mensen in het postvak aan.
      ...(mine.has(p.id) ? { unread: unread(p.id), ...perOmgeving(me, p.id), notify: !!db.prepare("SELECT notify FROM postvak_leden WHERE postvak_id = ? AND user_id = ?").pluck().get(p.id, me) } : {}),
      ...(usage ? { storage: usage.get(p.id)?.mail ?? 0, source: bronVan(p.id) ?? null } : {}),
    });
    return {
      own: { id: me, name: self.name, address: self.address, adressen: extraAdressen(me), unread: unread(me), ...perOmgeving(me, me) }, domain: mailDomain(), manage: owner, reason: owner ? postvakkenBlocked() : null,
      // Van wie je de mail doet (src/machtigen): lezen en sturen, of alleen sturen.
      namens: machtigingen({ wie: me }).filter((m) => m.mail !== "nee" && geldig(m)).map((m) => ({ id: m.gever, name: getUser(m.gever)!.name, address: getUser(m.gever)!.address, zichtbaar: m.zichtbaar, ...(m.mail === "lezen" ? { lezen: true, unread: unread(m.gever) } : {}) })),
      boxes: (owner ? allePostvakken() : postvakkenVan(me)).map(show),
      ...(owner ? { people: listUsers().map((u) => ({ id: u.id, name: u.name, address: u.address })), samen: doorElkaar() } : {}),
    };
  }
  const need = (id: string) => { const p = /^\d{1,15}$/.test(id) ? postvak(Number(id)) : undefined; if (!p) throw fail("Dit postvak bestaat niet meer", 404); return p; };
  /** Wie in het postvak van een groep mag en hoe het heet, regel je bij de groep. */
  const los = (id: string) => { const p = need(id); if (groep(p.id)) throw fail("Dit postvak hoort bij een groep. Je regelt het bij Groepen.", 409); return p; };
  const naam = (s: string) => { const n = s.replace(/[\r\n]/g, " ").trim(); if (!n) throw fail("Geef het postvak een naam"); return n; };

  app.get("/api/postvakken", async (req) => overview(uid(req)));

  app.post<{ Body: { name: string; localpart: string; members: number[] } }>("/api/postvakken", {
    preHandler: requireOwner, schema: { body: object({ name: string(60), localpart: string(320), members: list(integer(1), 200) }, ["name", "localpart", "members"]) },
  }, async (req) => {
    const [localpart, domain] = req.body.localpart.trim().toLowerCase().split("@");
    if (domain !== undefined && domain !== mailDomain()) throw fail(`Het adres moet eindigen op @${mailDomain()}`);
    const wrong = adresFout(localpart);
    if (wrong) throw fail(wrong);
    const id = maakPostvak({ name: naam(req.body.name), localpart, kind: "adres", members: req.body.members });
    return { id, ...overview(uid(req)) };
  });

  app.patch<{ Params: { id: string }; Body: { name?: string; members?: number[] } }>("/api/postvakken/:id", {
    preHandler: requireOwner, schema: { body: object({ name: string(60), members: list(integer(1), 200) }) },
  }, async (req) => {
    const p = los(req.params.id), { name, members } = req.body;
    db.transaction(() => {
      if (name !== undefined) db.prepare("UPDATE users SET name = ?, updated = ? WHERE id = ?").run(naam(name), Date.now(), p.id);
      if (members) zetLeden(p.id, members);
    })();
    return overview(uid(req));
  });

  /** Of jij meldingen krijgt van nieuwe mail in dit postvak. */
  app.put<{ Params: { id: string }; Body: { on: boolean } }>("/api/postvakken/:id/melding", { schema: { body: object({ on: { type: "boolean" } }, ["on"]) } }, async (req) => {
    const p = need(req.params.id), me = uid(req);
    if (!isLid(p.id, me)) throw fail("Dit postvak bestaat niet meer", 404);
    db.prepare("UPDATE postvak_leden SET notify = ? WHERE postvak_id = ? AND user_id = ?").run(req.body.on ? 1 : 0, p.id, me);
    return overview(me);
  });

  /** Verwijderen met alle mail erin. Ter bevestiging moet het adres meekomen. */
  app.delete<{ Params: { id: string }; Body: { confirm: string } }>("/api/postvakken/:id", {
    preHandler: requireOwner, schema: { body: object({ confirm: string(320) }, ["confirm"]) },
  }, async (req) => {
    const p = los(req.params.id), address = (p.kind === "kopie" ? p.address ?? "" : `${p.localpart}@${mailDomain()}`).toLowerCase();
    if (req.body.confirm.trim().toLowerCase() !== address) throw fail(`Typ ter bevestiging het adres ${address}`);
    const source = bronVan(p.id);
    if (source) throw fail(`Er wordt nog mail uit ${source} naar dit postvak gekopieerd. Haal dat eerst weg bij Andere mail kopiëren of Gmail.`, 409);
    if (accountVast(p.id)) throw fail("In dit postvak ligt nog mail vast door een bewaartermijn. Haal die eerst weg bij Bewaartermijnen; dat kan wie in het postvak mag.", 409);
    deleteUserData(p.id);
    db.prepare("UPDATE users SET status = 'removed', localpart = NULL, name = '', session_gen = session_gen + 1, updated = ? WHERE id = ?").run(Date.now(), p.id);
    return overview(uid(req));
  });
}
