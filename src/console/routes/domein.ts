/** Het domein: DNS koppelen, het domein wijzigen, een gratis deSEC-account, uitgaande mail, sleutels controleren en wat er nog moet. */
import dnsp from "node:dns/promises";
import nodemailer from "nodemailer";
import { getAdapter } from "../../cluster/adapters.js";
import * as extras from "../extras.js";
import { checklist, delegated, koppelaar, normalizeDomain } from "../koppelen.js";
import type { Kluis, Routes } from "./basis.js";

export function domeinRoutes(s: Routes, k: Kluis) {
  const { configureDns, keyChecks, checksAfter } = koppelaar(k);

  // ── DNS ──
  s.post<{ Body: { mode: string; token?: string; fields?: Record<string, string>; alleen?: boolean } }>("/api/dns", async (req, reply) => {
    try { return await configureDns(k.cfg(), req.body.mode, req.body.token, req.body.fields, req.body.alleen === true); } catch (e) {
      const a = getAdapter(req.body.mode);
      const extra = a?.dns && !/^Vul /.test((e as Error).message) ? await checksAfter({ kind: "dns", id: req.body.mode, fields: { ...(req.body.fields ?? {}), ...(req.body.token ? { token: req.body.token } : {}) } }) : {};
      return reply.code(400).send({ error: (e as Error).message, ...extra });
    }
  });

  // ── Sleutels controleren (alleen lezen) ──
  s.post<{ Body: { kind?: string; id?: string; fields?: Record<string, string> } }>("/api/check", async (req, reply) => {
    try { return { checks: await keyChecks(k.cfg(), req.body ?? {}) }; } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });
  s.get("/api/dns/check", async () => {
    const c = k.cfg();
    return { ns: c.console.nameservers ?? null, delegated: c.console.nameservers ? await delegated(c.domain!, c.console.nameservers) : null, alleen: c.dns.some((d) => d.alleenAdressen), current: await dnsp.resolveNs(c.domain!).catch(() => []) };
  });

  // ── Domein wijzigen (vóór de start) ──
  s.post<{ Body: { domain: string; domainMode: "own" | "free" | "buy" | "sub"; mailbox?: string } }>("/api/setup/domain", async (req, reply) => {
    const c = k.cfg();
    if (c.console.done) return reply.code(409).send({ error: "Je cloud draait al; het domein wijzigen kan dan niet meer hier" });
    const before = c.domain;
    try { extras.changeDomain(c, normalizeDomain(req.body.domain, req.body.domainMode), req.body.domainMode, req.body.mailbox); } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    // Mail via Scaleway hoort bij het domein: bij een ander domein opnieuw aanmelden.
    if (c.console.quick && c.domain !== before && c.providers.scaleway?.secretKey && c.providers.scaleway.projectId) {
      await extras.scwRevokeMail(c).catch(() => null);
      delete c.console.temDomainId;
      await extras.scwMail(c, c.providers.scaleway.secretKey, c.providers.scaleway.projectId).catch(() => { c.console.mailRelay = ""; c.console.extraDns = []; });
    }
    k.save();
    return { ok: true, domain: c.domain };
  });

  // ── Gratis DNS: deSEC-account vanuit de console ──
  s.post("/api/desec/captcha", async (_req, reply) => {
    try { return await extras.desecCaptcha(); } catch (e) { return reply.code(502).send({ error: (e as Error).message }); }
  });
  s.post<{ Body: { captchaId: string; solution: string; email?: string } }>("/api/desec/register", async (req, reply) => {
    try { const r = await extras.desecRegister(k.cfg(), req.body); k.save(); return r; } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });
  s.post<{ Body?: { alleen?: boolean } }>("/api/desec/finish", async (req, reply) => {
    const c = k.cfg();
    try {
      const token = await extras.desecFinish(c);
      if (!token) return { pending: true, email: c.console.desec?.email };
      k.save();
      return await configureDns(c, "desec", token, undefined, req.body?.alleen === true);
    } catch (e) { k.save(); return reply.code(400).send({ error: (e as Error).message }); }
  });

  // ── Mail ──
  s.post<{ Body: { relay: { host: string; port: number; user?: string; password?: string; secure: boolean } | null; spfExtra?: string; sendTest?: boolean } }>("/api/mail", async (req, reply) => {
    const c = k.cfg();
    c.console.spfExtra = (req.body.spfExtra ?? "").trim();
    if (!req.body.relay) {
      c.console.mailRelay = "";
      k.save();
      return { ok: true, tested: false };
    }
    const r = req.body.relay;
    let pass = r.password;
    if (!pass && c.console.mailRelay) { try { pass = decodeURIComponent(new URL(c.console.mailRelay.replace(/^smtps?:/, "http:")).password); } catch { /* */ } }
    const url = `${r.secure ? "smtps" : "smtp"}://${r.user ? `${encodeURIComponent(r.user)}:${encodeURIComponent(pass ?? "")}@` : ""}${r.host}:${r.port}`;
    try {
      const t = nodemailer.createTransport(url, { connectionTimeout: 10_000 } as never);
      await t.verify();
      if (req.body.sendTest && c.console.alertEmail) {
        await t.sendMail({ from: c.appEnv.MAIL_FROM, to: c.console.alertEmail, subject: "Test vanuit je Eigen Cloud-beheerconsole", text: "De verbinding met je mail-relay werkt." });
      }
    } catch (e) {
      return reply.code(400).send({ error: `Verbinden met ${r.host} lukt niet: ${(e as Error).message}` });
    }
    c.console.mailRelay = url;
    k.save();
    return { ok: true, tested: !!req.body.sendTest };
  });

  // ── Wat moet er nog voor de start ──
  s.get("/api/checklist", async () => checklist(k.cfg()));
}
