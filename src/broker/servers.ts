/**
 * Servers bij UpCloud, Hetzner en OVHcloud voor klanten van de Dienst ("serverproxy").
 *
 * Bij Scaleway krijgt elke klant een eigen project met een sleutel die alleen daar werkt (provision.ts). UpCloud en
 * Hetzner kunnen dat niet via hun API (Hetzner-projecten en hun tokens maak je alleen in de console; UpCloud-subaccounts
 * zien standaard alle servers). Daarom houdt de Dienst het token zelf en krijgt het cluster van de klant een eigen
 * token voor deze proxy, in het pakket als `{ token, api: "<dienst>/v1/servers/<aanbieder>" }`. De adapters van het
 * cluster (src/cluster/adapters/upcloud.ts en hetzner.ts) praten dan gewoon "UpCloud" of "Hetzner" met de proxy.
 *
 * Wat de proxy toestaat, per bestelling:
 *  - alleen servers met het label eigen-order=<bestelling> zien, bekijken, stoppen en verwijderen (dat label zet de
 *    proxy zelf bij het maken; wat de klant meestuurt telt niet);
 *  - alleen servers maken op een plek en in een formaat uit de bundel, en niet meer dan de bundel plus 2 reserve
 *    (voor verhuizen en vervangen, waarbij de nieuwe server er even naast staat);
 *  - alleen het Ubuntu-image of een openbare template, zonder SSH-sleutels, netwerken of volumes van de Dienst;
 *  - formaten en prijzen lezen (/server_types, /plan) en de openbare templates; verder niets.
 *
 * Bij OVHcloud koopt de Dienst de servers zelf, per maand, en houdt hij bij wie welke heeft: src/broker/ovh.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Bundle, ServerProviderId } from "./config.js";
import { type OrderRow, getOrder, orderState, patchState, sha256 } from "./db.js";
import { type Ctx, bundleOf } from "./context.js";
import { ApiError, call } from "./aanroep.js";
import { grensVan, meldGrens } from "./grenzen.js";
import { type OvhServer, alle, eentje, vanOrder } from "./ovh/stand.js";
import { stroom } from "./ovh/werk.js";
import { heeftOvh } from "./ovh/winkel.js";
import { ovhRoutes } from "./ovh/proxy.js";
import { aantalVan, plaatsenVan } from "./plaatsen.js";

type TokenProvider = "upcloud" | "hetzner";
export type ProxiedProvider = TokenProvider | "ovh";
export const PROXIED: ProxiedProvider[] = ["upcloud", "hetzner", "ovh"];
export const ORDER_LABEL = "eigen-order";
/** Reserve boven de bundel: bij verhuizen of vervangen staat de nieuwe server er even naast. */
export const SPARE_SERVERS = 2;

export const isProxied = (p: ServerProviderId): p is ProxiedProvider => (PROXIED as string[]).includes(p);
/** De aanbieders in deze bundel die via de proxy gaan. */
export const proxiedIn = (b: Bundle): ProxiedProvider[] => [...new Set(b.placement.map((p) => p.provider).filter(isProxied))];
const NAMEN: Record<ServerProviderId, string> = { scaleway: "Scaleway", upcloud: "UpCloud", hetzner: "Hetzner", ovh: "OVHcloud" };
export const providerName = (p: ServerProviderId) => NAMEN[p];

/** Heeft de Dienst een token voor deze aanbieder? */
export const hasProvider = (ctx: Ctx, p: ProxiedProvider) => (p === "ovh" ? heeftOvh(ctx) : !!ctx.cfg[p].token);

/** Adres van de proxy voor een aanbieder (gaat in het pakket als veld `api`). */
export const proxyUrl = (ctx: Ctx, p: ProxiedProvider) => `${ctx.cfg.publicUrl}/v1/servers/${p}`;

/**
 * Het token waarmee het cluster van deze bestelling de proxy gebruikt; maakt er een als het nog ontbreekt (bewaard als
 * hash in de status van de bestelling, het geheim versleuteld bij de andere geheimen via `store`).
 */
