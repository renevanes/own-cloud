import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { config } from "./config.js";
import { db } from "./db.js";
import { tokenFrom, tokenUser, requireAuth, uid } from "./auth.js";
import { runtime } from "./cluster/runtime.js";

declare module "fastify" { interface FastifyRequest { operationId?: string; } }

/**
 * In een verzoek kan een wachtwoord staan. Een gewone hash daarvan is snel na te rekenen voor wie een kopie van de database heeft; met de
 * sleutel van de cloud erin niet. `h1:` = zo gemaakt; zonder is van een oudere versie en telt alleen nog mee om een verzoek te herhalen.
 */
const sleutel = crypto.createHash("sha256").update(`verzoeken:${config.sessionSecret}`).digest();
const kenmerk = (inhoud: string) => `h1:${crypto.createHmac("sha256", sleutel).update(inhoud).digest("hex")}`;
const oudKenmerk = (inhoud: string) => crypto.createHash("sha256").update(inhoud).digest("hex");

const DAG = 864e5, BEWAAR = 30 * DAG, BEWAAR_OUD = 2 * DAG;
/**
 * Een bewaard antwoord is er om een verzoek te kunnen herhalen; daarna hoeft het er niet meer te staan. Weinig tegelijk: elke verwijderde rij is
 * een wijziging die naar alle andere servers en de back-up moet.
 */
export function ruimOp(nu = Date.now(), max = 100) {
  return db.prepare("DELETE FROM api_operations WHERE id IN (SELECT id FROM api_operations WHERE created < ? OR (created < ? AND request_hash NOT LIKE 'h1:%') LIMIT ?)").run(nu - BEWAAR, nu - BEWAAR_OUD, max).changes;
}

export function installOperations(app: FastifyInstance) {
  const timer = setInterval(() => { try { if (runtime.isLeader() && !runtime.featuresBlocked()) ruimOp(); } catch { /* volgende keer */ } }, 10 * 60_000);
  timer.unref(); app.addHook("onClose", async () => { clearInterval(timer); });
  app.addHook("preHandler", async (req, reply) => {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method) || !req.url.startsWith("/api/") || req.isMultipart()) return;
    // De kluis (en de back-ups van andere apps) mag elk verzoek zelf herhalen, en een wachtwoord of bewijs hoort niet in een hash in de database.
    // Samen typen en een bericht in Chat herhalen zelf wat niet aankwam, en elk stukje apart onthouden zou de database vullen.
    if (/^\/api\/(?:(?:kluis|appbackups|samen)(?:\/|\?|$)|chat\/\d+\/(?:berichten|gelezen|typt))/.test(req.url)) return;
    // Antwoorden met een geheim (sessie, app-wachtwoord, deellink, uitnodiging) mogen niet in de database terechtkomen; vragen aan de assistent ook niet.
    if (/^\/api\/(?:login|logout|invite|security|settings\/password|assistent|inloggen|oidc|gasten|nabestaanden|gezin\/schermen|verbonden|koppelingen|meekijken|sleutels|seintjes|apps|tekenen|v1|users(?:\/veel|\/\d+\/reset|(?=\?|$))|(?:bestanden|albums)\/\d+\/(?:links|ontvangen)|klanten\/[\w-]+\/pagina)(?:\/|\?|$)/.test(req.url)) return;
    if (Buffer.isBuffer(req.body)) return;
    if (runtime.featuresBlocked()) return;
    const key = req.headers["idempotency-key"] ?? crypto.randomUUID();
    req.headers["idempotency-key"] = key;
    if (typeof key !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) return reply.code(400).send({ error: "Ongeldig verzoeknummer" });
    const user = tokenUser(tokenFrom(req));
    if (user === null) return;
    const id = crypto.createHash("sha256").update(`${user}:${key}`).digest("hex");
    const inhoud = JSON.stringify([req.method, req.url, req.body, req.headers["if-match"] ?? null, req.headers["if-none-match"] ?? null]);
    const previous = db.prepare("SELECT * FROM api_operations WHERE id = ?").get(id) as { request_hash: string; status: number; response: string | null } | undefined;
    if (previous) {
      if (previous.request_hash !== kenmerk(inhoud) && previous.request_hash !== oudKenmerk(inhoud)) return reply.code(409).send({ error: "Dit verzoeknummer hoort bij een andere wijziging" });
      if (!previous.status) return reply.code(409).send({ error: "Deze wijziging loopt nog of is onderbroken. Controleer de uitkomst voordat je opnieuw begint.", uncertain: true, operationId: key });
      return reply.code(previous.status).header("Idempotency-Replayed", "true").header("Content-Type", "application/json").send(previous.response);
    }
    db.prepare("INSERT INTO api_operations (id,user_id,method,url,request_hash,status,created) VALUES (?,?,?,?,?,0,?)").run(id, user, req.method, req.url, kenmerk(inhoud), Date.now());
    req.operationId = id;
  });
  app.addHook("onSend", async (req, reply, payload) => {
    if (req.operationId && (typeof payload === "string" || Buffer.isBuffer(payload))) {
      if ([429, 507].includes(reply.statusCode)) {
        // Budget checks reject work before its intent is stored. A retry with the same
        // key must be allowed after storage or queue capacity has become available.
        db.prepare("DELETE FROM api_operations WHERE id=?").run(req.operationId);
        return payload;
      }
      db.prepare("UPDATE api_operations SET status = ?, response = ? WHERE id = ?").run(reply.statusCode, String(payload), req.operationId);
    }
    return payload;
  });
  app.get<{ Params: { id: string } }>("/api/operations/:id", { preHandler: requireAuth }, async (req, reply) => {
    const id = crypto.createHash("sha256").update(`${uid(req)}:${req.params.id}`).digest("hex");
    const row = db.prepare("SELECT method,url,status,created FROM api_operations WHERE id = ? AND user_id = ?").get(id, uid(req));
    return row ?? reply.code(404).send({ error: "Niet gevonden" });
  });
}
