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
 *  - doet een server niet mee, dan wacht de rest daar een half uur op en gaat dan zonder hem verder (`wieDoetMee`). Anders krijgt een
 *    werkende server juist de versie niet die het probleem oplost. De stille server volgt zodra hij weer antwoordt;
 *  - kiest de eigenaar daarvoor, dan draait de bijgewerkte reserve eerst een tijd als hoofdserver, terwijl de oude hoofdserver nog op de
 *    vorige versie staat (proef.ts). Gaat dat mis, dan neemt die het weer over;
 *  - valt een versie tegen, dan kan de eigenaar terug naar een eerdere (vorige.ts), met dezelfde update-job;
 *  - alleen een echte versie komt erop (uitgave.ts). De leider kijkt dat na bij het zoeken, en elke server zelf nog eens voor hij hem ophaalt.
 */
import { vult, vultKort, type Vult } from "../opslag/verloop.js";
import { noodKort, noodNu, type Nood } from "./noodstand.js";
import { schijfmeter, type Ruimte } from "../schijfruimte.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { request } from "../verkeer.js";
import { config } from "../config.js";
import { VERSION, compareVersions } from "../version.js";
import { uitgaveDag } from "../uitgavedag.js";
import { apparaat } from "../processor.js";
import { parseRef, RUSTIG, rustigeLijn } from "./rustig.js";
import { keurVersie, NietEcht, resolveImage, vanOns, zoekImage, type Echt } from "./uitgave.js";
import { bewijs, onthoudBewijs, type Bewijs } from "./bewijs.js";
export { parseRef, resolveImage, rustigeLijn };
import { lastSeq } from "./changelog.js";
import { herkomst } from "../onderhoud/herkomst.js";
import { profielId } from "./afweging.js";
import { PAST_BIJ, beurt, isDringend, onthoud, plan as tijden, rijp, wanneer, type Gezien } from "./bijwerktijd.js";
import { vraagStand } from "./opstart.js";
import { place } from "./places.js";
import { opVolgorde } from "./startopslag.js";
import { eigenSlot, hostLevel } from "./hostlevel.js";
import { bereikbaar, gemaakt, kostPerKeer, plekVoor, vraagExtra, type Extra } from "./extraserver.js";
import { isWarm } from "../warm.js";
import { besluit, loopt, type Keuze, type Proef } from "./proef.js";
import { bijhalen, noteer, type Achter, type Fase } from "./updateverloop.js";
import { rpc } from "./transport.js";
import { sluitAlles, SLOTEN_FEATURE } from "../sloten.js";
import { erbij, gedraaid, keuzes, magVersie, slotOveral, DRINGEND_LABEL, TERUG_LABEL, terugWacht, WACHT_MS } from "./vorige.js";
import type { ClusterService, NodeRow } from "./service.js";
import { haalNieuw } from "../watnieuw/log.js";

export interface Release { version: string; image: string; caddyImage?: string | null; /** Gevonden op de rustige lijn. */ rustig?: boolean; /** Tot welke versie een cloud terug mag (vorige.ts). */ terug?: string | null; /** Wie deze versie of een oudere draait, werkt zo snel mogelijk bij (bijwerktijd.ts). */ dringend?: string | null; /** Nagekeken (uitgave.ts); null bij een eigen bouw. */ echt?: Echt | null }
/** Hoe groot een server is, zoals hij het zelf ziet: geheugen en schijf in GB. */
export interface Maat { cpus: number; ram: number; schijf?: number }
export interface NodeInfo { version: string; updater: boolean; result: UpdateResult | null; features?: string[]; /** Deze scheidsrechter heeft een eigen sleutel (getuigesleutel.ts). */ eigenSleutel?: boolean; /** Bestanden die deze server nog moet ophalen. */ mist?: number; /** Hij kijkt nog na welke: `mist` is nog te laag. */ telt?: boolean; /** Daarvan nergens te vinden (kwijt.ts). */ kwijt?: number; /** Bestanden die nog alleen op deze server staan (service/eerstekopie.ts). */ alleenHier?: number; maat?: Maat; /** Bytes op de schijf van deze server. */ ruimte?: Ruimte; /** Hoe dicht de server zelf zit (hostlevel.ts). */ dicht?: number | null; /** De gegevens staan in een map met ons eigen slot (cloudinit.ts). */ slot?: boolean; /** "x64" of "arm64". */ soort?: string; /** Bijvoorbeeld "Raspberry Pi 5". */ apparaat?: string; /** Sinds wanneer de machine zelf aan staat (ms). */ aan?: number; /** Wat deze server zelf naging over de versie die hij draait (bewijs.ts). */ echt?: Bewijs; /** false: net gestart, en de database moet nog van de schijf komen (warm.ts). */ warm?: boolean; /** Waar de schijf van deze server vol mee staat, voor Gezondheid (opslag/verloop.ts). */ vult?: Vult; /** Wat er van de schijf ging omdat die bijna vol was. */ nood?: Nood }

/**
 * Wat deze versie kan, voor de andere servers. "users" = kent de tabel users en de kolom user_id (meerdere gebruikers).
 * "overstap" = kent adminOverride bij het wekken (overstappen naar een andere aanbieder).
 * "schone-schijf" = kent de taak 'move' met `zelfde` (zelfdeserver.ts).
 * Oudere servers melden geen features.
 * Deze lijst groeit niet meer: zet `FEATURES.push("onderdeel-v1")` in het bestand van je onderdeel, dan botst je voorstel niet met dat van een ander.
 */
export const FEATURES = ["users", "schone-schijf", "overstap", "review-v1", "passkeys-v1", "push-v1", "imap-v1", "faces-v1", "foto-inhoud-v1", "fouten-v1", "bestanden-v1", "bestanden-delen-v1", "mailgemak-v1", "taken-v1", "veilig-v1", "mailregels-v2", "gasten-v1", "klantpagina-v1", "meldingen-v1", "kluis-v1", "postvakken-v1", "scannen-v1", "telefoon-login-v1", "bijlagetekst-v1", "fotos-bewerken-v1", "agenda-volgen-v1", "nieuwsbrieven-v1", "boeken-v1", "wegwerp-v1", "versies-v1", "lijstjes-delen-v1", "ontvangen-v1", "rollen-v1", "groepen-v1", "adresboeken-v1", "taken-samen-v1", "koppelingen-v1", "platform-v1", "seintjes-v1", "apps-v1", "vertrek-v1", "gebruikscijfers-v1", "domeinen-v1", "meekijken-v1", "nabestaanden-v1", "gezin-v1", "kinderen-v1", "keuken-v1", "post-verdelen-v1", "samen-plannen-v1", "bedrijfslogin-v1", "gasten-cloud-v1", "team-v1", "werk-v1", "facturen-oud-v1", "uren-samen-v1", "facturen-v1", "inkoop-v1", "geld-v1", "offertes-v1", "inkoop-websites-v1", "inkoop-overzetten-v1", "boekhouden-v1", "deling-einde-v1", "eigenaar-v1", "noodhulp-v1", "betaallink-v1", "automatisch-v1", "automatisch-mail-v2", "vragenlijsten-v1", "omgevingen-v1", "gdrive-v1", "onedrive-v1", "zaken-v1", "opslag-slim-v1", "telefooncontacten-v1", "bijhouden-v1", "opslag-bijhouden-v1", "dropbox-v1", "outlook-v1", "gdrive-delen-v1", "google-agenda-v1", "telefoonagenda-v1", "koppel-inloggen-v1", "elders-v1", "google-knop-v1", "papieren-v1", "bedrijf-over-v1", SLOTEN_FEATURE];
export interface UpdateResult { id: string; version: string; ok: boolean; rolledBack: boolean; saved?: boolean; error: string | null; at: number }
export type UpdateMode = "auto" | "melden" | "uit";

// ───────── Op elke node ─────────

const file = (name: string) => path.join(config.dataDir, name);

