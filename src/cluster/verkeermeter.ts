/**
 * Op elke server: hoeveel netwerkverkeer er gaat. Twee tellers:
 *
 *  - alles bij elkaar, van de netwerkkaart van de machine zelf (/proc/net/dev), sinds die aan staat. Daar rekenen aanbieders mee;
 *  - wat deze cloud met zijn eigen opslag en zijn andere servers uitwisselt, sinds dit programma draait. `undici` meldt elk stukje dat
 *    verstuurd of ontvangen is; we tellen alleen de adressen die `volg` noemt. Van andere adressen onthouden we niets.
 *
 * De leider vraagt de standen elk uur op en telt ze op per maand (verkeerstand.ts).
 */
import crypto from "node:crypto";
import dc from "node:diagnostics_channel";
import fs from "node:fs";
import type { StoreConfig } from "./stores.js";

export type Tel = [uit: number, binnen: number];
export interface Meterstand { /** Verandert als de machine opnieuw start. */ aan: string; /** Sinds wanneer de machine aan staat (ms). */ aanSinds: number; kaart: Tel | null; /** Verandert als dit programma opnieuw start. */ proces: string; procesSinds: number; per: Record<string, Tel> }

const per = new Map<string, Tel>();
let volgt = new Set<string>();
const proces = crypto.randomUUID(), procesSinds = Date.now();

function tel(kant: 0 | 1) {
  return (m: unknown) => {
    const { request, chunk } = m as { request: { origin?: unknown }; chunk: Uint8Array }, van = String(request.origin);
    if (volgt.has(van)) telBij(van, kant ? 0 : chunk.byteLength, kant ? chunk.byteLength : 0);
  };
}
export function telBij(van: string, uit: number, binnen: number) {
  const t = per.get(van) ?? [0, 0];
  per.set(van, [t[0] + uit, t[1] + binnen]);
}
dc.subscribe("undici:request:bodyChunkSent", tel(0));
dc.subscribe("undici:request:bodyChunkReceived", tel(1));

/** Het adres waar een opslag op antwoordt. null: een map op de server zelf. */
export function adresVan(s: Pick<StoreConfig, "type" | "endpoint" | "bucket" | "pathStyle">): string | null {
  if (s.type !== "s3" || !s.endpoint) return null;
  try { const u = new URL(s.endpoint); return s.pathStyle === false ? `${u.protocol}//${s.bucket}.${u.host}` : u.origin; } catch { return null; }
}
export const herkomst = (url: string | null | undefined) => { try { return url ? new URL(url).origin : null; } catch { return null; } };
/** Vanaf nu alleen deze adressen tellen. Wat al geteld is blijft staan. */
export function volg(adressen: (string | null)[]) { volgt = new Set(adressen.filter((a): a is string => !!a)); }

/** Een test in een eigen draad telt apart: die geeft wat hij telde steeds door aan de hoofddraad en begint opnieuw. */
export function neemTelling(): [string, number, number][] { const l = [...per].map(([a, t]) => [a, ...t] as [string, number, number]); per.clear(); return l; }

const lees = (f: string) => { try { return fs.readFileSync(f, "utf8"); } catch { return null; } };
/** Alleen echte netwerkkaarten: een brug, een tunnel of de lus naar zichzelf zou hetzelfde verkeer dubbel tellen. */
export function kaarten(tekst: string): Tel | null {
  let gevonden = false, uit = 0, binnen = 0;
  for (const r of tekst.split("\n")) {
    const m = /^\s*(eth|en[opsx]|ens|venet)\w*:\s*(.+)$/.exec(r);
    if (!m) continue;
    const v = m[2].trim().split(/\s+/).map(Number);
    if (!Number.isFinite(v[0]) || !Number.isFinite(v[8])) continue;
    gevonden = true; binnen += v[0]; uit += v[8];
  }
  return gevonden ? [uit, binnen] : null;
}
export function meterstand(nu = Date.now()): Meterstand {
  const net = lees("/proc/net/dev"), op = Number(lees("/proc/uptime")?.split(" ")[0]);
  return { aan: lees("/proc/sys/kernel/random/boot_id")?.trim() ?? "", aanSinds: Number.isFinite(op) ? Math.round(nu - op * 1000) : nu, kaart: net ? kaarten(net) : null, proces, procesSinds, per: Object.fromEntries(per) };
}
