/**
 * Een server groter maken (Alle onderdelen). Bij de meeste aanbieders kan een server niet groter worden zonder hem stil te zetten, en een schijf
 * nooit meer kleiner. Daarom doet je cloud het zoals bij Profiel (profiel.ts, `begin`): er komt een grotere server bij op dezelfde plek, die krijgt
 * alles, de hersteltest slaagt, en pas dan gaat de oude weg. Zo is terugdraaien ook gewoon mogelijk.
 */
import { kostenGrens } from "../kostengrens.js";
import { leesKeuzes } from "./aanbiederkeuze.js";
import { getAdapter } from "./adapters.js";
import { adresDomein, adresVanzelf } from "./adreshand.js";
import { RUIMTE, type PlanServer, type Staat } from "./afweging.js";
import { fout } from "./clouds.js";
import { r2 } from "./costs.js";
import { lijst, TOON } from "./prijzen.js";
import { begin, magBeginnen, opslagKosten, staat, voorkeur, zet } from "./profiel.js";
import { schijfBij } from "./schijfmaat.js";
import { houdInhoudBij, schijfNodig } from "./schijfnodig.js";
import type { ClusterService, NodeRow } from "./service.js";

const VERS = 10 * 60_000, AANTAL = 6;
export interface Maatkeuze { size: string; naam: string; cpus: number; ram: number; schijf: number | null; bedrag: number; /** Met een langzamere schijf. */ traag?: true; /** De goedkoopste met een schijf van minstens `doel`. */ past?: true }

/** Je grens per maand, en wat de rest van je cloud kost, met verkeer, vaste kosten en btw. `heel`: van alles is de prijs bekend. `keer`: de btw die nog bij de server komt. null = geen grens. */
export interface Grens { max: number; rest: number; heel: boolean; keer: number }
async function grensBij(svc: ClusterService, n: NodeRow, alle: Staat[]): Promise<Grens | null> {
  const max = kostenGrens((k) => svc.getSetting(k)).bedrag;
  if (max === null) return null;
  const rest = alle.filter((s) => s.nodeId !== n.id && s.provider !== "manual"), { opslag, opslagBekend, verkeerBekend, rest: bij } = await opslagKosten(svc);
  return { max, rest: r2(rest.reduce((a, s) => a + (s.bedrag ?? 0), opslag) * bij.keer + bij.erbij), keer: bij.keer, heel: opslagBekend && verkeerBekend && rest.every((s) => s.bedrag !== null) };
}

/** Alleen een server met je gegevens die je cloud zelf bij een aanbieder maakte. */
export const kanGroter = (svc: ClusterService, n: NodeRow) => n.kind === "data" && n.status === "ready" && n.provider !== "manual" && !!n.server_id && !!n.region && !!svc.cfg.providers[n.provider] && !svc.cfg.providers[n.provider].api && !!getAdapter(n.provider)?.servers;

