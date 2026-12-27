/** De reserve voor binnenkomende mail: aannemen als de hoofdserver er niet is, en later doorgeven. */
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { rpc } from "../transport.js";
import { runtime } from "../runtime.js";
import type { ClusterService } from "../service.js";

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
    const r = await rpc<{ ok: boolean }>(cluster.keys.cluster, leader.clusterUrl, { type: "deliverMail", raw: raw.toString("base64") }, 15_000);
    if (r.ok) fs.rmSync(f, { force: true });
    return r.ok;
  } catch { return false; }
}

export async function flushSpool(cluster: ClusterService) {
  const dir = spoolDir(cluster);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".eml")).slice(0, 20);
  if (!files.length) return;
  for (const f of files) {
    const raw = fs.readFileSync(path.join(dir, f));
    if (cluster.raft.isLeader()) {
      const { deliverInbound } = await import("../../mail/inbound.js");
      await deliverInbound(raw);
      if (!(await runtime.waitDurable())) return;
    } else {
      const leader = cluster.raft.leader();
      if (!leader || leader.kind !== "data") return;
      const r = await rpc<{ ok: boolean }>(cluster.keys.cluster, leader.clusterUrl, { type: "deliverMail", raw: raw.toString("base64") }, 15_000);
      if (!r.ok) return;
    }
    fs.rmSync(path.join(dir, f));
  }
}
