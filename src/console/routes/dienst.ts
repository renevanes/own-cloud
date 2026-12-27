/** De Eigen Cloud Dienst: een aanbieder kiezen, inloggen, bestellen, betalen, hulpvragen en het pakket overnemen. */
import { pasServersAan, werkPakketBij } from "../bundel.js";
import * as extras from "../extras.js";
import { hulpBestellen, hulpStand } from "../hulp.js";
import { koppelaar } from "../koppelen.js";
import type { Antwoord, Kluis, Routes } from "./basis.js";

const brandCache = new Map<string, { at: number; v: Awaited<ReturnType<typeof extras.dienstBrand>> }>();
/** Naam, kleur en logo van een aanbieder; tien minuten onthouden. */
export async function brandCached(base: string) {
  const hit = brandCache.get(base);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.v;
  const v = await extras.dienstBrand(base);
  brandCache.set(base, { at: Date.now(), v });
  return v;
}

/** De melding voor het scherm; `inloggen` als de aanbieder je niet meer kent en je opnieuw moet inloggen. */
const mis = (reply: Antwoord, e: unknown) => reply.code(400).send({ error: (e as Error).message, ...((e as { inloggen?: boolean }).inloggen ? { inloggen: true } : {}) });

export function dienstRoutes(s: Routes, k: Kluis) {
  const { addStore } = koppelaar(k);

  // ── Eigen Cloud Dienst ──
  s.post<{ Body: { email: string } }>("/api/dienst/login", async (req, reply) => {
    try { const r = await extras.dienstLogin(k.cfg(), req.body.email); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { code: string } }>("/api/dienst/verify", async (req, reply) => {
    try { const r = await extras.dienstVerify(k.cfg(), req.body.code); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: extras.OrderInput }>("/api/dienst/order", async (req, reply) => {
    try { const r = await extras.dienstOrder(k.cfg(), req.body); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.get("/api/dienst/status", async (_req, reply) => {
    try { return await extras.dienstStatus(k.cfg()); } catch (e) { return mis(reply, e); }
  });
  s.get("/api/dienst/mag", async (_req, reply) => {
    try { return await extras.dienstWachtlijst(k.cfg()); } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { bundel?: string; hoe?: string } }>("/api/dienst/wachtlijst", async (req, reply) => {
    try { return await extras.dienstWachtlijst(k.cfg(), { bundel: req.body?.bundel, hoe: req.body?.hoe }); } catch (e) { return mis(reply, e); }
  });
  // ── Aanbieder kiezen, huisstijl, hulpvragen, berichten, gebruikers ──
  s.post<{ Body: { url?: string; invite?: string } }>("/api/dienst/select", async (req, reply) => {
    try { const r = await extras.dienstSelect(k.cfg(), req.body?.url ?? "", req.body?.invite || undefined); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.get("/api/dienst/brand", async (_req, reply) => {
    const base = extras.baseOf(k.cfg());
    if (!base) return { url: null };
    try { return await brandCached(base); } catch (e) { return reply.code(502).send({ error: (e as Error).message }); }
  });
  s.get("/api/dienst/tickets", async (_req, reply) => {
    try { return await extras.dienstTickets(k.cfg()); } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { subject?: string; message?: string } }>("/api/dienst/tickets", async (req, reply) => {
    try { return await extras.dienstNewTicket(k.cfg(), req.body ?? {}); } catch (e) { return mis(reply, e); }
  });
  s.get<{ Querystring: { id?: string } }>("/api/dienst/ticket", async (req, reply) => {
    try { return await extras.dienstTicket(k.cfg(), req.query.id ?? ""); } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { id?: string; message?: string } }>("/api/dienst/ticket/reply", async (req, reply) => {
    try { return await extras.dienstTicketReply(k.cfg(), req.body?.id ?? "", req.body?.message ?? ""); } catch (e) { return mis(reply, e); }
  });
  s.get("/api/dienst/announcements", async (_req, reply) => {
    try { return await extras.dienstAnnouncements(k.cfg()); } catch (e) { return mis(reply, e); }
  });
  s.get("/api/dienst/samen", async (_req, reply) => {
    try { return await extras.dienstSamen(k.cfg()); } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: Record<string, unknown> }>("/api/dienst/samen", async (req, reply) => {
    try { return await extras.dienstSamen(k.cfg(), req.body ?? {}); } catch (e) { return mis(reply, e); }
  });
  s.get("/api/dienst/hulp", async (_req, reply) => {
    try { const r = await hulpStand(k.cfg()); if (r.gewijzigd) k.save(); return { status: r.status }; } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { acceptTerms?: boolean } }>("/api/dienst/hulp", async (req, reply) => {
    try { const r = await hulpBestellen(k.cfg(), req.body ?? {}); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { aan?: boolean } }>("/api/dienst/beheer", async (req, reply) => {
    try { return await extras.dienstBeheer(k.cfg(), req.body?.aan === true); } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { gb?: number } }>("/api/dienst/opslag", async (req, reply) => {
    try { return await extras.dienstOpslag(k.cfg(), Number(req.body?.gb)); } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { count?: number } }>("/api/dienst/users", async (req, reply) => {
    try { const r = await extras.dienstSetUsers(k.cfg(), Number(req.body?.count ?? 0)); k.save(); return r; } catch (e) { return mis(reply, e); }
  });

  s.get("/api/dienst/billing", async (_req, reply) => {
    const c = k.cfg();
    try {
      const b = await extras.dienstBilling(c);
      // Wat nog niet lukte toen de cloud even weg was, gaat nu alsnog. Het scherm hoeft er niet op te wachten.
      werkPakketBij(c, b, () => extras.dienstApply(c, (x) => addStore(x), k.pakket), () => k.bewaar());
      return b;
    } catch (e) { return mis(reply, e); }
  });
  s.post("/api/dienst/betalen", async (_req, reply) => {
    try { return await extras.dienstBetalen(k.cfg()); } catch (e) { return mis(reply, e); }
  });
  s.post("/api/dienst/anders", async (_req, reply) => {
    try { const r = await extras.dienstAnders(k.cfg()); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { bundle: string } }>("/api/dienst/bundle", async (req, reply) => {
    const c = k.cfg();
    try {
      const r = await extras.dienstChangeBundle(c, req.body?.bundle, k.pakket);
      k.save();
      await pasServersAan(c).then(() => k.bewaar()).catch(() => {});
      return r;
    } catch (e) { return mis(reply, e); }
  });
  for (const action of ["payment-method", "settle", "cancel", "resume"] as const) {
    s.post(`/api/dienst/${action}`, async (_req, reply) => {
      try { return await extras.dienstAction(k.cfg(), action); } catch (e) { return mis(reply, e); }
    });
  }
  s.post<{ Body: { naam?: string } }>("/api/dienst/herroepen", async (req, reply) => {
    try { return await extras.dienstHerroepen(k.cfg(), req.body?.naam ?? ""); } catch (e) { return mis(reply, e); }
  });
  s.get("/api/dienst/authcode", async (_req, reply) => {
    try { return await extras.dienstAuthcode(k.cfg()); } catch (e) { return mis(reply, e); }
  });
  s.get<{ Querystring: { id?: string } }>("/api/dienst/invoice", async (req, reply) => {
    try { return await extras.dienstInvoice(k.cfg(), req.query.id ?? ""); } catch (e) { return mis(reply, e); }
  });
  s.post("/api/dienst/apply", async (_req, reply) => {
    const c = k.cfg();
    try {
      const r = await extras.dienstApply(c, (b) => addStore(b), k.pakket);
      k.save();
      return r;
    } catch (e) { k.save(); return mis(reply, e); }
  });
}
