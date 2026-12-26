/**
 * Servers bijwerken naar de nieuwste versie, één voor één ("rolling update"):
 *  - de leider kijkt elke 5 minuten of er een nieuwe versie is (in de image-registry, of EIGEN_RELEASE_URL);
 *  - een cloud bij een aanbieder (klant) volgt de rustige lijn: een versie komt pas als hij een week goed draait. Welke dat is,
 *    kiest scripts/rustig.py elke dag; die versie heet in de registry "rustig" (alle andere clouds volgen "latest");
 *  - volgens je instelling (automatisch, meteen of alleen in bepaalde uren; alleen melden; of uit) start hij een update-job;
 *  - eerst de witness, dan de andere dataservers, de leider zelf als laatste (na het overdragen van de leiding; heeft
 *    de cloud maar één dataserver, dan werkt die zichzelf bij en is de cloud even offline);
 *  - per server: bijwerken op de plek zelf (zelfde IP-adres, geen gegevens kopiëren) als de server dat kan,
 *    anders vervangen door een nieuwe server met de nieuwe versie;
 *  - komt een server niet gezond terug, dan zet die zelf de vorige versie terug en stopt de update;
 *  - valt een versie tegen, dan kan de eigenaar terug naar een eerdere (vorige.ts), met dezelfde update-job.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { request } from "undici";
import { config } from "../config.js";
import { VERSION, compareVersions } from "../version.js";
import { parseRef, RUSTIG, rustigeLijn } from "./rustig.js";
export { parseRef, rustigeLijn };
import { rpc } from "./transport.js";
import { erbij, gedraaid, keuzes, magVersie, moetDoor, TERUG_LABEL, wacht, WACHT_MS } from "./vorige.js";
import type { ClusterService, NodeRow } from "./service.js";

export interface Release { version: string; image: string; caddyImage?: string | null; /** Gevonden op de rustige lijn. */ rustig?: boolean; /** Tot welke versie een cloud terug mag (vorige.ts). */ terug?: string | null }
/** Hoe groot een server is, zoals hij het zelf ziet: geheugen en schijf in GB. */
export interface Maat { cpus: number; ram: number; schijf?: number }
export interface NodeInfo { version: string; updater: boolean; result: UpdateResult | null; features?: string[]; /** Bestanden die deze server nog moet ophalen. */ mist?: number; maat?: Maat }

/**
 * Wat deze versie kan, voor de andere servers. "users" = kent de tabel users en de kolom user_id (meerdere gebruikers).
 * "overstap" = kent adminOverride bij het wekken (overstappen naar een andere aanbieder).
 * Oudere servers melden geen features.
 */
export const FEATURES = ["users", "overstap", "review-v1", "passkeys-v1", "push-v1", "imap-v1", "faces-v1", "foto-inhoud-v1", "fouten-v1", "bestanden-v1", "bestanden-delen-v1", "mailgemak-v1", "taken-v1", "veilig-v1", "mailregels-v2", "gasten-v1", "meldingen-v1", "kluis-v1", "postvakken-v1", "scannen-v1", "telefoon-login-v1", "bijlagetekst-v1", "fotos-bewerken-v1", "agenda-volgen-v1", "nieuwsbrieven-v1", "boeken-v1", "wegwerp-v1", "versies-v1", "lijstjes-delen-v1", "ontvangen-v1", "rollen-v1", "groepen-v1", "adresboeken-v1", "taken-samen-v1", "koppelingen-v1", "platform-v1", "seintjes-v1", "apps-v1", "vertrek-v1", "gebruikscijfers-v1", "domeinen-v1", "meekijken-v1", "nabestaanden-v1", "gezin-v1", "kinderen-v1", "keuken-v1", "post-verdelen-v1", "samen-plannen-v1", "bedrijfslogin-v1", "gasten-cloud-v1", "team-v1", "werk-v1", "facturen-oud-v1", "uren-samen-v1", "facturen-v1", "inkoop-v1", "geld-v1", "offertes-v1", "inkoop-websites-v1", "inkoop-overzetten-v1", "boekhouden-v1", "deling-einde-v1", "eigenaar-v1", "noodhulp-v1", "betaallink-v1", "automatisch-v1", "vragenlijsten-v1"];
export interface UpdateResult { id: string; version: string; ok: boolean; rolledBack: boolean; saved?: boolean; error: string | null; at: number }
export type UpdateMode = "auto" | "melden" | "uit";

