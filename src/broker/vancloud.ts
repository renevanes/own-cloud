/** Een vraag van de cloud van een klant zelf. Hij toont dezelfde sleutel als waarmee hij zijn gezondheid meldt (en zijn DNS regelt). */
import type { FastifyRequest } from "fastify";
import type { Ctx } from "./context.js";
import { type OrderRow, sha256 } from "./db.js";
import { apartVoorbij } from "./apart/soort.js";

export function vanCloud(ctx: Ctx, req: Pick<FastifyRequest, "headers"> & { params: { id: string } }): OrderRow | null {
  const m = /^Token ([0-9a-f]{64})$/i.exec(req.headers.authorization ?? "");
  const o = m ? ctx.db.prepare("SELECT * FROM orders WHERE dns_token_hash = ?").get(sha256(m[1].toLowerCase())) as OrderRow | undefined : undefined;
  return o && o.id === req.params.id && o.status !== "suspended" && !apartVoorbij(o) ? o : null;
}
