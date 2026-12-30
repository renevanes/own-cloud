/** Het overzicht: hoe staat je cloud ervoor, wat kost hij, en opdrachten aan de draaiende cloud. */
import { adminProof, clusterStatus, sendJob } from "../../cluster/admin.js";
import { keysFor } from "../../cluster/config.js";
import { rpc } from "../../cluster/transport.js";
import { bekend, budget, kosten, status } from "../overzicht.js";
import { isOver } from "../nieuwesleutels.js";
import { stand } from "../starten.js";
import type { Kluis, Routes } from "./basis.js";

let gelijkOp = 0;
export function overzichtRoutes(s: Routes, k: Kluis) {
  s.get("/api/status", async () => {
    // Staat het overzicht open, dan halen we af en toe op wat er in de cloud zelf veranderde (gelijk.ts).
    if (k.cfg().console.done && Date.now() - gelijkOp > 5 * 60_000) { gelijkOp = Date.now(); k.save(); }
    const r = await status(k.cfg(), stand(), k.appUrl(k.cfg()));
    if (isOver(k.nu(), r.live)) k.save();
    return r;
  });

  // ── Kosten en budget (zie costs.ts) ──
  s.get<{ Querystring: { fresh?: string } }>("/api/costs", async (req) => kosten(k.cfg(), k.storeOffers(), req.query.fresh === "1"));
  s.post<{ Body: { budget?: unknown } }>("/api/costs/budget", async (req, reply) => {
    try { const r = budget(k.cfg(), req.body?.budget); k.save(); return r; } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });

  s.post<{ Body: { type: string; params?: Record<string, unknown> } }>("/api/action", async (req, reply) => {
    const c = k.cfg(), st = await clusterStatus(c, bekend(c));
    if (!st.leaderUrl) return reply.code(409).send({ error: "Het cluster is niet bereikbaar" });
    const r = await sendJob(c, st.leaderUrl, req.body.type, req.body.params ?? {});
    if (!r.ok) return reply.code(400).send({ error: r.error ?? "Mislukt" });
    return r;
  });

  s.put<{ Body: Record<string, unknown> }>("/api/policy", async (req) => {
    const c = k.cfg(), allowed = ["minDataNodes", "witnesses", "autoHeal", "autoReplaceAfterMin"];
    const pol = Object.fromEntries(Object.entries(req.body).filter(([n]) => allowed.includes(n)));
    Object.assign(c.policy, pol);
    k.save();
    const st = await clusterStatus(c, bekend(c));
    if (st.leaderUrl) await rpc(keysFor(c).cluster, st.leaderUrl, { type: "setPolicy", policy: pol, proof: adminProof(c.masterKey!, pol) }, 5000).catch(() => null);
    return { ok: true };
  });
}