// ───────── Op elke node ─────────

const file = (name: string) => path.join(config.dataDir, name);

export function localNodeInfo(): NodeInfo {
  let result: UpdateResult | null = null;
  try { result = JSON.parse(fs.readFileSync(file("update-result.json"), "utf8")); } catch { /* nog geen update gehad */ }
  return { version: VERSION(), updater: fs.existsSync(file("updater.json")), result, features: FEATURES, maat: maat() };
}

export function maat(): Maat {
  let schijf: number | undefined;
  try { const s = fs.statfsSync(config.dataDir); schijf = Math.round((s.blocks * s.bsize) / 1e9); } catch { /* onbekend */ }
  return { cpus: os.cpus().length, ram: Math.round((os.totalmem() / 2 ** 30) * 10) / 10, schijf };
}

/** Zoveel ruimte moet er vrij zijn om een nieuwe versie op te halen; een volle schijf raakt ook de mail en de database. */
export const UPDATE_RUIMTE = 3e9;
const vrijeRuimte = () => { try { const s = fs.statfsSync(config.dataDir); return s.bavail * s.bsize; } catch { return Infinity; } };

/** Verzoek voor de updater op deze server (zie updaterScript in cloudinit.ts). Is de schijf te vol, dan meteen de uitslag "mislukt". */
export function writeUpdateRequest(req: { id: string; app: string; caddy?: string | null; version: string; saveApp?: string | null; saveCaddy?: string | null }, vrij = vrijeRuimte()) {
  if (!fs.existsSync(file("updater.json"))) throw new Error("deze server kan zichzelf niet bijwerken");
  if (vrij < UPDATE_RUIMTE) {
    const res: UpdateResult = { id: req.id, version: req.version, ok: false, rolledBack: false, error: `te weinig ruimte op de schijf: ${(vrij / 1e9).toFixed(1).replace(".", ",")} GB vrij, er is 3 GB nodig`, at: Date.now() };
    fs.writeFileSync(file("update-result.json.tmp"), JSON.stringify(res));
    fs.renameSync(file("update-result.json.tmp"), file("update-result.json"));
    return;
  }
  const tmp = file("update-request.json.tmp");
  fs.writeFileSync(tmp, JSON.stringify(req), { mode: 0o600 });
  fs.renameSync(tmp, file("update-request.json"));
}

// ───────── Nieuwste versie opzoeken ─────────

const ACCEPT = [
  "application/vnd.oci.image.index.v1+json", "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json", "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");

/** "ghcr.io/renevanes/eigen-cloud:latest" → registry, repository, tag. */

async function registryGet(url: string, accept: string, token: { v?: string }): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  for (let i = 0; i < 2; i++) {
    let r = await request(url, { headers: { accept, ...(token.v ? { authorization: `Bearer ${token.v}` } : {}) }, headersTimeout: 15_000, bodyTimeout: 15_000 });
    // Blobs staan vaak elders (omleiding); daar geen token meesturen.
    for (let hop = 0; hop < 3 && r.statusCode >= 300 && r.statusCode < 400 && r.headers.location; hop++) {
      await r.body.dump();
      r = await request(new URL(String(r.headers.location), url).toString(), { headers: { accept }, headersTimeout: 15_000, bodyTimeout: 15_000 });
    }
    const body = await r.body.text();
    if (r.statusCode === 401 && !token.v) {
      // Anoniem token halen volgens WWW-Authenticate (werkt voor openbare pakketten op ghcr.io, Docker Hub, …).
      const h = String(r.headers["www-authenticate"] ?? "");
      const realm = /realm="([^"]+)"/.exec(h)?.[1], service = /service="([^"]+)"/.exec(h)?.[1], scope = /scope="([^"]+)"/.exec(h)?.[1];
      if (!realm) return { status: 401, headers: r.headers, body };
      const t = await request(`${realm}?${new URLSearchParams({ ...(service ? { service } : {}), ...(scope ? { scope } : {}) })}`, { headersTimeout: 15_000 });
      const tj = (await t.body.json().catch(() => ({}))) as { token?: string; access_token?: string };
      token.v = tj.token ?? tj.access_token;
      if (!token.v) return { status: 401, headers: r.headers, body };
      continue;
    }
    return { status: r.statusCode, headers: r.headers, body };
  }
  throw new Error("registry weigert toegang");
}

