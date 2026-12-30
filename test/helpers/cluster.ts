import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import { randomKeyHex } from "../../src/cluster/crypto.js";
import { freePort } from "../../src/cluster/adapters/local.js";
import { DEFAULT_POLICY, type ClusterConfig } from "../../src/cluster/config.js";

export { freePort };

const root = path.resolve(import.meta.dirname, "../..");

export interface Harness { base: string; cfg: ClusterConfig; first: { http: number; smtp: number; cl: number; dir: string; pid: number } }

export async function startFirstNode(base: string, policy: Partial<ClusterConfig["policy"]> = {}, stores?: ClusterConfig["stores"], dns?: ClusterConfig["dns"], providers?: ClusterConfig["providers"], extra: Partial<ClusterConfig> = {}): Promise<Harness> {
  fs.mkdirSync(base, { recursive: true });
  const [http, smtp, cl] = [await freePort(), await freePort(), await freePort()];
  const dir = path.join(base, "first");
  fs.mkdirSync(path.join(dir, "data"), { recursive: true });
  const cfg: ClusterConfig = {
    cluster: "test", nodeId: "n-first", kind: "data", masterKey: randomKeyHex(), clusterPort: 7946,
    advertise: { clusterUrl: `http://127.0.0.1:${cl}`, apiUrl: `http://127.0.0.1:${http}`, ipv4: "127.0.0.1" },
    seeds: [], bootstrapLeader: true, domain: "test.nl",
    stores: stores ?? [
      { name: "replica-nl", type: "fs", purpose: "replica", country: "NL", dir: path.join(base, "store-replica") },
      { name: "backup-fi", type: "fs", purpose: "backup", country: "FI", dir: path.join(base, "store-backup") },
    ],
    providers: providers ?? { local: { baseDir: path.join(base, "servers") } },
    dns: dns ?? [{ type: "file", name: "dnsfile", file: path.join(base, "dns.json") }],
    image: {}, appEnv: { MAIL_DOMAINS: "test.nl", MAIL_FROM: "rene@test.nl", HOSTNAME_FQDN: "mail.test.nl" },
    selfInfo: { provider: "manual" },
    policy: { ...DEFAULT_POLICY, minDataNodes: 2, witnesses: 1, autoHeal: true, autoReplaceAfterMin: 0.15, drillEveryDays: 999, segmentEverySec: 1,
      placement: [{ provider: "local", region: "ams", size: "s", country: "NL" }, { provider: "local", region: "fra", size: "s", country: "DE" }], ...policy },
    ...extra,
  };
  fs.writeFileSync(path.join(dir, "data", "cluster.json"), JSON.stringify(cfg, null, 2));
  const log = fs.openSync(path.join(dir, "node.log"), "a");
  const child = spawn(process.execPath, [path.join(root, "scripts/supervise.mjs"), path.join(root, "src/main.ts")], {
    env: { ...process.env, DATA_DIR: path.join(dir, "data"), HTTP_PORT: String(http), SMTP_PORT: String(smtp), CLUSTER_PORT: String(cl), CLUSTER_CONFIG: "", CLUSTER_FAST: process.env.EIGEN_ECHT_TEMPO === "1" ? "" : "1", NODE_ID: "" },
    detached: true, stdio: ["ignore", log, log], cwd: root,
  });
  child.unref();
  return { base, cfg, first: { http, smtp, cl, dir, pid: child.pid! } };
}

export function servers(base: string): Record<string, { pid: number; nodeId: string; dir: string }> {
  const f = path.join(base, "servers", "servers.json");
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {};
}

export function nodeDirs(h: Harness): Record<string, string> {
  const out: Record<string, string> = { "n-first": path.join(h.first.dir, "data") };
  for (const v of Object.values(servers(h.base))) out[v.nodeId] = path.join(v.dir, "data");
  return out;
}

export function readDb<T>(dataDir: string, fn: (db: Database.Database) => T): T | null {
  const f = path.join(dataDir, "eigen-cloud.sqlite");
  if (!fs.existsSync(f)) return null;
  const db = new Database(f, { readonly: true, fileMustExist: true });
  try { return fn(db); } finally { db.close(); }
}

export async function waitFor<T>(what: string, fn: () => Promise<T | null | undefined | false> | T | null | undefined | false, timeoutMs = 60_000, every = 300): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try { const v = await fn(); if (v) return v as T; } catch (e) { lastErr = e; }
    await new Promise((r) => setTimeout(r, every));
  }
  throw new Error(`Timeout: ${what}${lastErr ? " (" + (lastErr as Error).message + ")" : ""}`);
}

const pendingOperations = new Map<string, string>();
type Vraag = { method?: string; body?: unknown; token?: string; timeout?: number };
/**
 * Een verzoek zoals een toestel het doet. Zegt de cloud "nog niet veilig bevestigd, probeer hetzelfde verzoek opnieuw", dan doen we dat, met
 * hetzelfde nummer: de wijziging gebeurt dan maar één keer. Op een drukke machine komt dat voor. Elk ander antwoord telt meteen.
 */
