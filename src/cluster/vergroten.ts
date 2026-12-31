/**
 * Een server groter maken (Alle onderdelen). Bij de meeste aanbieders kan een server niet groter worden zonder hem stil te zetten, en een schijf
 * nooit meer kleiner. Daarom doet je cloud het zoals bij Profiel (profiel.ts, `begin`): er komt een grotere server bij op dezelfde plek, die krijgt
 * alles, de hersteltest slaagt, en pas dan gaat de oude weg. Zo is terugdraaien ook gewoon mogelijk.
 */
import { kostenGrens, type Uitgave } from "../kostengrens.js";
import { leesKeuzes } from "./aanbiederkeuze.js";
import { serverStijgt } from "./aangekondigd.js";
import { getAdapter } from "./adapters.js";
import { adresDomein, adresVanzelf } from "./adreshand.js";
import { RUIMTE, type PlanServer, type Staat } from "./afweging.js";
import { fout } from "./clouds.js";
import { r2 } from "./costs.js";
import { dubbelDagen } from "./dubbel.js";
import { lijst, TOON } from "./prijzen.js";
import { begin, magBeginnen, opslagKosten, staat, voorkeur } from "./profiel.js";
import { besteld, schijfBij } from "./schijfmaat.js";
import { houdInhoudBij, schijfNodig } from "./schijfnodig.js";
import { zetVloer } from "./servermaat.js";
import type { ClusterService, NodeRow } from "./service.js";

const VERS = 10 * 60_000, AANTAL = 6;
export interface Maatkeuze { size: string; naam: string; cpus: number; ram: number; schijf: number | null; bedrag: number; /** Met een langzamere schijf. */ traag?: true; /** De goedkoopste met een schijf van minstens `doel`. */ past?: true; /** Zoveel wordt hij volgende maand duurder, als dat al is aangekondigd. */ stijgt?: number }

/** Je grens per maand, en wat de rest van je cloud kost, met verkeer, vaste kosten en btw. `heel`: van alles is de prijs bekend. `keer`: de btw die nog bij de server komt. `stijgt`: wat er bij de rest volgende maand al bij komt (aangekondigd.ts). null = geen grens. */
export interface Grens { max: number; rest: number; heel: boolean; keer: number; stijgt: number }
async function grensBij(svc: ClusterService, n: NodeRow, alle: Staat[]): Promise<Grens | null> {
  const max = kostenGrens((k) => svc.getSetting(k)).bedrag;
  if (max === null) return null;
  const rest = alle.filter((s) => s.nodeId !== n.id && s.provider !== "manual"), { opslag, opslagStijgt, opslagBekend, verkeerBekend, rest: bij } = await opslagKosten(svc);
  return { max, rest: r2(rest.reduce((a, s) => a + (s.bedrag ?? 0), opslag) * bij.keer + bij.erbij), keer: bij.keer, stijgt: r2(rest.reduce((a, s) => a + serverStijgt(svc, s), opslagStijgt) * bij.keer), heel: opslagBekend && verkeerBekend && rest.every((s) => s.bedrag !== null) };
}

/** Alleen een server met je gegevens die je cloud zelf bij een aanbieder maakte. */
export const kanGroter = (svc: ClusterService, n: NodeRow) => n.kind === "data" && n.status === "ready" && n.provider !== "manual" && !!n.server_id && !!n.region && !!svc.cfg.providers[n.provider] && !svc.cfg.providers[n.provider].api && !!getAdapter(n.provider)?.servers;

