/**
 * Welke opslag mee mag beslissen (stem.ts). De eigenaar zet het aan voor al zijn opslag tegelijk; je cloud kiest daaruit de beste plek (plaats.ts). Dat
 * verandert als de leiding wisselt.
 */
import { opslagPlek, plekNaam } from "../../zekerheid/opslagplek.js";
import type { Plek } from "../../zekerheid/plekken.js";
import { adapters } from "../adapters.js";
import type { Member } from "../config.js";
import { eigenPlek } from "../eigeneisen.js";
import { runtime } from "../runtime.js";
import type { ClusterService } from "../service.js";
import type { ObjectStore } from "../stores.js";
import { BELOOFD } from "./beloofd.js";
import { staatBij, valtMetReserve, type Serverplek, type Stemplek } from "./plaats.js";
import type { Reden } from "./proef.js";
import { kanVoorwaardelijk } from "./stemmen.js";

/** Een server van voor deze versie bereikt de opslag niet als stem. Zolang er zo een meedoet, beslist er geen opslag mee. */
export const OPSLAG_FEATURE = "opslag-scheids-v1";
const SLEUTEL = "opslag_scheids";
export const opslagAan = (svc: Pick<ClusterService, "getSetting">) => svc.getSetting(SLEUTEL) === "1";
export const zetOpslagAan = (svc: Pick<ClusterService, "setSettingRaw">, aan: boolean) => { svc.setSettingRaw(SLEUTEL, aan ? "1" : ""); kort = null; };
/** De eigenaar wil het opnieuw proberen: elke server doet de proef dan nog eens als die eerder mislukte, en wacht niet tot morgen. */
export const vraagProef = (svc: Pick<ClusterService, "setSettingRaw">) => svc.setSettingRaw("opslag_proef", String(Date.now()));
export const proefGevraagd = (svc: Pick<ClusterService, "getSetting">) => Number(svc.getSetting("opslag_proef")) || 0;
export const stemId = (naam: string) => `opslag-${naam}`;

/** `soort`: een map of schijf, geen opslag waar je dit aan kunt vragen. `belofte`: de aanbieder zegt niet dat dit altijd klopt. `reserve`: staat op dezelfde plek als je reserve. */
export type Niet = "soort" | "belofte" | "reserve";
export interface Kandidaat { id: string; opslag: ObjectStore; plek: Plek; niet: Niet | null; /** Staat hij bij dezelfde aanbieder als je hoofdserver? Dan alleen als er geen betere is. */ bijHoofd: boolean }

const belooft = (opslag: ObjectStore, plek: Plek) => !!opslag.config.eigen || !!BELOOFD[plek.cloud ?? ""];
/**
 * Bij een oefening (oefening/): mag de opslag met de tijdelijke map daar de derde stem zijn? Je eigen cloud vraagt het, want alleen die weet waar de opslag
 * staat. De tijdelijke servers doen daarna zelf de proef, zoals altijd.
 */
export const kanBijOefening = (svc: ClusterService, opslag: ObjectStore) => kanVoorwaardelijk(opslag) && belooft(opslag, opslagPlek(svc, opslag.config, []));
export function kandidaten(svc: ClusterService): Kandidaat[] {
  const nodes = svc.nodes("status = 'ready' AND kind = 'data'"), leider = svc.raft.leaderId, alle = adapters();
  const servers = nodes.map((n) => ({ id: n.id, ip: n.ipv4, provider: n.provider, stad: alle.find((a) => a.id === n.provider)?.servers?.regions.find((r) => r.id === n.region)?.city ?? eigenPlek(n, nodes) }));
  const hoofd = servers.find((n) => n.id === leider), andere = servers.filter((n) => n.id !== leider);
  return svc.stores.map((opslag) => {
    const plek = opslagPlek(svc, opslag.config, nodes, alle), hier: Stemplek = { provider: plek.cloud, stad: plek.stad };
    // Een eigen machine met opslag is dezelfde plek als een server achter hetzelfde internetadres.
    const bij = (p: Stemplek, s: Serverplek & { ip?: string | null }) => (opslag.config.eigen ? !!s.ip && !!opslag.config.endpoint?.includes(`//${s.ip}:`) : staatBij(p, s));
    const niet: Niet | null = !kanVoorwaardelijk(opslag) ? "soort" : !svc.cfg.oefening && !belooft(opslag, plek) ? "belofte" : andere.some((s) => valtMetReserve(hier, hoofd, s, bij)) ? "reserve" : null;
    return { id: stemId(opslag.name), opslag, plek, niet, bijHoofd: !!hoofd && bij(hier, hoofd) };
  });
}

