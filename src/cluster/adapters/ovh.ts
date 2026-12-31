import crypto from "node:crypto";
import type { AccountCosts, CreateSpec, DnsProvider, Provider, ProviderAdapter, ServerInfo, SizeOption } from "./types.js";
import { api, sleep } from "./http.js";
import { L, failText, good, look, loginFailed, row, ruleCovers, type KeyCheck } from "./check.js";
import { eindeMaand, telPosten } from "./rekening.js";
import { metSleutel } from "./slot.js";
import { OvhViaDienst, dienstCheck, dienstFormaten } from "./ovhdienst.js";
import { WEG } from "../onderdelen/bij/weg.js";
import { leesOvh, leesOvhDns } from "../onderdelen/bij/ovh.js";

/**
 * OVHcloud (Frankrijk). API https://eu.api.ovh.com/1.0 met een application key, application secret en consumer key.
 *
 * Ondertekening (zoals de officiële bibliotheken python-ovh en node-ovh):
 *   X-Ovh-Signature = "$1$" + sha1_hex(AS + "+" + CK + "+" + METHOD + "+" + volledige URL incl. query + "+" + body + "+" + tijd)
 * met X-Ovh-Application, X-Ovh-Consumer en X-Ovh-Timestamp erbij. De tijd is de servertijd: eenmalig opgevraagd via
 * GET /auth/time (zonder ondertekening) en als verschil met de eigen klok bewaard.
 *
 * Servers zijn Public Cloud-instances in één project (serviceName = project-ID).
 * De consumer key moet deze rechten hebben (zie PROVIDERS.md, of maak hem via OVH_CREATE_TOKEN_URL):
 */
export const OVH_ACCESS_RULES = (projectId = "{projectId}", zone = "{zone}") => [
  { method: "GET", path: `/cloud/project/${projectId}/*` },
  { method: "POST", path: `/cloud/project/${projectId}/instance` },
  { method: "DELETE", path: `/cloud/project/${projectId}/instance/*` },
  { method: "GET", path: `/domain/zone/${zone}` },
  { method: "GET", path: `/domain/zone/${zone}/*` },
  { method: "POST", path: `/domain/zone/${zone}/*` },
  { method: "DELETE", path: `/domain/zone/${zone}/record/*` },
];

/** Pagina van OVHcloud waar je in één keer een sleutel met precies deze rechten maakt. */
export const OVH_CREATE_TOKEN_URL = "https://eu.api.ovh.com/createToken/?GET=/cloud/project/*&POST=/cloud/project/*/instance&DELETE=/cloud/project/*/instance/*&GET=/domain/zone/*&POST=/domain/zone/*&DELETE=/domain/zone/*/record/*";

/** Wat de sleutel van een Dienst moet mogen: VPS'en bestellen, inrichten en opzeggen voor zijn klanten (src/broker/ovh). */
const VPS_RECHTEN: [string, string, string][] = [
  ["GET", "/me", "/me"], ["GET", "/me/order/1/details", "/me/order/*"], ["GET", "/order/cart/1/checkout", "/order/*"], ["POST", "/order/cart/1/checkout", "/order/*"], ["DELETE", "/order/cart/1", "/order/*"],
  ["GET", "/vps/x/serviceInfos", "/vps/*"], ["POST", "/vps/x/rebuild", "/vps/*"], ["PUT", "/vps/x/ips/1", "/vps/*"], ["PUT", "/services/1", "/services/*"],
];
/** De pagina van OVHcloud die een sleutel met precies deze rechten maakt. */
export const OVH_VPS_SLEUTEL_URL = `https://eu.api.ovh.com/createToken/?${[...new Set(VPS_RECHTEN.map(([m, , p]) => `${m}=${p}`))].join("&")}`;

export const ovhBase = () => (process.env.EIGEN_OVH_API ?? "https://eu.api.ovh.com/1.0").replace(/\/$/, "");

/** Wachten tot een nieuwe instance een IP-adres heeft (tests zetten pollMs op 0). */
export const ovhTiming = { pollMs: 5000, polls: 60 };