/** Wat er groter kan op dezelfde plek, het goedkoopste eerst. Met `doel` (GB) staat vooraan wat daar genoeg schijf voor heeft (groeivoorstel.ts); `niet`: formaten die er dan niet bij horen. */
export async function groter(svc: ClusterService, n: NodeRow, maxOud = TOON, doel = 0, niet: string[] = []) {
  if (!kanGroter(svc, n)) throw fout(400, "Deze server kan je cloud niet groter maken.");
  const l = await lijst(svc, n.provider, n.region!, maxOud);
  if (!l) throw fout(409, "De prijzen van deze aanbieder zijn nu niet bekend. Probeer het later opnieuw.");
  const alle = staat(svc, leesKeuzes(svc)), oud = alle.find((s) => s.nodeId === n.id)!, nu = l.sizes.find((x) => x.size === n.size), s = getAdapter(n.provider)!.servers!.schijf, velden = svc.cfg.providers[n.provider];
  const cpus = nu?.cpus ?? oud.cpus ?? 0, ram = nu?.ramGb ?? oud.ram ?? 0, vol = schijfNodig(svc)(voorkeur(svc)).nu; void houdInhoudBij(svc);
  const heeft = oud.schijf ? besteld(oud.schijf) : 0;
  // Een schijf die bij het formaat hoort is in GiB en meet dus juist iets meer; dan telt even groot ook als genoeg.
  const minstens = !s?.kies ? vol : Math.max(vol, s.prijsGb ? heeft : Math.floor((oud.schijf ?? 0) * 0.9));
  const maak = (x: (typeof l.sizes)[number], gb: number): Maatkeuze[] => {
    const d = x.uit || x.monthly === null ? null : schijfBij(s, velden, l.schijf[x.size], gb);
    if (!d) return [];
    const bedrag = r2(x.monthly! + d.extra + l.bij), stijgt = r2(serverStijgt(svc, { provider: n.provider, region: n.region, size: x.size, schijf: d.gb, bedrag }));
    return [{ size: x.size, naam: x.label || x.size, cpus: x.cpus, ram: x.ramGb, schijf: d.gb ?? null, bedrag, ...(stijgt ? { stijgt } : {}), ...(x.traag ? { traag: true } : {}) }];
  };
  const sneller = l.sizes.filter((x) => x.size !== n.size && x.cpus >= cpus && x.ramGb >= ram && (x.cpus > cpus || x.ramGb > ram)).flatMap((x) => maak(x, minstens)).sort((a, b) => Number(!!a.traag) - Number(!!b.traag) || a.bedrag - b.bedrag);
  // Van elke combinatie van snelheid en geheugen de goedkoopste, en een duurdere alleen als zijn schijf groter is. Met een langzamere schijf staat apart, achteraan.
  const uniek = sneller.filter((x, i) => !sneller.slice(0, i).some((y) => y.traag === x.traag && y.cpus === x.cpus && y.ram === x.ram && (y.schijf ?? 0) >= (x.schijf ?? 0))).slice(0, AANTAL);
  // Kies je de schijf zelf, dan kan ook alleen die groter. Zit hij bij de prijs in, dan kost de hele schijf niets extra.
  const ruimer = !s?.kies || !nu || !heeft ? [] : s.prijsGb ? RUIMTE.filter((gb) => gb > heeft).flatMap((gb) => maak(nu, gb)) : maak(nu, vol).filter((k) => k.schijf! > heeft);
  // Een langzamere schijf stelt je cloud niet zelf voor, behalve als de server die al heeft.
  const passend = !doel ? [] : l.sizes.filter((x) => x.cpus >= cpus && x.ramGb >= ram && (!x.traag || nu?.traag) && !niet.includes(x.size)).flatMap((x) => maak(x, Math.max(doel, minstens))).filter((k) => k.schijf && k.schijf > (oud.schijf ?? 0)).sort((a, b) => a.bedrag - b.bedrag).slice(0, 1).map((k) => ({ ...k, past: true as const }));
  const grens = await grensBij(svc, n, alle);
  return { nu: { size: n.size ?? "", cpus, ram, schijf: oud.schijf ?? null, bedrag: oud.bedrag === null ? null : r2(oud.bedrag) }, keuzes: [...passend, ...uniek, ...ruimer], grens, dubbel: oud.bedrag === null || !grens ? null : r2((oud.bedrag * grens.keer * dubbelDagen(vol)) / 30), hand: !adresVanzelf(svc), domein: !!adresDomein(svc), oud };
}