export function ensureServerToken(ctx: Ctx, orderId: string, current: string | undefined, store: (token: string) => void): string {
  const o = getOrder(ctx.db, orderId)!;
  if (current && orderState(o).serverTokenHash === sha256(current)) return current;
  const token = crypto.randomBytes(32).toString("hex");
  store(token);
  patchState(ctx.db, orderId, { serverTokenHash: sha256(token) });
  return token;
}

/** Proxy-toegang intrekken (opschorten, opruimen). */
export function revokeServerToken(ctx: Ctx, orderId: string) {
  patchState(ctx.db, orderId, { serverTokenHash: null });
}

// ───────── De aanbieders zelf (met het token van de Dienst) ─────────

/** Eén server van een bestelling bij een van deze aanbieders, zoals de Dienst hem ziet. */
export interface OrderServer { provider: ProxiedProvider; id: string; name: string; state: string; running: boolean; region: string; size: string; created: string }

const upcLabels = (s: any): Record<string, string> => Object.fromEntries(((s?.labels?.label ?? []) as { key: string; value: string }[]).map((l) => [l.key, l.value]));

export class ServerApi {
  constructor(readonly provider: TokenProvider, private c: { token: string; url: string }) {}
  get service() { return providerName(this.provider); }
  req(method: string, p: string, body?: unknown) {
    if (!this.c.token) throw new ApiError(this.service, 400, `De Dienst heeft geen ${this.service}-token`);
    return call(this.service, this.c.url + p, { method, headers: { authorization: `Bearer ${this.c.token}` }, body });
  }

  /**
   * Alle servers van een bestelling (ook uitgezette), of zonder bestelling die van alle klanten. Zelf nog eens op het label gefilterd.
   * Per bladzijde: Hetzner geeft er hooguit 50, UpCloud 100.
   */
  async orderServers(orderId?: string): Promise<{ raw: any; order: string; info: OrderServer }[]> {
    const out: { raw: any; order: string; info: OrderServer }[] = [], label = encodeURIComponent(orderId ? `${ORDER_LABEL}=${orderId}` : ORDER_LABEL);
    const mijn = (order: string | undefined): order is string => !!order && (!orderId || order === orderId);
    if (this.provider === "hetzner") {
      for (let page = 1; page < 200; page++) {
        const { json } = await this.req("GET", `/servers?label_selector=${label}&per_page=50&page=${page}`);
        for (const s of json?.servers ?? []) {
          const order = s?.labels?.[ORDER_LABEL];
          if (!mijn(order)) continue;
          out.push({ raw: s, order, info: { provider: "hetzner", id: String(s.id), name: String(s.name ?? ""), state: String(s.status ?? ""), running: s.status === "running" || s.status === "starting" || s.status === "initializing", region: String(s.datacenter?.location?.name ?? ""), size: String(s.server_type?.name ?? ""), created: String(s.created ?? "") } });
        }
        if (!json?.meta?.pagination?.next_page) break;
      }
    } else {
      for (let offset = 0; offset < 10_000; offset += 100) {
        const l = ((await this.req("GET", `/server?label=${label}&limit=100&offset=${offset}`)).json?.servers?.server ?? []) as any[];
        for (const s of l) {
          const order = upcLabels(s)[ORDER_LABEL];
          if (!mijn(order)) continue;
          out.push({ raw: s, order, info: { provider: "upcloud", id: String(s.uuid), name: String(s.title ?? s.hostname ?? ""), state: String(s.state ?? ""), running: s.state === "started" || s.state === "maintenance", region: String(s.zone ?? ""), size: String(s.plan ?? ""), created: String(s.created ?? "") } });
        }
        if (l.length < 100) break;
      }
    }
    return out;
  }