export function localNodeInfo(): NodeInfo {
  let result: UpdateResult | null = null;
  try { result = JSON.parse(fs.readFileSync(file("update-result.json"), "utf8")); } catch { /* nog geen update gehad */ }
  return { version: VERSION(), updater: fs.existsSync(file("updater.json")), result, features: FEATURES, maat: maat(), ruimte: schijfmeter.ruimte(config.dataDir) ?? undefined, dicht: hostLevel(), slot: eigenSlot(), soort: process.arch, apparaat: apparaat(), aan: Math.round(Date.now() - os.uptime() * 1000), echt: bewijs(config.dataDir, VERSION()), warm: isWarm(), vult: vult(), nood: noodNu(config.dataDir) };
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
  if (vrij < UPDATE_RUIMTE) return schrijfUitslag(req, `te weinig ruimte op de schijf: ${(vrij / 1e9).toFixed(1).replace(".", ",")} GB vrij, er is 3 GB nodig`);
  const tmp = file("update-request.json.tmp");
  fs.writeFileSync(tmp, JSON.stringify(req), { mode: 0o600 });
  fs.renameSync(tmp, file("update-request.json"));
}

/** Het ging niet door voordat de updater begon: die uitslag schrijven we zelf. */
function schrijfUitslag(req: { id: string; version: string }, error: string) {
  const res: UpdateResult = { id: req.id, version: req.version, ok: false, rolledBack: false, error, at: Date.now() };
  fs.writeFileSync(file("update-result.json.tmp"), JSON.stringify(res));
  fs.renameSync(file("update-result.json.tmp"), file("update-result.json"));
}

// ───────── Nieuwste versie opzoeken ─────────

/** Nieuwste uitgave voor deze cloud: uit EIGEN_RELEASE_URL (JSON, ook file://) of uit de registry. null = nog geen rustige versie. Gooit NietEcht als hij niet van ons is. */
export async function latestRelease(svc: ClusterService): Promise<Release | null> {
  const rel = await zoekUitgave(svc);
  if (!rel) return null;
  try { return { ...rel, echt: magToch(svc, rel.image) ? null : await keurVersie(rel.version, [rel.image, rel.caddyImage]) }; }
  catch (e) { if (e instanceof NietEcht) e.uitgave = { version: rel.version, image: rel.image, caddyImage: rel.caddyImage }; throw e; }
}

async function zoekUitgave(svc: ClusterService): Promise<Release | null> {
  const rustig = rustigeLijn(svc);
  const src = process.env.EIGEN_RELEASE_URL;
  if (src) {
    const text = src.startsWith("file://") ? fs.readFileSync(src.slice(7), "utf8") : await (await request(src, { headersTimeout: 15_000 })).body.text();
    const alles = JSON.parse(text) as Release & { rustig?: Release };
    if (rustig && !alles.rustig) return null;
    const j: Release = rustig ? { ...(alles.rustig as unknown as Release), rustig: true } : { version: alles.version, image: alles.image, caddyImage: alles.caddyImage, terug: alles.terug, ...(alles.dringend ? { dringend: alles.dringend } : {}) };
    if (!j.version || !j.image) throw new Error("onvolledige release-informatie");
    return j;
  }
  const appRef = svc.cfg.image.ref;
  if (!appRef) throw new Error("geen image ingesteld");
  const p = rustig ? parseRef(appRef) : null;
  if (rustig && !p) throw new Error("geen image uit een registry ingesteld");
  let app: Awaited<ReturnType<typeof zoekImage>>;
  try { app = await zoekImage(p ? `${p.registry}/${p.repo}:${RUSTIG}` : appRef.replace(/@sha256:[0-9a-f]{64}$/, ":latest")); }
  catch (e) { if (p && (e as { status?: number }).status === 404) return null; throw e; }
  if (!app.version) throw new Error("het image heeft geen versielabel");
  return { version: app.version, image: app.pinned, caddyImage: await caddyVan(svc, app.version), terug: app.terug, ...(app.dringend ? { dringend: app.dringend } : {}), ...(rustig ? { rustig } : {}) };
}

async function caddyVan(svc: ClusterService, version: string) {
  const caddyRef = (svc.cfg.image as { caddyRef?: string }).caddyRef;
  const caddyRepo = caddyRef ? parseRef(caddyRef) : null;
  const caddy = caddyRepo ? await zoekImage(`${caddyRepo.registry}/${caddyRepo.repo}:v${version}`) : null;
  if (caddy && caddy.version !== version) throw new Error("De server en webserver horen niet bij dezelfde uitgave");
  return caddy?.pinned ?? null;
}

// ───────── Alleen echte versies (uitgave.ts) ─────────

const TOCH = "echt_toch", ONECHT = "release_onecht";
/** Een gevonden versie die niet echt is. Hij wordt niet geïnstalleerd. */
export interface Onecht { version: string; image: string; waarom: string; sinds: number }
export const onecht = (svc: Pick<ClusterService, "getSetting">) => j<Onecht>(svc.getSetting(ONECHT));
/** Bewaart wat er mis was, zolang er een server is die deze versie anders had gekregen. */
function zetOnecht(svc: ClusterService, e: NietEcht) {
  const u = e.uitgave, was = onecht(svc);
  if (!u || !draait(svc).some((v) => compareVersions(v, u.version) === -1)) return setSetting(svc, ONECHT, "");
  if (was?.image === u.image && was.waarom === e.message) return;
  setSetting(svc, ONECHT, { version: u.version, image: u.image, waarom: e.message, sinds: Date.now() });
  svc.event("update", `Versie ${u.version} is niet geïnstalleerd. ${e.message}`, "error");
}
/** Liet de eigenaar precies deze versie toe, zonder geldig kenmerk? */
const magToch = (svc: Pick<ClusterService, "getSetting">, image: string) => j<{ image: string }>(svc.getSetting(TOCH))?.image === image;
/** Hoeft een server deze versie niet na te kijken? Ook wat hier al goed draaide mag terug: het is dan precies dezelfde inhoud. */
export const zonderKenmerk = (svc: Pick<ClusterService, "getSetting">, image: string) => magToch(svc, image) || (j<{ image: string | null }[]>(svc.getSetting("versies_gedraaid")) ?? []).some((g) => g.image === image);

/** De eigenaar laat één versie toe waarvan het kenmerk niet klopt: de uitweg als er met de ondertekening zelf iets mis is. Geldt alleen voor deze inhoud. */
export async function laatToch(svc: ClusterService, versie: string) {
  const o = onecht(svc);
  if (!o || o.version !== versie) throw Object.assign(new Error("Deze versie staat niet meer klaar. Kijk opnieuw."), { statusCode: 409 });
  setSetting(svc, TOCH, { version: o.version, image: o.image, at: Date.now() });
  setSetting(svc, ONECHT, "");
  svc.event("update", `Je liet versie ${o.version} toe zonder geldig echtheidskenmerk`, "warn");
  await startNu(svc);
}

const EVEN = (ms: number) => new Promise((r) => setTimeout(r, process.env.CLUSTER_FAST === "1" ? ms / 100 : ms));
/** Een server kijkt zelf na wat hij gaat installeren. Geeft null als het goed is, anders waarom niet. Een storing krijgt een paar kansen. */
export async function kijkNa(req: { app: string; caddy?: string | null; version: string }): Promise<string | null> {
  for (let keer = 1; ; keer++) {
    try { onthoudBewijs(config.dataDir, req.version, req.app, await keurVersie(req.version, [req.app, req.caddy])); return null; }
    catch (e) {
      if (e instanceof NietEcht) return `${e.message}. Hij is niet geïnstalleerd`;
      if (keer === 4) return `het echtheidskenmerk was niet op te halen (${(e as Error).message})`;
      await EVEN(keer * 5000);
    }
  }
}

type Verzoek = Parameters<typeof writeUpdateRequest>[0];
/** Het verzoek van de leider. Het nakijken vraagt het internet, dus de leider hoort meteen dat het is aangekomen en later de uitslag. */
export function neemVerzoek(req: Verzoek, zonder: boolean): Promise<void> | void {
  if (!vanOns(req.app)) return writeUpdateRequest(req);
  if (zonder) { onthoudBewijs(config.dataDir, req.version, req.app, "toch"); return writeUpdateRequest(req); }
  if (!fs.existsSync(file("updater.json"))) throw new Error("deze server kan zichzelf niet bijwerken");
  return kijkNa(req).then((fout) => (fout ? schrijfUitslag(req, fout) : writeUpdateRequest(req))).catch((e) => console.error("bijwerken:", (e as Error).message));
}