export function ovhSign(appSecret: string, consumerKey: string, method: string, url: string, body: string, timestamp: number) {
  return "$1$" + crypto.createHash("sha1").update([appSecret, consumerKey, method.toUpperCase(), url, body, String(timestamp)].join("+"), "utf8").digest("hex");
}

export type OvhCfg = { appKey: string; appSecret: string; consumerKey: string; projectId?: string; image?: string };

class OvhClient {
  private delta?: number;
  constructor(private cfg: OvhCfg) {}
  private async now() {
    if (this.delta === undefined) {
      const { json } = await api(`${ovhBase()}/auth/time`);
      this.delta = Number(json) - Math.floor(Date.now() / 1000);
    }
    return Math.floor(Date.now() / 1000) + this.delta;
  }
  async call(method: string, pathq: string, body?: unknown, okStatus?: number[]) {
    const url = `${ovhBase()}${pathq}`;
    const b = body === undefined ? "" : JSON.stringify(body);
    const ts = await this.now();
    return api(url, {
      method,
      headers: {
        "X-Ovh-Application": this.cfg.appKey, "X-Ovh-Consumer": this.cfg.consumerKey, "X-Ovh-Timestamp": String(ts),
        "X-Ovh-Signature": ovhSign(this.cfg.appSecret, this.cfg.consumerKey, method, url, b, ts), "content-type": "application/json",
      },
      body: b || undefined,
      okStatus,
    });
  }
}

/** Hoe OVHcloud zijn blokken noemt; "storage" is daar object-opslag. */
const OVH_SOORT: Record<string, string> = { storage: "object storage", instance: "server", volume: "volume" };
/** Alle bedragen in een verbruiksoverzicht. Onder een totalPrice kijken we niet verder: dat is daar al bij geteld. */
function ovhBedragen(x: unknown, wat = ""): { wat: string; bedrag: number }[] {
  if (Array.isArray(x)) return x.flatMap((y) => ovhBedragen(y, wat));
  if (!x || typeof x !== "object") return [];
  const o = x as Record<string, unknown>, t = o.totalPrice as number | { value?: number; currencyCode?: string } | undefined;
  if (t === undefined || t === null) return Object.entries(o).flatMap(([k, v]) => ovhBedragen(v, OVH_SOORT[k] ?? (/usage$/i.test(k) ? wat : k)));
  const bedrag = typeof t === "number" ? t : t.currencyCode && t.currencyCode !== "EUR" ? 0 : Number(t.value) || 0;
  return [{ wat: `${wat} ${typeof o.type === "string" ? o.type : ""}`, bedrag }];
}
/** Verbruik van het Public Cloud-project (eu.api.ovh.com/console, /cloud/project/{serviceName}/usage), zonder btw. */
async function ovhAccount(f: Record<string, string>, month: string): Promise<AccountCosts> {
  try { return await ovhVerbruik(f, month); } catch (e) {
    if (/→ 403 /.test((e as Error).message)) return { spent: null, balance: null, uitleg: "De sleutel van je cloud mag je verbruik bij OVHcloud niet lezen. Maak daar nieuwe sleutels met de link bij Aanbieders. Daar staan de juiste rechten al in.", magNiet: true };
    throw e;
  }
}
async function ovhVerbruik(f: Record<string, string>, month: string): Promise<AccountCosts> {
  const c = new OvhClient(f as never), p = `/cloud/project/${encodeURIComponent(f.projectId ?? "")}/usage`, lees = async (pad: string) => (await c.call("GET", pad)).json;
  if (month === new Date().toISOString().slice(0, 7)) {
    const nu = await lees(`${p}/current`), delen = ovhDelen(nu);
    // Hun eigen verwachting voor het einde van de maand. Lukt die vraag niet, dan blijft het verbruik staan.
    const eind = await lees(`${p}/forecast`).catch(() => null), verwacht = ovhPrijs(eind?.totalPrice);
    return { ...telPosten(ovhBedragen(nu)), ...(delen.length ? { delen } : {}), ...(verwacht !== null ? { verwacht } : {}), balance: null };
  }
  const lijst = (await lees(`${p}/history?from=${month}-01T00:00:00Z&to=${eindeMaand(month)}T00:00:00Z`)) as { id: string; period?: { from?: string } }[];
  const deze = lijst.filter((x) => x.period?.from?.startsWith(month));
  if (!deze.length) return { spent: null, balance: null };
  const alles = await Promise.all(deze.map((x) => lees(`${p}/history/${encodeURIComponent(x.id)}`)));
  const delen = alles.flatMap((x) => ovhDelen(x));
  return { ...telPosten(alles.flatMap((x) => ovhBedragen(x))), ...(delen.length ? { delen } : {}), balance: null };
}