/** Vaste verwijzing (repo@sha256:…) en versie (label org.opencontainers.image.version) van een tag. */
export async function resolveImage(ref: string): Promise<{ pinned: string; version: string | null; terug: string | null }> {
  const p = parseRef(ref);
  if (!p) throw new Error(`onbekende image-verwijzing ${ref}`);
  const token: { v?: string } = {};
  const base = `https://${p.registry}/v2/${p.repo}`;
  const top = await registryGet(`${base}/manifests/${p.digest ?? p.tag}`, ACCEPT, token);
  if (top.status === 401) throw new Error(`${p.registry} geeft geen toegang tot ${p.repo}. Staat het pakket op openbaar?`);
  if (top.status !== 200) throw Object.assign(new Error(`${p.registry} antwoordt ${top.status} voor ${p.repo}:${p.tag}`), { status: top.status });
  const digest = String(top.headers["docker-content-digest"] ?? "");
  if (!/^sha256:[0-9a-f]{64}$/.test(digest)) throw new Error("registry gaf geen digest terug");
  let manifest = JSON.parse(top.body) as { manifests?: { digest: string; platform?: { os: string; architecture: string } }[]; config?: { digest: string } };
  if (manifest.manifests) {
    const pick = manifest.manifests.find((m) => m.platform?.os === "linux" && m.platform?.architecture === "amd64") ?? manifest.manifests.find((m) => m.platform?.os !== "unknown");
    if (!pick) throw new Error("geen bruikbaar platform in het image");
    const sub = await registryGet(`${base}/manifests/${pick.digest}`, ACCEPT, token);
    manifest = JSON.parse(sub.body);
  }
  let version: string | null = null, terug: string | null = null;
  if (manifest.config?.digest) {
    const cfg = await registryGet(`${base}/blobs/${manifest.config.digest}`, "application/json", token);
    try {
      const labels = (JSON.parse(cfg.body) as { config?: { Labels?: Record<string, string> } }).config?.Labels;
      version = labels?.["org.opencontainers.image.version"] ?? null; terug = labels?.[TERUG_LABEL] ?? null;
    } catch { /* geen labels */ }
  }
  return { pinned: `${p.registry}/${p.repo}@${digest}`, version, terug };
}

/** Nieuwste uitgave voor deze cloud: uit EIGEN_RELEASE_URL (JSON, ook file://) of uit de registry. null = nog geen rustige versie. */
export async function latestRelease(svc: ClusterService): Promise<Release | null> {
  const rustig = rustigeLijn(svc);
  const src = process.env.EIGEN_RELEASE_URL;
  if (src) {
    const text = src.startsWith("file://") ? fs.readFileSync(src.slice(7), "utf8") : await (await request(src, { headersTimeout: 15_000 })).body.text();
    const alles = JSON.parse(text) as Release & { rustig?: Release };
    if (rustig && !alles.rustig) return null;
    const j: Release = rustig ? { ...(alles.rustig as unknown as Release), rustig: true } : { version: alles.version, image: alles.image, caddyImage: alles.caddyImage, terug: alles.terug };
    if (!j.version || !j.image) throw new Error("onvolledige release-informatie");
    return j;
  }
  const appRef = svc.cfg.image.ref;
  if (!appRef) throw new Error("geen image ingesteld");
  const p = rustig ? parseRef(appRef) : null;
  if (rustig && !p) throw new Error("geen image uit een registry ingesteld");
  let app: Awaited<ReturnType<typeof resolveImage>>;
  try { app = await resolveImage(p ? `${p.registry}/${p.repo}:${RUSTIG}` : appRef.replace(/@sha256:[0-9a-f]{64}$/, ":latest")); }
  catch (e) { if (p && (e as { status?: number }).status === 404) return null; throw e; }
  if (!app.version) throw new Error("het image heeft geen versielabel");
  return { version: app.version, image: app.pinned, caddyImage: await caddyVan(svc, app.version), terug: app.terug, ...(rustig ? { rustig } : {}) };
}

async function caddyVan(svc: ClusterService, version: string) {
  const caddyRef = (svc.cfg.image as { caddyRef?: string }).caddyRef;
  const caddyRepo = caddyRef ? parseRef(caddyRef) : null;
  const caddy = caddyRepo ? await resolveImage(`${caddyRepo.registry}/${caddyRepo.repo}:v${version}`) : null;
  if (caddy && caddy.version !== version) throw new Error("De server en webserver horen niet bij dezelfde uitgave");
  return caddy?.pinned ?? null;
}

