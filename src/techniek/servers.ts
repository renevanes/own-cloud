/**
 * Wat een technisch beheerder met de servers kan. Hij kiest nooit zelf een aanbieder, plek of formaat: een nieuwe server komt waar het profiel van de
 * eigenaar dat zegt, vervangen gebeurt op dezelfde plek, en weghalen kan alleen als er genoeg over blijft. Een sleutel van een aanbieder ziet hij nooit.
 */
import { getAdapter } from "../cluster/adapters.js";
import { beheerd, fout, LEVEND } from "../cluster/clouds.js";
import { r2 } from "../cluster/costs.js";
import { waaromNiet as geenHerstart } from "../cluster/herstart.js";
import { choosePlacement, createJob } from "../cluster/jobs.js";
import { geenNieuweServer } from "../cluster/geenieuwe.js";
import { place, waar } from "../cluster/places.js";
import { lijst, prijsBij, serverPrijs, TOON } from "../cluster/prijzen.js";
import { schijfBij } from "../cluster/schijfmaat.js";
import type { ClusterService, NodeRow } from "../cluster/service.js";
import { nodeInfos } from "../cluster/updates.js";
import { groter, kanGroter, maakGroter, type Maatkeuze } from "../cluster/vergroten.js";
import { VERSION } from "../version.js";

const STIL = 30_000, VERS = 10 * 60_000;
export type Kind = "data" | "witness";
/** Wat er per server kan. Een zin: dit kan nu niet, en waarom. Staat het er niet in, dan past het niet bij deze server. */
export type Kan = Partial<Record<"herstart" | "hoofd" | "vernieuw" | "groter" | "weg", string | true>>;

const antwoordt = (svc: ClusterService, n: NodeRow, nu: number) => n.id === svc.self.id || nu - (svc.raft.peers.get(n.id)?.lastContact ?? 0) < STIL;
const bezig = (svc: ClusterService) => (svc.db!.prepare("SELECT 1 FROM cluster_jobs WHERE status IN ('pending','running') AND type NOT IN ('drill','snapshot')").get() ? "Je servers zijn nog ergens mee bezig. Probeer het over een paar minuten opnieuw." : null);
/** Een server die je cloud zelf bij een aanbieder maakte, met een sleutel die er nog is. */
const eigenGemaakt = (svc: ClusterService, n: NodeRow) => n.provider !== "manual" && !!n.server_id && !!n.region && !!n.size && !!svc.cfg.providers[n.provider];

/** Weghalen kan alleen wat over is: de eigenaar koos hoeveel servers er minstens zijn, en twee met gegevens is altijd het minste. */
function magWeg(svc: ClusterService, n: NodeRow, nu: number): string | null {
  const pol = svc.policy(), stemt = !!(svc.raft.stemtTelefoon || svc.raft.stemtOpslag);
  const blijft = svc.nodes("status = 'ready'").filter((x) => x.id !== n.id && x.kind === n.kind && antwoordt(svc, x, nu)).length;
  const nodig = n.kind === "data" ? Math.max(2, pol.minDataNodes ?? 0) : Math.max(stemt ? 0 : 1, pol.witnesses ?? 0);
  return blijft >= nodig ? null : "De cloud heeft deze server nodig. Weghalen kan alleen de eigenaar.";
}

function kan(svc: ClusterService, n: NodeRow, leider: string | null, nu: number): Kan {
  if (n.status !== "ready") return {};
  const druk = bezig(svc), ja = (waarom: string | null) => waarom ?? true, eigen = eigenGemaakt(svc, n);
  return {
    herstart: ja(geenHerstart(svc, n, nu)),
    ...(n.kind === "data" && n.id !== leider ? { hoofd: ja(antwoordt(svc, n, nu) ? druk : "Deze server geeft nu geen antwoord.") } : {}),
    ...(eigen ? { vernieuw: ja(druk) } : {}),
    ...(kanGroter(svc, n) ? { groter: ja(druk) } : {}),
    ...(eigen ? { weg: ja(druk ?? magWeg(svc, n, nu)) } : {}),
  };
}

export function servers(svc: ClusterService, nu = Date.now()) {
  const leider = svc.raft.status().leaderId ?? null, infos = nodeInfos(svc), vast = beheerd(svc);
  return svc.nodes(LEVEND).map((n) => {
    const prijs = serverPrijs(svc, n);
    return {
      id: n.id, naam: place(n), plek: waar(n), soort: n.kind, hoofd: n.id === leider, eigen: n.provider === "manual",
      stand: n.status !== "ready" ? "komt" as const : antwoordt(svc, n, nu) ? "goed" as const : "stil" as const, versie: n.id === svc.self.id ? VERSION() : infos[n.id]?.version ?? null,
      bedrag: prijs === null ? null : n.provider === "manual" ? 0 : r2(prijs + prijsBij(svc, n.provider, n.region)), kan: vast ? {} : kan(svc, n, leider, nu),
    };
  });
}