const ovhPrijs = (t: unknown) => (typeof t === "number" ? t : t && typeof t === "object" && (!(t as { currencyCode?: string }).currencyCode || (t as { currencyCode?: string }).currencyCode === "EUR") && typeof (t as { value?: number }).value === "number" ? (t as { value: number }).value : null);
/** Per server, uit de details van het verbruik. Het bedrag van de groep zelf telt hier niet mee: dat zit al in de soorten. */
function ovhDelen(x: unknown): { id: string; naam: string; bedrag: number }[] {
  const inst = (x as { hourlyUsage?: { instance?: { reference?: string; details?: { instanceId?: string; totalPrice?: unknown }[] }[] } })?.hourlyUsage?.instance ?? [];
  const per = new Map<string, { id: string; naam: string; bedrag: number }>();
  for (const i of inst) for (const d of i.details ?? []) {
    if (!d.instanceId) continue;
    const bedrag = ovhPrijs(d.totalPrice); if (bedrag === null || !(bedrag > 0)) continue;
    const oud = per.get(d.instanceId); per.set(d.instanceId, { id: d.instanceId, naam: i.reference || d.instanceId, bedrag: (oud?.bedrag ?? 0) + bedrag });
  }
  return [...per.values()].map((d) => ({ ...d, bedrag: Math.round(d.bedrag * 100) / 100 }));
}

/** Huur je je cloud bij een Dienst, dan staat in de velden zijn adres: de servers lopen dan via hem (ovhdienst.ts). */
const viaDienst = (f: Record<string, string>) => !!f.api;
const COUNTRY: [RegExp, string][] = [[/^(GRA|SBG|RBX|EU-WEST-PAR)/, "FR"], [/^DE/, "DE"], [/^WAW/, "PL"], [/^UK/, "GB"], [/^(BHS|CA)/, "CA"]];

const landVan = (region: string) => COUNTRY.find(([re]) => re.test(region.toUpperCase()))?.[1] ?? "FR";

type OvhInstance = { id: string; name: string; region?: string; status?: string; ipAddresses?: { ip: string; type: string; version: number }[] };

