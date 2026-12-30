/**
 * Beheerhandelingen van buitenaf (beheerconsole en CLI): eerste node starten / wekken, status lezen,
 * opdrachten aan het cluster geven, en de beheerconfiguratie veilig in de opslag bewaren.
 */
import crypto from "node:crypto";
import { deriveKey, openJson, sealJson } from "./crypto.js";
import { keysFor, startvak, type ClusterConfig, type Member } from "./config.js";
import { makeProvider } from "./providers.js";
import { makeStore, S3Store, type ObjectStore, type StoreConfig } from "./stores.js";
import { imageUrls, userData } from "./cloudinit.js";
import { rustigeImages } from "./rustig.js";
import { nieuwBegin, schrijf as schrijfOpvolging } from "./opvolging.js";
import { zetKlaar } from "./programma.js";
import { vanOns, vasteImages } from "./uitgave.js";
import { rpc } from "./transport.js";
import type { ServerInfo } from "./adapters/types.js";
import { parseBudget, serverPrices } from "./costs.js";
import { startOpslag } from "./startopslag.js";
import type { Opruimen } from "../console/backupsuitdunnen.js";
import type { Weggooikeuze } from "./weggegooid.js";
import { maakServer } from "./voorraad.js";

/** Extra back-up koppelen via het gewone webadres (zie routes.ts); buiten /api/cluster, want daar moet je ingelogd zijn. */
export const BACKUP_ROUTE = "/api/beheer/extra-backup";

export interface Manifest {
  cluster: string; state: "awake" | "asleep"; term: number; lastSeq: number; updated: number; leader: string;
  nodes: { id: string; kind: string; provider: string; region: string | null; country: string | null; ipv4: string | null; clusterUrl?: string | null; status: string }[];
  topology: { kind: string; provider: string; region: string; size: string }[];
  lastDrill?: { ts: number; message: string } | null;
  /** Wat er van de back-ups weg mag (console/backupsuitdunnen.ts). Een oudere versie zegt er niets over. */ opruimen?: Opruimen;
  /** Hoe lang wat je weggooide in je back-ups blijft (console/weggegooidwissen.ts). */ weggegooid?: Weggooikeuze;
  /** Zoveel GB schijf heeft een server voor deze cloud nodig; 0 = een gewone schijf is genoeg. Een oudere versie zegt er niets over. */ schijf?: number;
  _store?: string;
}

export async function readManifest(c: ClusterConfig): Promise<Manifest | null> {
  const keys = keysFor(c);
  let best: Manifest | null = null;
  for (const s of c.stores.map(makeStore)) {
    try {
      const buf = await s.getBuffer("manifest.enc");
      if (!buf) continue;
      const m = openJson<Manifest>(keys.manifest!, buf, "manifest");
      if (!best || m.updated > best.updated) best = { ...m, _store: s.name };
    } catch { /* volgende opslag */ }
  }
  return best;
}

/** Ondertekende opdracht: alleen wie de hoofdsleutel heeft (niet een witness) kan jobs starten. */
export function adminProof(masterKeyHex: string, payload: unknown) {
  const ts = Date.now();
  const mac = crypto.createHmac("sha256", deriveKey(Buffer.from(masterKeyHex, "hex"), "admin")).update(`${ts}:${JSON.stringify(payload)}`).digest("hex");
  return { ts, mac };
}
export function verifyAdminProof(masterKeyHex: string, payload: unknown, proof: { ts: number; mac: string } | undefined) {
  if (!proof || typeof proof.mac !== "string" || !/^[0-9a-f]{64}$/.test(proof.mac) || !(Math.abs(Date.now() - proof.ts) <= 120_000)) return false;
  const good = crypto.createHmac("sha256", deriveKey(Buffer.from(masterKeyHex, "hex"), "admin")).update(`${proof.ts}:${JSON.stringify(payload)}`).digest("hex");
  return crypto.timingSafeEqual(Buffer.from(good), Buffer.from(proof.mac));
}

