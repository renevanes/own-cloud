/**
 * Is je cloud echt weg? Beheer mag dat niet te snel zeggen, want daarna begint hij misschien ergens anders. En ook niet te laat: dan kan de eigenaar
 * juist als het nodig is niet verder.
 *
 *  - Een server die antwoordt is nog geen werkende cloud. Zijn alle dataservers weg, dan blijft de scheidsrechter gewoon antwoorden, en één dataserver
 *    zonder meerderheid neemt niets aan. Het gaat er dus om of iemand een leider heeft.
 *  - Geen antwoord is nog geen kapotte cloud. Beheer praat met je servers over een eigen poort, en op sommige netwerken (werk, hotel) komt alleen gewoon
 *    webverkeer erdoor. Daarom ook kijken op het webadres.
 *
 * Ook voor de console in de app, dus zonder bestanden en zonder database.
 */
import { grens } from "../grens.js";
import { request } from "../verkeer.js";
import { sleep } from "./adapters/http.js";
import type { Manifest } from "./admin.js";
import { keysFor, type ClusterConfig } from "./config.js";
import type { RaftStatus } from "./raft.js";
import { rpc } from "./transport.js";

/** `half`: er is nog een dataserver, maar geen leider. `dicht`: hij draait, alleen kan Beheer er vanaf hier niet bij. */
export type Bereik = "draait" | "half" | "dicht" | "weg";
/** Zo kort geleden moet een server zijn leider nog gehoord hebben; overnemen duurt hooguit een halve minuut. */
const GEHOORD = 20_000;

const vraag = async (url: string, ms: number) => {
  try { const r = await request(url, { signal: grens(ms) }), j = await r.body.json() as { ok?: boolean; bezig?: string; opgevolgd?: boolean }; return r.statusCode === 200 && j.ok === true ? j : null; } catch { return null; }
};
/** Antwoordt je cloud op zijn gewone webadres? Een oude server die op slot staat telt niet. */
export const opWebadres = async (url: string | null) => { const j = url ? await vraag(`${url}/healthz`, 5000) : null; return !!j && !j.opgevolgd; };

type Antwoord = "leider" | "los" | "oud" | "niets";
async function vanServer(sleutel: Buffer, url: string, data: boolean): Promise<Antwoord> {
  const st = await rpc<Partial<RaftStatus>>(sleutel, url, { type: "status" }, 3000).catch(() => null);
  if (!st) return (await vraag(`${url}/cluster/health`, 3000))?.bezig === "herstel" ? "leider" : "niets"; // hij haalt zijn gegevens terug (opstart.ts)
  if (st.opgevolgd) return "oud";
  if (st.role === "leader") return "leider";
  // Een scheidsrechter onthoudt zijn laatste leider ook als die al dagen weg is. Een oudere versie zegt niet hoelang geleden dat was.
  if (st.leaderId && (st.gehoord === undefined ? data : st.gehoord < GEHOORD)) return "leider";
  return data ? "los" : "niets";
}

/** `wachtMs`: zo lang krijgt een cloud zonder leider om er zelf een te kiezen. Geef dat mee vlak voordat er echt iets begint. */
export async function bereik(c: ClusterConfig, m: Pick<Manifest, "nodes"> | null, webadres: string | null, wachtMs = 0, extra: string[] = []): Promise<Bereik> {
  const sleutel = keysFor(c).cluster, eind = Date.now() + wachtMs, servers = new Map(extra.map((u) => [u, true]));
  for (const n of m?.nodes ?? []) if (n.status !== "removed") servers.set(n.clusterUrl ?? `http://${n.ipv4}:${c.clusterPort}`, n.kind === "data");
  for (;;) {
    const l = await Promise.all([...servers].map(([url, data]) => vanServer(sleutel, url, data)));
    if (l.includes("leider")) return "draait";
    if (!l.includes("los")) return !l.includes("oud") && (await opWebadres(webadres)) ? "dicht" : "weg";
    if (Date.now() >= eind) return "half";
    await sleep(2000);
  }
}