export class OvhProvider implements Provider {
  readonly name = "ovh";
  private c: OvhClient;
  constructor(private cfg: OvhCfg) {
    if (!cfg.projectId) throw new Error("OVHcloud: vul het project-ID van je Public Cloud-project in");
    this.c = new OvhClient(cfg);
  }
  private get p() { return `/cloud/project/${encodeURIComponent(this.cfg.projectId!)}`; }
  country(region: string) { return landVan(region); }
  private async image(region: string) {
    const want = this.cfg.image ?? "Ubuntu 24.04";
    const { json } = await this.c.call("GET", `${this.p}/image?osType=linux&region=${encodeURIComponent(region)}`);
    const list = json as { id: string; name: string }[];
    const img = list.find((i) => i.name === want) ?? list.find((i) => i.name.includes(want));
    if (!img) throw new Error(`OVHcloud: geen image ${want} in ${region}`);
    return img.id;
  }
  private async flavor(region: string, size: string) {
    const { json } = await this.c.call("GET", `${this.p}/flavor?region=${encodeURIComponent(region)}`);
    const f = (json as { id: string; name: string }[]).find((x) => x.name === size);
    if (!f) throw new Error(`OVHcloud: formaat ${size} bestaat niet in ${region}`);
    return f.id;
  }
  async create(s: CreateSpec): Promise<ServerInfo> {
    const [imageId, flavorId] = [await this.image(s.region), await this.flavor(s.region, s.size)];
    let { json: inst } = await this.c.call("POST", `${this.p}/instance`, {
      name: `${s.cluster}-${s.nodeId}`, region: s.region, flavorId, imageId, userData: metSleutel(s.userData), monthlyBilling: false,
    }) as { json: OvhInstance };
    const pub = (i: OvhInstance, v: number) => i.ipAddresses?.find((a) => a.type === "public" && a.version === v)?.ip;
    // Het IP-adres komt pas als de instance is opgebouwd.
    for (let i = 0; !pub(inst, 4) && i < ovhTiming.polls; i++) {
      await sleep(ovhTiming.pollMs);
      inst = (await this.c.call("GET", `${this.p}/instance/${inst.id}`)).json;
      if (inst.status === "ERROR") throw new Error(`OVHcloud: instance ${inst.id} kon niet starten`);
    }
    return { serverId: inst.id, ipv4: pub(inst, 4), ipv6: pub(inst, 6), country: this.country(s.region) };
  }
  async destroy(id: string) {
    await this.c.call("DELETE", `${this.p}/instance/${encodeURIComponent(id)}`, undefined, [404]);
  }
  /** OVHcloud-instances hebben geen labels: we herkennen ze aan de naam <cluster>-<node-id>. */
  async list(cluster: string) {
    const { json } = await this.c.call("GET", `${this.p}/instance`);
    const out: { serverId: string; nodeId: string }[] = [];
    for (const i of json as OvhInstance[]) {
      if (!i.name.startsWith(`${cluster}-`)) continue;
      const node = i.name.slice(cluster.length + 1);
      // Node-id's zijn "n-<hex>"; zo valt "eigen-x-n-1" (cluster eigen-x) niet onder cluster "eigen".
      if (/^n-[0-9a-z]+$/.test(node)) out.push({ serverId: i.id, nodeId: node });
    }
    return out;
  }
  // Geen setPtr: reverse DNS van Public Cloud-adressen stel je in via het OVHcloud-beheer (zie PROVIDERS.md).
}

async function ovhSizes(cfg: OvhCfg, region: string): Promise<SizeOption[]> {
  const c = new OvhClient(cfg);
  const { json } = await c.call("GET", `/cloud/project/${encodeURIComponent(cfg.projectId ?? "")}/flavor?region=${encodeURIComponent(region)}`);
  const flavors = (json as { name: string; ram: number; vcpus: number; osType?: string; available?: boolean; planCodes?: { hourly?: string | null; monthly?: string | null } }[])
    .filter((f) => f.available !== false && (f.osType ?? "linux") === "linux" && /^(d2|b2|b3|c2|c3|r2|r3)-\d+$/i.test(f.name));
  // Prijzen uit de openbare catalogus (geen sleutel nodig). Lukt dat niet, dan "prijs onbekend".
  let prices = new Map<string, number>();
  try {
    const { json: cat } = await api(`${ovhBase()}/order/catalog/public/cloud?ovhSubsidiary=FR`);
    prices = new Map(((cat.addons ?? []) as { planCode: string; pricings?: { price: number }[] }[])
      .filter((a) => a.pricings?.length).map((a) => [a.planCode, a.pricings![0].price]));
  } catch { /* geen prijzen */ }
  return flavors.map((f) => {
    const hourly = f.planCodes?.hourly ? prices.get(f.planCodes.hourly) : undefined;
    // Catalogusprijzen staan in 1/100.000.000 euro per uur; een maand = 730 uur.
    return { size: f.name, label: `${f.vcpus} vCPU, ${f.ram} GB`, ramGb: f.ram, cpus: f.vcpus, monthly: hourly !== undefined ? Math.round((hourly / 1e8) * 730 * 100) / 100 : null };
  }).sort((a, b) => (a.monthly ?? a.ramGb * 3) - (b.monthly ?? b.ramGb * 3));
}