function memberUrls(m: Manifest, c: ClusterConfig) {
  return m.nodes.filter((n) => n.status !== "removed").map((n) => n.clusterUrl ?? `http://${n.ipv4}:${c.clusterPort}`);
}

/** Zoekt de leider via de nodes uit het manifest (of een opgegeven lijst). */
export async function findLeader(c: ClusterConfig, urls: string[]): Promise<{ url: string; status: any } | null> {
  const keys = keysFor(c);
  const tried = new Set<string>();
  const queue = [...urls];
  while (queue.length) {
    const url = queue.shift()!;
    if (tried.has(url)) continue;
    tried.add(url);
    try {
      const st = await rpc<any>(keys.cluster, url, { type: "status" }, 3000);
      if (st.opgevolgd) continue; // een oude cloud die op slot staat (opvolging.ts)
      if (st.role === "leader") return { url, status: st };
      const leader = (st.members as Member[] | undefined)?.find((x) => x.id === st.leaderId);
      if (leader) queue.unshift(leader.clusterUrl);
      for (const mb of (st.members as Member[] | undefined) ?? []) queue.push(mb.clusterUrl);
    } catch { /* niet bereikbaar */ }
  }
  return null;
}

export async function probeCluster(c: ClusterConfig, m: Manifest): Promise<string[]> {
  const keys = keysFor(c);
  const alive: string[] = [];
  await Promise.all(m.nodes.filter((n) => n.status !== "removed").map(async (n) => {
    try { await rpc(keys.cluster, n.clusterUrl ?? `http://${n.ipv4}:${c.clusterPort}`, { type: "status" }, 3000).then((st: any) => { if (!st?.opgevolgd) alive.push(n.id); }); } catch { /* weg */ }
  }));
  return alive;
}

/** Live overzicht van de leider, met terugval op het manifest. */
export async function clusterStatus(c: ClusterConfig, extraUrls: string[] = []) {
  const m = await readManifest(c);
  const urls = [...extraUrls, ...(m ? memberUrls(m, c) : [])];
  const leader = urls.length ? await findLeader(c, urls) : null;
  let live: any = null;
  if (leader) live = await rpc<any>(keysFor(c).cluster, leader.url, { type: "clusterSummary" }, 5000).catch(() => null);
  return { manifest: m, leaderUrl: leader?.url ?? null, live };
}

export async function sendJob(c: ClusterConfig, leaderUrl: string, type: string, params: Record<string, unknown> = {}) {
  const payload = { type, params };
  return rpc<{ ok: boolean; id?: string; error?: string }>(keysFor(c).cluster, leaderUrl, { type: "adminJob", job: payload, proof: adminProof(c.masterKey!, payload) }, 5000);
}

