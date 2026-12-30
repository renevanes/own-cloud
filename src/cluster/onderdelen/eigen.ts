/** Wat je cloud zelf van zijn onderdelen weet: de rol en versie van een server, waar een opslag voor dient, welk domein erbij hoort. Komt uit de database en het geheugen van de leider, dus dit kan vaak. */
import { storeOfferId } from "../costs.js";
import { opslagIds } from "../adapters.js";
import { firewalls } from "../firewall.js";
import { aanbieder } from "../lagen.js";
import { mailPorts } from "../mailports.js";
import { waar } from "../places.js";
import type { ClusterService, NodeRow } from "../service.js";
import type { StoreConfig } from "../stores.js";
import { nodeInfos } from "../updates.js";
import { eigenApparaten, type Apparaat } from "../../zekerheid/apparaten.js";
import { bekend, serverNummer, teksten, type Feiten, type Soort, type Stand } from "./soorten.js";

export const LEVEND = "status IN ('provisioning','syncing','ready')";
/** `wie`: hoe andere schermen het noemen (het nummer van de server in je cloud, of de naam van de opslag). Daarmee kun je er vanaf elk scherm heen. */
export interface Eigen { aanbieder: string; soort: Soort; nummer: string; wie: string; naam: string; regio: string | null; type: string | null; stand?: Stand; gb?: number | null; ipv4?: string | null; feiten: Feiten }
/** Het certificaat van je eigen adres, zoals een bezoeker het ziet (ronde.ts haalt het op). */
export interface Certificaat { namen: string[]; uitgever: string; van: number; tot: number; nummer: string }

const host = (url?: string) => { try { return new URL(url ?? "").host; } catch { return ""; } };
export const winkelVan = (s: StoreConfig) => (s.type === "fs" || s.eigen ? "manual" : storeOfferId(s.name, opslagIds()) ?? aanbieder(s) ?? (host(s.endpoint) || "custom"));

export function eigenServer(svc: ClusterService, n: NodeRow): Eigen {
  const info = nodeInfos(svc)[n.id], leider = svc.raft.status().leaderId, hand = n.provider === "manual";
  return {
    aanbieder: n.provider, soort: "server", nummer: n.server_id ? serverNummer(n.server_id) : n.id, wie: n.id, naam: hand && n.name ? n.name : waar(n), regio: n.region, type: n.size, ipv4: n.ipv4, stand: n.status === "ready" ? "aan" : "bezig", gb: info?.maat?.schijf ?? null,
    feiten: bekend({ rol: n.kind === "witness" ? "getuige" : n.id === leider ? "hoofd" : "reserve", stemsleutel: n.kind === "witness" && info ? (info.eigenSleutel ? "eigen" : "gedeeld") : undefined, status: n.status, versie: info?.version, "mail-open": n.kind === "data" ? mailPorts(svc)[n.id]?.state : null, "fw-stand": firewalls(svc)[n.id]?.state,
      "eigen-machine": hand || undefined, ipv4: teksten(n.ipv4), ipv6: teksten(n.ipv6), cloudadres: host(n.api_url ?? undefined) }),
  };
}

/** Wat er op een eigen apparaat draait. Hoe het er nu mee gaat (`apparaatNu`) verandert steeds, dus dat bewaren we niet. */
const taken = (a: Apparaat) => [a.beslist && "beslist", a.kopie && "kopie"].filter((t): t is string => !!t);
export const apparaatNu = (a: Apparaat): Feiten => bekend({ gezien: a.laatst, bereikbaar: a.beslist?.procent, "kopie-tot": a.kopie?.heel, bezet: a.kopie?.bytes ? Math.round(a.kopie.bytes / 1e8) / 10 : null });

export function eigenOnderdelen(svc: ClusterService, cert: Certificaat | null): Eigen[] {
  const uit = svc.nodes(LEVEND).map((n) => eigenServer(svc, n)), domein = svc.cfg.domain ?? "";
  for (const s of svc.cfg.stores) {
    const bytes = svc.opslagMaten.find((m) => m.name === s.name)?.bytes ?? null;
    uit.push({ aanbieder: winkelVan(s), soort: "opslag", nummer: s.bucket || s.dir || s.name, wie: s.name, naam: s.name, regio: s.region ?? null, type: null, stand: "goed", gb: null,
      feiten: bekend({ doel: s.purpose, adres: teksten(host(s.endpoint)), map: s.prefix || s.dir, bezet: bytes === null ? null : Math.round(bytes / 1e8) / 10 }) });
  }
  const zones = new Set<string>();
  for (const d of svc.cfg.dns) {
    const zone = d.zone ?? domein; if (!zone || zones.has(`${d.type} ${zone}`)) continue;
    zones.add(`${d.type} ${zone}`); uit.push({ aanbieder: d.type, soort: "dns", nummer: zone, wie: zone, naam: zone, regio: null, type: null, stand: "goed", feiten: {} });
  }
  for (const a of eigenApparaten(svc)) uit.push({ aanbieder: "cloud", soort: "apparaat", nummer: a.id, wie: a.id, naam: a.naam, regio: null, type: null, feiten: bekend({ taken: taken(a), versie: a.versie }) });
  if (cert) uit.push({ aanbieder: "cloud", soort: "certificaat", nummer: cert.namen[0] ?? "", wie: "certificaat", naam: cert.namen[0] ?? "", regio: null, type: "TLS", stand: cert.tot < Date.now() ? "fout" : "goed",
    feiten: bekend({ namen: cert.namen, uitgever: cert.uitgever, "geldig-van": cert.van, "geldig-tot": cert.tot, vingerafdruk: cert.nummer }) });
  return uit;
}
