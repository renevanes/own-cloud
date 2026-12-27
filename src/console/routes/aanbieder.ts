/** Aanbieder worden: je eigen Eigen Cloud Dienst opzetten en bijhouden. */
import * as aanbieder from "../aanbieder.js";
import * as nodig from "../benodigdheden.js";
import * as github from "../github.js";
import * as gratis from "../gratis.js";
import * as voorwaarden from "../voorwaarden.js";
import { zonelimiet } from "../zonelimiet.js";
import type { Antwoord, Kluis, Routes } from "./basis.js";

export function aanbiederRoutes(s: Routes, k: Kluis) {
  const mis = (reply: Antwoord, e: unknown) => reply.code(400).send({ error: (e as Error).message, ...((e as { steps?: unknown }).steps ? { steps: (e as { steps?: unknown }).steps } : {}) });
  s.get("/api/aanbieder", async () => aanbieder.view(k.cfg(), k));
  // ── Wat je nodig hebt om aanbieder te worden, en het regelen ervan (benodigdheden.ts) ──
  s.get<{ Querystring: { fresh?: string } }>("/api/aanbieder/benodigdheden", async (req, reply) => {
    try { return await nodig.benodigdheden(k.cfg(), req.query.fresh === "1", k); } catch (e) { return mis(reply, e); }
  });
  // ── Zo gratis mogelijk beginnen (gratis.ts): de keuze, het gratis adres bij deSEC, de server op starttegoed, verhuizen ──
  s.post<{ Body: { modus?: string } }>("/api/aanbieder/modus", async (req, reply) => {
    try { const r = gratis.setModus(k.cfg(), req.body ?? {}); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { naam?: string; maken?: boolean } }>("/api/aanbieder/gratis-adres", async (req, reply) => {
    try { return await gratis.gratisAdres(k.cfg(), req.body ?? {}, k); } catch (e) { k.save(); return mis(reply, e); }
  });
  s.post<{ Body: { provider?: string; fields?: Record<string, unknown>; eind?: string | null } }>("/api/aanbieder/proef", async (req, reply) => {
    try { return await gratis.proef(k.cfg(), req.body ?? {}, k); } catch (e) { k.save(); return mis(reply, e); }
  });
  s.post<{ Body: { provider?: string; region?: string; akkoord?: boolean } }>("/api/aanbieder/verhuizen", async (req, reply) => {
    try { return await gratis.verhuizen(k.cfg(), req.body ?? {}, k); } catch (e) { k.save(); return mis(reply, e); }
  });
  s.post<{ Body: { accessKey?: string; secretKey?: string; verwijderen?: boolean } }>("/api/aanbieder/scaleway", async (req, reply) => {
    try { return await nodig.scaleway(k.cfg(), req.body ?? {}, k); } catch (e) { k.save(); return mis(reply, e); }
  });
  s.post<{ Body: { key?: string } }>("/api/aanbieder/mollie", async (req, reply) => {
    try { const r = await nodig.mollie(k.cfg(), req.body ?? {}); k.save(); return r; } catch (e) { k.save(); return mis(reply, e); }
  });
  s.post<{ Body: { captchaId?: string; solution?: string; email?: string } }>("/api/aanbieder/desec/register", async (req, reply) => {
    try { const r = await nodig.desecRegister(k.cfg(), req.body ?? {}); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { adressen?: boolean } }>("/api/aanbieder/desec/finish", async (req, reply) => {
    try { const r = await nodig.desecFinish(k.cfg(), req.body ?? {}); k.save(); return r; } catch (e) { k.save(); return mis(reply, e); }
  });
  s.post<{ Body: { voor?: string; zone?: string } }>("/api/aanbieder/domein", async (req, reply) => {
    try { return await nodig.domein(k.cfg(), req.body ?? {}); } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { voor?: string; zone?: string } }>("/api/aanbieder/domein/delegeren", async (req, reply) => {
    try { return await nodig.delegeren(k.cfg(), req.body ?? {}, k); } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { voor?: string; zone?: string; prijs?: string; akkoord?: boolean; houder?: nodig.Houder } }>("/api/aanbieder/domein/kopen", async (req, reply) => {
    try { return await nodig.kopen(k.cfg(), req.body ?? {}, k); } catch (e) { return mis(reply, e); }
  });
  s.get("/api/aanbieder/mail", async (_req, reply) => {
    try { return await nodig.mailStatus(k.cfg(), k); } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { manier?: string; smtpUrl?: string; mailFrom?: string } }>("/api/aanbieder/mail", async (req, reply) => {
    try { return await nodig.mail(k.cfg(), req.body ?? {}, k); } catch (e) { k.save(); return mis(reply, e); }
  });
  s.get("/api/aanbieder/openprovider", async (_req, reply) => {
    try { return await nodig.openproviderCheck(k.cfg(), k); } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { gebruiker?: string; wachtwoord?: string } }>("/api/aanbieder/openprovider", async (req, reply) => {
    try { return await nodig.openprovider(k.cfg(), req.body ?? {}, k); } catch (e) { k.save(); return mis(reply, e); }
  });
  s.post<{ Body: { step?: string } }>("/api/aanbieder/stap", async (req, reply) => {
    try { const r = aanbieder.setStep(k.cfg(), req.body?.step ?? ""); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: Record<string, string> }>("/api/aanbieder/bedrijf", async (req, reply) => {
    try { const r = aanbieder.saveBedrijf(k.cfg(), req.body ?? {}); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: Record<string, unknown> }>("/api/aanbieder/accounts", async (req, reply) => {
    try { const r = await aanbieder.saveAccounts(k.cfg(), req.body ?? {}); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { url?: string } }>("/api/aanbieder/adres", async (req, reply) => {
    try { const r = aanbieder.saveAdres(k.cfg(), req.body ?? {}); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { aan?: boolean; zone?: string; desecToken?: string; host?: string } }>("/api/aanbieder/adressen", async (req, reply) => {
    try { const r = await aanbieder.saveAdressen(k.cfg(), req.body ?? {}); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { page?: string } }>("/api/aanbieder/beheer-link", async (req, reply) => {
    try { return await aanbieder.beheerTicketLink(k.cfg(), req.body?.page); } catch (e) { return mis(reply, e); }
  });
  s.post("/api/aanbieder/toepassen", async (_req, reply) => {
    try { return await aanbieder.toepassen(k.cfg(), k); } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { provider?: string; region?: string; fields?: Record<string, unknown> } }>("/api/aanbieder/server", async (req, reply) => {
    try { const r = await aanbieder.saveServer(k.cfg(), req.body ?? {}, k); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: Record<string, string> }>("/api/aanbieder/backup", async (req, reply) => {
    try { const r = aanbieder.saveBackup(k.cfg(), req.body ?? {}, k); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.post("/api/aanbieder/opzetten", async (_req, reply) => {
    try { return await aanbieder.opzetten(k.cfg(), k); } catch (e) { return mis(reply, e); }
  });
  s.get("/api/aanbieder/status", async (_req, reply) => {
    try { return await aanbieder.status(k.cfg(), k); } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { confirm?: string } }>("/api/aanbieder/verwijderen", async (req, reply) => {
    try { return await aanbieder.verwijderen(k.cfg(), req.body ?? {}, k); } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { provider?: string; zone?: string; fields?: Record<string, unknown> } }>("/api/aanbieder/dns", async (req, reply) => {
    try { const r = await aanbieder.saveDns(k.cfg(), req.body ?? {}, k); k.save(); return r; } catch (e) { k.save(); return mis(reply, e); }
  });
  s.post("/api/aanbieder/hersteltest", async (_req, reply) => {
    try { return await aanbieder.hersteltest(k.cfg(), k); } catch (e) { return mis(reply, e); }
  });
  // ── Op de lijst via GitHub, voorwaarden en privacy, zonelimiet bij deSEC (github.ts, voorwaarden.ts, zonelimiet.ts) ──
  s.get("/api/aanbieder/lijst", async (_req, reply) => {
    try { return await github.view(k.cfg(), k); } catch (e) { return mis(reply, e); }
  });
  s.post<{ Body: { token?: string } }>("/api/github/koppelen", async (req, reply) => {
    try { const r = await github.koppelen(k.cfg(), req.body ?? {}); k.save(); return r; } catch (e) { return mis(reply, e); }
  });
  s.post("/api/github/ontkoppelen", async () => { const r = github.ontkoppelen(k.cfg()); k.save(); return r; });
  s.post<{ Body: { land?: string; omschrijving?: string } }>("/api/aanbieder/lijst/aanmelden", async (req, reply) => {
    try { const r = await github.aanmelden(k.cfg(), req.body ?? {}); k.save(); return r; } catch (e) { k.save(); return mis(reply, e); }
  });
  s.post<{ Body: { confirm?: boolean } }>("/api/aanbieder/lijst/samenvoegen", async (req, reply) => {
    try { const r = await github.samenvoegen(k.cfg(), req.body ?? {}); k.save(); return r; } catch (e) { k.save(); return mis(reply, e); }
  });
  s.get("/api/aanbieder/juridisch", async (_req, reply) => {
    try { return await voorwaarden.status(k.cfg()); } catch (e) { return mis(reply, e); }
  });
  s.get<{ Querystring: { welke?: string } }>("/api/aanbieder/zonelimiet", async (req, reply) => {
    try { return await zonelimiet(k.cfg(), req.query.welke ?? ""); } catch (e) { return mis(reply, e); }
  });
}