/** Start de eerste node van een (nieuw of slapend) cluster. */
export async function provisionFirstNode(c: ClusterConfig, opts: { vernieuw?: (nodeId: string, script: string) => Promise<ServerInfo>; provider: string; region: string; size: string; disk?: number; country?: string; term?: number; initialSettings?: Record<string, string>; adminOverride?: ClusterConfig["adminOverride"]; oudBewaren?: boolean; /** Een tijdelijke proefcloud (oefening/overstap.ts): zonder de sleutels van je aanbieders, van buiten dicht, en na zoveel uur uit. */ oefening?: { uren: number; deel: NonNullable<ClusterConfig["oefening"]>; /** Met welk programma: hetzelfde als je eigen cloud (imageSource in jobs.ts). */ programma: (nodeId: string, via: ObjectStore) => Promise<Partial<Parameters<typeof userData>[1]>> } }) {
  const nodeId = `n-${crypto.randomBytes(3).toString("hex")}`;
  const token = crypto.randomBytes(32).toString("hex");
  const store = await startOpslag(c.stores.map(makeStore), nodeId);
  const key = `bootstrap/${nodeId}.enc`;
  const prov = makeProvider(opts.provider, c.providers[opts.provider] ?? {}); // met `vernieuw` hoeft de sleutel niet in de configuratie
  // Eerst nagaan of de software echt van ons is (uitgave.ts), dan pas iets bestellen. Antwoordt GitHub niet, dan uit je eigen opslag (programma.ts).
  const gewoon = async () => {
    const lijn = rustigeImages(c.image, opts.initialSettings), kopie = vanOns(c.image.ref) ? await zetKlaar(c.stores.map(makeStore), store, nodeId).catch(() => null) : null;
    const vast = await vasteImages(lijn.appImage ? { ref: lijn.appImage, caddyRef: lijn.caddyImage } : c.image).catch((e) => { if (!kopie) throw e; return { appImage: kopie.app, caddyImage: kopie.caddy }; });
    return { ...lijn, ...(vast.appImage ? { ...vast, kopie } : await imageUrls(store)) };
  };
  const programma = opts.oefening ? { ...(await opts.oefening.programma(nodeId, store)), oefening: { uren: opts.oefening.uren } } : await gewoon();
  const script = userData(c, { nodeId, kind: "data", bootstrapUrl: store.presignGet(key, 7200), joinToken: token, ...programma });
  // `vernieuw`: geen nieuwe server, maar een bestaande opnieuw inrichten (die houdt dan zijn IP-adres).
  const info = opts.vernieuw ? await opts.vernieuw(nodeId, script) : await maakServer(opts, () => prov.create({ cluster: c.cluster, nodeId, kind: "data", region: opts.region, size: opts.size, ...(opts.disk ? { disk: opts.disk } : {}), userData: script }));
  const stores = c.stores.map(makeStore), manifest = keysFor(c).manifest!, opvolging = await nieuwBegin(stores, manifest);
  const nodeCfg: ClusterConfig = {
    ...c, nodeId, kind: "data", bootstrapLeader: true, bootstrapTerm: opts.term ?? 0, opvolging, joinToken: undefined, seeds: [],
    advertise: { clusterUrl: info.clusterUrl ?? `http://${info.ipv4}:${c.clusterPort}`, apiUrl: info.apiUrl ?? `https://${info.ipv4}`, ipv4: info.ipv4, ipv6: info.ipv6 },
    selfInfo: { provider: opts.provider, region: opts.region, size: opts.size, serverId: info.serverId, country: info.country ?? opts.country ?? prov.country(opts.region) },
    initialSettings: opts.initialSettings,
    ...(opts.adminOverride ? { adminOverride: opts.adminOverride } : {}), ...(opts.oudBewaren ? { oudBewaren: true } : {}),
    ...(opts.oefening ? { providers: {}, oefening: opts.oefening.deel } : {}),
  };
  delete (nodeCfg as { console?: unknown }).console;
  await store.put(key, sealJson(deriveKey(Buffer.from(token, "hex"), "bootstrap"), nodeCfg, startvak(nodeCfg)));
  // Vanaf nu gaat een oude cloud die terugkomt op slot.
  await schrijfOpvolging(stores, manifest, { nr: opvolging, node: nodeId });
  if (c.domain && prov.setPtr) await prov.setPtr(info, `mail.${c.domain}`).catch(() => {});
  return { nodeId, info, clusterUrl: nodeCfg.advertise.clusterUrl };
}

// ───────── Beheerconfiguratie in de opslag ─────────

/** Met welk herstelblad de kluis in de opslag op slot zit: alleen een vingerafdruk van de sleutel. Zo zet een oud toestel er niet zijn eigen blad overheen. */
export const kluisVan = (h: { sleutel: string; at: number }) => ({ id: crypto.createHash("sha256").update(h.sleutel).digest("hex").slice(0, 20), at: h.at });
/** Zonder wat alleen in de kluis van de eigenaar hoort: de sleutel op zijn blad (console/herstelsleutel.ts) en zijn sterke sleutels (console/sterk.ts). */
export function zonderSterk<T extends ClusterConfig>(c: T): T {
  const { herstel, herstelNieuw: _n, sterk: _s, vorige: _v, nieuweStart: _w, ...console } = (c as { console?: Record<string, unknown> }).console ?? {}, h = herstel as { sleutel: string; at: number } | undefined;
  return "console" in c ? { ...c, console: { ...console, ...(h ? { kluisVan: kluisVan(h) } : {}) } } : c;
}