let kort: { svc: ClusterService; tot: number; leider: string | null; l: Member[] } | null = null;
/** Als lid van het cluster (raft.ts). De leider vraagt dit elke hartslag; een paar tellen oud is goed genoeg. */
export function opslagLeden(svc: ClusterService): Member[] {
  if (!opslagAan(svc)) return [];
  const leider = svc.raft.leaderId;
  if (kort?.svc !== svc || Date.now() > kort.tot || kort.leider !== leider) kort = {
    svc, tot: Date.now() + 5000, leider,
    l: !svc.cfg.oefening && runtime.featureMissing(OPSLAG_FEATURE) ? [] : kandidaten(svc).filter((k) => !k.niet).map((k) => ({ id: k.id, kind: "witness", clusterUrl: `opslag:${k.opslag.name}`, voter: false, telefoon: true, opslag: k.opslag.name, rang: k.bijHoofd ? 1 : 0 })),
  };
  return kort.l;
}

/** Wat deze server in de gaten houdt: alles wat mee zou kunnen doen (de leiding kan wisselen), en wat nu nog meetelt. */
export const stembronnen = (svc: ClusterService) => svc.stores.map((opslag) => ({ id: stemId(opslag.name), opslag }))
  .filter(({ id, opslag }) => svc.raft.telt(id) || (opslagAan(svc) && (!!svc.cfg.oefening || belooft(opslag, opslagPlek(svc, opslag.config, [])))));

/** Voor de afweging van Profiel: staat het aan, is er een te bereiken, en welke plekken zijn er? Zonder de opslag die bij de proef niet goed genoeg bleek. */
export function opslagstand(svc: ClusterService, plekken: (opslag: string) => boolean = () => true) {
  if (!svc.cfg.stores.length) return { aan: opslagAan(svc), klaar: false, plekken: [] };
  const l = kandidaten(svc).filter((k) => (!k.niet || k.niet === "reserve") && svc.opslagstemmen.bekend(k.opslag)?.goed !== false && plekken(k.opslag.name)), aan = opslagAan(svc), er = svc.raft.telefoonsEr();
  return { aan, klaar: aan && l.some((k) => !k.niet && er.has(k.id)), plekken: l.map((k): Stemplek => ({ provider: k.plek.cloud, stad: k.plek.stad })) };
}

/** Voor het scherm Meebeslissen: elke opslag, of hij meebeslist, en zo niet waarom. */
export function opslagOverzicht(svc: ClusterService) {
  const aan = opslagAan(svc), er = svc.raft.telefoonsEr(), noem = plekNaam(svc), telt = svc.raft.stemtOpslag;
  return { aan, lijst: kandidaten(svc).map((k) => {
    const u = svc.opslagstemmen.bekend(k.opslag), niet: Niet | Reden | null = k.niet === "soort" || k.niet === "belofte" ? k.niet : u?.goed === false ? u.reden : k.niet;
    return { id: k.opslag.name, naam: noem(k.opslag.name).naam, stemt: telt === k.opslag.name, er: aan && er.has(k.id), getest: !!u?.goed, niet, bijHoofd: k.bijHoofd };
  }) };
}
