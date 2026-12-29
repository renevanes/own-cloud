import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CreateSpec, Provider, ProviderAdapter, ServerInfo } from "./types.js";

// ───────── Lokaal (processen op deze machine — voor tests en een thuisserver-demo) ─────────

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Een vrije poort buiten het bereik waaruit het systeem zelf poorten uitdeelt (Linux: vanaf 32768). Anders kan een ander
 * programma hem pakken tussen kiezen en gebruiken, bijvoorbeeld als meerdere tests tegelijk draaien. Een gekozen poort blijft een
 * half uur gereserveerd, ook voor andere processen: een server die nog start of net herstart, luistert er even niet op.
 */
const POORTEN = path.join(os.tmpdir(), "eigen-poorten"), RESERVERING_MS = 30 * 60_000;
function reserveer(p: number): boolean {
  const f = path.join(POORTEN, String(p));
  try { fs.mkdirSync(POORTEN, { recursive: true }); if (fs.existsSync(f) && Date.now() - fs.statSync(f).mtimeMs > RESERVERING_MS) fs.rmSync(f, { force: true }); fs.writeFileSync(f, "", { flag: "wx" }); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code !== "EEXIST"; } // map niet te schrijven: dan zonder reservering
}
export async function freePort(): Promise<number> {
  for (let i = 0; i < 50; i++) {
    const p = crypto.randomInt(12_000, 32_000);
    if (!reserveer(p)) continue;
    if (await new Promise<boolean>((res) => { const s = net.createServer(); s.once("error", () => res(false)); s.listen(p, "127.0.0.1", () => s.close(() => res(true))); })) return p;
  }
  throw new Error("Geen vrije poort gevonden");
}