/** De instellingen in elke opslagplaats. Je servers kunnen deze kopie openen, dus er staat niets in wat zij niet mogen weten. */
export async function saveAdminCopy(c: ClusterConfig) {
  const keys = keysFor(c);
  const body = sealJson(keys.manifest!, zonderSterk(c), "admin-config");
  let ok = 0;
  for (const s of c.stores.map(makeStore)) await s.put("admin-config.enc", body).then(() => ok++, () => {});
  return ok;
}

/** Herstel met alleen de hoofdsleutel en de gegevens van één opslag. */
export async function recoverAdminConfig(masterKeyHex: string, store: StoreConfig): Promise<ClusterConfig> {
  const keys = keysFor({ masterKey: masterKeyHex });
  const buf = await makeStore(store).getBuffer("admin-config.enc");
  if (!buf) throw new Error("In deze opslag staat geen Eigen Cloud-configuratie");
  try {
    return openJson<ClusterConfig>(keys.manifest!, buf, "admin-config");
  } catch {
    throw new Error("Deze sleutel past niet bij deze opslag");
  }
}

/**
 * De bewaarde sleutel van een opslag kan intussen ingetrokken zijn; op het herstelblad staat dan dat je een nieuwe maakt. Werkt de oude niet
 * meer, dan komt de nieuwe ervoor in de plaats, en `opslagNieuw` zegt dat die ook vóór de teruggezette gegevens gaat (adminOverride).
 */
async function metNieuweSleutel(c: ClusterConfig, st: StoreConfig): Promise<ClusterConfig> {
  if (st.type !== "s3") return c;
  const zelfde = (a?: string) => { try { return new URL(a!).host; } catch { return a; } };
  const oud = c.stores.find((s) => s.type === "s3" && s.bucket === st.bucket && zelfde(s.endpoint) === zelfde(st.endpoint));
  if (!oud || (oud.accessKey === st.accessKey && oud.secretKey === st.secretKey)) return c;
  if (await makeStore(oud).getBuffer("admin-config.enc").then((b) => !!b, () => false)) return c;
  Object.assign(oud, { accessKey: st.accessKey, secretKey: st.secretKey });
  const m = c as { console?: { opslagNieuw?: boolean } }; m.console = { ...m.console, opslagNieuw: true };
  return c;
}

/**
 * Herstellen als je de bucketnaam niet (meer) weet: alle buckets van de sleutel langslopen. Past er meer dan één bij deze sleutel (een bucket van
 * vroeger en die van nu), dan de laatst bijgewerkte: de eerste de beste kan je maanden terugzetten. Geeft de configuratie en de opslag terug.
 * `lees` opent de instellingen in één bucket (console/herstelsleutel.ts kan ook met de sleutel van het blad overweg).
 */
export async function findAdminConfig(masterKeyHex: string, store: StoreConfig, lees: typeof recoverAdminConfig = recoverAdminConfig): Promise<{ config: ClusterConfig; store: StoreConfig }> {
  if (store.type !== "s3" || store.bucket) return { config: await metNieuweSleutel(await lees(masterKeyHex, store), store), store };
  const buckets = await (makeStore({ ...store, bucket: "x" }) as S3Store).listBuckets();
  if (!buckets.length) throw new Error("Met deze sleutel zijn geen buckets te zien");
  let wrongKey = false, best: { config: ClusterConfig; store: StoreConfig; updated: number } | null = null;
  for (const bucket of buckets) {
    try {
      const st = { ...store, bucket }, config = await lees(masterKeyHex, st);
      const updated = (await readManifest({ ...config, stores: [st] }))?.updated ?? 0;
      if (!best || updated > best.updated) best = { config, store: st, updated };
    } catch (e) { if (/past niet/.test((e as Error).message)) wrongKey = true; }
  }
  if (best) return { config: await metNieuweSleutel(best.config, best.store), store: best.store };
  throw new Error(wrongKey ? "Deze herstelsleutel past niet bij de opslag" : "In geen van de buckets staat een Eigen Cloud-configuratie");
}