  /** Eén server ophalen; null als hij niet bestaat of niet bij deze bestelling hoort. */
  async ownServer(orderId: string, id: string): Promise<any | null> {
    try {
      if (this.provider === "hetzner") {
        if (!/^\d{1,20}$/.test(id)) return null;
        const s = (await this.req("GET", `/servers/${encodeURIComponent(id)}`)).json?.server;
        return s?.labels?.[ORDER_LABEL] === orderId ? s : null;
      }
      if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
      const s = (await this.req("GET", `/server/${encodeURIComponent(id)}`)).json?.server;
      return upcLabels(s)[ORDER_LABEL] === orderId ? s : null;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  }

  /** Uitzetten (opschorten, bewaker). */
  async powerOff(id: string) {
    if (this.provider === "hetzner") await this.req("POST", `/servers/${encodeURIComponent(id)}/actions/poweroff`, {});
    else await this.req("POST", `/server/${encodeURIComponent(id)}/stop`, { stop_server: { stop_type: "hard", timeout: "60" } }).catch((e) => { if (!(e instanceof ApiError && e.status === 400)) throw e; });
  }
  /** Netjes opnieuw starten; er wordt niets gewist. */
  async restart(id: string) {
    if (this.provider === "hetzner") await this.req("POST", `/servers/${encodeURIComponent(id)}/actions/reboot`, {});
    else await this.req("POST", `/server/${encodeURIComponent(id)}/restart`, { restart_server: { stop_type: "soft", timeout: "120", timeout_action: "destroy" } });
  }
  /** Weer aanzetten na opschorten. */
  async powerOn(id: string) {
    if (this.provider === "hetzner") await this.req("POST", `/servers/${encodeURIComponent(id)}/actions/poweron`, {});
    else await this.req("POST", `/server/${encodeURIComponent(id)}/start`, {});
  }
}

const tokenApi = (ctx: Ctx, p: TokenProvider) => new ServerApi(p, ctx.cfg[p]);

/** Bij OVHcloud weten we zelf wie welke server heeft; daar hoeven we het niet te vragen. */
const vanOvh = (s: OvhServer): { order: string; info: OrderServer } => ({ order: s.order_id!, info: { provider: "ovh", id: s.id, name: s.dienst ?? "", state: s.stand, running: s.stand === "draait", region: s.plek, size: s.formaat, created: new Date(s.gemaakt_at).toISOString() } });
interface ServerBeheer { orderServers(orderId?: string): Promise<{ order: string; info: OrderServer }[]>; powerOff(id: string): Promise<void>; powerOn(id: string): Promise<void>; restart(id: string): Promise<void> }
export function serverApi(ctx: Ctx, p: ProxiedProvider): ServerBeheer {
  if (p !== "ovh") return tokenApi(ctx, p);
  const doe = async (id: string, wat: "start" | "stop" | "reboot") => { const s = eentje(ctx.db, id); if (s?.dienst) await stroom(ctx, s, wat); };
  return {
    orderServers: async (orderId) => (orderId ? vanOrder(ctx.db, orderId) : alle(ctx.db)).filter((s) => s.order_id && s.node).map(vanOvh),
    powerOff: (id) => doe(id, "stop"), powerOn: (id) => doe(id, "start"), restart: (id) => doe(id, "reboot"),
  };
}

/** Servers van een bestelling bij alle proxy-aanbieders in de bundel (voor bewaker, opschorten en opruimen). */
export async function proxiedServers(ctx: Ctx, o: OrderRow): Promise<OrderServer[]> {
  const b = bundleOf(ctx, o.bundle);
  const used = new Set<ProxiedProvider>(b ? proxiedIn(b) : []);
  // Ook een aanbieder uit een eerdere bundel (na wisselen) en alles waar de Dienst een token voor heeft.
  for (const p of PROXIED) if (hasProvider(ctx, p)) used.add(p);
  const out: OrderServer[] = [];
  for (const p of used) {
    if (!hasProvider(ctx, p)) continue;
    for (const s of await serverApi(ctx, p).orderServers(o.id)) out.push(s.info);
  }
  return out;
}

// ───────── De proxy ─────────

type Reply = FastifyReply;
type Req = FastifyRequest<{ Params: Record<string, string>; Querystring: Record<string, string | string[]>; Body: any }>;

const fail = (reply: Reply, p: ProxiedProvider, status: number, message: string) =>
  reply.code(status).send(p === "hetzner" ? { error: { code: status === 403 ? "forbidden" : "invalid_input", message } } : { error: { error_code: status === 403 ? "FORBIDDEN" : "INVALID_REQUEST", error_message: message, message } });

/** Bestelling bij het token, of null. */
function orderFor(ctx: Ctx, req: FastifyRequest): OrderRow | null {
  const m = /^Bearer ([0-9a-f]{64})$/i.exec(String(req.headers.authorization ?? ""));
  if (!m) return null;
  const o = ctx.db.prepare("SELECT * FROM orders WHERE json_extract(state, '$.serverTokenHash') = ?").get(sha256(m[1].toLowerCase())) as OrderRow | undefined;
  // Opgezegd blijft werken tot de einddatum; opgeschort of mislukt niet.
  return o && o.status !== "suspended" && o.status !== "failed" ? o : null;
}

/** Labels uit een filter van de klant: Hetzner "a=b,c=d", UpCloud label=a=b (vaker mogelijk). Alleen gelijkheid. */
function wantedLabels(raw: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of raw.flatMap((x) => x.split(","))) {
    const m = /^\s*([A-Za-z0-9._/-]{1,63})\s*==?\s*([A-Za-z0-9._-]{0,255})\s*$/.exec(part);
    if (m && m[1] !== ORDER_LABEL) out[m[1]] = m[2];
  }
  return out;
}
const matches = (labels: Record<string, string>, want: Record<string, string>) => Object.entries(want).every(([k, v]) => labels[k] === v);