/** OVHcloud DNS: records van een zone, daarna de zone verversen. */
export class OvhDns implements DnsProvider {
  private c: OvhClient;
  constructor(readonly name: string, private cfg: OvhCfg & { zone: string }) {
    this.c = new OvhClient(cfg);
  }
  /** Regels erbij zetten en laten staan wat er al is. */
  async voegToe(sub: string, type: string, values: string[], ttl: number) {
    const z = `/domain/zone/${encodeURIComponent(this.cfg.zone)}`, er = new Set<string>();
    for (const id of (await this.c.call("GET", `${z}/record?fieldType=${type}`)).json as number[]) {
      const r = (await this.c.call("GET", `${z}/record/${id}`)).json;
      if ((r.subDomain ?? "") === sub) er.add(r.target);
    }
    const nieuw = values.filter((v) => !er.has(v));
    for (const v of nieuw) await this.c.call("POST", `${z}/record`, { fieldType: type, subDomain: sub, target: v, ttl });
    if (nieuw.length) await this.c.call("POST", `${z}/refresh`);
  }
  async setRecords(sub: string, type: string, values: string[], ttl: number) {
    const z = `/domain/zone/${encodeURIComponent(this.cfg.zone)}`;
    const { json: ids } = await this.c.call("GET", `${z}/record?fieldType=${type}${sub ? `&subDomain=${encodeURIComponent(sub)}` : ""}`);
    const existing: { id: number; subDomain: string; target: string; ttl: number }[] = [];
    for (const id of ids as number[]) existing.push((await this.c.call("GET", `${z}/record/${id}`)).json);
    const mine = existing.filter((r) => (r.subDomain ?? "") === sub);
    const keep = new Set<number>();
    const todo = values.filter((v) => {
      const same = mine.find((r) => !keep.has(r.id) && r.target === v && r.ttl === ttl);
      if (same) keep.add(same.id);
      return !same;
    });
    const stale = mine.filter((r) => !keep.has(r.id));
    for (const r of stale) await this.c.call("DELETE", `${z}/record/${r.id}`, undefined, [404]);
    for (const v of todo) await this.c.call("POST", `${z}/record`, { fieldType: type, subDomain: sub, target: v, ttl });
    if (todo.length || stale.length) await this.c.call("POST", `${z}/refresh`);
  }
}

// ───────── Sleutels controleren (alleen lezen) ─────────

const OVH_KEY = "OVHcloud herkent deze sleutels niet. Maak nieuwe sleutels via eu.api.ovh.com/createToken.";
const NO_PROJECT = "Niet gecontroleerd zonder project-ID";

/** Ondertekende GET's met de servertijd (GET /auth/time); geven status en antwoord, gooien niet. */
async function ovhLooker(cfg: OvhCfg) {
  const t = await look(`${ovhBase()}/auth/time`);
  const delta = good(t.status) && typeof t.json === "number" ? t.json - Math.floor(Date.now() / 1000) : 0;
  return (pathq: string) => {
    const url = `${ovhBase()}${pathq}`;
    const ts = Math.floor(Date.now() / 1000) + delta;
    return look(url, { "X-Ovh-Application": cfg.appKey, "X-Ovh-Consumer": cfg.consumerKey, "X-Ovh-Timestamp": String(ts), "X-Ovh-Signature": ovhSign(cfg.appSecret, cfg.consumerKey, "GET", url, "", ts) });
  };
}

type Get = Awaited<ReturnType<typeof ovhLooker>>;
type Rule = { method?: string; path?: string };

