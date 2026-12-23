/** Tijdelijk: waarom weigert UpCloud soms "Rebuild server"? */
import { UpCloudProvider, upcApi } from "../src/cluster/adapters/upcloud.js";
const token = process.env.UPCLOUD_TOKEN!, C = "live-vernieuwen", H = { authorization: `Bearer ${token}`, "content-type": "application/json" };
const p = new UpCloudProvider({ token }) as any, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const v = async (pad: string, method = "GET", body?: unknown) => { const r = await fetch(`${upcApi()}${pad}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined }); return { s: r.status, j: await r.json().catch(() => null) as any }; };
const extra: string[] = [];
const ruim = async () => { for (const s of await p.list(C)) await p.destroy(s.serverId); for (const d of extra) await p.deleteDisk(d); };
const kort = "#!/bin/bash\ntrue\n", lang = `#!/bin/bash\ncat > /srv/x <<'EOF'\n[Service]\nExecStart=/usr/bin/python3 -m http.server 80\nEOF\n${"# vulling\n".repeat(20)}`;
try {
  await ruim();
  const i = await p.create({ cluster: C, nodeId: "eerste", kind: "witness", region: "nl-ams1", size: "1xCPU-1GB", userData: kort });
  await p.waitState(i.serverId, "started"); await sleep(60_000);
  const oud = await p.rootDisk(i.serverId), clone = await p.template(); extra.push(oud);
  const kaal = { clone_source: clone, detach_disk: oud, delete_detached_disk: "no", encrypted: "yes", password_delivery: "none" };
  const proeven: [string, boolean, object][] = [["hard, kort script", true, { ...kaal, user_data: kort }], ["hard, lang script", true, { ...kaal, user_data: lang }], ["hard, geen script", true, kaal], ["zacht, geen script", false, kaal]];
  for (const [naam, hard, body] of proeven) {
    const t = Date.now(); await p.power(i.serverId, false, hard); const stop = Math.round((Date.now() - t) / 1000); await sleep(15_000);
    const r = await v(`/server/${i.serverId}/rebuild`, "POST", { server_rebuild: body });
    const s1 = (await v(`/server/${i.serverId}`)).j.server;
    console.log(`[1s] ${naam} (uit na ${stop}s): ${r.s} ${r.j?.error?.error_code ?? ""}; daarna ${s1.state}, ${s1.storage_devices.storage_device.length} schijf`);
    await p.waitState(i.serverId, "stopped"); await p.restoreDisk(i.serverId, oud); await sleep(60_000);
  }
} catch (e) { console.log("[1s] ✗ " + (e as Error).message.replace(/\s+/g, " ").slice(0, 300)); process.exitCode = 1; } finally { await ruim(); console.log("[1s] weg"); }