// ───────── Instellingen en toestand (in de gerepliceerde settings-tabel) ─────────

const j = <T>(s: string | undefined): T | null => { try { return s ? (JSON.parse(s) as T) : null; } catch { return null; } };

export function updateMode(svc: ClusterService): UpdateMode {
  const m = svc.getSetting("update_mode");
  return m === "melden" || m === "uit" ? m : "auto";
}
/** Hoe vaak de leider naar een nieuwe versie kijkt. */
export const RELEASE_CHECK_MS = 5 * 60_000;
/** Venster voor automatische updates, uren in Nederlandse tijd: "0-24" (standaard) = meteen, "3-5" = tussen 03:00 en 05:00. */
export function updateWindow(svc: ClusterService): [number, number] {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(svc.getSetting("update_window") ?? "");
  return m ? [Number(m[1]), Number(m[2])] : [0, 24];
}
export function inWindow(win: [number, number], now = new Date()) {
  const h = Number(new Intl.DateTimeFormat("nl-NL", { hour: "numeric", hourCycle: "h23", timeZone: "Europe/Amsterdam" }).format(now));
  return win[0] <= win[1] ? h >= win[0] && h < win[1] : h >= win[0] || h < win[1];
}

export const nodeInfos = (svc: ClusterService) => j<Record<string, NodeInfo & { at: number }>>(svc.getSetting("node_info")) ?? {};
/** De laatst gevonden versie. Hoort hij bij de andere lijn (de cloud ging net naar een aanbieder), dan telt hij niet. */
export const latestKnown = (svc: ClusterService) => { const r = j<Release>(svc.getSetting("release_latest")); return r && !!r.rustig === rustigeLijn(svc) ? r : null; };
export const updateTarget = (svc: ClusterService) => j<Release>(svc.getSetting("update_target"));
export const imageTar = (svc: ClusterService) => j<{ version: string }>(svc.getSetting("image_tar"));

function setSetting(svc: ClusterService, key: string, value: unknown) {
  const text = value == null ? "" : typeof value === "string" ? value : JSON.stringify(value);
  if ((svc.getSetting(key) ?? "") === text) return; // elke 5 minuten kijken hoeft geen elke 5 minuten schrijven te zijn
  svc.db!.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, text);
}

/**
 * Mogen er extra gebruikers bij? Pas als elke dataserver deze versie (of nieuwer) draait: een oudere server kent de tabel
 * users niet (toepassen zou daar mislukken) en zou de kolom user_id negeren. Zie CLUSTER.md, "Meerdere gebruikers".
 */
export function usersBlocked(svc: ClusterService): string | null {
  const infos = nodeInfos(svc);
  const behind = svc.nodes("kind = 'data' AND status IN ('syncing','ready')")
    .filter((n) => n.id !== svc.self.id && !(infos[n.id]?.features ?? []).includes("users"));
  if (!behind.length) return null;
  return "Je servers worden nog bijgewerkt. Gebruikers toevoegen kan zodra alle servers de nieuwste versie draaien.";
}

export function featuresBlocked(svc: ClusterService): string | null {
  const infos = nodeInfos(svc);
  const behind = svc.nodes("kind='data' AND status IN ('syncing','ready')").some((n) => n.id !== svc.self.id && !(infos[n.id]?.features ?? []).includes("review-v1"));
  return behind ? "Je servers worden nog bijgewerkt. Nieuwe mogelijkheden komen beschikbaar zodra alle dataservers klaar zijn." : null;
}

export function featureMissing(svc: ClusterService, name: string): boolean {
  const infos = nodeInfos(svc);
  return svc.nodes("kind='data' AND status IN ('syncing','ready')").some((n) => n.id !== svc.self.id && !(infos[n.id]?.features ?? []).includes(name));
}

/** Versie per server ophalen (leider). Schrijft alleen bij een verandering, om de replicatie rustig te houden. */
export async function pollNodeInfo(svc: ClusterService) {
  const cur = nodeInfos(svc);
  const next: Record<string, NodeInfo & { at: number }> = {};
  for (const n of svc.nodes("status IN ('syncing','ready')")) {
    const info = n.id === svc.self.id ? localNodeInfo() : await fetchNodeInfo(svc, n).catch(() => null);
    next[n.id] = info ? { ...info, at: Date.now() } : cur[n.id] ?? { version: "?", updater: false, result: null, at: 0 };
  }
  const strip = (o: Record<string, { version: string; updater: boolean; result: unknown; features?: string[]; maat?: Maat }>) => JSON.stringify(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, [v.version, v.updater, v.result, v.features ?? [], v.maat ?? null]])));
  if (strip(next) !== strip(cur)) setSetting(svc, "node_info", next);
  return next;
}