/** GET /auth/currentCredential: werkt de sleutel, is hij bevestigd, en welke rechten (rules) heeft hij. */
async function ovhLogin(get: Get): Promise<{ fail: string } | { rules: Rule[] }> {
  const c = await get("/auth/currentCredential");
  if ([400, 401, 403].includes(c.status)) return { fail: OVH_KEY };
  if (!good(c.status)) return { fail: failText(c) };
  if (c.json?.status !== "validated") return { fail: `De consumer key is nog niet bevestigd (status: ${c.json?.status ?? "onbekend"}). Open de bevestigingslink die je kreeg, of maak nieuwe sleutels via eu.api.ovh.com/createToken.` };
  return { rules: (c.json?.rules ?? []) as Rule[] };
}

/** Welke van de nodige rechten [methode, voorbeeldpad, zo tonen] de sleutel niet heeft. */
function ovhMissing(rules: Rule[], need: [string, string, string][], label: string, how: string): KeyCheck {
  const missing = need.filter(([m, p]) => !ruleCovers(rules, m, p)).map(([m, , show]) => `${m} ${show}`);
  return missing.length
    ? row("rights", label, false, `Deze rechten ontbreken: ${missing.join(", ")}. Maak nieuwe sleutels via eu.api.ovh.com/createToken met ${how}.`)
    : row("rights", label, true, "Alle benodigde rechten staan op de sleutel");
}

/** Kan een Dienst met deze sleutels servers voor klanten huren? Kijkt alleen; er wordt niets besteld. */
export async function ovhVpsCheck(f: Record<string, string>): Promise<{ ok: boolean; detail: string }> {
  const get = await ovhLooker(f as unknown as OvhCfg), login = await ovhLogin(get);
  if ("fail" in login) return { ok: false, detail: login.fail };
  const mist = [...new Set(VPS_RECHTEN.filter(([m, p]) => !ruleCovers(login.rules, m, p)).map(([m, , p]) => `${m} ${p}`))];
  return mist.length ? { ok: false, detail: `Deze rechten ontbreken: ${mist.join(", ")}. Maak nieuwe sleutels met de knop hierboven; daar staan ze al in` } : { ok: true, detail: "De sleutels werken: je Dienst kan servers bij OVHcloud huren" };
}

/** Sleutel, project, servers bekijken, formaten (GRA11) en de rechten uit de sleutel zelf (rules). */
async function ovhCheck(f: Record<string, string>): Promise<KeyCheck[]> {
  const cfg = f as unknown as OvhCfg;
  const get = await ovhLooker(cfg);
  const login = await ovhLogin(get);
  if ("fail" in login) return loginFailed(login.fail, [["project", L.project], ["servers", L.servers], ["sizes", L.sizes], ["rights", L.rights]]);
  const out = [row("login", L.login, true)];
  const pid = cfg.projectId ?? "";
  if (!pid) return [...out, row("project", L.project, false, "Vul het project-ID van je Public Cloud-project in"), row("servers", L.servers, null, NO_PROJECT), row("sizes", L.sizes, null, NO_PROJECT), row("rights", L.rights, null, NO_PROJECT)];
  const p = `/cloud/project/${encodeURIComponent(pid)}`;
  const pr = await get(p);
  out.push(good(pr.status) ? row("project", L.project, true, String(pr.json?.description ?? ""))
    : pr.status === 404 ? row("project", L.project, false, "Dit project bestaat niet (of hoort bij een ander account). Het project-ID staat bovenaan in je Public Cloud-project.")
    : pr.status === 403 ? row("project", L.project, false, "De sleutels mogen dit project niet bekijken (recht GET /cloud/project/* ontbreekt).")
    : row("project", L.project, false, failText(pr)));
  const s = await get(`${p}/instance`);
  out.push(good(s.status) ? row("servers", L.servers, true) : s.status === 403 ? row("servers", L.servers, false, "De sleutels mogen de servers van dit project niet bekijken (recht GET /cloud/project/* ontbreekt).") : row("servers", L.servers, false, failText(s)));
  const fl = await get(`${p}/flavor?region=GRA11`);
  out.push(good(fl.status) ? row("sizes", L.sizes, true, `${Array.isArray(fl.json) ? fl.json.length : 0} formaten`) : row("sizes", L.sizes, false, failText(fl)));
  out.push(ovhMissing(login.rules, [
    ["GET", `/cloud/project/${pid}/instance`, `/cloud/project/${pid}/*`],
    ["POST", `/cloud/project/${pid}/instance`, `/cloud/project/${pid}/instance`],
    ["DELETE", `/cloud/project/${pid}/instance/x`, `/cloud/project/${pid}/instance/*`],
  ], L.rights, "GET/POST/DELETE op /cloud/project/*"));
  return out;
}