/** Draait een server een versie die nog door een oudere versie is opgehaald, dan gaat hij alsnog na of die echt is. Er verandert niets aan wat er draait. */
export async function kijkZelfNa(): Promise<boolean> {
  if (bewijs(config.dataDir, VERSION())) return true;
  try {
    const req = JSON.parse(fs.readFileSync(file("update-request.json"), "utf8")) as Verzoek, res = JSON.parse(fs.readFileSync(file("update-result.json"), "utf8")) as UpdateResult;
    if (!res.ok || res.id !== req.id || req.version !== VERSION() || !vanOns(req.app)) return false;
    onthoudBewijs(config.dataDir, req.version, req.app, await keurVersie(req.version, [req.app, req.caddy]));
    return true;
  } catch { return false; } // geen update gehad, geen internet, of een versie van vóór de kenmerken
}
/** Kort na de start, en daarna elk uur tot het gelukt is. */
export function houdBewijsBij(na = 30_000) {
  setTimeout(() => void kijkZelfNa().then((klaar) => { if (!klaar) houdBewijsBij(3600_000); }), na).unref();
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
  // Leerden we tijdens het vragen een nieuwe server kennen (leerKennen), dan houden we wat we van hem weten.
  const net = nodeInfos(svc);
  for (const n of svc.nodes("status IN ('syncing','ready')")) if (!next[n.id]?.at && net[n.id]?.at) next[n.id] = net[n.id]!;
  const strip = (o: Record<string, { version: string; updater: boolean; result: unknown; features?: string[]; maat?: Maat; ruimte?: Ruimte; dicht?: number | null; slot?: boolean; soort?: string; echt?: Bewijs; eigenSleutel?: boolean; vult?: Vult; nood?: Nood }>) => JSON.stringify(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, [v.version, v.updater, v.result, v.features ?? [], v.maat ?? null, v.ruimte ? Math.round((100 * v.ruimte.vrij) / v.ruimte.totaal) : null, v.dicht ?? null, v.slot ?? null, v.soort ?? null, v.echt ? `${v.echt.versie} ${v.echt.door}` : null, ...(v.eigenSleutel ? [1] : []), ...(v.vult ? [vultKort(v.vult)] : []), ...(v.nood ? [noodKort(v.nood)] : [])]])));
  if (strip(next) !== strip(net)) setSetting(svc, "node_info", next);
  return next;
}

/** Een server die net meedoet meteen vragen wat hij kan: zolang we dat niet weten, blijven nieuwe mogelijkheden dicht. Lukt het niet, dan vraagt pollNodeInfo het straks. */
export async function leerKennen(svc: ClusterService, n: NodeRow) {
  const info = await fetchNodeInfo(svc, n).catch(() => null);
  if (info) setSetting(svc, "node_info", { ...nodeInfos(svc), [n.id]: { ...info, at: Date.now() } });
}

export async function fetchNodeInfo(svc: ClusterService, n: NodeRow): Promise<NodeInfo> {
  if (!n.cluster_url) throw new Error("geen adres");
  return rpc<NodeInfo>(svc.keys.cluster, n.cluster_url, { type: "nodeInfo" }, 3000, n);
}

/** Net gestart en nog niet klaar om te leiden (warm.ts)? Een server die niet antwoordt of een oudere versie heeft, houdt niets op. */
export const nogKoud = async (svc: ClusterService, n: NodeRow | undefined) => !!n && n.id !== svc.self.id && (await fetchNodeInfo(svc, n).catch(() => null))?.warm === false;

/** Elke 5 minuten (leider): nieuwste versie opzoeken en zo nodig een update starten of melden (niet met alleenKijken). */
export async function checkForUpdates(svc: ClusterService, opts: { force?: boolean; alleenKijken?: boolean } = {}) {
  const mode = updateMode(svc);
  if (mode === "uit" && !opts.force) return null;
  let rel: Release | null;
  try {
    rel = await latestRelease(svc);
    setSetting(svc, "release_latest", rel);
    const erbij = rel && onthoud(gezien(svc), rel, Date.now());
    if (erbij) setSetting(svc, GEZIEN, erbij);
    setSetting(svc, "release_error", "");
    setSetting(svc, ONECHT, "");
    if (rel && updateAvailable(svc)) void haalNieuw(svc.db!, rel.version, draait(svc), vanOns(rel.image)); // wat er nieuw is, voor het scherm; het bijwerken wacht er niet op
  } catch (e) {
    setSetting(svc, "release_error", e instanceof NietEcht ? "" : (e as Error).message);
    if (e instanceof NietEcht) zetOnecht(svc, e);
    return null;
  }
  if (rel && !opts.alleenKijken) await maybeStartUpdate(svc);
  return rel;
}

const GEZIEN = "releases_gezien";
const gezien = (svc: ClusterService) => (j<Gezien[]>(svc.getSetting(GEZIEN)) ?? []).filter((g) => !!g.rustig === rustigeLijn(svc));
const draait = (svc: ClusterService) => { const infos = nodeInfos(svc); return svc.nodes("status = 'ready'").map((n) => (n.id === svc.self.id ? VERSION() : infos[n.id]?.version ?? "?")); };

/**
 * Welke versie er vanzelf komt, en wanneer (bijwerktijd.ts). Wie eerst wil aankijken, krijgt niet de nieuwste maar de nieuwste die lang genoeg
 * uit is: anders zou het bij een nieuwe versie per dag nooit zover komen. Bij een eigen moment of haast gaat het wel om de nieuwste.
 */
export function vanzelfKomt(svc: ClusterService, nu = Date.now()): { rel: Release; om: number; dringend: boolean } | null {
  const nieuwste = updateAvailable(svc);
  if (!nieuwste) return null;
  const p = tijden(svc), win = updateWindow(svc), nuDraait = draait(svc), dringend = isDringend(nieuwste, nuDraait), lijst = gezien(svc);
  // Een klantcloud begint niet samen met alle andere (beurt).
  const sinds = (lijst.find((g) => g.version === nieuwste.version) ?? lijst.at(-1))?.at, vroegst = nieuwste.rustig && sinds && !p.keer ? beurt(p, win, svc.cfg.cluster, nieuwste.version, sinds) : 0;
  if (!p.wacht || p.keer || (dringend && p.dringend)) return { rel: nieuwste, om: wanneer(p, win, 0, dringend, dringend && p.dringend ? nu : Math.max(nu, vroegst)), dringend };
  const nieuwer = (v: string) => nuDraait.some((d) => compareVersions(d, v) === -1), klaar = rijp(lijst, nieuwste, p.wacht, nu);
  if (klaar && nieuwer(klaar.version)) return { rel: klaar, om: wanneer(p, win, 0, false, nu), dringend };
  const eerste = lijst.find((g) => nieuwer(g.version));
  return { rel: eerste ?? nieuwste, om: wanneer(p, win, eerste?.at ?? nu, false, nu), dringend };
}

/** Is er een nieuwere versie dan wat er draait? */
export function updateAvailable(svc: ClusterService): Release | null {
  const rel = latestKnown(svc);
  if (!rel) return null;
  const versions = draait(svc);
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
  sluitAlles(svc.db!);
}

/** Mogen geheimen in de nieuwe vorm (src/sloten.ts)? Vanzelf als elke versie van hiervoor ze kent, of eerder als de eigenaar dat koos (slot_nu). */
const slotNu = (svc: ClusterService) => !!svc.getSetting("slot_nu");
export const nieuwSlot = (svc: ClusterService) => !featureMissing(svc, SLOTEN_FEATURE) && (slotNu(svc) || slotOveral(gedraaid(svc), VERSION()));
/** Niet wachten. Daarna kan de cloud niet meer terug naar een versie die de nieuwe vorm niet kent (terugKeuzes), ook niet later. */
export function zetSlotNu(svc: ClusterService) {
  if (featureMissing(svc, SLOTEN_FEATURE)) throw Object.assign(new Error("Nog niet al je servers draaien de nieuwste versie. Probeer het daarna opnieuw."), { statusCode: 409 });
  setSetting(svc, "slot_nu", Date.now()); sluitAlles(svc.db!);
}