export async function fetchNodeInfo(svc: ClusterService, n: NodeRow): Promise<NodeInfo> {
  if (!n.cluster_url) throw new Error("geen adres");
  return rpc<NodeInfo>(svc.keys.cluster, n.cluster_url, { type: "nodeInfo" }, 3000);
}

/** Elke 5 minuten (leider): nieuwste versie opzoeken en zo nodig een update starten of melden (niet met alleenKijken). */
export async function checkForUpdates(svc: ClusterService, opts: { force?: boolean; alleenKijken?: boolean } = {}) {
  const mode = updateMode(svc);
  if (mode === "uit" && !opts.force) return null;
  let rel: Release | null;
  try {
    rel = await latestRelease(svc);
    setSetting(svc, "release_latest", rel);
    setSetting(svc, "release_error", "");
  } catch (e) {
    setSetting(svc, "release_error", (e as Error).message);
    return null;
  }
  if (rel && !opts.alleenKijken) await maybeStartUpdate(svc);
  return rel;
}

/** Is er een nieuwere versie dan wat er draait? */
export function updateAvailable(svc: ClusterService): Release | null {
  const rel = latestKnown(svc);
  if (!rel) return null;
  const infos = nodeInfos(svc);
  const versions = svc.nodes("status = 'ready'").map((n) => (n.id === svc.self.id ? VERSION() : infos[n.id]?.version ?? "?"));
  // Bijwerken als een server een oudere versie draait (ontwikkelversies "…-dev" en onbekende laten we met rust).
  return versions.some((v) => compareVersions(v, rel.version) === -1) ? rel : null;
}

export function openUpdateJob(svc: ClusterService) {
  return svc.db!.prepare("SELECT id, state, params FROM cluster_jobs WHERE type = 'update' AND status IN ('pending','running')").get() as { id: string; state: string; params?: string } | undefined;
}

// ───────── Terug naar een eerdere versie (vorige.ts) ─────────

/** Bijhouden welke versies hier goed draaiden: pas als alle servers dezelfde draaien en er niets loopt. */
export function noteerVersie(svc: ClusterService) {
  const v = VERSION(), infos = nodeInfos(svc);
  if (openUpdateJob(svc) || svc.nodes("status IN ('syncing','ready')").some((n) => n.id !== svc.self.id && infos[n.id]?.version !== v)) return;
  const bron = [updateTarget(svc), latestKnown(svc)].find((r) => r?.version === v);
  const lijst = erbij(gedraaid(svc), { version: v, image: bron?.image ?? null, caddyImage: bron?.caddyImage ?? null });
  if (lijst) setSetting(svc, "versies_gedraaid", lijst);
}

export function terugKeuzes(svc: ClusterService) {
  const uitRegister = !!parseRef(svc.cfg.image?.ref ?? "");
  return keuzes(gedraaid(svc), VERSION(), latestKnown(svc)?.terug).filter((g) => g.image || uitRegister);
}

/** Begint met teruggaan. Gooit een fout met uitleg als het niet kan. */
export async function gaTerug(svc: ClusterService, versie: string): Promise<string> {
  if (openUpdateJob(svc)) throw new Error("Er loopt al een update");
  await checkForUpdates(svc, { force: true, alleenKijken: true }); // het laatste woord over welke versies nog mogen
  const g = terugKeuzes(svc).find((k) => k.version === versie);
  if (!g) throw new Error("Naar deze versie kan je cloud niet terug");
  let { image, caddyImage } = g;
  if (!image) {
    const p = parseRef(svc.cfg.image.ref!)!, app = await resolveImage(`${p.registry}/${p.repo}:v${versie}`);
    if (app.version !== versie) throw new Error("Deze versie is niet meer op te halen");
    image = app.pinned; caddyImage = await caddyVan(svc, versie);
  }
  if (openUpdateJob(svc)) throw new Error("Er loopt al een update");
  const { createJob } = await import("./jobs.js");
  return createJob(svc, "update", { version: versie, image, caddyImage, terug: true });
}