/** Sleutel, zone bekijken en de rechten op /domain/zone uit de sleutel zelf. */
async function ovhDnsCheck(f: Record<string, string>, zone: string): Promise<KeyCheck[]> {
  const get = await ovhLooker(f as unknown as OvhCfg);
  const label = zone ? L.zone : L.zones;
  const login = await ovhLogin(get);
  if ("fail" in login) return loginFailed(login.fail, [["zone", label], ["rights", L.dnsRights]]);
  const out = [row("login", L.login, true)];
  const z = await get(zone ? `/domain/zone/${encodeURIComponent(zone)}` : "/domain/zone");
  out.push(good(z.status) ? row("zone", label, true, zone ? `${zone} gevonden` : "")
    : z.status === 404 ? row("zone", label, false, `Zone ${zone} staat niet bij OVHcloud DNS. Zet hem eerst in het OVHcloud-beheer (Web Cloud → Domeinen).`)
    : z.status === 403 ? row("zone", label, false, "De sleutels mogen deze zone niet bekijken (recht GET /domain/zone/* ontbreekt).")
    : row("zone", label, false, failText(z)));
  if (!zone) return [...out, row("rights", L.dnsRights, null, "Niet gecontroleerd zonder domein")];
  out.push(ovhMissing(login.rules, [
    ["GET", `/domain/zone/${zone}/record`, `/domain/zone/${zone}/*`],
    ["POST", `/domain/zone/${zone}/record`, `/domain/zone/${zone}/*`],
    ["DELETE", `/domain/zone/${zone}/record/1`, `/domain/zone/${zone}/record/*`],
  ], L.dnsRights, "GET/POST/DELETE op /domain/zone/*"));
  return out;
}

const ovhFields = [
  { key: "appKey", label: "Application key" },
  { key: "appSecret", label: "Application secret", secret: true },
  { key: "consumerKey", label: "Consumer key", secret: true },
];