/** Plek en formaat moeten in de bundel staan; niet meer servers dan de bundel plus reserve. */
async function checkNew(ctx: Ctx, o: OrderRow, p: ProxiedProvider, region: string, size: string): Promise<string | null> {
  const b = bundleOf(ctx, o.bundle);
  if (!b) return "Je bundel bestaat niet meer bij de Dienst";
  const mine = plaatsenVan(ctx, o, p), aantal = aantalVan(ctx, o, p);
  if (!mine.length) return `Je bundel heeft geen servers bij ${providerName(p)}`;
  if (!mine.some((x) => x.region === region && x.size.toUpperCase() === size.toUpperCase()))
    return `Deze plek hoort niet bij je bundel: ${size} in ${region}. Wel: ${[...new Set(mine.map((x) => `${x.size} in ${x.region}`))].join(", ")}`;
  const have = (await serverApi(ctx, p).orderServers(o.id)).length;
  if (have >= aantal + SPARE_SERVERS) return `Je hebt al ${have} servers bij ${providerName(p)}; je bundel staat er ${aantal} toe (plus ${SPARE_SERVERS} tijdens verhuizen)`;
  return null;
}

/** Wat een server-naam, label of hostnaam mag zijn. */
const SAFE = /^[A-Za-z0-9._-]{1,63}$/;
function cleanLabels(raw: unknown, orderId: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (raw && typeof raw === "object") for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k !== ORDER_LABEL && SAFE.test(k) && typeof v === "string" && /^[A-Za-z0-9._-]{0,63}$/.test(v) && Object.keys(out).length < 10) out[k] = v;
  }
  out[ORDER_LABEL] = orderId;
  return out;
}

async function relay(ctx: Ctx, reply: Reply, fn: () => Promise<{ status: number; json: any }>, p: ProxiedProvider) {
  try {
    const r = await fn();
    return r.status === 204 || r.json == null ? reply.code(r.status).send() : reply.code(r.status).send(r.json);
  } catch (e) {
    const grens = grensVan(e);
    if (grens) ctx.track(meldGrens(ctx, grens));
    if (e instanceof ApiError && e.status >= 400 && (e.status < 500 || grens?.op)) return reply.code(e.status).send(e.body ?? { error: { message: e.message } });
    return fail(reply, p, 502, `${providerName(p)} niet bereikbaar: ${(e as Error).message}`);
  }
}