// ───────── Opslag testen en inrichten ─────────

export interface StepResult { label: string; ok: boolean; detail?: string }

export async function prepareStore(cfg: StoreConfig): Promise<StepResult[]> {
  const steps: StepResult[] = [];
  const s = makeStore(cfg);
  if (s instanceof S3Store) {
    let exists = false;
    try {
      exists = await s.bucketExists();
      steps.push({ label: `Verbinding met ${new URL(cfg.endpoint!).host}`, ok: true });
    } catch (e) {
      steps.push({ label: "Verbinding en inloggen", ok: false, detail: (e as Error).message });
      return steps;
    }
    if (!exists) {
      try {
        await s.createBucket(cfg.purpose === "backup");
        steps.push({ label: `Bucket '${cfg.bucket}' aangemaakt${cfg.purpose === "backup" ? " (met object-lock)" : ""}`, ok: true });
      } catch (e) {
        steps.push({ label: `Bucket '${cfg.bucket}' aanmaken`, ok: false, detail: (e as Error).message });
        return steps;
      }
    } else steps.push({ label: `Bucket '${cfg.bucket}' bestaat al`, ok: true });

    if (cfg.purpose === "backup") {
      const v = await s.putBucketConfig("versioning", `<VersioningConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Status>Enabled</Status></VersioningConfiguration>`).catch(() => false);
      steps.push({ label: "Versiebeheer aan (overschrijven bewaart de oude versie)", ok: v, detail: v ? undefined : "Niet ondersteund — zet het zo mogelijk zelf aan in de console van de aanbieder" });
      const l = await s.putBucketConfig("object-lock", `<ObjectLockConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><ObjectLockEnabled>Enabled</ObjectLockEnabled><Rule><DefaultRetention><Mode>GOVERNANCE</Mode><Days>30</Days></DefaultRetention></Rule></ObjectLockConfiguration>`).catch(() => false);
      steps.push({ label: "Onveranderbaar: 30 dagen niet te wissen (object-lock)", ok: l, detail: l ? undefined : "Niet ondersteund door deze opslag; Eigen Cloud verwijdert hier toch nooit vanzelf een back-up" });
    }
  }
  try {
    const probe = `test/${crypto.randomBytes(4).toString("hex")}`;
    await s.put(probe, Buffer.from("eigen-cloud"));
    const back = await s.getBuffer(probe);
    if (back?.toString() !== "eigen-cloud") throw new Error("teruglezen gaf iets anders");
    if (cfg.purpose === "replica") await s.delete(probe);
    steps.push({ label: "Schrijven en teruglezen", ok: true });
  } catch (e) {
    steps.push({ label: "Schrijven en teruglezen", ok: false, detail: (e as Error).message });
  }
  return steps;
}

/** Stuurt gewijzigde beheerinstellingen naar het draaiende cluster (ondertekend). */
type ConsolePart = { budget?: number | null; catalog?: Parameters<typeof serverPrices>[0]; mailRelay?: string; spfExtra?: string; alertEmail?: string; extraDns?: unknown[]; maxUsers?: number; opslagBeslist?: boolean; dienst?: { url?: string; orderId?: string; applied?: boolean; hulp?: string };
  aanbieder?: { url?: string; removed?: boolean; dnsRemove?: string[]; server?: { ipv4?: string; ipv6?: string } | null; adressen?: { host?: string }; dns?: { zone: string } } };

/**
 * DNS-records voor de Eigen Cloud Dienst van een aanbieder die de cloud zelf publiceert (extra_dns): A/AAAA voor het
 * adres van de Dienst als dat onder het domein van de cloud valt (bijv. dienst.vanes.nl). Na verwijderen, of voor een
 * vorig adres, lege waarden: dan haalt de cloud het record weg. Alleen zolang er een server is (of was).
 */