/** Een update begint alleen als alle servers gezond zijn. */
function readyToUpdate(svc: ClusterService) {
  const ready = svc.nodes("status = 'ready'");
  return ready.filter((n) => n.kind === "data").length >= Math.min(2, svc.policy().minDataNodes)
    && ready.every((n) => n.id === svc.self.id || Date.now() - (svc.raft.peers.get(n.id)?.lastContact ?? 0) <= 30_000);
}

export async function maybeStartUpdate(svc: ClusterService) {
  const rel = updateAvailable(svc);
  if (!rel || openUpdateJob(svc) || svc.getSetting("cluster_mode") === "sleeping") return;
  if (wacht(svc) && !moetDoor(rel.terug)) return; // de eigenaar ging terug naar een eerdere versie
  const mode = updateMode(svc);
  const failed = j<{ version: string }>(svc.getSetting("update_failed"));
  if (failed?.version === rel.version) return; // lukte niet; staat bij Gezondheid, met een knop om het opnieuw te proberen
  if (mode === "auto" && inWindow(updateWindow(svc))) {
    if (!readyToUpdate(svc)) return; // bij de volgende controle opnieuw, zonder elke keer een mislukte taak
    const { createJob } = await import("./jobs.js");
    createJob(svc, "update", { version: rel.version, image: rel.image, caddyImage: rel.caddyImage ?? null, auto: true });
  } else if (svc.getSetting("update_announced") !== rel.version) {
    setSetting(svc, "update_announced", rel.version);
    svc.event("update", mode === "auto"
      ? `Versie ${rel.version} is beschikbaar; je servers worden tussen ${updateWindow(svc).join(":00 en ")}:00 bijgewerkt`
      : `Versie ${rel.version} is beschikbaar. Bijwerken kan onder "Waar draai ik"`);
  }
}

// ───────── De update-job ─────────

type S = Record<string, any>;

/** Volgorde: witnesses, dan de andere dataservers, de leider als laatste. */
function plan(svc: ClusterService) {
  const ready = svc.nodes("status = 'ready'");
  return [
    ...ready.filter((n) => n.kind === "witness"),
    ...ready.filter((n) => n.kind === "data" && n.id !== svc.self.id),
    ...ready.filter((n) => n.id === svc.self.id),
  ].map((n) => n.id);
}

function versionOf(svc: ClusterService, n: NodeRow) {
  return n.id === svc.self.id ? VERSION() : nodeInfos(svc)[n.id]?.version;
}

/** De server die je als hoofdcloud koos ('Hoofdcloud maken', of bij het aanzetten van de reserve), als die er is. */
export const HOOFD = "cluster_hoofd";
const vasteHoofd = (svc: ClusterService) => svc.nodes("status = 'ready' AND kind = 'data'").find((n) => n.id === svc.getSetting(HOOFD));

