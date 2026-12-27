/** Per dag bijhouden hoe het met een cloud gaat. */
import { todayNl } from "../dag.js";
import type { Ctx } from "../context.js";

export const DAG = 86400_000, BEWAAR_DAGEN = 400;
export const dagVan = (ms: number) => todayNl(new Date(ms));
export function telDag(ctx: Ctx, orderId: string, h: { healthy: boolean; version: string | null; storageUsedBytes: number | null }, now = Date.now()) {
  ctx.db.prepare(`INSERT INTO gezondheid_dagen (order_id, dag, meldingen, gezond, versie, opslag) VALUES (?, ?, 1, ?, ?, ?)
    ON CONFLICT(order_id, dag) DO UPDATE SET meldingen = meldingen + 1, gezond = gezond + excluded.gezond,
      versie = COALESCE(excluded.versie, versie), opslag = COALESCE(excluded.opslag, opslag)`)
    .run(orderId, dagVan(now), h.healthy ? 1 : 0, h.version, h.storageUsedBytes);
  ctx.db.prepare("DELETE FROM gezondheid_dagen WHERE order_id = ? AND dag < ?").run(orderId, dagVan(now - BEWAAR_DAGEN * DAG));
}