export function aanbiederDns(c: { domain?: string } & { console?: ConsolePart }): { sub: string; type: "A" | "AAAA"; value: string }[] {
  const a = c.console?.aanbieder, d = c.domain;
  if (!a || !d) return [];
  const subOf = (host: string) => (host.endsWith(`.${d}`) ? host.slice(0, -(d.length + 1)) : null);
  const out: { sub: string; type: "A" | "AAAA"; value: string }[] = [];
  for (const sub of a.dnsRemove ?? []) out.push({ sub, type: "A", value: "" }, { sub, type: "AAAA", value: "" });
  let host = "";
  try { host = a.url ? new URL(a.url).hostname : ""; } catch { /* geen geldig adres */ }
  if (a.dns) {
    // De Dienst heeft een eigen DNS-koppeling: de console zet zijn records zelf. Wat de cloud eerder publiceerde, haalt
    // de cloud weg, behalve namen onder de zone van die koppeling (die zet de console nu).
    const z = a.dns.zone;
    const own = (fqdn: string) => fqdn === z || fqdn.endsWith(`.${z}`);
    const subs = new Set([...out.map((x) => x.sub), ...[host, a.adressen?.host ?? ""].map((h) => (h ? subOf(h) : null)).filter((x): x is string => !!x)]);
    return [...subs].filter((sub) => !own(`${sub}.${d}`)).flatMap((sub) => [{ sub, type: "A" as const, value: "" }, { sub, type: "AAAA" as const, value: "" }]);
  }
  // De Dienst en (als hij er draait) de adressendienst op dezelfde server.
  for (const h of [host, a.adressen?.host ?? ""]) {
    const sub = h ? subOf(h) : null;
    if (sub && (a.removed || a.server?.ipv4)) {
      const keep = out.filter((x) => x.sub !== sub);
      out.length = 0;
      out.push(...keep, { sub, type: "A", value: a.removed ? "" : a.server?.ipv4 ?? "" }, { sub, type: "AAAA", value: a.removed ? "" : a.server?.ipv6 ?? "" });
    }
  }
  return out;
}

/** Instellingen die de beheerconsole aan de cloud doorgeeft (bij de start en na elke wijziging). */
export function consoleSettings(c: ClusterConfig & { console?: ConsolePart }, defaultDienst = ""): Record<string, string> {
  const settings: Record<string, string> = {};
  const con = c.console;
  if (!con) return settings;
  settings.mail_relay = con.mailRelay ?? "";
  settings.spf_extra = con.spfExtra ?? "";
  settings.extra_dns = JSON.stringify([...(con.extraDns ?? []), ...aanbiederDns(c)]);
  if (con.alertEmail) settings.alert_email = con.alertEmail;
  // Abonnement bij een aanbieder: hoeveel gebruikers, en waar de cloud zijn technische gezondheid meldt.
  settings.max_users = String(con.maxUsers ?? 0);
  // Een pakket zonder derde server. Bij een pakket mét blijft de keuze zoals hij was: staat er een derde server, dan beslist de opslag toch niet mee.
  if (con.opslagBeslist) settings.opslag_scheids = "1";
  const token = c.dns.find((d) => d.type === "desec" && d.name === "dienst")?.token;
  const url = (con.dienst?.url || defaultDienst).replace(/\/$/, "");
  // Alleen hulp van een aanbieder (src/console/hulp.ts): wel melden of het goed gaat, verder blijft het je eigen cloud.
  settings.dienst_report = con.dienst?.orderId && con.dienst.hulp && url ? JSON.stringify({ url, orderId: con.dienst.orderId, token: con.dienst.hulp, alleenHulp: true })
    : con.dienst?.orderId && con.dienst.applied && token && url ? JSON.stringify({ url, orderId: con.dienst.orderId, token }) : "";
  // Kosten en budget (zie costs.ts): budget per maand ("" = geen) en de maandprijzen van de formaten uit de catalogus.
  // Oudere servers bewaren onbekende instellingen alleen en doen er niets mee.
  const budget = parseBudget(con.budget);
  settings.budget_month = budget === null ? "" : String(budget);
  settings.cost_servers = JSON.stringify(serverPrices(con.catalog));
  return settings;
}
