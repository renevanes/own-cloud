/**
 * De beperkte kluis van het technisch beheer in Beheer: ophalen met een code, kijken of hij nog werkt, en een server opnieuw
 * starten. Geen hoofdsleutel, geen herstelblad, geen sterke sleutels, geen mail en geen bestanden.
 */
import { makeProvider } from "../cluster/providers.js";
import { grens } from "../grens.js";
import { fetch, request } from "../verkeer.js";
import { cloudAdres } from "./ophalen.js";
import type { AdminConfig } from "./vault.js";

/** Wat er in de kluis staat over deze beperkte kluis. Zelfde vorm als in src/techniek/kluis.ts. */
export interface TechniekStandInKluis {
  wie: number;
  gen: number;
  token: string;
  adres: string;
  servers: { id: string; naam: string; provider: string; serverId: string | null; apiUrl: string | null }[];
  beheerd: boolean;
}

export const TECHNIEK_OPHALEN = "/api/login/techniek";
export const TECHNIEK_STAND = "/api/login/techniek-stand";

const fout = (tekst: string) => Object.assign(new Error(tekst), { statusCode: 400 });

export function isTechniekKluis(c: AdminConfig | null | undefined): c is AdminConfig {
  return !!c?.console?.techniek?.token;
}

/** Een code werkt maar één keer. Wat hij opleverde blijft even hier, voor als het scherm nog iets moet vragen. */
let klaar: { code: string; config: AdminConfig; tot: number } | null = null;

export async function haalTechniek(b: { adres?: string; code?: string }): Promise<AdminConfig> {
  const code = (b.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length !== 10) throw new Error("De code bestaat uit 10 letters en cijfers");
  if (klaar?.code === code && klaar.tot > Date.now()) return klaar.config;
  let status: number, tekst: string;
  try {
    const r = await request(cloudAdres(b.adres ?? "") + TECHNIEK_OPHALEN, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }), signal: grens() });
    status = r.statusCode; tekst = await r.body.text();
  } catch (e) { if (/adres/.test((e as Error).message)) throw e; throw new Error("Op dit adres antwoordt geen cloud. Klopt het adres, en draait je cloud nog?"); }
  let j: { config?: AdminConfig; error?: string } = {};
  try { j = JSON.parse(tekst) as typeof j; } catch { /* geen Eigen Cloud */ }
  if (status === 401 || status === 404) throw new Error("Deze cloud kan dit nog niet. Werk hem eerst bij en probeer het dan opnieuw.");
  const c = j.config;
  if (status !== 200 || !c?.console?.techniek?.token || c.masterKey || c.console.herstel || c.console.sterk || (c.stores ?? []).some((s) => s.secretKey)) {
    throw new Error(j.error || "Op dit adres antwoordt geen Eigen Cloud");
  }
  klaar = { code, config: c, tot: Date.now() + 10 * 60_000 };
  return c;
}
export const vergeetTechniek = () => { klaar = null; };

/** True als de kluis nog mag. Null als de cloud niet antwoordt: dan mag hij nog servers starten. */
export async function kluisNogGeldig(c: AdminConfig): Promise<boolean | null> {
  const t = c.console.techniek;
  if (!t) return false;
  try {
    const r = await request(cloudAdres(t.adres) + TECHNIEK_STAND, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ wie: t.wie, token: t.token, gen: t.gen }), signal: grens(8000),
    });
    if (r.statusCode === 200) return true;
    if (r.statusCode === 403 || r.statusCode === 401) return false;
    return null;
  } catch { return null; }
}

async function gezond(url: string | null) {
  if (!url) return false;
  try {
    const r = await fetch(`${url.replace(/\/$/, "")}/healthz`, { signal: grens(4000) });
    return r.ok;
  } catch { return false; }
}

export async function techniekStand(c: AdminConfig) {
  const t = c.console.techniek!;
  const geldig = await kluisNogGeldig(c);
  if (geldig === false) throw Object.assign(new Error("Deze kluis werkt niet meer. De eigenaar zette het uit, of je doet het technisch beheer niet meer."), { statusCode: 403, weg: true });
  const servers = await Promise.all(t.servers.map(async (n) => ({ ...n, goed: await gezond(n.apiUrl) })));
  return { geldig, cloud: geldig === true, servers, beheerd: t.beheerd, domain: c.domain ?? null };
}

export async function herstartServer(c: AdminConfig, id: string) {
  const stand = await kluisNogGeldig(c);
  if (stand === false) throw Object.assign(new Error("Deze kluis werkt niet meer. De eigenaar zette het uit, of je doet het technisch beheer niet meer."), { statusCode: 403, weg: true });
  const t = c.console.techniek!, n = t.servers.find((x) => x.id === id);
  if (!n) throw fout("Deze server hoort niet bij deze cloud");
  if (t.beheerd) throw fout("De aanbieder regelt de servers van deze cloud.");
  if (!n.serverId || !c.providers[n.provider]) throw fout("Deze server kan vanaf hier niet opnieuw starten. Vraag het de eigenaar.");
  const p = makeProvider(n.provider, c.providers[n.provider]);
  if (p.restart) await p.restart(n.serverId);
  else if (p.power) { await p.power(n.serverId, false).catch(() => {}); await p.power(n.serverId, true); }
  else throw fout("Deze aanbieder kan een server niet opnieuw starten.");
  return { ok: true, bericht: `${n.naam} start opnieuw.` };
}
