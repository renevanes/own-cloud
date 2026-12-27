/** De reserve voor binnenkomende mail: aannemen als de hoofdserver er niet is, en later doorgeven. */
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { rpc } from "../transport.js";
import { runtime } from "../runtime.js";
import { onleesbaar } from "../../mail/lezen.js";
import type { ClusterService } from "../service.js";

/** Bezorgen kijkt ook de afzender na, en dat wacht soms op de DNS van een ander. */
const BEZORGEN_MS = 45_000;
/** Berichten die net niet lukten, en wanneer ze weer aan de beurt zijn. */
const later = new Map<string, number>();

export function spoolDir(cluster: ClusterService) {
  const d = path.join(cluster.dataDir, "spool");
  fs.mkdirSync(d, { recursive: true });
  return d;
}

export async function spool(cluster: ClusterService, raw: Buffer): Promise<boolean> {
  const name = crypto.createHash("sha256").update(raw).digest("hex") + ".eml";
  const f = path.join(spoolDir(cluster), name);
  fs.writeFileSync(f + ".tmp", raw);
  const fd = fs.openSync(f + ".tmp", "r");
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(f + ".tmp", f);
  const leader = cluster.raft.leader();
  if (!leader || leader.kind !== "data") return false;
  try {
    const r = await rpc<{ ok: boolean }>(cluster.keys.cluster, leader.clusterUrl, { type: "deliverMail", raw: raw.toString("base64") }, BEZORGEN_MS);
    if (r.ok) fs.rmSync(f, { force: true });
    return r.ok;
  } catch { return false; }
}

export async function flushSpool(cluster: ClusterService) {
  const dir = spoolDir(cluster);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".eml") && (later.get(f) ?? 0) < Date.now()).slice(0, 20);
  for (const f of files) {
    const abs = path.join(dir, f), raw = fs.readFileSync(abs);
    try {
      if (cluster.raft.isLeader()) {
        const { deliverInbound } = await import("../../mail/inbound.js");
        await deliverInbound(raw);
        if (!(await runtime.waitDurable())) return;
      } else {
        const leader = cluster.raft.leader();
        if (!leader || leader.kind !== "data") return;
        const r = await rpc<{ ok: boolean; onleesbaar?: boolean }>(cluster.keys.cluster, leader.clusterUrl, { type: "deliverMail", raw: raw.toString("base64") }, BEZORGEN_MS);
        if (r.onleesbaar) throw Object.assign(new Error("onleesbaar"), { code: "EMAXLEN" });
        if (!r.ok) return;
      }
    } catch (e) {
      // Eén bericht dat niet lukt, houdt de rest niet tegen. Is het nooit te lezen, dan gaat het uit de rij; het bestand blijft bewaard.
      console.error("mail van de reserve:", (e as Error).message);
      if (onleesbaar(e)) fs.renameSync(abs, `${abs}.onleesbaar`); else { if (later.size > 1000) later.clear(); later.set(f, Date.now() + 10 * 60_000); }
      continue;
    }
    later.delete(f); fs.rmSync(abs);
  }
}
