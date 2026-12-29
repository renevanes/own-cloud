import crypto from "node:crypto";
import type { CreateSpec, Provider, ProviderAdapter, RegionInfo, ServerInfo, SizeOption } from "./types.js";
import { OPEN_PORTS, send, sleep } from "./http.js";
import { L, RIGHTS_HIDDEN, good, look, loginFailed, row, failText, type KeyCheck } from "./check.js";
import { WEG } from "../onderdelen/bij/weg.js";
import { leesGoogle } from "../onderdelen/bij/groot.js";

/**
 * Google Cloud: servers via de Compute Engine API v1 en opslag via Cloud Storage (dat ook S3 spreekt, met HMAC-sleutels).
 * Alleen locaties in de EU. Inloggen met het sleutelbestand van een serviceaccount
 * (developers.google.com/identity/protocols/oauth2/service-account).
 */
export const googleUrls = () => ({
  token: process.env.EIGEN_GOOGLE_TOKEN ?? "https://oauth2.googleapis.com/token",
  api: (process.env.EIGEN_GOOGLE_API ?? "https://compute.googleapis.com/compute/v1").replace(/\/+$/, ""),
});
/** Wachttijd tussen het opvragen van een lopende opdracht (tests zetten hem op 0). */
export const googleTiming = { pollMs: 2000, polls: 150 };

/** Een server staat in een zone (datacenter); in Nederland zijn er drie, zodat "Alles in Nederland" kan. */
export const GOOGLE_ZONES: RegionInfo[] = [
  { id: "europe-west4-a", label: "Eemshaven a", country: "NL", city: "Eemshaven" },
  { id: "europe-west4-b", label: "Eemshaven b", country: "NL", city: "Eemshaven" },
  { id: "europe-west4-c", label: "Eemshaven c", country: "NL", city: "Eemshaven" },
  { id: "europe-west1-b", label: "Saint-Ghislain", country: "BE", city: "Saint-Ghislain" },
  { id: "europe-west3-a", label: "Frankfurt", country: "DE", city: "Frankfurt" },
  { id: "europe-west9-a", label: "Parijs", country: "FR", city: "Parijs" },
  { id: "europe-north1-a", label: "Hamina", country: "FI", city: "Hamina" },
  { id: "europe-central2-a", label: "Warschau", country: "PL", city: "Warschau" },
  { id: "europe-west8-a", label: "Milaan", country: "IT", city: "Milaan" },
  { id: "europe-southwest1-a", label: "Madrid", country: "ES", city: "Madrid" },
];

const TAG = "eigen-cloud";
const FILE_HELP = "Dit is geen sleutelbestand van Google. Open het JSON-bestand dat je bij Sleutels hebt gedownload en plak de hele inhoud, van { tot en met }.";
const LOGIN_HELP = "Google herkent deze sleutel niet (meer). Maak een nieuwe: Google Cloud-console → IAM en beheer → Serviceaccounts → je account → Sleutels → Sleutel toevoegen (JSON).";
const RIGHTS_HELP = "Dit serviceaccount mag dit niet. Geef het in IAM en beheer → IAM de rol Compute-beheerder (Compute Admin).";
const API_HELP = "De Compute Engine API staat nog uit in dit project. Zet hem aan: Google Cloud-console → API's en services → Compute Engine API → Inschakelen (er moet een betaalrekening aan het project hangen).";

type Account = { project: string; email: string; key: string };
export class GoogleError extends Error { constructor(message: string, readonly status: number) { super(message); } }

/** Het geplakte sleutelbestand. Alleen project, e-mailadres en sleutel tellen; adressen uit het bestand gebruiken we niet. */
export function googleAccount(f: Record<string, string>): Account {
  let j: any = null;
  try { j = JSON.parse(f.serviceAccount ?? ""); } catch { /* geen JSON */ }
  if (j?.type !== "service_account" || !j.project_id || !j.client_email || !/BEGIN PRIVATE KEY/.test(j.private_key ?? "")) throw new GoogleError(FILE_HELP, 401);
  return { project: String(j.project_id), email: String(j.client_email), key: String(j.private_key) };
}