export async function updateStep(svc: ClusterService, p: S, s: S, job?: { id: string }): Promise<{ state?: S; done?: boolean; fail?: string } | void> {
  const db = svc.db!;
  const node = (id: string) => db.prepare("SELECT * FROM nodes WHERE id = ?").get(id) as NodeRow | undefined;
  const timeout = Number(process.env.EIGEN_UPDATE_TIMEOUT_MS ?? 20 * 60_000);

  if (!s.step) {
    if (svc.getSetting("cluster_mode") === "sleeping") return { fail: "je cloud slaapt" };
    if (!readyToUpdate(svc)) return { fail: "niet alle servers zijn gezond; de update is uitgesteld" };
    if (p.terug && !s.backup) {
      if (!magVersie(latestKnown(svc)?.terug, p.version)) return { fail: `versie ${p.version} mag niet meer` };
      setSetting(svc, "update_wacht", { van: VERSION(), naar: p.version, job: job?.id ?? "", tot: Date.now() + WACHT_MS });
    }
    if (p.terug && !s.backup && svc.stores.length) {
      svc.event("update", `Je cloud gaat terug naar versie ${p.version}. Eerst komt er een back-up`);
      const { createJob } = await import("./jobs.js");
      return { state: { step: "backup", backup: createJob(svc, "snapshot", {}) } };
    }
    if (!p.terug) setSetting(svc, "update_wacht", "");
    setSetting(svc, "update_target", { version: p.version, image: p.image, caddyImage: p.caddyImage ?? null });
    setSetting(svc, "update_failed", "");
    svc.event("update", p.terug ? `Je servers gaan terug naar versie ${p.version}, één voor één` : `Je servers worden bijgewerkt naar versie ${p.version}, één voor één`);
    return { state: { step: "next", queue: plan(svc), done: [] } };
  }

  if (s.step === "backup") {
    const b = db.prepare("SELECT status, created FROM cluster_jobs WHERE id = ?").get(s.backup) as { status: string; created: number } | undefined;
    // De taak is ook klaar als geen enkele opslagplaats de back-up aannam; de gebeurtenis komt er alleen als het lukte.
    const gelukt = () => db.prepare("SELECT 1 FROM cluster_events WHERE kind = 'snapshot' AND level = 'info' AND ts >= ?").get(b!.created);
    if (b?.status === "failed" || (b?.status === "done" && !gelukt())) return { fail: "de back-up vooraf lukte niet; je cloud blijft op de huidige versie" };
    return b?.status === "done" ? { state: { backup: s.backup } } : undefined;
  }

  if (s.step === "next") {
    const queue: string[] = [...s.queue];
    while (queue.length) {
      const n = node(queue[0]);
      if (!n || n.status !== "ready") { queue.shift(); continue; }
      if (versionOf(svc, n) === p.version) { queue.shift(); continue; }
      break;
    }
    if (!queue.length) {
      // Bijwerken geeft de leiding door; daarna gaat hij terug naar de server die je als hoofdcloud koos. Lukt dat niet, dan is dat geen fout.
      const thuis = vasteHoofd(svc), keer = Number(s.terug ?? 0);
      if (thuis && thuis.id !== svc.self.id && keer < 3) {
        svc.event("update", "Je hoofdcloud neemt de leiding weer over");
        svc.db!.prepare("UPDATE cluster_jobs SET state = ? WHERE type = 'update' AND status = 'running'").run(JSON.stringify({ ...s, queue, terug: keer + 1 }));
        await svc.raft.transferTo(thuis.id);
        return { state: { ...s, queue, terug: keer + 1 } };
      }
      if (thuis && thuis.id !== svc.self.id) svc.event("update", "Je hoofdcloud kon de leiding na het bijwerken niet terugnemen; de reserve doet het werk nog", "warn");
      setSetting(svc, "update_announced", "");
      svc.event("update", `Alle servers draaien nu versie ${p.version}`);
      return { done: true, state: { ...s, queue, current: null } };
    }
    const n = node(queue[0])!;
    if (n.id === svc.self.id) {
      // De leider zelf: eerst de leiding overdragen aan een dataserver die al bijgewerkt is.
      const infos = nodeInfos(svc);
      const target = svc.nodes("status = 'ready' AND kind = 'data'").filter((x) => x.id !== svc.self.id)
        .sort((a, b) => Number(infos[b.id]?.version === p.version) - Number(infos[a.id]?.version === p.version))[0];
      if (target) {
        svc.event("update", `Leiding naar ${target.id}, zodat ook deze server bijgewerkt kan worden`);
        await svc.raft.transferTo(target.id);
        return { state: { ...s, queue } }; // de nieuwe leider gaat verder met deze job
      }
      // Cloud met één dataserver: die werkt zichzelf bij op de plek zelf (even offline) en gaat na de herstart verder
      // met deze job. Vervangen kan hier niet, dus zonder updater stopt de update.
      if (svc.policy().minDataNodes > 1 || !localNodeInfo().updater) return { fail: "geen andere dataserver om de leiding aan over te dragen" };
    }
    let info: NodeInfo | null = null;
    try { info = await fetchNodeInfo(svc, n); } catch { /* onbereikbaar: vervangen */ }
    if (info?.updater) {
      const reqId = `${p.version}-${n.id}-${Date.now().toString(36)}`;
      // Eén dataserver bewaart de nieuwe images ook in je eigen opslag, zodat je niet van de registry afhangt.
      const store = svc.stores.find((x) => x.purpose === "replica") ?? svc.stores[0];
      const save = n.kind === "data" && !s.saved && store?.presignPut && store.config.type !== "fs";
      if (save) setSetting(svc, "image_tar", "");
      await rpc(svc.keys.cluster, n.cluster_url!, {
        type: "applyUpdate", id: reqId, app: p.image, caddy: p.caddyImage ?? null, version: p.version,
        saveApp: save ? store!.presignPut!("images/eigen-cloud.tar.gz", 3600) : null,
        saveCaddy: save ? store!.presignPut!("images/eigen-caddy.tar.gz", 3600) : null,
      }, 5000);
      svc.event("update", `${n.id} wordt bijgewerkt (op de plek zelf)`);
      return { state: { ...s, queue, step: "waiting", current: n.id, reqId, saving: !!save, started: Date.now() } };
    }
    // Oudere server zonder updater (of onbereikbaar): vervangen door een nieuwe met de nieuwe versie.
    const { createJob } = await import("./jobs.js");
    const move = createJob(svc, "move", { nodeId: n.id, kind: n.kind, to: { provider: n.provider, region: n.region, size: n.size, country: n.country ?? undefined, kind: n.kind } });
    svc.event("update", `${n.id} wordt vervangen door een server met versie ${p.version}`);
    return { state: { ...s, queue, step: "moving", current: n.id, move } };
  }

  if (s.step === "waiting") {
    const n = node(s.current);
    if (!n || n.status === "removed") return { state: { ...s, step: "next", queue: s.queue.slice(1) } };
    const info = await fetchNodeInfo(svc, n).catch(() => null);
    const res = info?.result ?? null;
    if (info && res && res.id === s.reqId && !res.ok) {
      setSetting(svc, "update_failed", { version: p.version, ...(p.terug ? { terug: true } : {}), node: n.id, error: res.error, at: Date.now() });
      svc.event("update", `Bijwerken van ${n.id} naar ${p.version} mislukt: ${res.error}. De andere servers blijven op de huidige versie.`, "error");
      return { fail: `${n.id}: ${res.error}` };
    }
    if (info && info.version === p.version && (!s.saving || res?.id === s.reqId)) {
      if (s.saving && res?.saved) setSetting(svc, "image_tar", { version: p.version });
      const infos = nodeInfos(svc);
      infos[n.id] = { ...info, at: Date.now() };
      setSetting(svc, "node_info", infos);
      svc.event("update", `${n.id} draait nu versie ${p.version}`);
      return { state: { ...s, step: "next", queue: s.queue.slice(1), saved: s.saved || (s.saving && !!res?.saved), current: null } };
    }
    if (Date.now() - s.started > timeout) {
      setSetting(svc, "update_failed", { version: p.version, ...(p.terug ? { terug: true } : {}), node: n.id, error: "duurde te lang", at: Date.now() });
      return { fail: `${n.id} kwam niet binnen ${Math.round(timeout / 60_000)} minuten terug met versie ${p.version}` };
    }
    return;
  }

  if (s.step === "moving") {
    const child = db.prepare("SELECT status FROM cluster_jobs WHERE id = ?").get(s.move) as { status: string } | undefined;
    if (child?.status === "failed") {
      setSetting(svc, "update_failed", { version: p.version, ...(p.terug ? { terug: true } : {}), node: s.current, error: "vervangen mislukt", at: Date.now() });
      return { fail: `vervangen van ${s.current} mislukt` };
    }
    if (child?.status === "done") return { state: { ...s, step: "next", queue: s.queue.slice(1), current: null } };
  }
}

