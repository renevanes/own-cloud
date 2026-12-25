/**
 * Bewijs dat iemand echt bij deze Dienst hoort, voor als een klant hem laat meekijken (src/meekijken in de cloud). De medewerker
 * krijgt een link naar de cloud van de klant met een bewijs dat tien minuten en één keer werkt; de cloud vraagt hier wie dat is. Het
 * bewijs geeft zelf geen toegang: daarvoor is altijd de code van de klant nodig.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Ctx } from "./context.js";
import { type Db, type OrderRow, getOrder } from "./db.js";
import { UserError } from "./billing.js";
import { RateLimit } from "./codes.js";
import { audit, type StaffRow } from "./staff.js";
import type { AdminHandler, HttpError } from "./werkplek/index.js";
import { eigenOrder, naamVan, vanMedewerker } from "./wederverkoop/kern.js";

const GELDIG_MS = 10 * 60_000;
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export const meekijkTabellen = (db: Db) => db.exec(`CREATE TABLE IF NOT EXISTS helper_bewijzen (
  hash TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE, naam TEXT NOT NULL, bedrijf TEXT NOT NULL, tot INTEGER NOT NULL)`);

function maak(ctx: Ctx, s: StaffRow, o: OrderRow, nu = Date.now()) {
  if (!["ready", "payment_problem"].includes(o.status)) throw new UserError(409, "Deze cloud draait nu niet");
  const bewijs = crypto.randomBytes(24).toString("base64url");
  ctx.db.prepare("DELETE FROM helper_bewijzen WHERE tot < ?").run(nu);
  ctx.db.prepare("INSERT INTO helper_bewijzen (hash, order_id, naam, bedrijf, tot) VALUES (?, ?, ?, ?, ?)").run(sha(bewijs), o.id, s.name || "Medewerker", naamVan(ctx, s.id), nu + GELDIG_MS);
  audit(ctx, s, "meekijken", o.id);
  return { url: `https://cloud.${o.domain}/d/meekijken?bewijs=${bewijs}` };
}

export function registerMeekijken(app: FastifyInstance, ctx: Ctx, admin: AdminHandler, httpError: HttpError) {
  type Id = { Params: { id: string } };
  const limiet = new RateLimit(20, 60_000);
  app.post<Id>("/v1/admin/clouds/:id/meekijken", admin<Id>("tickets", async (s, req) => {
    const o = getOrder(ctx.db, req.params.id);
    if (!o) throw new UserError(404, "Deze bestelling bestaat niet");
    return maak(ctx, s, o);
  }));
  app.post<Id>("/v1/admin/eigen/klant/:id/meekijken", admin<Id>("eigen", async (s, req, reply) => {
    const w = vanMedewerker(ctx.db, s.id);
    if (!w?.actief || !w.hulp) return httpError(reply, 403, "Je helpt deze klanten niet zelf. Neem contact op met de Dienst.");
    return maak(ctx, s, eigenOrder(ctx.db, w, req.params.id));
  }));

  /** De cloud van de klant vraagt wie er bij een bewijs hoort, met dezelfde sleutel als waarmee hij zijn gezondheid meldt. */
  app.post<{ Params: { id: string }; Body: { bewijs?: string } }>("/v1/orders/:id/helper", async (req, reply) => {
    const m = /^Token ([0-9a-f]{64})$/i.exec(req.headers.authorization ?? "");
    const o = m ? ctx.db.prepare("SELECT * FROM orders WHERE dns_token_hash = ?").get(sha(m[1].toLowerCase())) as OrderRow | undefined : undefined;
    if (!o || o.id !== req.params.id || o.status === "suspended") return httpError(reply, 403, "Geen geldige toegang");
    if (!limiet.ok(o.id)) return httpError(reply, 429, "Te veel verzoeken");
    const r = ctx.db.prepare("DELETE FROM helper_bewijzen WHERE hash = ? AND order_id = ? AND tot > ? RETURNING naam, bedrijf").get(sha(String(req.body?.bewijs ?? "")), o.id, Date.now()) as { naam: string; bedrijf: string } | undefined;
    return r ?? httpError(reply, 404, "Dit bewijs is niet (meer) geldig");
  });
}
