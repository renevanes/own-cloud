/**
 * Bijwerken met een tijdelijke extra server (`extra` in bijwerktijd.ts). Er komt een nieuwe server bij die meteen de nieuwe versie draait, in
 * hetzelfde datacenter als de hoofdserver of bij een andere cloud. Heeft hij alles, dan neemt hij de leiding over en draait hij zo nodig proef
 * (proef.ts); daarna gaan de eigen servers één voor één mee, krijgt de hoofdserver de leiding terug en verdwijnt de extra server weer.
 * Bezoekers blijven bij de eigen servers binnenkomen, dus het adres (DNS) hoeft niet te veranderen.
 *
 *  - Heeft de cloud geen scheidsrechter, dan komt er tijdelijk ook een bij: met twee servers mag er anders geen enkele stilstaan.
 *  - Lukt het maken niet, of kunnen de andere servers hem niet bereiken, dan gaat de update gewoon op de eigen servers.
 *  - Opruimen staat los van de update-taak (`ruimExtraOp`), zodat er nooit een server blijft staan die geld kost, ook niet na een fout.
 *  - Hooguit eens per week (`extraElke`: ook een maand of drie dagen): elke nieuwe server vraagt een eigen certificaat, en daarvan geeft Let's Encrypt er vijf per week voor dezelfde naam.
 */
import { maakAgent, request } from "../verkeer.js";
import { toegestaan } from "./aanbiederkeuze.js";
import { plekkenAan } from "./aanbiedereigen.js";
import { magNieuweServer, nieuweServers } from "./geenieuwe.js";
import { lastSeq } from "./changelog.js";
import type { Placement } from "./config.js";
import { place } from "./places.js";
import type { ClusterService, NodeRow } from "./service.js";
import { noteerTijdelijk } from "./tijdelijk.js";
import { magNieuw } from "./toets/eisen.js";

export type ExtraKeuze = "" | "zelfde" | "ander";
export const EXTRA_KEUZES: ExtraKeuze[] = ["", "zelfde", "ander"];
const INST = "update_extra", LAATST = "update_extra_laatst", DAG = 86400_000, MAX = 3 * DAG;
/** Bij de update-taak: de taken die de servers maken, en later de extra server zelf. */
export interface Extra { van: string; taken: string[]; sinds: number; id?: string }

function lees<T>(svc: ClusterService, k: string): T | null { try { return JSON.parse(svc.getSetting(k) || "null") as T | null; } catch { return null; } }

/** Waar de extra server komt, of null als het daar niet kan. `ander`: een andere cloud dan die van de hoofdserver, het liefst een zonder eigen server. */
export function plekVoor(svc: ClusterService, keuze: ExtraKeuze, hoofd: NodeRow | undefined): Placement | null {
  if (!keuze || !hoofd) return null;
  const heeft = (id: string) => id !== "manual" && !!svc.cfg.providers[id];
  if (keuze === "zelfde") return heeft(hoofd.provider) && hoofd.region && hoofd.size && magNieuweServer(hoofd.provider, hoofd.region, "data") ? { provider: hoofd.provider, region: hoofd.region, size: hoofd.size, country: hoofd.country ?? undefined } as Placement : null;
  const bezet = new Set(svc.nodes("status = 'ready' AND kind = 'data'").map((n) => n.provider));
  return nieuweServers(plekkenAan(toegestaan(magNieuw(svc), svc.policy().placement)), "data").filter((p) => (!p.kind || p.kind === "data") && p.provider !== hoofd.provider && heeft(p.provider))
    .sort((a, b) => Number(bezet.has(a.provider)) - Number(bezet.has(b.provider)))[0] ?? null;
}

/** Mag het deze keer met een extra server? `elke`: hooguit eens per zoveel dagen. */
export const magWeer = (svc: ClusterService, elke: number, nu = Date.now()) => nu - Number(svc.getSetting(LAATST) || 0) >= elke * DAG;

/** Vraagt de extra server aan. null: niet gekozen, of het kan nu niet; dan gaat de update op de eigen servers. */
export async function vraagExtra(svc: ClusterService, keuze: ExtraKeuze, elke: number, job: string): Promise<Extra | null> {
  if (!keuze) return null;
  if (!magWeer(svc, elke)) { svc.event("update", "Er was kort geleden al een update met een extra server; deze gaat op je eigen servers"); return null; }
  const zelf = svc.nodes("status = 'ready'").find((n) => n.id === svc.self.id), plek = plekVoor(svc, keuze, zelf);
  if (!plek) { svc.event("update", keuze === "ander" ? "Er is geen andere cloud waar een extra server kan komen; de update gaat op je eigen servers" : "Bij deze cloud kan geen extra server komen; de update gaat op je eigen servers", "warn"); return null; }
  const { createJob, choosePlacement } = await import("./jobs.js"), nu = Date.now();
  const taken = [createJob(svc, "spawn", { kind: "data", provider: plek.provider, region: plek.region, size: plek.size, country: plek.country, disk: plek.disk })];
  if (!svc.nodes("status = 'ready' AND kind = 'witness'").length && svc.nodes("status = 'ready' AND kind = 'data'").length === 1) {
    const w = choosePlacement(svc, "witness") ?? plek;
    taken.push(createJob(svc, "spawn", { kind: "witness", provider: w.provider, region: w.region, size: w.size, country: w.country }));
  }
  svc.setSettingRaw(INST, JSON.stringify({ job, taken, sinds: nu })); svc.setSettingRaw(LAATST, String(nu));
  svc.event("update", `Eerst komt er een tijdelijke extra server in ${place(plek)}, met de nieuwe versie`);
  return { van: svc.self.id, taken, sinds: nu };
}