export class LocalProvider implements Provider {
  readonly name = "local";
  /** Uit en aan, zoals bij een echte aanbieder. Alleen met `stroom`: de meeste tests rekenen op een aanbieder die dit niet kan. */
  power?: (serverId: string, on: boolean) => Promise<void>;
  constructor(private cfg: { baseDir: string; stroom?: string }) {
    fs.mkdirSync(cfg.baseDir, { recursive: true });
    if (cfg.stroom) this.power = async (id, on) => {
      const reg = this.registry(), e = reg.data[id];
      let draait = true; try { process.kill(-e.pid, 0); } catch { draait = false; }
      if (draait === on) return;
      if (!on) { process.kill(-e.pid, "SIGKILL"); return; }
      e.pid = this.start(e.dir, e.env!);
      fs.writeFileSync(reg.f, JSON.stringify(reg.data, null, 2));
    };
  }
  private registry() {
    const f = path.join(this.cfg.baseDir, "servers.json");
    return { f, data: (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {}) as Record<string, { pid: number; nodeId: string; cluster: string; dir: string; env?: Record<string, string> }> };
  }
  private start(dir: string, env: Record<string, string>): number {
    const log = fs.openSync(path.join(dir, "node.log"), "a");
    const child = spawn(process.execPath, [path.resolve(here, "../../../scripts/supervise.mjs"), path.resolve(here, "../../main.ts")], { env: { ...process.env, ...env }, detached: true, stdio: ["ignore", log, log] });
    child.unref();
    return child.pid!;
  }
  async restart(serverId: string) {
    const reg = this.registry(), e = reg.data[serverId];
    if (!e?.env) throw new Error("onbekende server");
    try { process.kill(-e.pid, "SIGKILL"); } catch { /* stond al uit */ }
    e.pid = this.start(e.dir, e.env);
    fs.writeFileSync(reg.f, JSON.stringify(reg.data, null, 2));
  }
  country() {
    return "NL";
  }
  /** De 'schijf' van een lokale server is zijn map. */
  async schijf(serverId: string) { return this.registry().data[serverId].dir; }
  async rebuild(serverId: string, nodeId: string, userData: string) {
    const oud = this.registry().data[serverId], dir = path.join(this.cfg.baseDir, `${nodeId}-${Date.now()}`);
    fs.mkdirSync(dir, { recursive: true });
    await this.wissel(serverId, dir, nodeId, { ...oud.env, DATA_DIR: path.join(dir, "data"), BOOTSTRAP_URL: /BOOTSTRAP_URL=(\S+)/.exec(userData)?.[1] ?? "", JOIN_TOKEN: /JOIN_TOKEN=(\S+)/.exec(userData)?.[1] ?? "", NODE_ID: nodeId });
    return oud.dir;
  }
  async restoreDisk(serverId: string, dir: string) {
    const nodeId = path.basename(dir).replace(/-\d+$/, "");
    await this.wissel(serverId, dir, nodeId, { ...this.registry().data[serverId].env, DATA_DIR: path.join(dir, "data"), BOOTSTRAP_URL: "", JOIN_TOKEN: "", NODE_ID: nodeId });
  }
  private async wissel(serverId: string, dir: string, nodeId: string, env: Record<string, string>) {
    const reg = this.registry(), e = reg.data[serverId];
    try { process.kill(-e.pid, "SIGKILL"); } catch { /* stond al uit */ }
    await new Promise((r) => setTimeout(r, 500)); // de poorten komen vrij
    Object.assign(e, { dir, nodeId, env, pid: this.start(dir, env) });
    fs.writeFileSync(reg.f, JSON.stringify(reg.data, null, 2));
  }
  async create(s: CreateSpec): Promise<ServerInfo> {
    const [http, smtp, cl] = [await freePort(), await freePort(), await freePort()];
    const dir = path.join(this.cfg.baseDir, `${s.nodeId}-${Date.now()}`);
    fs.mkdirSync(dir, { recursive: true });
    const bootstrap = /BOOTSTRAP_URL=(\S+)/.exec(s.userData)?.[1];
    const token = /JOIN_TOKEN=(\S+)/.exec(s.userData)?.[1];
    const env = {
      DATA_DIR: path.join(dir, "data"), HTTP_PORT: String(http), SMTP_PORT: String(smtp), CLUSTER_PORT: String(cl),
      BOOTSTRAP_URL: bootstrap ?? "", JOIN_TOKEN: token ?? "", NODE_ID: s.nodeId, CLUSTER_CONFIG: "", ...(s.env ?? {}),
    };
    const pid = this.start(dir, env);
    const reg = this.registry();
    const serverId = `local-${s.nodeId}-${http}`;
    reg.data[serverId] = { pid, nodeId: s.nodeId, cluster: s.cluster, dir, env };
    fs.writeFileSync(reg.f, JSON.stringify(reg.data, null, 2));
    return { serverId, ipv4: "127.0.0.1", clusterUrl: `http://127.0.0.1:${cl}`, apiUrl: `http://127.0.0.1:${http}`, monthlyCost: 0 };
  }
  async destroy(serverId: string) {
    const reg = this.registry();
    const e = reg.data[serverId];
    if (!e) return;
    // Eerst administratie bijwerken: een node kan zichzelf opheffen (slapen).
    delete reg.data[serverId];
    fs.writeFileSync(reg.f, JSON.stringify(reg.data, null, 2));
    try { process.kill(-e.pid, "SIGKILL"); } catch { /* al weg */ }
  }
  async list(cluster: string) {
    return Object.entries(this.registry().data).filter(([, v]) => v.cluster === cluster).map(([k, v]) => ({ serverId: k, nodeId: v.nodeId }));
  }
}

/** Alleen voor tests (EIGEN_CONSOLE_LOCAL=1): "servers" zijn processen op deze computer. */
export const local: ProviderAdapter = {
  id: "local",
  name: "Lokaal (test)",
  owner: "Deze computer",
  home: "NL",
  signupUrl: "",
  keyHelp: "",
  fields: [],
  testOnly: true,
  servers: {
    regions: [
      { id: "ams", label: "Amsterdam (test)", country: "NL", city: "Amsterdam" },
      { id: "fra", label: "Frankfurt (test)", country: "DE", city: "Frankfurt" },
      { id: "hel", label: "Helsinki (test)", country: "FI", city: "Helsinki" },
    ],
    create: (f) => new LocalProvider(f as never),
    fetchSizes: async () => [{ size: "s", label: "proces op deze computer", ramGb: 4, cpus: 1, monthly: 0 }],
  },
};