/** De server waar het om gaat, als dit er nu mee kan. */
function een(svc: ClusterService, id: string | undefined, wat: keyof Kan, nu = Date.now()): NodeRow {
  if (beheerd(svc)) throw fout(409, "De aanbieder regelt de servers van deze cloud.");
  if (svc.getSetting("cluster_mode") === "sleeping") throw fout(409, "Je cloud slaapt. Maak hem eerst wakker.");
  const n = svc.nodes(LEVEND).find((x) => x.id === id);
  if (!n) throw fout(404, "Deze server is er niet meer.");
  const mag = kan(svc, n, svc.raft.status().leaderId ?? null, nu)[wat];
  if (mag !== true) throw fout(409, mag ?? "Dit kan niet met deze server.");
  return n;
}

export function herstart(svc: ClusterService, id?: string) { const n = een(svc, id, "herstart"); createJob(svc, "herstart", { nodeId: n.id }); return place(n); }
export function hoofd(svc: ClusterService, id?: string) { const n = een(svc, id, "hoofd"); svc.maakHoofd(n.id); return place(n); }
export function weg(svc: ClusterService, id?: string) { const n = een(svc, id, "weg"); createJob(svc, "remove", { nodeId: n.id }); return place(n); }
/** Een nieuwe server op dezelfde plek; pas als die klaar is gaat de oude weg. */
export function vernieuw(svc: ClusterService, id?: string) {
  const n = een(svc, id, "vernieuw");
  const nee = n.region ? geenNieuweServer(n.provider, n.region, n.kind) : null;
  if (nee) throw fout(409, nee);
  createJob(svc, "move", { nodeId: n.id, to: { provider: n.provider, region: n.region, size: n.size, ...(n.country ? { country: n.country } : {}), kind: n.kind } });
  return place(n);
}

/** Waar een nieuwe server zou komen en wat hij kost. De plek volgt het profiel; zonder prijs kan alleen de eigenaar het. */
export async function erbij(svc: ClusterService, soort: Kind, maxOud = TOON) {
  if (beheerd(svc)) throw fout(409, "De aanbieder regelt de servers van deze cloud.");
  const p = choosePlacement(svc, soort);
  if (!p) throw fout(409, "Er is nu geen plek waar een server bij mag. De eigenaar kiest dat bij Profiel.");
  const l = await lijst(svc, p.provider, p.region, maxOud), s = l?.sizes.find((x) => x.size === p.size && !x.uit);
  const schijf = p.disk && l ? schijfBij(getAdapter(p.provider)?.servers?.schijf, svc.cfg.providers[p.provider] as Record<string, string>, l.schijf[p.size], p.disk) : null;
  return { p, plek: waar(p), bedrag: l && typeof s?.monthly === "number" ? r2(s.monthly + l.bij + (schijf?.extra ?? 0)) : null };
}
export async function zetErbij(svc: ClusterService, soort: Kind, bedrag: number | undefined, reserveer: (n: number | null) => { terug: () => void }) {
  if (svc.getSetting("cluster_mode") === "sleeping") throw fout(409, "Je cloud slaapt. Maak hem eerst wakker.");
  const e = await erbij(svc, soort, VERS), druk = bezig(svc);
  if (druk) throw fout(409, druk);
  if (e.bedrag !== null && (bedrag === undefined || e.bedrag > bedrag + 0.5)) throw fout(409, "De prijzen zijn net veranderd. Bekijk het nog eens.");
  const r = reserveer(e.bedrag);
  try { createJob(svc, "spawn", { kind: soort, provider: e.p.provider, region: e.p.region, size: e.p.size, country: e.p.country, disk: e.p.disk }); } catch (fout) { r.terug(); throw fout; }
  return e;
}

export async function groterKeuzes(svc: ClusterService, id: string) {
  const n = een(svc, id, "groter"), g = await groter(svc, n), was = g.nu.bedrag;
  return { naam: place(n), nu: g.nu, keuzes: g.keuzes.map((k: Maatkeuze) => ({ ...k, erbij: was === null ? null : r2(k.bedrag - was) })) };
}
export async function zetGroter(svc: ClusterService, id: string | undefined, keus: { size: string; schijf: number | null; bedrag: number }, reserveer: (n: number | null) => { terug: () => void }) {
  const n = een(svc, id, "groter"), naam = place(n), k = (await groterKeuzes(svc, n.id)).keuzes.find((x) => x.size === keus.size && x.schijf === keus.schijf);
  if (!k) throw fout(409, "De prijzen zijn net veranderd. Bekijk het nog eens.");
  const r = reserveer(k.erbij);
  try { return { naam, ...(await maakGroter(svc, n, keus)) }; } catch (e) { r.terug(); throw e; }
}