/** Wat je hele cloud met deze maat kost, in de duurste van deze en volgende maand. */
export const samenMet = (g: Grens, k: Pick<Maatkeuze, "bedrag" | "stijgt">) => r2(g.rest + g.stijgt + (k.bedrag + (k.stijgt ?? 0)) * g.keer);
/** Dat bedrag per maand, en wat het eenmalig kost dat de oude en de nieuwe server even naast elkaar draaien. */
export const uitgaveVan = (g: Pick<Awaited<ReturnType<typeof groter>>, "grens" | "dubbel">, k: Pick<Maatkeuze, "bedrag" | "stijgt">): Uitgave => ({ straks: g.grens?.heel ? samenMet(g.grens, k) : null, eenmalig: g.dubbel, ...(g.grens?.stijgt || k.stijgt ? { stijgt: true as const } : {}) });

/** `zelf`: je cloud doet dit uit zichzelf. Vlak voor het begint zegt die functie waarom het toch niet mag, of null. De keuze bij Profiel blijft dan zoals de eigenaar die maakte. */
export async function maakGroter(svc: ClusterService, n: NodeRow, keus: { size: string; schijf: number | null; bedrag: number }, o: { doel?: number; niet?: string[]; zelf?: (u: Uitgave) => string | null } = {}) {
  magBeginnen(svc);
  const g = await groter(svc, n, VERS, o.doel, o.niet), k = g.keuzes.find((x) => x.size === keus.size && x.schijf === keus.schijf);
  if (!k || k.bedrag > keus.bedrag + 0.5) throw fout(409, "De prijzen zijn net veranderd. Bekijk het nog eens.");
  const nu = staat(svc, leesKeuzes(svc)), v = voorkeur(svc), { opslag } = await opslagKosten(svc);
  const nieuw: PlanServer = { kind: "data", provider: n.provider, naam: g.oud.naam, region: n.region!, stad: g.oud.stad, country: g.oud.country, size: k.size, bedrag: k.bedrag, nodeId: null, cpus: k.cpus, ram: k.ram, ...(k.schijf ? { schijf: k.schijf } : {}) };
  const servers = nu.map((s): PlanServer => (s.nodeId === n.id ? nieuw : s));
  const plan = { servers, erbij: [nieuw], weg: nu.filter((s) => s.nodeId === n.id), bedrag: servers.reduce((a, s) => a + (s.bedrag ?? 0), opslag) };
  if (o.zelf) {
    const uitgave = uitgaveVan(g, k), nee = o.zelf(uitgave); if (nee !== null) throw fout(409, nee);
    begin(svc, plan, nu, true, v, true, { uitgave, niet: o.niet }); return { zelfUit: false };
  }
  begin(svc, plan, nu, false, v, true);
  // De maat die hij koos blijft voor deze server staan. De rest van de cloud blijft doen wat hij koos.
  zetVloer(svc, n.id, { size: k.size, schijf: k.schijf, cpus: k.cpus, ram: k.ram });
  if (svc.getSetting("plaats_basis")) svc.setSettingRaw("plaats_basis", "");
  return { zelfUit: false };
}

/** Zo groot moet de schijf minstens blijven: wat erop staat, met 30% vrij, zodat hij niet meteen weer vol raakt. */
export const krimpNodig = (totaal: number, vrij: number) => Math.ceil(((totaal - vrij) / 0.7) / 1e9);

