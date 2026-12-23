/**
 * Maakt bij UpCloud één kleine server met dezelfde beveiliging als een echte cloud (hostLock, de containers zonder rechten,
 * een versleutelde schijf en de firewall van UpCloud), kijkt van binnen en van buiten of die klopt, en haalt hem weer weg.
 * Kost een paar cent. Draait in GitHub: "Live-test bij een aanbieder" met "beveiliging" aan. Er staan geen gegevens op.
 *
 *   UPCLOUD_TOKEN=… npx tsx scripts/live-beveiliging.ts
 */
import net from "node:net";
import { CONTAINER_LOCK, hostLock } from "../src/cluster/cloudinit.js";
import { UpCloudProvider, upcApi } from "../src/cluster/adapters/upcloud.js";
import { getAdapter } from "../src/cluster/adapters.js";

const token = process.env.UPCLOUD_TOKEN?.trim();
if (!token) { console.log("UPCLOUD_TOKEN ontbreekt"); process.exit(2); }
const CLUSTER = "live-beveiliging", t0 = Date.now();
const log = (s: string) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${s}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let ok = true;
const check = (goed: boolean, wat: string) => { log(`${goed ? "✓" : "✗"} ${wat}`); if (!goed) ok = false; };

const open = (ip: string, port: number) => new Promise<boolean>((res) => {
  const s = net.connect({ host: ip, port, timeout: 5000 });
  const klaar = (b: boolean) => { s.destroy(); res(b); };
  s.once("connect", () => klaar(true)); s.once("timeout", () => klaar(false)); s.once("error", () => klaar(false));
});

// Poort 80: het verslag via Caddy. Poort 8080 laat ufw door, dus alleen de firewall van UpCloud kan die tegenhouden.
const script = `#!/bin/bash
export DEBIAN_FRONTEND=noninteractive
mkdir -p /opt/proef/web /opt/proef/data
trap 'cp /opt/proef/v /opt/proef/web/verslag.txt' EXIT
v() { echo "$1=$2" >> /opt/proef/v; }
set -e
apt-get update -y && apt-get install -y ca-certificates curl ufw chrony unattended-upgrades python3
systemctl enable --now chrony
${hostLock()}
command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh; systemctl restart docker
ufw allow 80/tcp; ufw allow 25/tcp; ufw allow 8080/tcp; ufw --force enable
cat > /opt/proef/docker-compose.yml <<'EOF'
services:
  app:
    image: ghcr.io/renevanes/eigen-cloud:latest
    network_mode: host
    restart: unless-stopped
${CONTAINER_LOCK}
    environment: [DATA_DIR=/data, HTTP_PORT=3000, SMTP_PORT=25, SESSION_SECRET=proef-proef-proef-proef-proef-proef, ICAL_TOKEN=proef-proef-proef]
    volumes: ["/opt/proef/data:/data"]
  caddy:
    image: ghcr.io/renevanes/eigen-caddy:latest
    network_mode: host
    restart: unless-stopped
${CONTAINER_LOCK}
    command: caddy file-server --listen :80 --root /web
    volumes: ["/opt/proef/web:/web:ro"]
EOF
cd /opt/proef && docker compose up -d
(cd /tmp && nohup python3 -m http.server 8080 >/dev/null 2>&1 &)
set +e
for i in $(seq 1 40); do curl -fsS http://127.0.0.1:3000/healthz >/dev/null 2>&1 && break; sleep 3; done
v app "$(curl -fsS http://127.0.0.1:3000/healthz | tr -d ' ')"
v smtp "$(timeout 5 bash -c 'exec 3<>/dev/tcp/127.0.0.1/25; head -c 3 <&3')"
v rechten "$(docker compose exec -T app grep CapEff /proc/1/status | awk '{print $2}')"
v geenextra "$(docker compose exec -T app grep NoNewPrivs /proc/1/status | awk '{print $2}')"
v ssh "$(systemctl is-active ssh.socket ssh.service | sort -u | tr '\\n' ' ')"
v kernel "$(sysctl -n kernel.kptr_restrict kernel.yama.ptrace_scope kernel.kexec_load_disabled | tr '\\n' ' ')"
v updates "$(unattended-upgrade --dry-run --debug 2>&1 | grep -i 'allowed origins' | grep -c Docker)"
v herstart "$(apt-config dump | grep -c 'Automatic-Reboot "true"')"
v docker "$(readlink -f "$(command -v docker)") $(tr -d ' ' < /etc/docker/daemon.json | head -c 60)"
v logs "$(docker info --format '{{.LoggingDriver}} {{.LiveRestoreEnabled}}')"
sleep 60
v dns "$(resolvectl flush-caches; getent hosts upcloud.com >/dev/null && echo ja)"
v tijd "$(chronyc -n sources | grep -c '^\\^\\*')"
v tijdbron "$(chronyc -n sources | grep -c '^\\^') $(ss -Huln | grep -c ':123 ')"
for i in $(ls /sys/class/net | grep -E '^e'); do networkctl renew $i; done; sleep 10
v adres "$(curl -4 -fsS --max-time 15 -o /dev/null https://api.upcloud.com/1.3/ -w '%{http_code}')"
v klaar ja
`;

