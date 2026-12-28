/**
 * Routes voor wederverkopers. De Dienst beheert ze onder /v1/admin/wederverkopers. Hun eigen medewerkers hebben de rol
 * "wederverkoper", met maar één recht ("eigen"): alleen /v1/admin/eigen/…, waar elke route bij zijn eigen klanten blijft.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Ctx } from "../context.js";
import { addStaff, can, mailInvite, removeStaff, resetSecondFactor, staffView } from "../staff.js";
import { type InviteRow, type TicketRow, createInvite, healthView, inviteView, normCode, staffReply, ticketView } from "../support.js";
import type { HealthRow } from "../gezondrij.js";
import { cloudsView, dagen } from "../werkplek/clouds.js";
import { type HttpError } from "../werkplek/index.js";
import { teLaat } from "../gereed.js";
import { afrekening, csv, regels, zetBetaald } from "./afrekening.js";
import { perBundel } from "./vergoeding.js";
import { type Wederverkoper, alle, bewaar, eigenOrder, helper, kaart, koppel, nodig, orderIds, vanCode, vanMedewerker, vanOrder, zetDoor } from "./kern.js";
import { STATUS_LABELS } from "../statusnamen.js";
import { UserError } from "../fout.js";
import { type StaffRow, audit, getStaff } from "../verslag.js";
import { type AdminHandler, inhoud } from "../werkplek/vraag.js";
import { type AnnouncementRow, announcementView, createAnnouncement, endAnnouncement } from "../mededeling.js";

type Met = { Params: Record<string, string>; Body: any; Querystring: Record<string, string> };

export function registerWederverkoop(app: FastifyInstance, ctx: Ctx, admin: AdminHandler, httpError: HttpError) {
  const db = ctx.db;
  const medewerkers = (w: Wederverkoper) => (db.prepare("SELECT s.* FROM wederverkoper_staff x JOIN staff s ON s.id = x.staff_id WHERE x.wederverkoper_id = ? ORDER BY s.created_at").all(w.id) as StaffRow[]).map((s) => staffView(ctx, s));
  const maandUit = (v: unknown) => { const m = String(v ?? ""); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw new UserError(400, "Kies een maand"); return m; };
  const bestand = (reply: FastifyReply, w: Wederverkoper, maand: string) => reply.type("text/csv; charset=utf-8").header("content-disposition", `attachment; filename="aandeel-${maand}.csv"`)
    .send(`\uFEFF${csv(regels(ctx, w).filter((r) => r.maand === maand))}`);

  // ───────── Voor de Dienst ─────────

  app.get("/v1/admin/wederverkopers", admin("wederverkoop", async () => ({ wederverkopers: alle(db).map((w) => kaart(db, w)), bundels: perBundel(ctx) })));
  app.post<Met>("/v1/admin/wederverkopers", admin<Met>("customers.act", async (s, req) => { const w = bewaar(db, inhoud(req)); audit(ctx, s, "wederverkoper-nieuw", w.id, { naam: w.naam }); return kaart(db, w); }));
  app.get<Met>("/v1/admin/wederverkopers/:id", admin<Met>("wederverkoop", async (s, req) => {
    const w = nodig(db, req.params.id), van = new Set(orderIds(db, w.id));
    const orders = db.prepare("SELECT id, domain, status FROM orders WHERE status NOT IN ('failed', 'awaiting_payment', 'cancelled') ORDER BY domain").all() as { id: string; domain: string; status: string }[];
    return { ...kaart(db, w), bundels: perBundel(ctx), medewerkers: medewerkers(w), ...(can(s.role, "money") ? { afrekening: afrekening(ctx, w) } : {}), clouds: orders.map((o) => ({ ...o, bij: van.has(o.id) ? w.naam : vanOrder(db, o.id)?.naam ?? null, eigen: van.has(o.id) })) };
  }));
  app.put<Met>("/v1/admin/wederverkopers/:id", admin<Met>("customers.act", async (s, req) => { const w = bewaar(db, inhoud(req), req.params.id); audit(ctx, s, "wederverkoper-wijzig", w.id, inhoud(req)); return kaart(db, w); }));
  app.put<Met>("/v1/admin/wederverkopers/:id/clouds", admin<Met>("customers.act", async (s, req) => {
    const w = nodig(db, req.params.id), b = inhoud(req), lijst = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
    db.transaction(() => {
      for (const id of lijst(b.erbij)) koppel(db, id, w.id);
      for (const id of lijst(b.eraf)) if (vanOrder(db, id)?.id === w.id) koppel(db, id, null);
    })();
    audit(ctx, s, "wederverkoper-clouds", w.id, { erbij: lijst(b.erbij), eraf: lijst(b.eraf) });
    return kaart(db, w);
  }));
  // Iemand toegang geven tot klantgegevens blijft bij de eigenaar, net als bij gewone medewerkers.
  app.post<Met>("/v1/admin/wederverkopers/:id/medewerkers", admin<Met>("staff", async (s, req) => {
    const w = nodig(db, req.params.id), n = addStaff(ctx, s, inhoud(req).email, "wederverkoper", inhoud(req).name, w.id);
    audit(ctx, s, "staff-add", n.email, { role: n.role, wederverkoper: w.naam });
    await mailInvite(ctx, n, s);
    return { medewerkers: medewerkers(w) };
  }));
  const vanHem = (w: Wederverkoper, id: string) => { const m = getStaff(ctx, id); if (!m || vanMedewerker(db, id)?.id !== w.id) throw new UserError(404, "Deze medewerker bestaat niet"); return m; };
  app.delete<Met>("/v1/admin/wederverkopers/:id/medewerkers/:mid", admin<Met>("staff", async (s, req) => {
    const w = nodig(db, req.params.id), m = vanHem(w, req.params.mid);
    removeStaff(ctx, m.id); audit(ctx, s, "staff-remove", m.email, { role: m.role, wederverkoper: w.naam });
    return { medewerkers: medewerkers(w) };
  }));
  app.post<Met>("/v1/admin/wederverkopers/:id/medewerkers/:mid/reset", admin<Met>("staff", async (s, req) => {
    const w = nodig(db, req.params.id), m = vanHem(w, req.params.mid);
    resetSecondFactor(ctx, m.id); audit(ctx, s, "staff-reset-second-factor", m.email);
    return { medewerkers: medewerkers(w) };
  }));
  app.post<Met>("/v1/admin/wederverkopers/:id/uitbetaald", admin<Met>("money", async (s, req) => {
    const w = nodig(db, req.params.id), maand = maandUit(inhoud(req).maand), bedrag = zetBetaald(ctx, w, maand, inhoud(req).kenmerk, s.id);
    audit(ctx, s, "wederverkoper-betaald", w.id, { maand, bedrag });
    return afrekening(ctx, w);
  }));
  app.get<Met>("/v1/admin/wederverkopers/:id/afrekening/:maand", admin<Met>("money", async (_s, req, reply) => bestand(reply, nodig(db, req.params.id), maandUit(req.params.maand))));

  // ───────── Voor de wederverkoper zelf ─────────

  /** Elke route hieronder krijgt zijn eigen wederverkoper mee en zoekt alleen daarbinnen. */
  const eigen = (fn: (s: StaffRow, w: Wederverkoper, req: FastifyRequest<Met>, reply: FastifyReply) => Promise<unknown>) => admin<Met>("eigen", async (s, req, reply) => {
    const w = vanMedewerker(db, s.id);
    if (!w?.actief) return httpError(reply, 403, "Je toegang staat uit. Neem contact op met de Dienst.");
    return fn(s, w, req, reply);
  });
  const vraag = (w: Wederverkoper, id: string) => {
    const t = db.prepare("SELECT * FROM tickets WHERE id = ?").get(id) as TicketRow | undefined;
    if (!t || helper(db, t)?.id !== w.id) throw new UserError(404, "Deze hulpvraag bestaat niet");
    return t;
  };
  const vragen = (w: Wederverkoper) => (db.prepare("SELECT * FROM tickets ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'answered' THEN 1 ELSE 2 END, updated_at DESC").all() as TicketRow[]).filter((t) => helper(db, t)?.id === w.id);
  const clouds = (w: Wederverkoper) => cloudsView(ctx, null, Date.now(), new Set(orderIds(db, w.id)));

  app.get("/v1/admin/eigen", eigen(async (_s, w) => {
    const v = clouds(w), a = afrekening(ctx, w);
    // De klantgroepen en notities zijn van de Dienst; die ziet een wederverkoper niet.
    return { ik: kaart(db, w), samen: v.samen, clouds: v.clouds.map(({ groep: _g, ...c }) => c), openVragen: vragen(w).filter((t) => t.status === "open").length, maand: a.maanden[0], open: a.open };
  }));
  app.get("/v1/admin/eigen/klant/:id", eigen(async (_s, w, req) => {
    const o = eigenOrder(db, w, req.params.id), cloud = clouds(w).clouds.find((c) => c.id === o.id);
    return {
      meekijken: !!w.hulp && ["ready", "payment_problem"].includes(o.status),
      id: o.id, domain: o.domain, statusLabel: STATUS_LABELS[o.status] ?? o.status, status: o.status, amount: o.amount, paidAt: o.paid_at, endsAt: o.ends_at,
      cloud: cloud ? { ...cloud, groep: undefined } : null, health: healthView(db.prepare("SELECT * FROM health WHERE order_id = ?").get(o.id) as HealthRow | undefined), dagen: dagen(ctx, o.id, 30),
      vragen: vragen(w).filter((t) => t.customer_id === o.customer_id).map((t) => ({ id: t.id, subject: t.subject, status: t.status })),
    };
  }));

  app.get("/v1/admin/eigen/uitnodigingen", eigen(async (_s, w) => ({
    bundels: ctx.cfg.bundles.map((b) => ({ id: b.id, title: b.title })),
    invites: (db.prepare("SELECT i.* FROM invites i JOIN wederverkoper_codes c ON c.code = i.code WHERE c.wederverkoper_id = ? ORDER BY i.created_at DESC").all(w.id) as InviteRow[]).map((i) => inviteView(ctx, i)),
  })));
  app.post("/v1/admin/eigen/uitnodigingen", eigen(async (s, w, req) => {
    const i = db.transaction(() => { const x = createInvite(ctx, s, req.body); db.prepare("INSERT INTO wederverkoper_codes (code, wederverkoper_id) VALUES (?, ?)").run(x.code, w.id); return x; })();
    audit(ctx, s, "invite-create", i.code, { label: i.label, wederverkoper: w.naam });
    return { invite: inviteView(ctx, i) };
  }));
  app.delete("/v1/admin/eigen/uitnodigingen/:code", eigen(async (s, w, req) => {
    const code = normCode(req.params.code);
    if (vanCode(db, code)?.id !== w.id || !db.prepare("UPDATE invites SET revoked_at = ? WHERE code = ? AND revoked_at IS NULL").run(Date.now(), code).changes) throw new UserError(404, "Deze code bestaat niet of is al ingetrokken");
    audit(ctx, s, "invite-revoke", code);
    return { ok: true };
  }));

  app.get("/v1/admin/eigen/vragen", eigen(async (_s, w) => ({ vragen: vragen(w).slice(0, 300).map((t) => ({ ...ticketView(ctx, t, true), messages: undefined, teLaat: teLaat(ctx, t) })) })));
  app.get("/v1/admin/eigen/vragen/:id", eigen(async (_s, w, req) => ticketView(ctx, vraag(w, req.params.id), true)));
  app.post("/v1/admin/eigen/vragen/:id/berichten", eigen(async (s, w, req) => {
    const t = await staffReply(ctx, s, vraag(w, req.params.id), req.body);
    audit(ctx, s, "ticket-reply", t.id, { close: inhoud(req).close === true });
    return ticketView(ctx, t, true);
  }));
  app.post("/v1/admin/eigen/vragen/:id/doorzetten", eigen(async (s, w, req) => {
    const t = vraag(w, req.params.id);
    zetDoor(db, t.id); audit(ctx, s, "ticket-doorgezet", t.id, { van: w.naam });
    return { ok: true };
  }));

  const berichten = (w: Wederverkoper) => (db.prepare("SELECT a.* FROM announcements a JOIN wederverkoper_berichten b ON b.announcement_id = a.id WHERE b.wederverkoper_id = ? ORDER BY a.created_at DESC").all(w.id) as AnnouncementRow[]).map((a) => ({ ...announcementView(a, true), orderIds: undefined }));
  app.get("/v1/admin/eigen/berichten", eigen(async (_s, w) => ({ berichten: berichten(w) })));
  app.post("/v1/admin/eigen/berichten", eigen(async (s, w, req) => {
    const { title, body, severity, startsAt, endsAt } = inhoud(req), ids = clouds(w).clouds.map((c) => c.id);
    if (!ids.length) throw new UserError(400, "Je hebt nog geen klanten met een lopende cloud");
    const tekst = String(body ?? "").trim();
    // Altijd alleen de eigen klanten, met de eigen naam eronder: de klant moet zien van wie het komt.
    const a = createAnnouncement(ctx, s, { title, body: tekst && `${tekst.slice(0, 4900)}\n\n${w.naam}`, severity, startsAt, endsAt, orderIds: ids });
    db.prepare("INSERT INTO wederverkoper_berichten (announcement_id, wederverkoper_id) VALUES (?, ?)").run(a.id, w.id);
    audit(ctx, s, "announcement-create", a.id, { title: a.title, wederverkoper: w.naam, clouds: ids.length });
    return { berichten: berichten(w) };
  }));
  app.post("/v1/admin/eigen/berichten/:id/einde", eigen(async (s, w, req) => {
    if (!db.prepare("SELECT 1 FROM wederverkoper_berichten WHERE announcement_id = ? AND wederverkoper_id = ?").get(req.params.id, w.id) || !endAnnouncement(ctx, req.params.id)) throw new UserError(404, "Dit bericht bestaat niet of is al beëindigd");
    audit(ctx, s, "announcement-end", req.params.id);
    return { berichten: berichten(w) };
  }));

  app.get("/v1/admin/eigen/afrekening", eigen(async (_s, w) => ({ ...afrekening(ctx, w), aandeel: kaart(db, w).aandeel, over: kaart(db, w).over, leverancier: ctx.cfg.company.name })));
  app.get("/v1/admin/eigen/afrekening/:maand", eigen(async (_s, w, req, reply) => bestand(reply, w, maandUit(req.params.maand))));
}