/** Hoe het met het maken staat: nog bezig, mislukt, of de extra server die klaar is. */
export function gemaakt(svc: ClusterService, e: Extra): "bezig" | "mislukt" | NodeRow {
  const rij = e.taken.map((id) => svc.db!.prepare("SELECT status, state FROM cluster_jobs WHERE id = ?").get(id) as { status: string; state: string } | undefined);
  if (rij.some((r) => !r || r.status === "failed")) return "mislukt";
  if (rij.some((r) => r!.status !== "done")) return "bezig";
  return svc.nodes("status = 'ready' AND kind = 'data'").find((n) => n.id === JSON.parse(rij[0]!.state).nodeId) ?? "mislukt";
}

/** Komen de andere servers er met een geldig certificaat binnen? Anders zouden bezoekers een fout zien zodra hij leidt. */
export async function bereikbaar(svc: ClusterService, n: NodeRow): Promise<boolean> {
  if (!n.api_url) return false;
  const servername = svc.cfg.apiServername ?? (svc.cfg.domain ? `cloud.${svc.cfg.domain}` : undefined), agent = maakAgent({ connect: servername ? { servername } : {} });
  try {
    const r = await request(`${n.api_url.replace(/\/$/, "")}/healthz`, { dispatcher: agent, headers: servername ? { host: servername } : {}, headersTimeout: 5000, bodyTimeout: 5000, signal: AbortSignal.timeout(8000) });
    await r.body.dump(); return r.statusCode < 500;
  } catch { return false; } finally { void agent.close().catch(() => {}); }
}

const nodeVan = (svc: ClusterService, taak: string) => { try { return (JSON.parse((svc.db!.prepare("SELECT state FROM cluster_jobs WHERE id = ?").get(taak) as { state: string } | undefined)?.state ?? "{}") as { nodeId?: string }).nodeId ?? ""; } catch { return ""; } };
/** De extra servers die er nu staan of in aanbouw zijn. Ze horen niet bij wat je cloud elke maand kost. */
export const extraServers = (svc: ClusterService) => new Set((lees<{ taken: string[] }>(svc, INST)?.taken ?? []).map((t) => nodeVan(svc, t)).filter(Boolean));
/** Alle extra servers zijn weg: schrijf op wat ze kostten. Een aanbieder rekent elk begonnen uur. */
function noteerKosten(svc: ClusterService, ids: string[]) {
  for (const id of ids) {
    const n = svc.nodes("status IN ('removed','failed')").find((x) => x.id === id), prijs = n?.server_id ? svc.serverKost(n) : null;
    if (n && prijs !== null) noteerTijdelijk(svc, { at: n.updated, aanbieder: n.provider, wat: "update", bedrag: (Math.max(1, Math.ceil((n.updated - n.created) / 3600e3)) * prijs) / 730 });
  }
}

/**
 * Elke halve minuut op de leider: is de update voorbij (of duurt hij veel te lang), dan gaan de extra servers weg. Een dataserver alleen als
 * een andere dataserver alles heeft.
 */
export async function ruimExtraOp(svc: ClusterService, nu = Date.now()) {
  const e = lees<{ job: string; taken: string[]; sinds: number }>(svc, INST);
  if (!e) return;
  const taak = (id: string) => svc.db!.prepare("SELECT status, state FROM cluster_jobs WHERE id = ?").get(id) as { status: string; state: string } | undefined;
  const open = (s?: string) => s === "pending" || s === "running";
  if (open(taak(e.job)?.status) && nu - e.sinds < MAX) return;
  if (e.taken.some((id) => open(taak(id)?.status))) return; // een server in aanbouw wordt klaar, of ruimt zichzelf op
  const ids = e.taken.map((id) => nodeVan(svc, id)), over = ids.flatMap((id) => svc.nodes().filter((n) => n.id === id));
  if (!over.length) { noteerKosten(svc, ids); svc.setSettingRaw(INST, ""); return; }
  if (svc.db!.prepare("SELECT 1 FROM cluster_jobs WHERE status IN ('pending','running') AND type IN ('remove','move','update')").get()) return;
  // Eerst de dataserver: zolang de scheidsrechter er is, blijft er een meerderheid.
  const n = over.sort((a, b) => a.kind.localeCompare(b.kind))[0], extra = new Set(over.map((x) => x.id)), last = lastSeq(svc.db!);
  const heeftAlles = (x: NodeRow) => { const p = svc.raft.peers.get(x.id); return x.id === svc.self.id || (!!p && nu - p.lastContact < 10_000 && p.ackSeq >= last - 100); };
  if (n.kind === "data" && !svc.nodes("status = 'ready' AND kind = 'data'").some((x) => !extra.has(x.id) && heeftAlles(x))) return;
  const { createJob } = await import("./jobs.js");
  createJob(svc, "remove", { nodeId: n.id });
  svc.event("update", `De tijdelijke server in ${place(n)} gaat weer weg`);
}

/** Wat het ongeveer kost: een uur lang een server zoals de hoofdserver. null = de prijs is niet bekend. */
export const kostPerKeer = (svc: ClusterService) => { const m = svc.nodes("status = 'ready' AND kind = 'data'").find((n) => n.id === (svc.getSetting("cluster_hoofd") || svc.self.id))?.monthly_cost; return m ? m / 730 : null; };
