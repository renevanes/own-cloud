/**
 * Een nagebootste cloud met meer servers bij een aanbieder die niet bestaat: drie met gegevens en twee scheidsrechters. Genoeg om na te gaan welke
 * opdrachten er komen (cluster_jobs); er gaat niets naar buiten. Zet eerst DATA_DIR, en geef `svc` aan setClusterService.
 */
import { getSetting, setSetting, db } from "../../src/db.js";
import { registerAdapter } from "../../src/cluster/adapters.js";
import type { NodeRow } from "../../src/cluster/service.js";

const maat = (size: string, cpus: number, ramGb: number, monthly: number | null) => ({ size, label: size, cpus, ramGb, monthly });

export async function nepCluster(providers: Record<string, Record<string, string>> = { proef: { token: "t" } }) {
  const adapter = { create: () => ({ name: "Proef", restart: async () => {}, country: () => "NL" }) as never };
  registerAdapter({ id: "proef", name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
    regions: [{ id: "a", label: "Aa 1", city: "Aa", country: "NL" }, { id: "b", label: "Bb 1", city: "Bb", country: "NL" }], ...adapter,
    fetchSizes: async () => [maat("klein", 2, 4, 5), maat("snel", 4, 4, 9), maat("groot", 4, 8, 12), maat("mini", 1, 2, 3), maat("geheim", 16, 64, null)], fetchBij: async () => 1,
  } });
  const rij = (id: string, server: string | null, meer: object = {}) => ({ id, name: id, kind: "data", provider: "proef", region: "b", size: "klein", server_id: server, ipv4: null, ipv6: null, api_url: null, status: "ready", country: "NL", monthly_cost: 5, ...meer }) as unknown as NodeRow;
  const nodes: NodeRow[] = [], stil = new Set<string>(), hoofd: string[] = [];
  const past = (waar: string) => (n: NodeRow) => { const s = /status IN \(([^)]*)\)/.exec(waar)?.[1] ?? /status = ('[a-z]+')/.exec(waar)?.[1], k = /kind ?= ?'([a-z]+)'/.exec(waar)?.[1]; return (!s || s.includes(`'${n.status}'`)) && (!k || n.kind === k); };
  const svc = {
    db, self: { id: "n1" }, opslagMaten: [], stores: [{ name: "opslag", config: { name: "opslag", endpoint: "https://opslag.example", bucket: "thuis", region: "a" }, list: async () => [], get: async () => { throw new Error("niets te halen"); } }], lastSnapshotAt: 1000, storeProgress: new Map(), storeFout: new Map(), inArchief: new Map(), elders: new Map(), opslagStil: new Set(), gewonePrijs: () => null, recoveryInfo: () => ({}), blobQueueLength: () => 0, leider: true,
    raft: { isLeader: () => svc.leider, status: () => ({ leaderId: "n1" }), peers: { get: (id: string) => ({ lastContact: stil.has(id) ? 0 : Date.now(), ackSeq: 1 }) }, stemtTelefoon: false, stemtOpslag: false, servers: [], telefoonsEr: () => new Set() }, opslagstemmen: { bekend: () => null },
    getSetting, setSettingRaw: setSetting, nodes: (waar = "") => nodes.filter(past(waar)), event() {}, maakHoofd: (id: string) => { hoofd.push(id); },
    policy: () => ({ placement: [{ provider: "proef", region: "a", size: "klein", country: "NL" }], minDataNodes: 2, witnesses: 1, snapshotEveryHours: 24 }), provider: () => adapter.create(), kostenStand: async () => ({ providers: [] }),
    cfg: { cluster: "thuis", domain: "tech.test", image: {}, providers, dns: [{ type: "desec", name: "dns", token: "y", zone: "tech.test" }], stores: [] },
  } as any;
  /** Terug naar het begin: drie servers met gegevens en twee scheidsrechters, en ze doen allemaal mee. */
  const leeg = () => {
    nodes.splice(0, nodes.length, rij("n1", "s1", { region: "a" }), rij("n2", "s2"), rij("n3", "s3"), rij("w1", "s4", { kind: "witness" }), rij("w2", "s5", { kind: "witness" })); stil.clear(); hoofd.length = 0; svc.leider = true;
    setSetting("node_info", JSON.stringify(Object.fromEntries(nodes.map((n) => [n.id, { version: "1", features: ["herstart-v1"] }]))));
  };
  leeg();
  return { svc, nodes, stil, hoofd, rij, leeg };
}