/** Wat er kleiner kan op dezelfde plek. Alleen als het minstens € 3 per maand scheelt, en de schijf daarna nog 30% vrij houdt. */
export async function kleiner(svc: ClusterService, n: NodeRow, nodig: number, maxOud = TOON) {
  if (!kanGroter(svc, n)) throw fout(400, "Deze server kan je cloud niet kleiner maken.");
  const l = await lijst(svc, n.provider, n.region!, maxOud);
  if (!l) throw fout(409, "De prijzen van deze aanbieder zijn nu niet bekend. Probeer het later opnieuw.");
  const alle = staat(svc, leesKeuzes(svc)), oud = alle.find((s) => s.nodeId === n.id)!, nu = l.sizes.find((x) => x.size === n.size), s = getAdapter(n.provider)!.servers!.schijf, velden = svc.cfg.providers[n.provider];
  const cpus = nu?.cpus ?? oud.cpus ?? 0, ram = nu?.ramGb ?? oud.ram ?? 0, heeft = oud.schijf ? besteld(oud.schijf) : 0;
  const maak = (x: (typeof l.sizes)[number], gb: number): Maatkeuze[] => {
    const d = x.uit || x.monthly === null ? null : schijfBij(s, velden, l.schijf[x.size], gb);
    if (!d) return [];
    const bedrag = r2(x.monthly! + d.extra + l.bij), stijgt = r2(serverStijgt(svc, { provider: n.provider, region: n.region, size: x.size, schijf: d.gb, bedrag }));
    return [{ size: x.size, naam: x.label || x.size, cpus: x.cpus, ram: x.ramGb, schijf: d.gb ?? null, bedrag, ...(stijgt ? { stijgt } : {}), ...(x.traag ? { traag: true } : {}) }];
  };
  const alleKeus = !heeft || oud.bedrag === null ? [] : l.sizes.filter((x) => x.cpus >= cpus && x.ramGb >= ram && (!x.traag || nu?.traag)).flatMap((x) => maak(x, nodig)).filter((k) => k.schijf && k.schijf < heeft && k.schijf >= nodig).sort((a, b) => a.bedrag - b.bedrag);
  // Vanzelf alleen als het minstens € 3 per maand scheelt. Met de hand mag hij elke kleinere maat kiezen waar alles nog op past.
  const keuzes = alleKeus.filter((k) => k.bedrag <= oud.bedrag! - 3);
  const grens = await grensBij(svc, n, alle), vol = schijfNodig(svc)(voorkeur(svc)).nu;
  return { nu: { size: n.size ?? "", cpus, ram, schijf: oud.schijf ?? null, bedrag: oud.bedrag === null ? null : r2(oud.bedrag) }, keus: keuzes[0] ?? null, keuzes: alleKeus, grens, dubbel: oud.bedrag === null || !grens ? null : r2((oud.bedrag * grens.keer * dubbelDagen(vol)) / 30), hand: !adresVanzelf(svc), domein: !!adresDomein(svc), oud };
}

/** Een server kleiner maken, op dezelfde manier als groter: eerst een nieuwe ernaast, pas daarna de oude weg. */
export async function maakKleiner(svc: ClusterService, n: NodeRow, keus: { size: string; schijf: number | null; bedrag: number }, nodig: number, zelf?: (u: Uitgave) => string | null) {
  magBeginnen(svc);
  const g = await kleiner(svc, n, nodig, VERS), k = zelf ? g.keus : g.keuzes.find((x) => x.size === keus.size && x.schijf === keus.schijf) ?? null;
  if (!k || k.size !== keus.size || k.schijf !== keus.schijf || k.bedrag > keus.bedrag + 0.5) throw fout(409, "De prijzen zijn net veranderd. Bekijk het nog eens.");
  // Ook vlak voor het begint moet er op de kleinere schijf minstens 30% vrij blijven.
  if (!k.schijf || k.schijf < nodig) throw fout(409, "Op de kleinere schijf blijft dan te weinig vrij. Bekijk het nog eens.");
  const nu = staat(svc, leesKeuzes(svc)), v = voorkeur(svc), { opslag } = await opslagKosten(svc);
  const nieuw: PlanServer = { kind: "data", provider: n.provider, naam: g.oud.naam, region: n.region!, stad: g.oud.stad, country: g.oud.country, size: k.size, bedrag: k.bedrag, nodeId: null, cpus: k.cpus, ram: k.ram, ...(k.schijf ? { schijf: k.schijf } : {}) };
  const servers = nu.map((s): PlanServer => (s.nodeId === n.id ? nieuw : s));
  const plan = { servers, erbij: [nieuw], weg: nu.filter((s) => s.nodeId === n.id), bedrag: servers.reduce((a, s) => a + (s.bedrag ?? 0), opslag) };
  if (zelf) {
    const uitgave = uitgaveVan(g, k), nee = zelf(uitgave); if (nee !== null) throw fout(409, nee);
    begin(svc, plan, nu, true, v, true, { uitgave, krimpen: true }); return;
  }
  begin(svc, plan, nu, false, v, true, { krimpen: true });
  zetVloer(svc, n.id, { size: k.size, schijf: k.schijf, cpus: k.cpus, ram: k.ram });
}