const tokens = new Map<string, { token: string; until: number }>();
/** Ondertekende JWT (RS256) inwisselen voor een toegangstoken van een uur, alleen voor Compute Engine. */
async function googleToken(a: Account): Promise<string> {
  const url = googleUrls().token, key = crypto.createHash("sha256").update([url, a.email, a.key].join("\n")).digest("hex");
  const hit = tokens.get(key);
  if (hit && hit.until > Date.now()) return hit.token;
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000);
  const head = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: a.email, scope: "https://www.googleapis.com/auth/compute", aud: "https://oauth2.googleapis.com/token", iat, exp: iat + 3600 })}`;
  let signature: string;
  try { signature = crypto.sign("RSA-SHA256", Buffer.from(head), a.key).toString("base64url"); } catch { throw new GoogleError(FILE_HELP, 401); }
  const r = await send(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${signature}` }).toString() });
  if (!r.ok || !r.json?.access_token) {
    if (r.status >= 400 && r.status < 500) throw new GoogleError(LOGIN_HELP, 401);
    throw new GoogleError(`Google: inloggen lukt nu niet (fout ${r.status})`, r.status);
  }
  tokens.set(key, { token: r.json.access_token, until: Date.now() + (Number(r.json.expires_in ?? 3600) - 300) * 1000 });
  return r.json.access_token;
}

function reason(status: number, json: any) {
  const m = String(json?.error?.message ?? "");
  if (/has not been used in project|is disabled/i.test(m)) return API_HELP;
  if (status === 403 && /permission/i.test(m)) return `${RIGHTS_HELP} (${m.slice(0, 160)})`;
  return m || `fout ${status}`;
}