const p = new UpCloudProvider({ token });
const opruimen = async () => { for (const s of await p.list(CLUSTER)) await p.destroy(s.serverId); };
const vraag = async (pad: string) => (await fetch(`${upcApi()}${pad}`, { headers: { authorization: `Bearer ${token}` } })).json() as Promise<any>;
let los = ""; // de schijf van deze testserver; na 'vernieuwen' hangt hij los en gaat hij niet vanzelf mee weg
try {
  await opruimen();
  const region = "nl-ams1", size = (await getAdapter("upcloud")!.servers!.fetchSizes({ token }, region))[0].size;
  const info = await p.create({ cluster: CLUSTER, nodeId: `b${Date.now().toString(36)}`, kind: "witness", region, size, userData: script });
  log(`Server gemaakt (${size})`);
  const ip = info.ipv4!;
  const server = (await vraag(`/server/${info.serverId}`)).server;
  los = server.storage_devices.storage_device[0].storage;
  const schijf = (await vraag(`/storage/${server.storage_devices.storage_device[0].storage}`)).storage;
  check(schijf.encrypted === "yes", "De schijf is versleuteld");
  const vuur = await p.protect!(info.serverId, [25, 80]), proef = vuur === "proef";
  if (proef) log("○ Proefaccount: UpCloud houdt de firewall zelf op slot. Draai deze test na de storting nog eens");
  else {
    check(vuur === "dicht", "De firewall van UpCloud neemt onze regels over");
    check(await p.protect!(info.serverId, [25, 80]) === "dicht", "Nog een keer verandert niets");
  }
  let tekst = "";
  for (const eind = Date.now() + 15 * 60_000; Date.now() < eind; await sleep(10_000)) {
    tekst = await fetch(`http://${ip}/verslag.txt`, { signal: AbortSignal.timeout(5000) }).then((r) => r.ok ? r.text() : "", () => "");
    if (tekst) break;
  }
  const v = Object.fromEntries(tekst.trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
  check(v.klaar === "ja", "Het opstartscript liep helemaal door");
  check(v.app === '{"ok":true}', `De app draait zonder extra rechten (${v.app})`);
  check(v.smtp === "220", "De app luistert op een lage poort (25)");
  check(v.rechten === "0000000000000400" && v.geenextra === "1", `Rechten van de container: alleen lage poorten (${v.rechten})`);
  check(!/(^| )active/.test(v.ssh ?? "active"), `SSH staat uit (${v.ssh})`);
  check(v.kernel === "2 2 1", `Kernelinstellingen (${v.kernel})`);
  check(v.updates === "1" && v.herstart === "1", `Updates van Ubuntu en Docker gaan vanzelf (${v.updates}, ${v.herstart})`);
  check(v.logs === "local true", `Logboeken zijn begrensd (${v.logs}, ${v.docker})`);
  check(v.dns === "ja" && !!v.adres && v.adres !== "000", `Achter de firewall werken DNS en het adres vernieuwen (${v.dns}, ${v.adres})`);
  // Een proefaccount laat geen antwoorden van tijdservers door; daarna zijn het onze eigen regels die dat moeten doen.
  if (proef) log(`○ Tijdservers bereikbaar tijdens de proef: ${v.tijd === "1" ? "ja" : "nee"} (${v.tijdbron})`);
  else check(v.tijd === "1", `De klok loopt gelijk (${v.tijdbron})`);
  check(await open(ip, 80), "Van buiten: poort 80 is open");
  check(!(await open(ip, 8080)), "Van buiten: poort 8080 houdt UpCloud tegen");
  check(!(await open(ip, 22)), "Van buiten: poort 22 is dicht");
  if (!proef) {
    await p.openFirewall(info.serverId, true);
    let weer = false;
    for (let i = 0; i < 12 && !(weer = await open(ip, 8080)); i++) await sleep(5000);
    check(weer, "De noodknop zet hem weer open");
    check(await p.protect!(info.serverId, [25, 80]) === "open", "Daarna zet de cloud hem niet vanzelf dicht");
  }
  if (process.argv.includes("--vernieuwen")) {
    const oud = await p.rebuild(info.serverId, "vernieuwd", `#!/bin/bash
mkdir -p /srv/w; hostname > /dev/null; test -e /opt/proef && echo oud > /srv/w/nieuw.txt || echo nieuw > /srv/w/nieuw.txt
ufw disable; cd /srv/w && nohup python3 -m http.server 80 >/dev/null 2>&1 &
`);
    log("Schijf vervangen, server start opnieuw");
    const haal = async (pad: string) => fetch(`http://${ip}/${pad}`, { signal: AbortSignal.timeout(5000) }).then((r) => r.ok ? r.text() : "", () => "");
    let nieuw = "";
    for (let i = 0; i < 30 && !(nieuw = (await haal("nieuw.txt")).trim()); i++) await sleep(10_000);
    check(nieuw === "nieuw", `Vernieuwen: zelfde adres, schone schijf, nieuw opstartscript (${nieuw || "geen antwoord"})`);
    const s2 = (await vraag(`/server/${info.serverId}`)).server;
    check((await vraag(`/storage/${s2.storage_devices.storage_device[0].storage}`)).storage.encrypted === "yes", "Vernieuwen: de nieuwe schijf is versleuteld");
    await p.restoreDisk(info.serverId, oud);
    let terug = "";
    for (let i = 0; i < 30 && !(terug = await haal("verslag.txt")); i++) await sleep(10_000);
    check(terug.includes("klaar=ja"), "Vernieuwen: terug naar de oude schijf werkt ook");
  }
} catch (e) {
  check(false, (e as Error).message.slice(0, 300).replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "•••"));
} finally {
  await opruimen().then(() => los ? p.deleteDisk(los) : undefined).then(() => log("Server weggehaald"), (e) => check(false, `Weghalen lukte niet (${(e as Error).message.replace(/\s+/g, " ").slice(0, 200)}); kijk in UpCloud Hub naar een server die met live-beveiliging begint`));
}
process.exit(ok ? 0 : 1);