/** Wat er groter kan op dezelfde plek, het goedkoopste eerst. Met `doel` (GB) staat vooraan wat daar genoeg schijf voor heeft (groeivoorstel.ts). */
export async function groter(svc: ClusterService, n: NodeRow, maxOud = TOON, doel = 0) {
  if (!kanGroter(svc, n)) throw fout(400, "Deze server kan je cloud niet groter maken.");
  const l = await lijst(svc, n.provider, n.region!, maxOud);
  if (!l) throw fout(409, "De prijzen van deze aanbieder zijn nu niet bekend. Probeer het later opnieuw.");
  const alle = staat(svc, leesKeuzes(svc)), oud = alle.find((s) => s.nodeId === n.id)!, nu = l.sizes.find((x) => x.size === n.size), s = getAdapter(n.provider)!.servers!.schijf, velden = svc.cfg.providers[n.provider];
  const cpus = nu?.cpus ?? oud.cpus ?? 0, ram = nu?.ramGb ?? oud.ram ?? 0, vol = schijfNodig(svc)(voorkeur(svc)).nu; void houdInhoudBij(svc);
  // Een server meet zijn schijf iets kleiner dan wat je bestelde.
  const heeft = oud.schijf ? Math.ceil((oud.schijf * 1.04) / 5) * 5 : 0;
  // Een schijf die bij het formaat hoort is in GiB en meet dus juist iets meer; dan telt even groot ook als genoeg.
  const minstens = !s?.kies ? vol : Math.max(vol, s.prijsGb ? heeft : Math.floor((oud.schijf ?? 0) * 0.9));
  const maak = (x: (typeof l.sizes)[number], gb: number): Maatkeuze[] => {
    const d = x.uit || x.monthly === null ? null : schijfBij(s, velden, l.schijf[x.size], gb);
    return d ? [{ size: x.size, naam: x.label || x.size, cpus: x.cpus, ram: x.ramGb, schijf: d.gb ?? null, bedrag: r2(x.monthly! + d.extra + l.bij), ...(x.traag ? { traag: true } : {}) }] : [];
  };
  const sneller = l.sizes.filter((x) => x.size !== n.size && x.cpus >= cpus && x.ramGb >= ram && (x.cpus > cpus || x.ramGb > ram)).flatMap((x) => maak(x, minstens)).sort((a, b) => Number(!!a.traag) - Number(!!b.traag) || a.bedrag - b.bedrag);
  // Van elke combinatie van snelheid en geheugen de goedkoopste, en een duurdere alleen als zijn schijf groter is. Met een langzamere schijf staat apart, achteraan.
  const uniek = sneller.filter((x, i) => !sneller.slice(0, i).some((y) => y.traag === x.traag && y.cpus === x.cpus && y.ram === x.ram && (y.schijf ?? 0) >= (x.schijf ?? 0))).slice(0, AANTAL);
  // Kies je de schijf zelf, dan kan ook alleen die groter. Zit hij bij de prijs in, dan kost de hele schijf niets extra.
  const ruimer = !s?.kies || !nu || !heeft ? [] : s.prijsGb ? RUIMTE.filter((gb) => gb > heeft).flatMap((gb) => maak(nu, gb)) : maak(nu, vol).filter((k) => k.schijf! > heeft);
  // Een langzamere schijf stelt je cloud niet zelf voor, behalve als de server die al heeft.
  const passend = !doel ? [] : l.sizes.filter((x) => x.cpus >= cpus && x.ramGb >= ram && (!x.traag || nu?.traag)).flatMap((x) => maak(x, Math.max(doel, minstens))).filter((k) => k.schijf && k.schijf > (oud.schijf ?? 0)).sort((a, b) => a.bedrag - b.bedrag).slice(0, 1).map((k) => ({ ...k, past: true as const }));
  return { nu: { size: n.size ?? "", cpus, ram, schijf: oud.schijf ?? null, bedrag: oud.bedrag === null ? null : r2(oud.bedrag) }, keuzes: [...passend, ...uniek, ...ruimer], grens: await grensBij(svc, n, alle), hand: !adresVanzelf(svc), domein: !!adresDomein(svc), oud };
}

export async function maakGroter(svc: ClusterService, n: NodeRow, keus: { size: string; schijf: number | null; bedrag: number }, doel = 0) {
  magBeginnen(svc);
  const g = await groter(svc, n, VERS, doel), k = g.keuzes.find((x) => x.size === keus.size && x.schijf === keus.schijf);
  if (!k || k.bedrag > keus.bedrag + 0.5) throw fout(409, "De prijzen zijn net veranderd. Bekijk het nog eens.");
  const nu = staat(svc, leesKeuzes(svc)), v = voorkeur(svc), { opslag } = await opslagKosten(svc);
  const nieuw: PlanServer = { kind: "data", provider: n.provider, naam: g.oud.naam, region: n.region!, stad: g.oud.stad, country: g.oud.country, size: k.size, bedrag: k.bedrag, nodeId: null, cpus: k.cpus, ram: k.ram, ...(k.schijf ? { schijf: k.schijf } : {}) };
  const servers = nu.map((s): PlanServer => (s.nodeId === n.id ? nieuw : s));
  begin(svc, { servers, erbij: [nieuw], weg: nu.filter((s) => s.nodeId === n.id), bedrag: servers.reduce((a, s) => a + (s.bedrag ?? 0), opslag) }, nu, false, v, true);
  // Anders zou je cloud hem uit zichzelf weer kleiner maken.
  if (v?.zelf) zet(svc, "plaats_voorkeur", { ...v, zelf: false });
  if (svc.getSetting("plaats_basis")) svc.setSettingRaw("plaats_basis", "");
  return { zelfUit: !!v?.zelf };
}