export async function api(url: string, p: string, opts: Vraag = {}) {
  for (const tot = Date.now() + 20_000; ; ) {
    const r = await eenKeer(url, p, opts); if (!r.json?.uncertain || Date.now() > tot) return r;
    console.log(`${p}: nog niet bevestigd, opnieuw sturen.`); await new Promise((klaar) => setTimeout(klaar, 300));
  }
}
/**
 * Wacht tot elke opslag alles heeft wat er nu in de cloud staat. De cloud brengt dat er elke vijf seconden heen, maar op een drukke machine duurt het langer:
 * wacht dus nooit een vast aantal seconden voordat je een server weghaalt of naar een eerder moment teruggaat.
 */
export async function inOpslag(url: string, token: string): Promise<void> {
  const stand = async () => { const r = await api(url, "/api/cluster/status", { token }); if (r.status !== 200) throw new Error(`${r.status} ${r.text}`); return r.json as { lastSeq: number; stores: { uploadedSeq: number | null }[] }; };
  const { lastSeq } = await waitFor("de stand van de cloud", stand);
  await waitFor("alles staat in de opslag", async () => { const { stores } = await stand(); return stores.length > 0 && stores.every((s) => (s.uploadedSeq ?? 0) >= lastSeq); });
}
async function eenKeer(url: string, p: string, opts: Vraag) {
  const method = opts.method ?? "GET", mutating = !["GET", "HEAD"].includes(method);
  const fingerprint = crypto.createHash("sha256").update(JSON.stringify([p, method, opts.token, opts.body])).digest("hex");
  const key = pendingOperations.get(fingerprint) ?? crypto.randomUUID();
  if (mutating) pendingOperations.set(fingerprint, key);
  const r = await fetch(url + p, {
    method: opts.method ?? "GET",
    headers: { ...(opts.body ? { "content-type": "application/json" } : {}), ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(mutating ? { "idempotency-key": key } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(opts.timeout ?? 10_000),
  });
  const text = await r.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* */ }
  if (r.ok || r.status < 500 && !json?.uncertain) pendingOperations.delete(fingerprint);
  return { status: r.status, json, text };
}

/**
 * Het wachtwoord zetten zoals een beheerder dat op de server doet. Op een drukke machine kan de leider net gewisseld zijn: dan weigert die
 * server (NOT_LEADER) en doet de server die nu leider is het. Zegt de opdracht dat het wachtwoord nog niet op een tweede plek staat
 * (NIET_BEVESTIGD), dan geven we hem opnieuw, zoals een beheerder ook zou doen. Elke andere fout telt gewoon.
 */
export async function zetWachtwoord(h: Harness, wachtwoord: string): Promise<void> {
  const fout = await waitFor("wachtwoord zetten", async () => {
    for (const [id, map] of Object.entries(nodeDirs(h))) {
      // Een getuige houdt geen gegevens bij; daar hoort het wachtwoord niet.
      if (id !== "n-first" && readDb(map, (db) => db.prepare("SELECT kind FROM nodes WHERE id = ?").pluck().get(id)) !== "data") continue;
      // Niet synchroon: de opdracht wacht op de opslag, en een nagebootste opslag draait in dit proces.
      const r = await new Promise<{ fout: Error | null; stderr: string }>((klaar) => execFile(process.execPath, ["--import", "./scripts/ts.mjs", "src/setPassword.ts", wachtwoord], { cwd: root, env: { ...process.env, DATA_DIR: map } }, (fout, _uit, stderr) => klaar({ fout, stderr })));
      if (!r.fout) return "goed";
      if (r.stderr.includes("NIET_BEVESTIGD")) console.log(`wachtwoord via ${id}: nog niet bevestigd, opnieuw`);
      else if (!r.stderr.includes("NOT_LEADER")) return r.stderr || "setPassword stopte zonder uitleg";
    }
    return null;
  });
  if (fout !== "goed") throw new Error(fout);
}

/** Stopt alles. Eerst de regels over leiderschap en herstarts in de uitvoer: zonder die is een mislukte test op GitHub niet te verklaren. */
export function killAll(h: Harness) {
  for (const [id, map] of Object.entries(nodeDirs(h))) {
    const log = path.join(path.dirname(map), "node.log");
    if (fs.existsSync(log)) for (const r of fs.readFileSync(log, "utf8").split("\n").filter((l) => /👑|treedt af|herstel vanaf|\[supervise\]|EADDRINUSE/.test(l)).slice(-8)) console.log(`${id}: ${r}`);
  }
  for (const pid of [h.first.pid, ...Object.values(servers(h.base)).map((s) => s.pid)]) { try { process.kill(-pid, "SIGKILL"); } catch { /* */ } }
}

export function pidOf(h: Harness, nodeId: string) {
  if (nodeId === "n-first") return h.first.pid;
  return Object.values(servers(h.base)).find((s) => s.nodeId === nodeId)?.pid;
}
