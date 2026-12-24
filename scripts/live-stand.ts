/**
 * Welke servers van "Mijn cloud" staan er bij Hetzner en UpCloud, en luisteren ze al? Alleen lezen, en zonder adressen: het
 * logboek is openbaar. Handig als een reserve niet op tijd klaar is. Draait mee in "Live-test bij een aanbieder".
 */
import net from "node:net";

const CLUSTER = "mijn-cloud";
const open = (host: string, port: number) => new Promise<boolean>((res) => {
  const s = net.connect({ host, port, timeout: 5000 });
  const klaar = (b: boolean) => { s.destroy(); res(b); };
  s.once("connect", () => klaar(true)); s.once("timeout", () => klaar(false)); s.once("error", () => klaar(false));
});
const lees = async (url: string, token: string) => {
  const r = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`antwoordt ${r.status}`);
  return r.json() as Promise<any>;
};

interface Stand { soort: string; plek: string; formaat: string; staat: string; ip?: string }
async function servers(aanbieder: string): Promise<Stand[]> {
  if (aanbieder === "hetzner") {
    const j = await lees(`https://api.hetzner.cloud/v1/servers?label_selector=cluster%3D${CLUSTER}`, process.env.HCLOUD_TOKEN!.trim());
    return j.servers.map((s: any) => ({ soort: s.labels?.kind ?? "?", plek: (s.location ?? s.datacenter?.location)?.name ?? "?", formaat: s.server_type?.name, staat: `${s.status}, gemaakt ${s.created}`, ip: s.public_net?.ipv4?.ip }));
  }
  const kop = process.env.UPCLOUD_TOKEN!.trim(), j = await lees(`https://api.upcloud.com/1.3/server?label=cluster%3D${CLUSTER}`, kop);
  return Promise.all(j.servers.server.map(async (x: any) => {
    const s = (await lees(`https://api.upcloud.com/1.3/server/${x.uuid}`, kop)).server;
    const ip = s.ip_addresses.ip_address.find((i: any) => i.family === "IPv4" && i.access === "public")?.address;
    return { soort: s.labels?.label.find((l: any) => l.key === "kind")?.value ?? "?", plek: s.zone, formaat: s.plan, staat: s.state, ip };
  }));
}

for (const aanbieder of process.argv.slice(2)) {
  try {
    const lijst = await servers(aanbieder);
    console.log(`${aanbieder}: ${lijst.length} server(s) van je cloud`);
    for (const s of lijst) {
      const poorten = s.ip ? await Promise.all([22, 80, 443, 7946].map(async (p) => `${p} ${await open(s.ip!, p) ? "open" : "dicht"}`)) : ["geen adres"];
      console.log(`  ${s.soort} in ${s.plek}, ${s.formaat}: ${s.staat}; poorten: ${poorten.join(", ")}`);
    }
  } catch (e) { console.log(`${aanbieder}: ${(e as Error).message.slice(0, 200)}`); }
}
