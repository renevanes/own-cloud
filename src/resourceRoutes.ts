import type { FastifyInstance } from "fastify";
import { db, getSetting, setSetting } from "./db.js";
import { requireOwner } from "./auth.js";
import { integer, object } from "./apiContract.js";
import { getUser } from "./users.js";
import fs from "node:fs";
import { config } from "./config.js";
export function resourceRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);
  app.get("/api/admin/resources", async () => {
    const disk = fs.statfsSync(config.dataDir);
    return { defaultLimitBytes: Number(getSetting("storage_limit_bytes") ?? 0), freeBytes: disk.bavail * disk.bsize,
      userLimits: db.prepare("SELECT key,value FROM settings WHERE key LIKE 'storage_limit:%'").all(),
      imports: db.prepare("SELECT user_id,status,COUNT(*) AS count FROM import_jobs WHERE status IN ('queued','running','paused') GROUP BY user_id,status").all(),
      outbox: db.prepare("SELECT status,COUNT(*) AS count FROM mail_outbox WHERE status!='sent' GROUP BY status").all() };
  });
  app.put<{ Body: { bytes: number | null; userId?: number } }>("/api/admin/resources", { schema: { body: object({ bytes: { type: ["integer", "null"], minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, userId: integer(1) }, ["bytes"]) } }, async (req, reply) => {
    if (req.body.userId && !getUser(req.body.userId)) return reply.code(404).send({ error: "Deze gebruiker bestaat niet" });
    // Leeg (null) = geen eigen limiet meer: de standaard geldt weer.
    if (req.body.bytes === null) { db.prepare("DELETE FROM settings WHERE key=?").run(req.body.userId ? `storage_limit:${req.body.userId}` : "storage_limit_bytes"); return { ok: true }; }
    setSetting(req.body.userId ? `storage_limit:${req.body.userId}` : "storage_limit_bytes", String(req.body.bytes)); return { ok: true };
  });
}