export const ovh: ProviderAdapter = {
  id: "ovh",
  name: "OVHcloud",
  owner: "OVH SAS (Frankrijk)",
  home: "FR",
  signupUrl: "https://www.ovhcloud.com/nl/public-cloud/",
  keyHelp: `Maak een Public Cloud-project (het project-ID staat bovenaan in het project). Maak daarna op ${OVH_CREATE_TOKEN_URL.split("?")[0]} een sleutel met de rechten GET/POST/DELETE op /cloud/project/* en, voor DNS, op /domain/zone/*. Je krijgt een application key, application secret en consumer key.`,
  fields: [...ovhFields, { key: "projectId", label: "Project-ID (Public Cloud)" }],
  servers: {
    regions: [
      { id: "GRA11", label: "Gravelines", country: "FR", city: "Gravelines" },
      { id: "SBG5", label: "Straatsburg", country: "FR", city: "Straatsburg" },
      { id: "DE1", label: "Frankfurt", country: "DE", city: "Frankfurt" },
      { id: "WAW1", label: "Warschau", country: "PL", city: "Warschau" },
      { id: "UK1", label: "Londen", country: "GB", city: "Londen" },
    ],
    create: (f) => (viaDienst(f) ? new OvhViaDienst(f as never, landVan) : new OvhProvider(f as never)),
    opruimen: { plek: WEG.ovh, weg: (f, plek) => new OvhClient(f as never).call("DELETE", `/cloud/project/${encodeURIComponent(f.projectId ?? "")}${plek}`) },
    onderdelen: (f, lees) => { const c = new OvhClient(f as never); return leesOvh(async (pad) => (await c.call("GET", pad)).json, lees, f.projectId ?? ""); },
    fetchSizes: (f, region) => (viaDienst(f) ? dienstFormaten(f as never, region) : ovhSizes(f as never, region)),
    schijf: { inbegrepen: async (f, region) => viaDienst(f) ? {} : Object.fromEntries(((await new OvhClient(f as never).call("GET", `/cloud/project/${encodeURIComponent(f.projectId ?? "")}/flavor?region=${encodeURIComponent(region)}`)).json as { name: string; disk: number }[]).map((x) => [x.name, x.disk])) },
    check: (f) => (viaDienst(f) ? dienstCheck(f as never) : ovhCheck(f)),
    account: ovhAccount,
  },
  storage: {
    name: "OVHcloud Object Storage",
    regions: [
      { id: "gra", label: "Gravelines", country: "FR", endpoint: "https://s3.gra.io.cloud.ovh.net" },
      { id: "sbg", label: "Straatsburg", country: "FR", endpoint: "https://s3.sbg.io.cloud.ovh.net" },
      { id: "de", label: "Frankfurt", country: "DE", endpoint: "https://s3.de.io.cloud.ovh.net" },
      { id: "waw", label: "Warschau", country: "PL", endpoint: "https://s3.waw.io.cloud.ovh.net" },
      { id: "uk", label: "Londen", country: "GB", endpoint: "https://s3.uk.io.cloud.ovh.net" },
    ],
    keyHelp: "Public Cloud → Users & Roles → gebruiker met de rol ObjectStore operator → S3-sleutels genereren.",
    // € 0,0070956 per GiB. De gewone klasse in één gebouw, want zo staan deze locaties (klassen.ts).
    pricePerGbMonth: 0.00661,
    priceInfo: { vat: "excl", checked: "2026-12-31", source: "https://www.ovhcloud.com/en-ie/public-cloud/prices/", note: "Voor opslag in één gebouw" },
  },
  dns: {
    name: "OVHcloud DNS",
    fields: ovhFields,
    keyHelp: "Je domein moet bij OVHcloud DNS staan (Web Cloud → Domeinen → DNS-zone). De sleutel heeft GET/POST/DELETE-rechten op /domain/zone/* nodig; daarmee haalt je server ook zelf zijn HTTPS-certificaten.",
    async connect(fields, zone) {
      const c = new OvhClient(fields as never);
      const r = await c.call("GET", `/domain/zone/${encodeURIComponent(zone)}`, undefined, [401, 403, 404]);
      if (r.status === 401 || r.status === 403) throw new Error("OVHcloud accepteert deze sleutels niet (controleer de rechten op /domain/zone)");
      if (r.status === 404) throw new Error(`Zone ${zone} staat niet bij OVHcloud DNS. Zet hem eerst in het OVHcloud-beheer (Web Cloud → Domeinen).`);
      const ns = (r.json.nameServers ?? []) as string[];
      return { nameservers: ns.length ? ns : ["dns.ovh.net", "ns.ovh.net"] };
    },
    create: (name, f, zone) => new OvhDns(name, { ...(f as never as OvhCfg), zone }),
    onderdelen: (f, lees, zone) => { const c = new OvhClient(f as never); return leesOvhDns(async (pad) => (await c.call("GET", pad)).json, lees, zone); },
    check: ovhDnsCheck,
    // github.com/caddy-dns/ovh; endpoint "ovh-eu" = eu.api.ovh.com (zelfde API als hierboven). Zonder alle drie de sleutels: HTTP-01.
    caddy: (f) => f.appKey && f.appSecret && f.consumerKey
      ? `dns ovh {\n\t\t\tendpoint ovh-eu\n\t\t\tapplication_key ${f.appKey}\n\t\t\tapplication_secret ${f.appSecret}\n\t\t\tconsumer_key ${f.consumerKey}\n\t\t}`
      : "",
  },
};
