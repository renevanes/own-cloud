/**
 * Terugdraaien bij Profiel (profiel.ts): welke servers er weer komen, en of alles daar nog op past. Je cloud groeit intussen door, dus de schijf van toen
 * kan te klein zijn. Dan begint terugdraaien niet, en zegt je cloud welke maat op dezelfde plek de goedkoopste is die wel kan. Kopen doet hij die niet.
 */
import { bovenGrens, type Kostengrens } from "../kostengrens.js";
import type { Rest } from "../kosten.js";
import { getAdapter } from "./adapters.js";
import type { PlanServer, Staat } from "./afweging.js";
import { euro, r2 } from "./costs.js";
import { lijst, type Lijst } from "./prijzen.js";
import { besteld, goedkoopst, schijfBij, STANDAARD } from "./schijfmaat.js";
import type { ClusterService } from "./service.js";

export interface Kosten { staat: Staat[]; opslag: number; opslagBekend: boolean; verkeerBekend: boolean; rest: Rest }
export interface Terug {
  servers: PlanServer[]; erbij: PlanServer[]; weg: Staat[]; bedrag: number;
  /** Waarom het nu niet kan, met de maat die wel past en wat die kost. null = het kan. */
  niet: string | null;
  /** Je cloud komt ermee boven je grens per maand. Dat mag, maar de eigenaar ziet het vooraf. */
  over: string | null;
}
type Schijf = ReturnType<typeof schijven>;

const schijven = (svc: ClusterService, s: PlanServer) => ({ kent: !!svc.cfg.providers[s.provider] && !!getAdapter(s.provider)?.servers, soort: getAdapter(s.provider)?.servers?.schijf, velden: (svc.cfg.providers[s.provider] ?? {}) as Record<string, string> });
/** De schijf (GB) die de server van toen weer krijgt. undefined = onbekend, en dan houden we niets tegen. */
function vanToen(s: PlanServer, { soort, velden }: Schijf, l: Lijst | null): number | undefined {
  if (!soort?.kies) return l?.schijf[s.size] ?? s.schijf;
  const toen = s.schijf ? besteld(s.schijf) : Number(velden.disk ?? velden.diskGb) || STANDAARD;
  // Zit de schijf bij de prijs in, dan krijgt hij hem meteen helemaal.
  return soort.prijsGb ? toen : Math.max(toen, schijfBij(soort, velden, l?.schijf[s.size], 0)?.gb ?? 0);
}
const evenGroot = (a: number, b: number) => Math.abs(a - b) <= 0.06 * Math.max(a, b);

/** `nodig`: zoveel GB schijf heeft je cloud nu nodig (schijfnodig.ts); 0 = elke schijf is genoeg. `dagen`: zo lang draaien oude en nieuwe servers naast elkaar. */
export async function terugStand(svc: ClusterService, vorige: PlanServer[], k: Kosten, o: { nodig: number; grens: Kostengrens; dagen: (weg: Staat[]) => number; maxOud: number }): Promise<Terug> {
  const over = [...k.staat], neem = (past: (x: Staat) => boolean) => { const i = over.findIndex(past); return i < 0 ? undefined : over.splice(i, 1)[0]; };
  const eigen = vorige.map((s) => neem((x) => x.nodeId === s.nodeId)), niet = new Set<string>(), servers: PlanServer[] = [];
  let past = true, kan = true;
  for (const [i, s] of vorige.entries()) {
    const d = schijven(svc, s), l = s.kind === "data" && d.kent ? await lijst(svc, s.provider, s.region, o.maxOud) : null, schijf = s.kind === "data" ? vanToen(s, d, l) : undefined;
    // Kies je de schijf los van het formaat, dan is hetzelfde formaat met een andere schijf een andere server.
    const zelfde = (x: Staat) => !d.soort?.kies || !x.schijf || !s.schijf || evenGroot(x.schijf, s.schijf) || evenGroot(x.schijf, schijf ?? 0);
    const er = eigen[i] ?? neem((x) => x.kind === s.kind && x.provider === s.provider && x.region === s.region && x.size === s.size && (s.kind !== "data" || zelfde(x)));
    if (er) { servers.push(er); continue; }
    const terug: PlanServer = { ...s, nodeId: null, ...(schijf ? { schijf } : {}) };
    if (!o.nodig || !schijf || schijf >= o.nodig) { servers.push(terug); continue; }
    past = false;
    niet.add(`De oude maat heeft een schijf van ${schijf} GB.`).add(`Je cloud heeft nu ongeveer ${o.nodig} GB nodig, met 20% vrij.`);
    const nu = l?.sizes.find((x) => x.size === s.size), eis = { ram: Math.min(nu?.ramGb ?? Infinity, s.ram ?? Infinity), cpus: nu?.cpus ?? s.cpus ?? 0, gb: o.nodig }, waar = s.stad ? `${s.naam} in ${s.stad}` : s.naam;
    // Van een formaat waarvan de schijf niet bekend is, weten we niet of alles erop past.
    const keuze = l?.sizes.filter((x) => d.soort?.kies || l.schijf[x.size] !== undefined) ?? [], zoek = (traag: boolean) => goedkoopst(keuze, d.soort, d.velden, l!.schijf, { ...eis, ram: Number.isFinite(eis.ram) ? eis.ram : 0, traag });
    const m = l && [zoek(false), nu?.traag ? zoek(true) : undefined].filter((x) => x !== undefined).sort((a, b) => a.prijs - b.prijs)[0];
    if (!m) { kan = false; niet.add(keuze.some((x) => x.monthly !== null) ? `Bij ${waar} is er nu geen maat waar alles op past.` : `Je cloud weet niet welke maat wel past, want de maten en prijzen van ${s.naam} zijn nu niet bekend.`); continue; }
    const bedrag = r2(m.prijs + l!.bij);
    niet.add(`De kleinste maat die wel past bij ${waar} is ${m.label || m.size}, met een schijf van ${m.gb} GB, voor ongeveer ${euro(bedrag)} per maand.`);
    servers.push({ ...terug, size: m.size, cpus: m.cpus, ram: m.ramGb, schijf: m.gb, bedrag });
  }
  const weg = over.filter((s) => !s.vast), alle = [...servers, ...over.filter((s) => s.vast)], erbij = alle.filter((s) => !s.nodeId), bedrag = alle.reduce((a, s) => a + (s.bedrag ?? 0), k.opslag);
  const bekend = k.opslagBekend && k.verkeerBekend && alle.every((s) => s.bedrag !== null), dubbel = !erbij.length ? 0 : weg.some((s) => s.bedrag === null) ? null : r2((weg.reduce((a, s) => a + s.bedrag!, 0) * k.rest.keer * o.dagen(weg)) / 30);
  const boven = kan ? bovenGrens(o.grens, { straks: bekend ? r2(bedrag * k.rest.keer + k.rest.erbij) : null, eenmalig: dubbel }) : null;
  return { servers: alle, erbij, weg, bedrag, over: past ? boven : null, niet: past ? null : ["Terugdraaien kan nu niet, want alles past niet meer op de oude maat.", ...niet, ...(boven ? [boven] : []), "Er verandert niets aan je cloud."].join(" ") };
}
