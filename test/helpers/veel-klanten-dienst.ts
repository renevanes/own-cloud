/** De Dienst in een eigen proces, voor de proef met honderden klanten (veel-klanten.ts): zo is te meten hoelang hij zelf niets kan doen. */
import dc from "node:diagnostics_channel";
import perf from "node:perf_hooks";
import { klok } from "./klok.js";

const adressen: string[] = [];
dc.subscribe("fastify.initialization", (m) => (m as { fastify: { addHook: Function } }).fastify.addHook("onRoute", (r: { method: string | string[]; url: string }) => {
  if ([r.method].flat().includes("GET") && /^\/v1\/(admin|status|info)/.test(r.url)) adressen.push(r.url);
}));
klok.aan();
const { loadConfig } = await import("../../src/broker/config.js"), { createBroker } = await import("../../src/broker/app.js");
const { runGuard } = await import("../../src/broker/guard.js"), { makeBackup } = await import("../../src/broker/backup.js");
const cfg = loadConfig(), broker = await createBroker(cfg, { zonderSlot: true }), vast = perf.monitorEventLoopDelay({ resolution: 5 });
await broker.app.listen({ port: cfg.port, host: "127.0.0.1" });
vast.enable();

const doen: Record<string, (arg: never) => unknown> = {
  klok: (ms: number) => klok.verder(ms),
  lussen: () => broker.startLoops(),
  ronde: () => broker.runLoop(),
  klaar: () => broker.idle(),
  bewaker: () => runGuard(broker.ctx),
  /** Hoelang het proces sinds de vorige keer achter elkaar bezet was, en hoeveel het rekende. */
  stil: () => { const max = Math.round(vast.max / 1e6); vast.reset(); return { max, cpu: Math.round(process.cpuUsage().user / 1000), mb: Math.round(process.memoryUsage().rss / 1e6) }; },
  adressen: () => adressen,
  backup: async () => { let mb = 0; await makeBackup(broker.ctx.db, cfg.dataDir, { put: async (_n: string, b: Buffer) => { mb = b.length / 1e6; } } as never, cfg.secret); return Math.round(mb * 10) / 10; },
  stop: async () => { await broker.close(); setTimeout(() => process.exit(0), 50); },
};
process.on("message", async (v: { id: number; doe: string; arg: never }) => {
  try { process.send!({ id: v.id, uit: await doen[v.doe](v.arg) }); } catch (e) { process.send!({ id: v.id, fout: (e as Error).message }); }
});
process.on("disconnect", () => process.exit(0));
process.send!({ id: 0 });
