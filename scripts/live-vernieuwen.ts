/**
 * Probeert bij UpCloud op een kleine wegwerpserver wat 'vernieuwen' (src/console/mijncloud.ts) met je echte server doet: een
 * nieuwe, versleutelde schijf op hetzelfde adres, en ook de weg terug naar de oude schijf. Haalt alles daarna weer weg.
 *
 *   UPCLOUD_TOKEN=… npx tsx scripts/live-vernieuwen.ts
 */
import { UpCloudProvider, upcApi } from "../src/cluster/adapters/upcloud.js";
import { getAdapter } from "../src/cluster/adapters.js";

const token = process.env.UPCLOUD_TOKEN?.trim();
if (!token) { console.log("UPCLOUD_TOKEN ontbreekt"); process.exit(2); }
const CLUSTER = "live-vernieuwen", t0 = Date.now();
const log = (s: string) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${s}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let ok = true;
const check = (goed: boolean, wat: string) => { log(`${goed ? "✓" : "✗"} ${wat}`); if (!goed) ok = false; };

// Zet bij de eerste start zijn eigen naam neer, en laat hem na elke start zien.
const script = (naam: string) => `#!/bin/bash
mkdir -p /srv/w; [ -e /srv/w/wie.txt ] && echo "niet schoon" > /srv/w/wie.txt || echo ${naam} > /srv/w/wie.txt
cat > /etc/systemd/system/wie.service <<'EOF'
[Service]
WorkingDirectory=/srv/w
ExecStart=/usr/bin/python3 -m http.server 80
[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload; systemctl enable --now wie
`;

const p = new UpCloudProvider({ token });
const vraag = async (pad: string) => (await fetch(`${upcApi()}${pad}`, { headers: { authorization: `Bearer ${token}` } })).json() as Promise<any>;
const schijfVan = async (id: string) => (await vraag(`/server/${id}`)).server.storage_devices.storage_device[0].storage as string;
let oud = ""; // na het vernieuwen hangt deze schijf los en gaat hij niet vanzelf mee weg
const opruimen = async () => {
  for (const s of await p.list(CLUSTER)) await p.destroy(s.serverId);
  if (oud) await p.deleteDisk(oud);
};
try {
  await opruimen();
  const region = "nl-ams1", size = (await getAdapter("upcloud")!.servers!.fetchSizes({ token }, region))[0].size;
  const info = await p.create({ cluster: CLUSTER, nodeId: "eerste", kind: "witness", region, size, userData: script("oud") });
  const wie = async (naam: string) => {
    let tekst = "";
    for (const eind = Date.now() + 5 * 60_000; Date.now() < eind && tekst !== naam; await sleep(5000)) {
      tekst = await fetch(`http://${info.ipv4}/wie.txt`, { signal: AbortSignal.timeout(5000) }).then(async (r) => r.ok ? (await r.text()).trim() : "", () => tekst);
    }
    return tekst;
  };
  const eerst = await wie("oud");
  check(eerst === "oud", `Server draait (${eerst || "geen antwoord"})`);
  oud = await schijfVan(info.serverId);
  // Welke stand wil UpCloud? De uitleg zegt "stopped", maar op 23-12-2026 weigerde hij juist dan.
  const proef = await fetch(`${upcApi()}/server/${info.serverId}/rebuild`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ server_rebuild: { clone_source: "bestaat-niet", detach_disk: oud } }) });
  log(`○ Aan het draaien geeft hij: ${proef.status} ${(await proef.text()).replace(/\s+/g, " ").slice(0, 300)}`);
  check(await p.rebuild(info.serverId, "tweede", script("nieuw")) === oud, "Schijf vervangen");
  const daarna = await wie("nieuw");
  check(daarna === "nieuw", `Zelfde adres, schone schijf, nieuw opstartscript (${daarna || "geen antwoord"})`);
  const schijf = await schijfVan(info.serverId);
  check(schijf !== oud && (await vraag(`/storage/${schijf}`)).storage.encrypted === "yes", "De nieuwe schijf is versleuteld");
  check((await p.list(CLUSTER))[0]?.nodeId === "tweede", "De labels kloppen");
  await p.renameDisk(oud, "live-vernieuwen oude schijf");
  check((await p.looseDisks("live-vernieuwen oude schijf")).join() === oud, "De oude schijf is los terug te vinden");
  await p.restoreDisk(info.serverId, oud);
  const terug = await wie("oud");
  check(terug === "oud", `Terug naar de oude schijf werkt ook (${terug || "geen antwoord"})`);
} catch (e) {
  check(false, (e as Error).message.replace(/\s+/g, " ").slice(0, 600).replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "•••"));
} finally {
  await opruimen().then(() => log("Server en schijven weggehaald"), (e) => check(false, `Weghalen lukte niet (${(e as Error).message.replace(/\s+/g, " ").slice(0, 200)}); kijk in UpCloud Hub naar een server die met live-vernieuwen begint`));
}
process.exit(ok ? 0 : 1);