/** Overzicht voor de schermen. */
export function updateSummary(svc: ClusterService) {
  const infos = nodeInfos(svc);
  const job = openUpdateJob(svc), opdracht = j<S>(job?.params);
  return {
    current: VERSION(),
    latest: latestKnown(svc),
    available: updateAvailable(svc)?.version ?? null,
    rustig: rustigeLijn(svc),
    mode: updateMode(svc),
    window: updateWindow(svc),
    checkError: svc.getSetting("release_error") || null,
    failed: j<{ version: string; node: string; error: string; at: number; terug?: boolean }>(svc.getSetting("update_failed")),
    running: job ? { id: job.id, current: j<S>(job.state)?.current ?? null, version: (opdracht?.version as string) ?? null, terug: !!opdracht?.terug } : null,
    wacht: (() => { const w = wacht(svc); return w && { van: w.van, tot: w.tot }; })(),
    terug: terugKeuzes(svc).map((g) => ({ version: g.version, laatst: g.laatst })),
    nodes: Object.fromEntries(svc.nodes("status IN ('syncing','ready')").map((n) => [n.id, { version: n.id === svc.self.id ? VERSION() : infos[n.id]?.version ?? null, updater: n.id === svc.self.id ? localNodeInfo().updater : infos[n.id]?.updater ?? null }])),
  };
}
