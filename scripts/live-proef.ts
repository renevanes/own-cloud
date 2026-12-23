/** Tijdelijk: welke vorm van "Rebuild server" neemt UpCloud aan? */
import { UpCloudProvider, upcApi } from "../src/cluster/adapters/upcloud.js";
const token = process.env.UPCLOUD_TOKEN!, C = "live-vernieuwen", H = { authorization: `Bearer ${token}`, "content-type": "application/json" };
const p = new UpCloudProvider({ token }) as any, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const v = async (pad: string, method = "GET", body?: unknown) => { const r = await fetch(`${upcApi()}${pad}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined }); return { s: r.status, j: await r.json().catch(() => null) as any }; };
const extra: string[] = [];
const ruim = async () => { for (const s of await p.list(C)) await p.destroy(s.serverId); for (const d of extra) await p.deleteDisk(d); };
try {
  await ruim();
  const i = await p.create({ cluster: C, nodeId: "eerste", kind: "witness", region: "nl-ams1", size: "1xCPU-1GB", userData: "#!/bin/bash\ntrue\n" });
  await p.waitState(i.serverId, "started"); await sleep(30_000);
  const oud = await p.rootDisk(i.serverId), clone = await p.template(); extra.push(oud);
  const kaal = { clone_source: clone, detach_disk: oud, delete_detached_disk: "no" }, login = { username: "root", create_password: "no" }, ud = "#!/bin/bash\ntrue\n";
  const proeven: [string, boolean, object][] = [
    ["aan, alles", true, { ...kaal, encrypted: "yes", password_delivery: "none", user_data: ud, login_user: login }],
    ["uit, kaal", false, { ...kaal, password_delivery: "none" }],
    ["uit, kaal + encrypted", false, { ...kaal, encrypted: "yes", password_delivery: "none" }],
    ["uit, + login", false, { ...kaal, encrypted: "yes", password_delivery: "none", login_user: login }],
    ["uit, + user_data", false, { ...kaal, encrypted: "yes", password_delivery: "none", user_data: ud }],
  ];
  for (const [naam, aan, body] of proeven) {
    await p.power(i.serverId, aan); await sleep(10_000);
    const r = await v(`/server/${i.serverId}/rebuild`, "POST", { server_rebuild: body });
    const s1 = (await v(`/server/${i.serverId}`)).j.server;
    console.log(`[1s] ${naam}: ${r.s} ${r.j?.error?.error_code ?? ""} ${r.j?.error?.error_message?.replace(/[0-9a-f-]{36}/g, "…") ?? ""}; daarna ${s1.state}, ${s1.storage_devices.storage_device.length} schijf`);
    for (let n = 0; n < 60; n++) { const st = (await v(`/server/${i.serverId}`)).j.server.state; if (st !== "maintenance") { console.log(`[1s]   wordt ${st}`); break; } await sleep(3000); }
    if (r.s < 300) await p.rootDisk(i.serverId).then((d: string) => console.log(`[1s]   nieuwe schijf: ${d !== oud}`));
    await p.restoreDisk(i.serverId, oud);
  }
} catch (e) { console.log("[1s] ✗ " + (e as Error).message.replace(/\s+/g, " ").slice(0, 300)); process.exitCode = 1; } finally { await ruim(); console.log("[1s] weg"); }
