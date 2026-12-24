import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { db, getSetting } from "../db.js";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { boundedWork } from "../work.js";
import { senderCheckEnabled } from "./afzender.js";
import { applyRules } from "./regels.js";
import { deblokkeer } from "./nieuwsbrieven.js";
import type { Folder, StoreOptions } from "./store.js";

export interface Scan { status: "off" | "ok" | "unavailable"; score: number | null; action: string | null; details: string[] }
export async function scanMail(raw: Buffer, connection: { ip?: string; helo?: string; sender?: string; recipients?: string[] } = {}): Promise<Scan> {
  const url = getSetting("rspamd_url") ?? process.env.RSPAMD_URL;
  if (!url) return { status: "off", score: null, action: null, details: [] };
  try {
    return await boundedWork("spam-scan", 2, async () => {
      const target = new URL("checkv2", url.endsWith("/") ? url : url + "/");
      if (!["http:", "https:"].includes(target.protocol)) throw new Error("Ongeldig adres");
      const response = await fetch(target, { method: "POST", body: new Uint8Array(raw), signal: AbortSignal.timeout(10_000),
        headers: { "Content-Type": "message/rfc822", ...(connection.ip ? { IP: connection.ip } : {}), ...(connection.helo ? { Helo: connection.helo.replace(/[\r\n]/g, "") } : {}),
          ...(connection.sender ? { From: connection.sender.replace(/[\r\n]/g, "") } : {}), ...(connection.recipients?.length ? { Rcpt: connection.recipients.map((r) => r.replace(/[\r\n,]/g, "")).join(",") } : {}) } });
      if (!response.ok) throw new Error("Spamcontrole niet beschikbaar");
      if (!response.body) throw new Error("Leeg antwoord");
      const reader = response.body.getReader(), chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        for (;;) {
          const next = await reader.read(); if (next.done) break;
          bytes += next.value.byteLength;
          if (bytes > 256 * 1024) { await reader.cancel(); throw new Error("Antwoord te groot"); }
          chunks.push(next.value);
        }
      } finally { reader.releaseLock(); }
      const result = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { score?: number; action?: string; symbols?: Record<string, unknown> };
      return { status: "ok" as const, score: Number.isFinite(result.score) ? Number(result.score) : null, action: String(result.action ?? "no action").slice(0, 80), details: Object.keys(result.symbols ?? {}).slice(0, 100) };
    });
  } catch { return { status: "unavailable", score: null, action: null, details: ["Spamcontrole niet beschikbaar; bericht wel bewaard"] }; }
}

/**
 * Volgorde: Rspamd zegt spam → Spam. Daarna de eigen regels van de gebruiker (ook "Geen spam" is zo'n regel), en die
 * gaan vóór de afzendercontrole: wie een afzender zelf vertrouwt, krijgt zijn mail in de inbox.
 */
export async function placeMail(raw: Buffer, userId: number, scan: Scan, sender?: { spam: boolean }): Promise<StoreOptions & { folder: Folder }> {
  if (scan.status === "ok" && (["reject", "add header", "rewrite subject"].includes(scan.action ?? "") || (scan.score ?? 0) >= Number(getSetting("spam_threshold") ?? 6))) return { folder: "spam" };
  const rule = await applyRules(raw, userId);
  return { ...rule, folder: rule.folder ?? (sender?.spam ? "spam" : "inbox") };
}

export function filterRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  // Spam of geen spam: verplaatst het bericht en onthoudt de afzender als mailregel (zichtbaar en te verwijderen bij Mailregels).
  app.post<{ Params: { id: string }; Body: { spam: boolean } }>("/api/mail/messages/:id/spam", {
    schema: { body: object({ spam: { type: "boolean" } }, ["spam"]) },
  }, async (req, reply) => {
    const me = uid(req);
    const msg = db.prepare("SELECT id, from_addr FROM messages WHERE id=? AND user_id=?").get(req.params.id, me) as { id: number; from_addr: string | null } | undefined;
    if (!msg) return reply.code(404).send({ error: "Bericht niet gevonden" });
    const folder = req.body.spam ? "spam" : "inbox";
    const address = (msg.from_addr ?? "").trim().toLowerCase().slice(0, 200);
    let remembered = false;
    db.transaction(() => {
      db.prepare("UPDATE messages SET folder=? WHERE id=?").run(folder, msg.id);
      if (!address.includes("@")) return;
      if (!req.body.spam) deblokkeer(me, address);
      db.prepare("DELETE FROM mail_rules WHERE user_id=? AND field='from' AND lower(pattern)=? AND folder IN ('inbox','spam') AND id NOT IN (SELECT rule_id FROM mail_rule_extra)").run(me, address);
      const count = (db.prepare("SELECT COUNT(*) AS n FROM mail_rules WHERE user_id=?").get(me) as { n: number }).n;
      if (count >= 100) return;
      db.prepare("INSERT INTO mail_rules (id,user_id,field,pattern,folder,created) VALUES (?,?,?,?,?,?)").run(crypto.randomUUID(), me, "from", address, folder, Date.now());
      remembered = true;
    })();
    return { ok: true, folder, remembered: remembered ? address : null };
  });
  app.get("/api/mail/filter", async (req) => ({ senderCheck: senderCheckEnabled(), configured: !!(getSetting("rspamd_url") ?? process.env.RSPAMD_URL), threshold: Number(getSetting("spam_threshold") ?? 6), ...(uid(req) === 1 ? { url: getSetting("rspamd_url") ?? process.env.RSPAMD_URL ?? "" } : {}) }));
  app.put<{ Body: { url: string; threshold: number; senderCheck?: boolean } }>("/api/mail/filter", {
    preHandler: requireOwner, schema: { body: object({ url: string(2000), threshold: { type: "number", minimum: 0, maximum: 100 }, senderCheck: { type: "boolean" } }, ["url", "threshold"]) },
  }, async (req, reply) => {
    if (req.body.url) { try { const u = new URL(req.body.url); if (!["http:", "https:"].includes(u.protocol) || u.username || u.password) throw new Error(); } catch { return reply.code(400).send({ error: "Gebruik een geldig http- of https-adres van je spamcontrole" }); } }
    db.transaction(() => { setSetting("rspamd_url", req.body.url); setSetting("spam_threshold", String(req.body.threshold)); if (req.body.senderCheck !== undefined) setSetting("sender_check", req.body.senderCheck ? "on" : "off"); })(); return { ok: true };
  });
}

function setSetting(key: string, value: string) { db.prepare("INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value); }