export function terugKeuzes(svc: ClusterService) {
  const uitRegister = !!parseRef(svc.cfg.image?.ref ?? "");
  return keuzes(gedraaid(svc), VERSION(), latestKnown(svc)?.terug).filter((g) => (g.image || uitRegister) && (g.slot || !slotNu(svc)) && (g.arm || !metArm(svc)));
}
/** Doet er een ARM-machine mee, zoals een Raspberry Pi? Oude versies zijn er alleen voor Intel en AMD, dus daar kan de cloud dan niet naar terug. */
function metArm(svc: ClusterService) {
  const infos = nodeInfos(svc);
  return svc.nodes("status IN ('syncing','ready')").some((n) => (n.id === svc.self.id ? process.arch : infos[n.id]?.soort) === "arm64");
}

/** Begint met teruggaan. Gooit een fout met uitleg als het niet kan. `zonderBackup`: de uitweg als de back-up vooraf niet lukt. */
export async function gaTerug(svc: ClusterService, versie: string, zonderBackup = false): Promise<string> {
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
  return createJob(svc, "update", { version: versie, image, caddyImage, terug: true, ...(zonderBackup ? { zonderBackup } : {}) });
}

/**
 * Lag er bij het teruggaan een server stil, dan draait die bij terugkomst nog de versie die tegenviel. Zolang het wachten duurt, volgt hij
 * alsnog. Hooguit eens per uur, en niet meer als hij niet goed opkwam.
 */
async function haalTerug(svc: ClusterService, naar: string) {
  const doel = updateTarget(svc), infos = nodeInfos(svc);
  if (doel?.version !== naar || j<{ version: string }>(svc.getSetting("update_failed"))?.version === naar) return;
  const voor = svc.nodes("status = 'ready'").filter((n) => antwoordt(svc, n) && compareVersions(n.id === svc.self.id ? VERSION() : infos[n.id]?.version ?? "?", naar) === 1);
  if (!voor.length || svc.db!.prepare("SELECT 1 FROM cluster_jobs WHERE type = 'update' AND params LIKE '%\"volgt\":true%' AND created > ?").get(Date.now() - 3600_000)) return;
  const { createJob } = await import("./jobs.js");
  createJob(svc, "update", { version: naar, image: doel.image, caddyImage: doel.caddyImage ?? null, terug: true, volgt: true });
}

/** Alleen de leider heeft contact met iedereen; een andere server leest wat de leider bijhield (stil.ts). */
function antwoordt(svc: ClusterService, n: NodeRow) {
  if (n.id === svc.self.id) return true;
  if (svc.raft?.isLeader()) return Date.now() - (svc.raft.peers.get(n.id)?.lastContact ?? 0) <= 30_000;
  const s = j<Record<string, { weer?: number }>>(svc.getSetting("stille_servers"))?.[n.id];
  return !s || !!s.weer;
}

/** Zonder reserve is de cloud tijdens het bijwerken een paar minuten weg. Vanzelf doen we dat dus hooguit eens per dag. */
export const ALLEEN_TUSSEN = 24 * 3600_000;
const WACHT = "update_wacht", ALLEEN = "update_alleen";
/** Zo lang wacht een update op een server die niet meedoet (`alleen` in bijwerktijd.ts); daarna gaan de andere zonder hem verder. */
const alleenNa = (svc: ClusterService) => tijden(svc).alleen * 60_000 * Number(process.env.EIGEN_ALLEEN_FACTOR ?? 1); // factor: alleen voor proeven

/** Wie doen er mee, wie zijn er stil, en is er genoeg om een server te missen? */
export function wieDoetMee(svc: ClusterService) {
  const ready = svc.nodes("status = 'ready'"), stil = ready.filter((n) => !antwoordt(svc, n));
  const data = ready.filter((n) => n.kind === "data" && !stil.includes(n)).length;
  return { ready, stil, gezond: !stil.length && data >= Math.min(2, svc.policy().minDataNodes) };
}

/** Lopen alleen nog servers achter die nu niet antwoorden? Welke dat zijn; anders null. */
export function volgtLater(svc: ClusterService, versie: string): string[] | null {
  const { ready, stil } = wieDoetMee(svc), achter = ready.filter((n) => compareVersions(versionOf(svc, n) ?? "?", versie) === -1);
  return achter.length && achter.every((n) => stil.includes(n)) ? achter.map(place) : null;
}

/**
 * Wacht een update op een server die niet meedoet? Onthoudt sinds wanneer, zodat het wachten een einde heeft.
 * `vanzelf`: wanneer de andere servers zonder hem verdergaan.
 */
export function updateWacht(svc: ClusterService): { sinds: number; vanzelf: number; op: string[] } | null {
  const w = j<{ sinds: number }>(svc.getSetting(WACHT));
  if (!w?.sinds) return null;
  return { sinds: w.sinds, vanzelf: Math.max(w.sinds + alleenNa(svc), Number(svc.getSetting(ALLEEN) || 0) + ALLEEN_TUSSEN), op: wieDoetMee(svc).stil.map(place) };
}

/** Zo lang moet alles na het bijwerken van een server goed gaan voordat de volgende aan de beurt is (`rust` in bijwerktijd.ts). */
const stabiel = (svc: ClusterService) => (process.env.CLUSTER_FAST === "1" ? 2000 : haast(svc) ? 60_000 : tijden(svc).rust * 60_000);
/** Doet elke server mee, en hebben de dataservers (bijna) alles? Wie bij het begin al stil was, telt niet mee. */
function allesBij(svc: ClusterService, stil: string[] = []) {
  const last = lastSeq(svc.db!);
  bijhalen.achter = svc.nodes("status = 'ready'").filter((n) => n.id !== svc.self.id && !stil.includes(n.id)).flatMap((n): Achter[] => {
    const peer = svc.raft.peers.get(n.id);
    if (!peer || Date.now() - peer.lastContact > 30_000) return [{ id: n.id, aantal: null }];
    return n.kind !== "data" || peer.ackSeq >= last - 100 ? [] : [{ id: n.id, aantal: last - peer.ackSeq }];
  });
  return !bijhalen.achter.length;
}
const ergensTerughalen = async (svc: ClusterService) => (await Promise.all(svc.nodes("status = 'ready'").filter((n) => n.id !== svc.self.id).map(vraagStand))).includes("terughalen");

/**
 * De eigenaar (of het onderhoud) vraagt om nu bij te werken. `akkoord`: mag het van de keuze bij Wat je cloud zelf doet? Zo niet, dan staat de vraag klaar.
 * Er wordt altijd eerst gekeken wat de nieuwste versie is.
 */
export async function startNu(svc: ClusterService, akkoord: (versie: string) => boolean = () => true): Promise<{ versie: string; vraag?: true }> {
  const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });
  await checkForUpdates(svc, { force: true, alleenKijken: true });
  if (openUpdateJob(svc)) throw fout(409, "Er loopt al een update");
  const rel = updateAvailable(svc);
  const vals = rel ? null : onecht(svc);
  if (vals) throw fout(409, `Versie ${vals.version} is niet geïnstalleerd. ${vals.waarom}`);
  if (!rel) throw fout(400, svc.getSetting("release_error") || (rustigeLijn(svc) ? "Je servers draaien al de nieuwste versie die een week goed draait" : "Je servers draaien al de nieuwste versie"));
  if (!akkoord(rel.version)) return { versie: rel.version, vraag: true };
  setSetting(svc, "update_failed", "");
  const { createJob } = await import("./jobs.js");
  createJob(svc, "update", { version: rel.version, image: rel.image, caddyImage: rel.caddyImage ?? null });
  return { versie: rel.version };
}