/** Verzoek binnen het project; `path` begint met "/". */
async function gce(a: Account, method: string, path: string, body?: unknown, okStatus: number[] = []) {
  const url = `${googleUrls().api}/projects/${encodeURIComponent(a.project)}${path}`;
  const r = await send(url, { method, headers: { authorization: `Bearer ${await googleToken(a)}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok && !okStatus.includes(r.status)) throw new GoogleError(`Google: ${reason(r.status, r.json)}`, r.status);
  return { status: r.status, json: r.json ?? {} };
}

/** Wacht tot een opdracht klaar is. `scope` is "/global" of "/zones/<zone>". */
async function waitOp(a: Account, scope: string, op: any) {
  for (let i = 0; i < googleTiming.polls; i++) {
    if (op.status === "DONE") {
      const e = op.error?.errors?.[0];
      if (e) throw new GoogleError(`Google: ${e.message ?? e.code}${e.code ? ` [${e.code}]` : ""}`, op.httpErrorStatusCode ?? 0);
      return;
    }
    await sleep(googleTiming.pollMs);
    op = (await gce(a, "GET", `${scope}/operations/${op.name}`)).json;
  }
  throw new Error("Google: de opdracht duurt te lang");
}

/** Labels bij Google: kleine letters, cijfers, streepjes, hooguit 63 tekens. */
const label = (s: string) => s.toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 63);

// ───────── Servers ─────────

export class GoogleProvider implements Provider {
  readonly name = "google";
  private ready = false;
  constructor(private cfg: Record<string, string>) {}
  country(zone: string) { return GOOGLE_ZONES.find((z) => z.id === zone)?.country ?? "NL"; }

  /** Eén firewallregel "eigen-cloud" in het standaardnetwerk, alleen voor servers met dat label. */
  private async firewall(a: Account) {
    if (this.ready) return;
    if ((await gce(a, "GET", `/global/firewalls/${TAG}`, undefined, [404])).status === 404) {
      const r = await gce(a, "POST", "/global/firewalls", {
        name: TAG, description: "Eigen Cloud: mail, web en verkeer tussen de servers", network: "global/networks/default", direction: "INGRESS",
        sourceRanges: ["0.0.0.0/0"], targetTags: [TAG], allowed: [{ IPProtocol: "tcp", ports: OPEN_PORTS.map(String) }, { IPProtocol: "icmp" }],
      }, [409]);
      if (r.status !== 409) await waitOp(a, "/global", r.json);
    }
    this.ready = true;
  }
  async create(s: CreateSpec): Promise<ServerInfo> {
    const a = googleAccount(this.cfg), zone = s.region, scope = `/zones/${zone}`;
    await this.firewall(a);
    const name = `${s.cluster}-${s.nodeId}`.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/^(?![a-z])/, "e").slice(0, 63).replace(/-+$/, "");
    const op = (await gce(a, "POST", `${scope}/instances`, {
      name, machineType: `zones/${zone}/machineTypes/${s.size}`,
      labels: { cluster: label(s.cluster), node: label(s.nodeId), kind: s.kind },
      tags: { items: [TAG] },
      disks: [{ boot: true, autoDelete: true, initializeParams: { sourceImage: "projects/ubuntu-os-cloud/global/images/family/ubuntu-2404-lts-amd64", diskSizeGb: String(Number(this.cfg.diskGb) || 25), diskType: `zones/${zone}/diskTypes/pd-balanced` } }],
      networkInterfaces: [{ network: "global/networks/default", accessConfigs: [{ type: "ONE_TO_ONE_NAT", name: "External NAT" }] }],
      // "user-data" leest cloud-init één keer; "startup-script" zou bij elke start opnieuw draaien.
      metadata: { items: [{ key: "user-data", value: s.userData }, { key: "block-project-ssh-keys", value: "TRUE" }] },
      shieldedInstanceConfig: { enableSecureBoot: true, enableVtpm: true, enableIntegrityMonitoring: true },
    })).json;
    const serverId = `${zone}/${name}`;
    try {
      await waitOp(a, scope, op);
      const ipv4 = (await gce(a, "GET", `${scope}/instances/${name}`)).json.networkInterfaces?.[0]?.accessConfigs?.[0]?.natIP;
      if (!ipv4) throw new Error("Google: de server kreeg geen publiek adres");
      return { serverId, ipv4, country: this.country(zone) };
    } catch (e) {
      await this.destroy(serverId).catch(() => {});
      throw e;
    }
  }
  async destroy(serverId: string) {
    const [zone, name] = serverId.split("/");
    await gce(googleAccount(this.cfg), "DELETE", `/zones/${zone}/instances/${name}`, undefined, [404]);
  }
  async list(cluster: string) {
    const a = googleAccount(this.cfg), out: { serverId: string; nodeId: string }[] = [];
    for (let page = ""; ;) {
      const { json } = await gce(a, "GET", `/aggregated/instances?filter=${encodeURIComponent(`labels.cluster=${label(cluster)}`)}${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`);
      for (const [where, z] of Object.entries((json.items ?? {}) as Record<string, { instances?: { name: string; status?: string; labels?: Record<string, string>; tags?: { items?: string[] } }[] }>)) {
        for (const i of z.instances ?? []) {
          if (i.labels?.cluster === label(cluster) && i.tags?.items?.includes(TAG) && i.status !== "STOPPING") out.push({ serverId: `${where.replace(/^zones\//, "")}/${i.name}`, nodeId: i.labels.node ?? "" });
        }
      }
      page = json.nextPageToken ?? "";
      if (!page) return out;
    }
  }
}

/** E2, de voordelige reeks. Google geeft prijzen alleen per onderdeel (processor, geheugen); de console toont "prijs onbekend". */
const SIZE = /^e2-(micro|small|medium|standard-[248])$/;
async function googleSizes(f: Record<string, string>, zone: string): Promise<SizeOption[]> {
  const a = googleAccount(f), out: SizeOption[] = [];
  for (let page = ""; ;) {
    const { json } = await gce(a, "GET", `/zones/${zone}/machineTypes?maxResults=500${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`);
    for (const t of (json.items ?? []) as { name: string; guestCpus: number; memoryMb: number; deprecated?: unknown }[]) {
      if (SIZE.test(t.name) && !t.deprecated) out.push({ size: t.name, label: `${t.guestCpus} vCPU, ${t.memoryMb / 1024} GB`, ramGb: t.memoryMb / 1024, cpus: t.guestCpus, monthly: null });
    }
    page = json.nextPageToken ?? "";
    if (!page) break;
  }
  if (!out.length) throw new Error("Google geeft hier geen geschikte formaten");
  return out.sort((x, y) => x.ramGb - y.ramGb || x.cpus - y.cpus || (x.size < y.size ? -1 : 1));
}

// ───────── Sleutels controleren (alleen lezen) ─────────

/** Inloggen, GET aggregated/instances en GET machineTypes. Wat het account verder mag, laat Compute Engine niet zien. */
async function googleCheck(f: Record<string, string>): Promise<KeyCheck[]> {
  const rest: [string, string][] = [["servers", L.servers], ["sizes", L.sizes], ["rights", L.rights]];
  let a: Account, token: string;
  try { a = googleAccount(f); token = await googleToken(a); } catch (e) { return loginFailed((e as Error).message, rest); }
  const s = await look(`${googleUrls().api}/projects/${encodeURIComponent(a.project)}/aggregated/instances?maxResults=1`, { authorization: `Bearer ${token}` });
  const servers = good(s.status) ? row("servers", L.servers, true) : row("servers", L.servers, false, s.json?.error ? reason(s.status, s.json) : failText(s));
  let sizes: KeyCheck;
  try { sizes = row("sizes", L.sizes, true, `${(await googleSizes(f, GOOGLE_ZONES[0].id)).length} formaten; prijzen geeft Google niet per server door`); } catch (e) { sizes = row("sizes", L.sizes, false, (e as Error).message); }
  return [row("login", L.login, true), servers, sizes, row("rights", L.rights, null, RIGHTS_HIDDEN)];
}

/** Opslagregio's: dezelfde plaatsen, zonder de letter van de zone. */
const STORES = GOOGLE_ZONES.filter((z) => !/west4-[bc]$/.test(z.id)).map((z) => ({ id: z.id.replace(/-[a-z]$/, ""), label: z.city, country: z.country, endpoint: "https://storage.googleapis.com" }));

export const google: ProviderAdapter = {
  id: "google",
  name: "Google Cloud",
  owner: "Google (Verenigde Staten)",
  home: "US",
  signupUrl: "https://cloud.google.com/",
  keyHelp: "Google Cloud-console → zet bij API's en services de Compute Engine API aan. Daarna IAM en beheer → Serviceaccounts → account maken met de rol Compute-beheerder (Compute Admin) → Sleutels → Sleutel toevoegen → JSON. Open het gedownloade bestand en plak de hele inhoud hieronder.",
  fields: [{ key: "serviceAccount", label: "Inhoud van het sleutelbestand (JSON)", secret: true, placeholder: "{ \"type\": \"service_account\", … }" }],
  servers: {
    regions: GOOGLE_ZONES,
    create: (f) => new GoogleProvider(f),
    opruimen: { plek: WEG.google, weg: (f, plek) => gce(googleAccount(f), "DELETE", plek) },
    onderdelen: (f, lees) => {
      const a = googleAccount(f), per = (x: any) => Object.values(x ?? {}) as any[];
      const blader = async (pad: string, rijen: (j: any) => any[]) => {
        const uit: any[] = [];
        for (let na = ""; ;) { const { json } = await gce(a, "GET", `${pad}?maxResults=500${na ? `&pageToken=${encodeURIComponent(na)}` : ""}`); uit.push(...rijen(json)); if (!json.nextPageToken || json.nextPageToken === na) return uit; na = json.nextPageToken; }
      };
      leesGoogle((wat) => blader(`/aggregated/${wat}`, (j) => per(j.items).flatMap((z) => z[wat] ?? [])), (wat) => blader(`/global/${wat}`, (j) => j.items ?? []), lees);
    },
    fetchSizes: googleSizes,
    check: googleCheck,
    accountUitleg: "Google geeft verbruik alleen door via een aparte database die je zelf moet inrichten. Kijk daarvoor in je account bij Google.",
  },
  storage: {
    name: "Google Cloud Storage",
    regions: STORES,
    keyHelp: "Google Cloud-console → Cloud Storage → Instellingen → Interoperabiliteit → sleutel maken voor een serviceaccount met de rol Opslagbeheerder (Storage Admin). Je krijgt een toegangssleutel (begint met GOOG) en een geheim.",
    pricePerGbMonth: null,
    priceInfo: { vat: "excl", checked: "2026-12-23", source: "https://cloud.google.com/storage/pricing", note: "De prijslijst is in dollars; niet omgerekend" },
  },
};