function hetznerRoutes(app: FastifyInstance, ctx: Ctx) {
  const P = "hetzner" as const;
  const base = "/v1/servers/hetzner";
  const api = () => tokenApi(ctx, P);
  const auth = (req: FastifyRequest, reply: Reply) => {
    if (!hasProvider(ctx, P)) { fail(reply, P, 503, "Deze Dienst biedt geen servers bij Hetzner aan"); return null; }
    const o = orderFor(ctx, req);
    if (!o) { reply.code(401).send({ error: { code: "unauthorized", message: "Geen geldige toegang tot servers bij de Dienst" } }); return null; }
    return o;
  };

  app.get(`${base}/servers`, async (req: Req, reply) => {
    const o = auth(req, reply); if (!o) return;
    const sel = req.query.label_selector;
    const want = wantedLabels(Array.isArray(sel) ? sel : sel ? [sel] : []);
    try {
      const servers = (await api().orderServers(o.id)).map((s) => s.raw).filter((s) => matches(s.labels ?? {}, want));
      return { servers, meta: { pagination: { page: 1, per_page: servers.length, previous_page: null, next_page: null, last_page: 1, total_entries: servers.length } } };
    } catch (e) { return fail(reply, P, 502, `Hetzner niet bereikbaar: ${(e as Error).message}`); }
  });

  app.get(`${base}/servers/:id`, async (req: Req, reply) => {
    const o = auth(req, reply); if (!o) return;
    const s = await api().ownServer(o.id, req.params.id).catch(() => null);
    return s ? { server: s } : reply.code(404).send({ error: { code: "not_found", message: "Server niet gevonden" } });
  });

  app.post(`${base}/servers`, async (req: Req, reply) => {
    const o = auth(req, reply); if (!o) return;
    const b: any = req.body ?? {};
    const location = String(b.location ?? ""), type = String(b.server_type ?? "");
    const image = b.image === undefined ? "ubuntu-24.04" : String(b.image);
    if (!SAFE.test(String(b.name ?? "")) || !SAFE.test(location) || !SAFE.test(type)) return fail(reply, P, 400, "Naam, plek of formaat klopt niet");
    if (!/^ubuntu-\d{2}\.\d{2}$/.test(image)) return fail(reply, P, 400, "Alleen een Ubuntu-image van Hetzner");
    if (typeof b.user_data !== "string" || b.user_data.length > 32 * 1024) return fail(reply, P, 400, "Opstartscript ontbreekt of is te groot");
    const why = await checkNew(ctx, o, P, location, type).catch((e) => `Hetzner niet bereikbaar: ${(e as Error).message}`);
    if (why) return fail(reply, P, 403, why);
    const body = {
      name: String(b.name), server_type: type, image, location, user_data: b.user_data,
      labels: cleanLabels(b.labels, o.id),
      public_net: { enable_ipv4: b.public_net?.enable_ipv4 !== false, enable_ipv6: b.public_net?.enable_ipv6 !== false },
    };
    return relay(ctx, reply, () => api().req("POST", "/servers", body), P);
  });

  app.delete(`${base}/servers/:id`, async (req: Req, reply) => {
    const o = auth(req, reply); if (!o) return;
    const s = await api().ownServer(o.id, req.params.id).catch(() => null);
    if (!s) return reply.code(404).send({ error: { code: "not_found", message: "Server niet gevonden" } });
    return relay(ctx, reply, () => api().req("DELETE", `/servers/${encodeURIComponent(s.id)}`), P);
  });

  app.post(`${base}/servers/:id/actions/:action`, async (req: Req, reply) => {
    const o = auth(req, reply); if (!o) return;
    const action = req.params.action;
    if (!["change_dns_ptr", "poweron", "poweroff", "reboot", "shutdown"].includes(action)) return fail(reply, P, 403, "Deze handeling kan niet via de Dienst");
    const s = await api().ownServer(o.id, req.params.id).catch(() => null);
    if (!s) return reply.code(404).send({ error: { code: "not_found", message: "Server niet gevonden" } });
    let body: unknown = {};
    if (action === "change_dns_ptr") {
      const ptr = String((req.body as any)?.dns_ptr ?? "").toLowerCase().replace(/\.$/, "");
      if (ptr !== o.domain && !ptr.endsWith(`.${o.domain}`)) return fail(reply, P, 403, `Reverse DNS alleen onder ${o.domain}`);
      body = { ip: String((req.body as any)?.ip ?? ""), dns_ptr: ptr };
    }
    return relay(ctx, reply, () => api().req("POST", `/servers/${encodeURIComponent(s.id)}/actions/${encodeURIComponent(action)}`, body), P);
  });

  // Formaten en prijzen: openbaar, niets van de Dienst zelf.
  app.get(`${base}/server_types`, async (req: Req, reply) => {
    if (!auth(req, reply)) return;
    return relay(ctx, reply, () => api().req("GET", "/server_types?per_page=50"), P);
  });
}