const moment = (t: number) => new Date(t).toLocaleString("nl-NL", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" });

export async function maybeStartUpdate(svc: ClusterService) {
  if (openUpdateJob(svc) || svc.getSetting("cluster_mode") === "sleeping") return;
  const nu = Date.now(), komt = vanzelfKomt(svc, nu), rel = komt?.rel ?? null, terug = terugWacht(svc);
  if (terug && magVersie(latestKnown(svc)?.terug, terug.naar)) return haalTerug(svc, terug.naar); // de eigenaar ging terug naar een eerdere versie
  if (!komt || !rel) return;
  const mode = updateMode(svc), p = tijden(svc);
  const failed = j<{ version: string }>(svc.getSetting("update_failed"));
  if (failed?.version === rel.version) return; // lukte niet; staat bij Gezondheid, met een knop om het opnieuw te proberen
  // Staat het op vragen, dan staat de vraag klaar bij Bewaking en onderhoud. Na een ja, of als er na de gekozen tijd geen antwoord kwam, gaat het door.
  const { mag, vertel, klaar } = await import("../onderhoud/keuze.js"), { vraagBijwerken } = await import("../onderhoud/vraag.js");
  // Wie zelf een moment koos, heeft al ja gezegd. Wie eerst wil aankijken, krijgt de vraag pas als de versie lang genoeg uit is.
  const magNu = mode === "auto" || !!p.keer || (mode === "melden" && (!p.wacht || komt.om <= nu) && mag(svc, "bijwerken", vraagBijwerken(rel.version)));
  if (magNu && komt.om <= nu) {
    const mee = wieDoetMee(svc);
    if (mee.gezond) setSetting(svc, WACHT, "");
    // Alleen de stille server loopt achter: die volgt vanzelf zodra hij weer meedoet.
    else if (volgtLater(svc, rel.version)) { setSetting(svc, WACHT, ""); return; }
    if (!mee.gezond) {
      const wacht = updateWacht(svc);
      if (!wacht) { setSetting(svc, WACHT, { sinds: Date.now() }); return; }
      if (Date.now() < wacht.vanzelf || (await import("../druk.js")).geremd("backup")) return; // bij de volgende controle opnieuw
    }
    const { createJob } = await import("./jobs.js");
    createJob(svc, "update", { version: rel.version, image: rel.image, caddyImage: rel.caddyImage ?? null, auto: true });
    if (p.keer) setSetting(svc, "update_plan", { ...p, keer: 0 });
    klaar(svc, "bijwerken:");
    vertel(svc, "bijwerken", { sleutel: rel.version, titel: `Je cloud gaat naar versie ${rel.version}`, tekst: "Hij is daarbij even weg. Er gaat niets verloren." });
  } else if (svc.getSetting("update_announced") !== rel.version) {
    setSetting(svc, "update_announced", rel.version);
    svc.event("update", mode === "auto"
      ? `Versie ${rel.version} is beschikbaar; je cloud werkt zich bij ${moment(komt.om)}`
      : `Versie ${rel.version} is beschikbaar. Bijwerken kan bij Servers`);
  }
}

// ───────── De update-job ─────────

type S = Record<string, any>;

/** Volgorde: witnesses, dan de andere dataservers, de leider als laatste. */
function plan(svc: ClusterService, stil: string[]) {
  const ready = svc.nodes("status = 'ready'");
  return [
    ...ready.filter((n) => n.kind === "witness"),
    ...ready.filter((n) => n.kind === "data" && n.id !== svc.self.id),
    ...ready.filter((n) => n.id === svc.self.id),
  ].map((n) => n.id).filter((id) => !stil.includes(id));
}

function versionOf(svc: ClusterService, n: NodeRow) {
  return n.id === svc.self.id ? VERSION() : nodeInfos(svc)[n.id]?.version;
}

/** De server die je als hoofdcloud koos ('Hoofdcloud maken', of bij het aanzetten van de reserve), als die er is. */
export const HOOFD = "cluster_hoofd";
const vasteHoofd = (svc: ClusterService) => svc.nodes("status = 'ready' AND kind = 'data'").find((n) => n.id === svc.getSetting(HOOFD));

/** De stand van de lopende update meteen opslaan, voor de leider die hierna komt. */
const bewaarStand = (svc: ClusterService, s: S) => svc.db!.prepare("UPDATE cluster_jobs SET state = ? WHERE type = 'update' AND status = 'running'").run(JSON.stringify(s));

// ───────── Proefdraaien (proef.ts) ─────────

const PROEF_KEUZE = "update_proef";
/** Draait de leider een versie met een ernstige fout, dan is wachten geen vangnet. */
const haast = (svc: ClusterService) => { const l = latestKnown(svc); return !!l && tijden(svc).dringend && isDringend(l, [VERSION()]); };
const proefKeuze = (svc: ClusterService, job?: { id: string }) => { const k = j<{ job: string; keuze: Keuze }>(svc.getSetting(PROEF_KEUZE)); return k && k.job === job?.id ? k.keuze : null; };

/** De eigenaar wacht niet af: de oude hoofdserver nu ook bijwerken, of terug naar de vorige versie. */
export function kiesProef(svc: ClusterService, keuze: Keuze) {
  const job = openUpdateJob(svc);
  if (!job || !loopt(j<S>(job.state)?.proef)) throw new Error("Er wordt nu niets uitgeprobeerd");
  setSetting(svc, PROEF_KEUZE, { job: job.id, keuze });
}

/** Op de reserve die de leiding heeft. Geeft null als de oude hoofdserver nu aan de beurt is. */
async function proefStap(svc: ClusterService, s: S, proef: Proef, queue: string[], job?: { id: string }): Promise<{ state?: S; fail?: string } | null> {
  const nu = Date.now(), verder = (p: Partial<Proef>) => ({ state: { ...s, queue, proef: { ...proef, ...p } } });
  if (!loopt(proef)) {
    const tot = nu + proef.minuten * 60_000;
    svc.event("update", `${svc.self.id} draait proef als hoofdserver met versie ${VERSION()}, tot ${moment(tot)}. ${proef.van} blijft zo lang op de vorige versie`);
    return verder({ sinds: nu, tot, keer: 0 });
  }
  const bij = allesBij(svc, s.stil), b = besluit(proef, { bij, haast: haast(svc), keuze: proefKeuze(svc, job) }, nu);
  if (b === "wacht") return bij === !proef.achter ? {} : verder({ achter: bij ? null : nu });
  if (b === "terug") {
    if (proef.keer >= 3) return { fail: `${proef.van} kon de leiding niet terugnemen; teruggaan kan ook met een eerdere versie` };
    const na = verder({ keer: proef.keer + 1 });
    bewaarStand(svc, na.state);
    await svc.raft.transferTo(proef.van);
    return na;
  }
  svc.event("update", { tijd: "Het proefdraaien ging goed", knop: "Het proefdraaien is klaar, want je wilde niet langer wachten", haast: "Het proefdraaien stopt eerder, want er is een dringende herstelversie", achter: `Het proefdraaien stopt eerder, want ${proef.van} loopt achter` }[b.door] + `. ${proef.van} is nu aan de beurt`);
  return verder({ klaar: nu });
}

/** Op de oude hoofdserver, die de leiding terug heeft: de proef is mislukt of gestopt. De andere servers gaan terug naar zijn versie. */
async function proefMislukt(svc: ClusterService, p: S, s: S, proef: Proef, job?: { id: string }): Promise<{ state: S; fail: string }> {
  const zelf = proefKeuze(svc, job) === "terug", waarom = zelf ? "je zette de vorige versie terug" : "hij hield het als hoofdserver niet vol";
  setSetting(svc, "update_failed", { version: p.version, node: proef.naar, error: waarom, proef: true, at: Date.now() });
  svc.event("update", `Het proefdraaien van versie ${p.version} op ${proef.naar} is gestopt: ${waarom}. Je cloud blijft op versie ${VERSION()}`, zelf ? "info" : "warn");
  const oud = gedraaid(svc).find((g) => g.version === VERSION()), { createJob } = await import("./jobs.js");
  // Met een extra server draaien de eigen servers de nieuwe versie nog niet; die ene gaat gewoon weg.
  if (oud?.image && !s.extra?.id) createJob(svc, "update", { version: oud.version, image: oud.image, caddyImage: oud.caddyImage ?? null, terug: true, volgt: true, naProef: true });
  if (!zelf) {
    const { meld } = await import("../meldingen/index.js"), { OWNER_ID } = await import("../users.js");
    meld(OWNER_ID, "cloud.server", { titel: `Versie ${p.version} is niet doorgegaan`, link: "instellingen/bewaking", sleutel: `proef:${p.version}`, tekst: "De reserve hield het met de nieuwe versie niet vol. Je hoofdserver heeft het overgenomen en draait gewoon door op de vorige versie. Je hoeft niets te doen." });
  }
  return { state: { ...s, proef: { ...proef, klaar: Date.now() } }, fail: `proefdraaien gestopt: ${waarom}` };
}

/** Eén stap van de update. Begint er iets nieuws, dan komt dat in de stand te staan (updateverloop.ts). */
export async function updateStep(svc: ClusterService, p: S, s: S, job?: { id: string }): Promise<{ state?: S; done?: boolean; fail?: string } | void> {
  const r = await stap(svc, p, s, job);
  // Het scherm vertelt later of een server de vorige versie terugzette. Alleen een server die niets meer zei laat dat open.
  if (r?.fail) return { fail: r.fail, state: { ...(r.state ?? s), ...(r.teruggezet === null ? {} : { teruggezet: !!r.teruggezet }) } };
  return r?.state ? { ...r, state: noteer(s.verloop && !r.state.verloop ? { ...r.state, verloop: s.verloop } : r.state) } : r;
}

/** Wat een server doet die wordt bijgewerkt. Zijn updater vertelt alleen de uitslag, dus we zien het aan zijn antwoorden. */
async function faseNu(svc: ClusterService, n: NodeRow, info: NodeInfo | null, versie: string, s: S): Promise<Fase> {
  if (info) return info.version === versie ? "kopie" : "ophalen";
  if (Date.now() - (svc.raft.peers.get(n.id)?.lastContact ?? 0) < 4000) return s.fase ?? "ophalen"; // één gemist antwoord zegt niets
  // Pas als het opnieuw starten langer duurt vragen we waarom: een server die uit staat, antwoordt pas na seconden niet.
  const lang = s.fase === "terughalen" || (s.fase === "herstart" && Date.now() - (s.verloop?.at(-1)?.om ?? 0) > 20_000);
  return lang && await vraagStand(n) === "terughalen" ? "terughalen" : "herstart";
}

async function stap(svc: ClusterService, p: S, s: S, job?: { id: string }): Promise<{ state?: S; done?: boolean; fail?: string; teruggezet?: boolean | null } | void> {
  const db = svc.db!;
  const node = (id: string) => db.prepare("SELECT * FROM nodes WHERE id = ?").get(id) as NodeRow | undefined;
  const timeout = Number(process.env.EIGEN_UPDATE_TIMEOUT_MS ?? 20 * 60_000);

  // Zetten we na een mislukte proef de vorige versie terug, dan blijft staan waarom: anders begint dezelfde update vanzelf opnieuw.
  const mislukt = (waarom: S) => { if (!p.naProef) setSetting(svc, "update_failed", waarom); };

  if (!s.step) {
    if (svc.getSetting("cluster_mode") === "sleeping") return { fail: "je cloud slaapt" };
    if (p.terug && !p.volgt && !s.backup) {
      if (!magVersie(latestKnown(svc)?.terug, p.version)) return { fail: `versie ${p.version} mag niet meer` };
      setSetting(svc, "terug_wacht", { van: VERSION(), naar: p.version, job: job?.id ?? "", tot: Date.now() + WACHT_MS });
      const metBackup = svc.stores.length && !p.zonderBackup;
      svc.event("update", metBackup ? `Je cloud gaat terug naar versie ${p.version}. Eerst komt er een back-up` : `Je cloud gaat terug naar versie ${p.version}, zonder back-up vooraf`);
      if (!metBackup) return { state: { backup: "geen" } };
      const { createJob } = await import("./jobs.js");
      return { state: { step: "backup", backup: createJob(svc, "snapshot", {}) } };
    }
    const later = volgtLater(svc, p.version);
    if (later) return { fail: `alleen ${later.join(", ")} loopt nog achter en antwoordt nu niet; die volgt zodra hij weer meedoet` };
    // Na een mislukte proef start de reserve vaak net opnieuw op: even wachten, zodat hij meteen mee teruggaat.
    if (p.naProef && !wieDoetMee(svc).gezond && Date.now() - ((db.prepare("SELECT created FROM cluster_jobs WHERE id = ?").get(job?.id) as { created: number } | undefined)?.created ?? 0) < timeout) return;
    const mee = wieDoetMee(svc), stil = mee.stil.map((n) => n.id), { geremd, volg } = await import("../druk.js");
    // Vanzelf begonnen, en net viel er een server weg: dan eerst wachten (maybeStartUpdate). Met de knop mag het meteen.
    if (!mee.gezond && p.auto && Date.now() < (updateWacht(svc)?.vanzelf ?? Infinity)) return { fail: "niet alle servers zijn gezond; de update is uitgesteld" };
    // Gaat er iets mis, dan is een server zo terug: hij hoeft dan niet duizenden wijzigingen één voor één op te halen. Zonder reserve altijd.
    if (!p.terug && (!mee.gezond || svc.sindsBackup() > 2000) && !geremd("backup")) {
      const fout = await volg("backup", () => svc.snapshot()).then(() => null, (e) => e as Error);
      if (fout) console.error("back-up voor het bijwerken:", fout.message);
      if (fout && !mee.gezond && p.auto) { // later opnieuw; met de knop gaat het door, want de gegevens blijven ook op de server zelf staan
        setSetting(svc, WACHT, { sinds: Date.now() });
        return { fail: `de back-up vooraf lukte niet (${fout.message}); de update is uitgesteld` };
      }
    }
    if (!svc.raft.isLeader()) return;
    if (!p.terug) setSetting(svc, "terug_wacht", "");
    const bekend = latestKnown(svc);
    setSetting(svc, "update_target", { version: p.version, image: p.image, caddyImage: p.caddyImage ?? null, ...(bekend?.image === p.image && bekend?.echt ? { echt: bekend.echt } : {}) });
    if (!p.naProef) setSetting(svc, "update_failed", "");
    svc.event("update", p.terug ? `Je servers gaan terug naar versie ${p.version}, één voor één` : `Je servers worden bijgewerkt naar versie ${p.version}, één voor één`);
    if (!mee.gezond) {
      if (!p.terug) setSetting(svc, ALLEEN, String(Date.now()));
      const wie = mee.stil.map(place).join(", ");
      svc.event("update", wie ? `${wie} doet niet mee; de andere servers wachten daar niet langer op` : "Er is nu geen reserve; de update wacht daar niet langer op", "warn");
      const { meld } = await import("../meldingen/index.js"), { OWNER_ID } = await import("../users.js");
      if (!p.naProef) meld(OWNER_ID, "cloud.server", { titel: "Je cloud is even weg voor een update", link: "instellingen/bewaking", sleutel: `alleen:${p.version}`,
        tekst: p.terug ? "Er doet een server niet mee. Je cloud gaat zonder hem terug naar de vorige versie. Hij is een paar minuten weg. Er wordt niets gewist."
          : "Er doet een server niet mee. Je cloud wacht daar niet langer op en haalt de nieuwste versie op. Hij is een paar minuten weg. Er wordt niets gewist." });
    }
    const extra = p.terug || !mee.gezond || haast(svc) ? null : await vraagExtra(svc, tijden(svc).extra, tijden(svc).extraElke, job?.id ?? "");
    return { state: { step: extra ? "extra" : "next", queue: plan(svc, stil), stil, done: [], leidde: svc.self.id, vanVersie: VERSION(), ...(extra ? { extra } : {}) } };
  }

  if (s.step === "extra") {
    const extra = s.extra as Extra, n = gemaakt(svc, extra);
    if (n === "bezig") return;
    const info = n === "mislukt" ? null : await fetchNodeInfo(svc, n).catch(() => null);
    if (n !== "mislukt" && info && (info.version === p.version || info.updater) && await bereikbaar(svc, n)) {
      setSetting(svc, "node_info", { ...nodeInfos(svc), [n.id]: { ...info, at: Date.now() } });
      // De hoofdserver eerst: de extra server neemt het over terwijl alle eigen servers nog op de vorige versie klaarstaan. Begon de
      // extra server toch met een andere versie (een kopie uit de eigen opslag), dan werkt hij zichzelf eerst bij.
      return { state: { ...s, step: "next", queue: [n.id, extra.van, ...s.queue.filter((x: string) => x !== extra.van)], extra: { ...extra, id: n.id }, klaar: Date.now(), bij: null, vorige: n.id } };
    }
    if (n !== "mislukt" && Date.now() - extra.sinds < 2 * timeout) return; // het certificaat komt vaak een paar minuten later
    svc.event("update", "De extra server kwam niet goed op; de update gaat verder op je eigen servers", "warn");
    return { state: { ...s, step: "next", extra: undefined } };
  }

  if (s.step === "backup") {
    const b = db.prepare("SELECT status, created, attempts FROM cluster_jobs WHERE id = ?").get(s.backup) as { status: string; created: number; attempts: number } | undefined;
    // De taak is ook klaar als geen enkele opslagplaats de back-up aannam; de gebeurtenis komt er alleen als het lukte.
    const gelukt = () => db.prepare("SELECT 1 FROM cluster_events WHERE kind = 'snapshot' AND level = 'info' AND ts >= ?").get(b!.created);
    if (!b || b.status === "failed" || b.attempts >= 3 || (b.status === "done" && !gelukt())) {
      db.prepare("UPDATE cluster_jobs SET status = 'failed' WHERE id = ? AND status != 'done'").run(s.backup); // niet blijven proberen
      mislukt({ version: p.version, terug: true, backup: true, node: "", error: "de back-up vooraf lukte niet", at: Date.now() });
      return { fail: "de back-up vooraf lukte niet; je cloud blijft op de huidige versie" };
    }
    return b.status === "done" ? { state: { backup: s.backup } } : undefined;
  }

  if (s.step === "next") {
    // Pas naar de volgende server als alle andere echt weer meedoen; anders liggen er straks twee tegelijk stil.
    if (s.klaar) {
      if (!allesBij(svc, s.stil)) {
        if (Date.now() - s.klaar > timeout && !(await ergensTerughalen(svc) && Date.now() - s.klaar < 6 * timeout)) {
          mislukt({ version: p.version, ...(p.terug ? { terug: true } : {}), node: s.vorige, error: "niet alle servers doen weer mee", at: Date.now() });
          return { fail: "niet alle servers deden na het bijwerken weer mee; de rest blijft op de huidige versie" };
        }
        return s.bij ? { state: { ...s, bij: null } } : undefined;
      }
      if (!s.bij) return { state: { ...s, bij: Date.now() } };
      if (Date.now() - s.bij < stabiel(svc)) return;
      // De volgende stap geeft hem misschien de leiding. Vlak na een herstart staat er niets in zijn geheugen, en dan zou je cloud stilstaan.
      if (await nogKoud(svc, node(s.vorige ?? ""))) return;
      return { state: { ...s, klaar: null, bij: null } };
    }
    const queue: string[] = [...s.queue];
    while (queue.length) {
      const n = node(queue[0]);
      if (!n || n.status !== "ready") { queue.shift(); continue; }
      const heeft = versionOf(svc, n);
      // Ook wie al verder is (rechtstreeks bijgewerkt, `servers-bijwerken`) slaat hij over: een gewone update zet nooit een oudere versie terug.
      if (heeft === p.version || (!p.terug && compareVersions(heeft ?? "?", p.version) === 1)) { queue.shift(); continue; }
      break;
    }
    if (!queue.length) {
      // Bijwerken geeft de leiding door; daarna gaat hij terug naar de server die je als hoofdcloud koos. Lukt dat niet, dan is dat geen fout.
      // Behalve als die nog een oudere versie heeft dan de server die nu leidt.
      const wie = vasteHoofd(svc) ?? (s.extra?.id === svc.self.id ? node(s.extra.van) : undefined), keer = Number(s.terug ?? 0);
      const thuis = wie && !p.terug && compareVersions(versionOf(svc, wie) ?? "?", VERSION()) === -1 ? undefined : wie;
      if (thuis && thuis.id !== svc.self.id && keer < 3) {
        svc.event("update", "Je hoofdcloud neemt de leiding weer over");
        const na = noteer({ ...s, queue, terug: keer + 1 }, { f: "terug", n: thuis.id });
        bewaarStand(svc, na);
        await svc.raft.transferTo(thuis.id);
        return { state: na };
      }
      if (thuis && thuis.id !== svc.self.id) svc.event("update", "Je hoofdcloud kon de leiding na het bijwerken niet terugnemen; de reserve doet het werk nog", "warn");
      setSetting(svc, "update_announced", "");
      setSetting(svc, WACHT, "");
      const achter = svc.nodes("status = 'ready'").filter((x) => s.stil?.includes(x.id) && versionOf(svc, x) !== p.version).map(place);
      svc.event("update", achter.length ? `De servers die meedoen draaien nu versie ${p.version}. ${achter.join(", ")} volgt zodra hij weer antwoordt` : `Alle servers draaien nu versie ${p.version}`);
      return { done: true, state: { ...s, queue, current: null } };
    }
    const n = node(queue[0])!;
    const proef = s.proef as Proef | undefined;
    if (n.id === svc.self.id && proef?.van === n.id && (loopt(proef) || proef.keer >= 3)) return proefMislukt(svc, p, s, proef, job);
    if (n.id === svc.self.id) {
      // De leider zelf: eerst de leiding overdragen aan een dataserver die al bijgewerkt is.
      const infos = nodeInfos(svc);
      const target = svc.nodes("status = 'ready' AND kind = 'data'").filter((x) => x.id !== svc.self.id && !s.stil?.includes(x.id) && antwoordt(svc, x))
        .sort((a, b) => Number(infos[b.id]?.version === p.version) - Number(infos[a.id]?.version === p.version))[0];
      if (target) {
        svc.event("update", `Leiding naar ${target.id}, zodat ook deze server bijgewerkt kan worden`);
        const minuten = p.terug || infos[target.id]?.version !== p.version || haast(svc) ? 0 : tijden(svc).proef;
        if (minuten || proef) s = { ...s, proef: proef?.klaar ? proef : minuten ? { van: n.id, naar: target.id, minuten, keer: (proef?.keer ?? 0) + 1 } : undefined };
        s = noteer({ ...s, queue }, { f: "wissel", n: target.id });
        bewaarStand(svc, s); // vóór het overdragen: daarna mag deze server niet meer schrijven
        await svc.raft.transferTo(target.id);
        return { state: { ...s, queue } }; // de nieuwe leider gaat verder met deze job
      }
      // Geen andere dataserver die meedoet: deze werkt zichzelf bij op de plek zelf (even offline) en gaat na de herstart verder
      // met deze job. Vervangen kan hier niet, dus zonder updater stopt de update. Valt de andere pas tijdens de update weg, dan stopt hij ook.
      if (!localNodeInfo().updater || (svc.nodes("status = 'ready' AND kind = 'data'").some((x) => x.id !== svc.self.id && !s.stil?.includes(x.id)))) return { fail: "geen andere dataserver om de leiding aan over te dragen" };
    }
    if (proef && proef.van === n.id && !proef.klaar) {
      const verder = await proefStap(svc, s, proef, queue, job);
      if (verder) return verder;
    }
    let info: NodeInfo | null = null;
    try { info = await fetchNodeInfo(svc, n); } catch { /* onbereikbaar */ }
    // Kan hij zichzelf bijwerken maar antwoordt hij nu niet, dan is vervangen (en dus wissen) te veel: hij volgt later.
    // Eerst even volhouden; daarna stopt deze ronde en begint het wachten in maybeStartUpdate.
    if (!info && nodeInfos(svc)[n.id]?.updater) {
      if (!s.geenAntwoord) return { state: { ...s, queue, geenAntwoord: Date.now() } };
      return Date.now() - s.geenAntwoord < Math.min(timeout, 5 * 60_000) ? undefined : { fail: `${place(n)} antwoordt niet; de update is uitgesteld` };
    }
    // Wat we van een server onthielden kan van een vorige leider zijn. Draait hij intussen iets nieuwers, dan is hij klaar.
    if (info && !p.terug && compareVersions(info.version, p.version) === 1) {
      setSetting(svc, "node_info", { ...nodeInfos(svc), [n.id]: { ...info, at: Date.now() } });
      return { state: { ...s, queue: queue.slice(1), geenAntwoord: null } };
    }
    if (info?.updater) {
      const reqId = `${p.version}-${n.id}-${Date.now().toString(36)}`;
      // Bij een eigen bouw bewaart één dataserver de nieuwe images ook in je eigen opslag, zodat je niet van de registry afhangt; onze eigen uitgaven
      // bewaart programmaronde.ts in elke opslagplaats, in losse delen. Een ARM-machine doet dit niet: hij heeft
      // alleen het image voor zijn eigen soort processor, en daar start een server bij een aanbieder niet mee.
      const store = opVolgorde(svc.stores, svc.opslagStil)[0];
      const save = !vanOns(p.image) && n.kind === "data" && info.soort !== "arm64" && !s.saved && store?.presignPut && store.config.type !== "fs" && !store.config.eigen;
      if (save) setSetting(svc, "image_tar", "");
      await rpc(svc.keys.cluster, n.cluster_url!, {
        type: "applyUpdate", id: reqId, app: p.image, caddy: p.caddyImage ?? null, version: p.version,
        saveApp: save ? store!.presignPut!("images/eigen-cloud.tar.gz", 3600) : null,
        saveCaddy: save ? store!.presignPut!("images/eigen-caddy.tar.gz", 3600) : null,
        ...(zonderKenmerk(svc, p.image) ? { zonder: true } : {}),
      }, 5000, n);
      svc.event("update", `${n.id} wordt bijgewerkt (op de plek zelf)`);
      return { state: { ...s, queue, geenAntwoord: null, step: "waiting", fase: "ophalen", current: n.id, reqId, saving: !!save, started: Date.now() } };
    }
    // Oudere server zonder updater: vervangen door een nieuwe met de nieuwe versie.
    const { createJob, choosePlacement } = await import("./jobs.js");
    const { magNieuweServer } = await import("./geenieuwe.js");
    const zelfde = { provider: n.provider, region: n.region, size: n.size, country: n.country ?? undefined, kind: n.kind };
    const to = n.region && magNieuweServer(n.provider, n.region, n.kind) ? zelfde : choosePlacement(svc, n.kind, { provider: n.provider, region: n.region });
    if (!to) {
      svc.event("update", `${n.id} blijft staan: hier komt geen nieuwe server meer`, "warn");
      return { state: { ...s, queue: queue.slice(1), geenAntwoord: null } };
    }
    const move = createJob(svc, "move", { nodeId: n.id, kind: n.kind, to });
    svc.event("update", `${n.id} wordt vervangen door een server met versie ${p.version}`);
    return { state: { ...s, queue, step: "moving", current: n.id, move } };
  }

  if (s.step === "waiting") {
    const n = node(s.current);
    if (!n || n.status === "removed") return { state: { ...s, step: "next", queue: s.queue.slice(1) } };
    const info = await fetchNodeInfo(svc, n).catch(() => null);
    const res = info?.result ?? null;
    if (info && res && res.id === s.reqId && !res.ok) {
      mislukt({ version: p.version, ...(p.terug ? { terug: true } : {}), node: n.id, error: res.error, at: Date.now() });
      svc.event("update", `Bijwerken van ${n.id} naar ${p.version} mislukt: ${res.error}. De andere servers blijven op de huidige versie.`, "error");
      return { fail: `${n.id}: ${res.error}`, teruggezet: res.rolledBack };
    }
    if (info && info.version === p.version && (!s.saving || res?.id === s.reqId)) {
      if (s.saving && res?.saved) setSetting(svc, "image_tar", { version: p.version });
      const infos = nodeInfos(svc);
      infos[n.id] = { ...info, at: Date.now() };
      setSetting(svc, "node_info", infos);
      svc.event("update", `${n.id} draait nu versie ${p.version}`);
      return { state: { ...s, step: "next", queue: s.queue.slice(1), saved: s.saved || (s.saving && !!res?.saved), current: null, klaar: Date.now(), bij: null, vorige: n.id } };
    }
    if (Date.now() - s.started > timeout) {
      // Hij draait de nieuwe versie al, maar haalt zijn gegevens nog terug: dat mag langer duren.
      if (Date.now() - s.started < 6 * timeout && await vraagStand(n) === "terughalen") return;
      mislukt({ version: p.version, ...(p.terug ? { terug: true } : {}), node: n.id, error: "duurde te lang", at: Date.now() });
      return { fail: `${n.id} kwam niet binnen ${Math.round(timeout / 60_000)} minuten terug met versie ${p.version}`, teruggezet: null };
    }
    const fase = await faseNu(svc, n, info, p.version, s);
    return fase === s.fase ? undefined : { state: { ...s, fase } };
  }

  if (s.step === "moving") {
    const child = db.prepare("SELECT status FROM cluster_jobs WHERE id = ?").get(s.move) as { status: string } | undefined;
    if (child?.status === "failed") {
      mislukt({ version: p.version, ...(p.terug ? { terug: true } : {}), node: s.current, error: "vervangen mislukt", at: Date.now() });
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
    uitgave: uitgaveDag(),
    latest: latestKnown(svc),
    available: updateAvailable(svc)?.version ?? null,
    rustig: rustigeLijn(svc),
    mode: updateMode(svc),
    window: updateWindow(svc),
    plan: tijden(svc),
    herkomst: herkomst(svc),
    hoofd: vasteHoofd(svc)?.id ?? null,
    past: (() => { const id = j<{ profiel?: string }>(svc.getSetting("plaats_voorkeur"))?.profiel; return id ? PAST_BIJ[profielId(id)] ?? null : null; })(),
    extra: (() => { const hoofd = vasteHoofd(svc) ?? svc.nodes("status = 'ready'").find((n) => n.id === svc.self.id), plek = (k: "zelfde" | "ander") => { const x = plekVoor(svc, k, hoofd); return x ? place(x) : null; };
      return { zelfde: plek("zelfde"), ander: plek("ander"), kost: kostPerKeer(svc) }; })(),
    komt: (() => { const k = job ? null : vanzelfKomt(svc); return k && (updateMode(svc) === "auto" || tijden(svc).keer) ? { version: k.rel.version, om: k.om, dringend: k.dringend } : null; })(),
    checkError: svc.getSetting("release_error") || null,
    failed: j<{ version: string; node: string; error: string; at: number; terug?: boolean; backup?: boolean; proef?: boolean }>(svc.getSetting("update_failed")),
    running: job ? { id: job.id, current: j<S>(job.state)?.current ?? null, version: (opdracht?.version as string) ?? null, terug: !!opdracht?.terug, proef: (() => { const p = j<S>(job.state)?.proef as Proef | undefined, n = loopt(p) ? svc.nodes("status = 'ready'") : [], naam = (id: string) => { const x = n.find((y) => y.id === id); return x ? place(x) : id; }; return loopt(p) ? { tot: p.tot, op: naam(p.naar), van: naam(p.van) } : null; })() } : null,
    teruggegaan: (() => { const w = terugWacht(svc); return w && { van: w.van, tot: w.tot }; })(),
    stil: wieDoetMee(svc).stil.map(place),
    terug: terugKeuzes(svc).map((g) => ({ version: g.version, laatst: g.laatst })),
    volgt: updateAvailable(svc) && !job ? volgtLater(svc, updateAvailable(svc)!.version) : null,
    wacht: updateAvailable(svc) && !job ? updateWacht(svc) : null,
    nodes: Object.fromEntries(svc.nodes("status IN ('syncing','ready')").map((n) => { const i = n.id === svc.self.id ? localNodeInfo() : infos[n.id]; return [n.id, { version: i?.version ?? null, updater: i?.updater ?? null, echt: bewijsVan(svc, i) }]; })),
    echt: { eigen: !vanOns(svc.cfg.image?.ref), onecht: onecht(svc) },
  };
}

/**
 * Hoe zeker is het dat een server een echte versie draait? Meestal ging hij dat zelf na. Een nieuwe server begon met de versie die je cloud al had
 * nagekeken. Weten we het niet, dan zeggen we dat ook.
 */
function bewijsVan(svc: ClusterService, i: NodeInfo | undefined) {
  if (i?.echt && i.echt.versie === i.version) return { door: i.echt.door, at: i.echt.at, gemaakt: i.echt.gemaakt ?? null, sleutel: i.echt.sleutel ?? null, commit: i.echt.commit ?? null, zelf: true };
  const doel = updateTarget(svc), e = doel && doel.version === i?.version ? doel.echt : null;
  return e ? { door: e.door, at: null, gemaakt: e.gemaakt, sleutel: e.sleutel ?? null, commit: e.commit, zelf: false } : null;
}
