/**
 * Waar alles staat als het advies van je profiel is doorgevoerd: dezelfde plekken als op het scherm "Waar alles staat" (routes.ts), maar dan van straks.
 * Zo zie je bij Profiel op de tekening wat een keuze betekent, en zegt je cloud met dezelfde regels (plekken.ts) of hij dan blijft werken.
 */
import type { Plan } from "../cluster/afweging.js";
import type { ClusterService } from "../cluster/service.js";
import type { StoreConfig } from "../cluster/stores.js";
import { opslagPlek } from "./opslagplek.js";
import { blijftWerken, gevolgenVan, telefoonPlek, type Oordeel, type Plek } from "./plekken.js";

export interface Straks { plekken: Plek[]; /** Blijft het werken als er iets uitvalt? */ blijft: Oordeel }

/** `eerder`: back-ups die losgekoppeld zijn; het plan kan ze weer meenemen. `thuis`: er haalt een NAS een kopie op. `telefoon`: zonder scheidsrechter beslist een telefoon mee. */
export function plekkenStraks(svc: ClusterService, plan: Pick<Plan, "servers" | "los" | "weer">, eerder: StoreConfig[], thuis: boolean, telefoon = false): Straks {
  const data = plan.servers.filter((s) => s.kind === "data"), leider = svc.raft.status().leaderId;
  // Blijft de hoofdserver, dan doet hij straks ook het werk. Anders is het de eerste met je gegevens.
  const hoofd = data.find((s) => s.nodeId && s.nodeId === leider) ?? data.find((s) => s.nodeId) ?? data[0];
  const plekken: Plek[] = plan.servers.map((s) => ({ soort: s.kind === "witness" ? "getuige" : s === hoofd ? "hoofd" : "reserve", stad: s.stad || null, land: s.country || null, cloud: s.provider === "manual" ? null : s.provider, naam: s.naam, kaart: `${s.provider}/${s.region}`, werkt: true }));
  const weg = new Set(plan.los.map((s) => s.naam)), weer = new Set(plan.weer.map((s) => s.naam));
  for (const s of [...svc.cfg.stores.filter((x) => !weg.has(x.name)), ...eerder.filter((x) => weer.has(x.name))]) plekken.push({ ...opslagPlek(svc, s), werkt: true });
  if (thuis) plekken.push({ soort: "thuis", stad: null, land: null, cloud: null, naam: "thuis", werkt: true });
  if (telefoon && data.length === 2 && plan.servers.length === 2) plekken.push(telefoonPlek(true));
  // De hoofdserver staat vooraan, net als op het scherm van nu.
  plekken.sort((a, b) => Number(b.soort === "hoofd") - Number(a.soort === "hoofd"));
  return { plekken, blijft: blijftWerken(gevolgenVan(plekken)) };
}