function upcloudRoutes(app: FastifyInstance, ctx: Ctx) {
  const P = "upcloud" as const;
  const base = "/v1/servers/upcloud";
  const api = () => tokenApi(ctx, P);
  const auth = (req: FastifyRequest, reply: Reply) => {
    if (!hasProvider(ctx, P)) { fail(reply, P, 503, "Deze Dienst biedt geen servers bij UpCloud aan"); return null; }
    const o = orderFor(ctx, req);
    if (!o) { reply.code(401).send({ error: { error_code: "AUTHENTICATION_FAILED", error_message: "Geen geldige toegang tot servers bij de Dienst" } }); return null; }
    return o;
  };
  const notFound = (reply: Reply) => reply.code(404).send({ error: { error_code: "SERVER_NOT_FOUND", error_message: "Server niet gevonden" } });

  // "Inloggen" voor de sleutelcontrole: niets van het account van de Dienst laten zien.
  app.get(`${base}/account`, async (req: Req, reply) => {
    const o = auth(req, reply); if (!o) return;
    return { account: { username: `eigen-cloud-${o.id}` } };
  });

  app.get(`${base}/plan`, async (req: Req, reply) => {
    if (!auth(req, reply)) return;
    return relay(ctx, reply, () => api().req("GET", "/plan"), P);
  });

  // Alleen openbare templates (geen eigen schijven of images van de Dienst).
  app.get(`${base}/storage/template`, async (req: Req, reply) => {
    if (!auth(req, reply)) return;
    try {
      const { json } = await api().req("GET", "/storage/template");
      return { storages: { storage: ((json?.storages?.storage ?? []) as any[]).filter((s) => s.access === "public") } };
    } catch (e) { return fail(reply, P, 502, `UpCloud niet bereikbaar: ${(e as Error).message}`); }
  });

  app.get(`${base}/server`, async (req: Req, reply) => {
    const o = auth(req, reply); if (!o) return;
    const q = req.query.label;
    const want = wantedLabels(Array.isArray(q) ? q : q ? [q] : []);
    try {
      return { servers: { server: (await api().orderServers(o.id)).map((s) => s.raw).filter((s) => matches(upcLabels(s), want)) } };
    } catch (e) { return fail(reply, P, 502, `UpCloud niet bereikbaar: ${(e as Error).message}`); }
  });

  app.get(`${base}/server/:id`, async (req: Req, reply) => {
    const o = auth(req, reply); if (!o) return;
    const s = await api().ownServer(o.id, req.params.id).catch(() => null);
    return s ? { server: s } : notFound(reply);
  });

  app.post(`${base}/server`, async (req: Req, reply) => {
    const o = auth(req, reply); if (!o) return;
    const s = (req.body as any)?.server ?? {};
    const zone = String(s.zone ?? ""), plan = String(s.plan ?? "");
    if (!SAFE.test(zone) || !SAFE.test(plan) || !/^[A-Za-z0-9 ._-]{1,64}$/.test(String(s.title ?? "")) || !/^[A-Za-z0-9.-]{1,128}$/.test(String(s.hostname ?? ""))) return fail(reply, P, 400, "Naam, plek of formaat klopt niet");
    if (typeof s.user_data !== "string" || s.user_data.length > 32 * 1024) return fail(reply, P, 400, "Opstartscript ontbreekt of is te groot");
    const disks = (s.storage_devices?.storage_device ?? []) as any[];
    if (disks.length !== 1 || disks[0]?.action !== "clone" || !/^[0-9a-f-]{36}$/i.test(String(disks[0]?.storage ?? "")) || !(Number(disks[0]?.size) >= 10 && Number(disks[0]?.size) <= 200))
      return fail(reply, P, 400, "Eén schijf, gekloond van een openbare template (10 tot 200 GB)");
    const why = await checkNew(ctx, o, P, zone, plan).catch((e) => `UpCloud niet bereikbaar: ${(e as Error).message}`);
    if (why) return fail(reply, P, 403, why);
    // De template moet openbaar zijn: geen kopie van een schijf van de Dienst of van een andere klant.
    try {
      const t = (await api().req("GET", `/storage/${encodeURIComponent(disks[0].storage)}`)).json?.storage;
      if (t?.access !== "public" || t?.type !== "template") return fail(reply, P, 403, "Alleen een openbare template van UpCloud");
    } catch (e) { return fail(reply, P, e instanceof ApiError && e.status === 404 ? 403 : 502, e instanceof ApiError && e.status === 404 ? "Template niet gevonden" : `UpCloud niet bereikbaar: ${(e as Error).message}`); }
    const ifaces = ((s.networking?.interfaces?.interface ?? []) as any[]).filter((i) => i?.type === "public" || i?.type === "utility")
      .map((i) => ({ type: i.type, ip_addresses: { ip_address: ((i.ip_addresses?.ip_address ?? []) as any[]).filter((a) => a?.family === "IPv4" || a?.family === "IPv6").map((a) => ({ family: a.family })) } }));
    const labels = cleanLabels(Object.fromEntries(((s.labels?.label ?? []) as any[]).map((l) => [String(l?.key), String(l?.value)])), o.id);
    const body = {
      server: {
        zone, plan, title: String(s.title), hostname: String(s.hostname), metadata: "yes", user_data: s.user_data,
        labels: { label: Object.entries(labels).map(([key, value]) => ({ key, value })) },
        storage_devices: { storage_device: [{ action: "clone", storage: disks[0].storage, title: "root", size: Number(disks[0].size), tier: disks[0].tier === "standard" ? "standard" : "maxiops", encrypted: "yes" }] },
        networking: { interfaces: { interface: ifaces.length ? ifaces : [{ type: "public", ip_addresses: { ip_address: [{ family: "IPv4" }] } }] } },
        login_user: { username: "root", create_password: "no" },
      },
    };
    return relay(ctx, reply, () => api().req("POST", "/server", body), P);
  });

  app.post(`${base}/server/:id/stop`, async (req: Req, reply) => {
    const o = auth(req, reply); if (!o) return;
    const s = await api().ownServer(o.id, req.params.id).catch(() => null);
    if (!s) return notFound(reply);
    return relay(ctx, reply, () => api().req("POST", `/server/${encodeURIComponent(s.uuid)}/stop`, { stop_server: { stop_type: (req.body as any)?.stop_server?.stop_type === "soft" ? "soft" : "hard", timeout: "60" } }), P);
  });

  // Een server die niet meer antwoordt opnieuw starten; er wordt niets gewist.
  app.post(`${base}/server/:id/restart`, async (req: Req, reply) => {
    const o = auth(req, reply); if (!o) return;
    const s = await api().ownServer(o.id, req.params.id).catch(() => null);
    if (!s) return notFound(reply);
    return relay(ctx, reply, () => api().req("POST", `/server/${encodeURIComponent(s.uuid)}/restart`, { restart_server: { stop_type: "soft", timeout: "120", timeout_action: "destroy" } }), P);
  });

  app.delete(`${base}/server/:id`, async (req: Req, reply) => {
    const o = auth(req, reply); if (!o) return;
    const s = await api().ownServer(o.id, req.params.id).catch(() => null);
    if (!s) return notFound(reply);
    // Altijd met schijven en back-ups: anders blijven die bij de Dienst staan (en kosten geld).
    return relay(ctx, reply, () => api().req("DELETE", `/server/${encodeURIComponent(s.uuid)}?storages=1&backups=delete`), P);
  });
}

export function registerServerProxy(app: FastifyInstance, ctx: Ctx) {
  void app.register(async (sub) => {
    // De adapters sturen ook bij DELETE en zonder body "content-type: application/json" (de echte API's vinden dat goed).
    sub.removeContentTypeParser("application/json");
    sub.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
      if (!body) return done(null, undefined);
      try { done(null, JSON.parse(String(body))); } catch (e) { (e as { statusCode?: number }).statusCode = 400; done(e as Error, undefined); }
    });
    hetznerRoutes(sub, ctx);
    upcloudRoutes(sub, ctx);
    ovhRoutes(sub, ctx, (req) => orderFor(ctx, req));
  });
}
