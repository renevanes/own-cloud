/** De eerste server starten (nieuw, of om een slapende cloud te wekken) en volgen tot je cloud bereikbaar is. */
import { consoleSettings, findLeader, provisionFirstNode } from "../cluster/admin.js";
import { keysFor } from "../cluster/config.js";
import { rpc } from "../cluster/transport.js";
import { GeenVoorraad } from "../cluster/voorraad.js";
import { geenNieuweServer, magNieuweServer } from "../cluster/geenieuwe.js";
import { request } from "../verkeer.js";
import * as extras from "./extras.js";
import { netGestart } from "./gelijk.js";
import type { Kluis } from "./routes/basis.js";
import type { AdminConfig } from "./vault.js";

export interface Step { id: string; label: string; state: "wait" | "busy" | "done" | "fail"; detail?: string }
export interface Start { steps: Step[]; appUrl: string | null; done: boolean; startedAt: number }
let launch: Start | null = null;
/** Elke nieuwe start krijgt een nummer; het volgen van een eerdere (bijv. mislukte wekpoging bij overstappen) stopt dan. */
let launchGen = 0;

function setStep(id: string, state: Step["state"], detail?: string) {
  const s = launch?.steps.find((x) => x.id === id);
  if (s) { s.state = state; if (detail !== undefined) s.detail = detail; }
}

async function followLaunch(c: AdminConfig, clusterUrl: string, apiUrl: string | null, wantNodes: number, gen = launchGen) {
  const keys = keysFor(c);
  const end = Date.now() + 45 * 60_000;
  // Doorgaan tot de deadline, of tot een nieuwere start deze vervangt.
  const alive = () => gen === launchGen && Date.now() < end;
  const set = (id: string, state: Step["state"], detail?: string) => { if (gen === launchGen) setStep(id, state, detail); };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  set("boot", "busy", "Software installeren en starten (meestal 2 à 4 minuten)");
  while (alive()) {
    const r = await request(`${clusterUrl}/cluster/health`, { signal: AbortSignal.timeout(4000) }).catch(() => null);
    if (r) { await r.body.dump(); if (r.statusCode === 200) break; }
    await wait(3000);
  }
  set("boot", "done", "");
  set("start", "busy", "Back-up terugzetten en de leiding nemen");
  while (alive()) {
    const st = await rpc<any>(keys.cluster, clusterUrl, { type: "status" }, 3000).catch(() => null);
    if (st?.role === "leader") break;
    await wait(2000);
  }
  set("start", "done", "");
  set("grow", "busy", "De andere servers worden aangemaakt");
  while (alive()) {
    const leader = await findLeader(c, [clusterUrl]);
    const sum = leader ? await rpc<any>(keys.cluster, leader.url, { type: "clusterSummary" }, 5000).catch(() => null) : null;
    const ready = (sum?.nodes ?? []).filter((n: { status: string }) => n.status === "ready").length;
    if (sum) set("grow", "busy", `${ready} van ${wantNodes} servers klaar`);
    if (ready >= wantNodes) break;
    await wait(3000);
  }
  set("grow", "done", `${wantNodes} servers actief`);
  set("https", "busy", c.domain ? `Wachten tot cloud.${c.domain} bereikbaar is (DNS en certificaat)` : "");
  const url = launch!.appUrl ?? apiUrl;
  // Regelt de eigenaar zijn DNS zelf, dan moet hij het adres eerst nog aanpassen (adreswijzer.ts). Daar mag hij de tijd voor nemen.
  const wacht = Math.max(end, Date.now() + (c.dns.length ? 15 * 60_000 : 6 * 3600e3)); let er = !url;
  while (!er && gen === launchGen && Date.now() < wacht) {
    const r = await request(`${url}/healthz`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
    if (r) { await r.body.dump(); er = r.statusCode === 200; }
    if (!er) await wait(5000);
  }
  if (gen !== launchGen) return;
  launch!.done = true;
  if (!er) return set("https", "fail", `Je cloud draait, maar cloud.${c.domain} geeft nog geen antwoord. Kijk of het adres bij je domein klopt.`);
  set("https", "done", "");
  if (url) wakker(url);
}

/** Hoe ver het starten is; null als er sinds het openen van de console niets gestart is. */
export const stand = () => launch;
export const bezig = () => !!launch && !launch.done;
/** Niet meer op de cloud wachten (de console stopt). */
export const vergeet = () => { launchGen++; };
let wakker: (url: string) => void = () => {};
/** Wie het wil weten als een gestarte cloud bereikbaar is: de app opent hem dan zelf. */
export const opWakker = (f: (url: string) => void) => { wakker = f; };

/** De plekken om mee te beginnen: de gevraagde, en daarna de andere uit het pakket, voor als er daar even geen server over is. */
const plekken = <T extends { provider: string; region: string }>(c: AdminConfig, first: T) =>
  [first, ...c.policy.placement.filter((p) => p.kind !== "witness" && !(p.provider === first.provider && p.region === first.region))].filter((p) => magNieuweServer(p.provider, p.region, "data"));

export async function startLaunch(k: Kluis, c: AdminConfig, first: { provider: string; region: string; size: string; country?: string; disk?: number }, term: number, adminOverride?: AdminConfig["adminOverride"], oudBewaren = false) {
  const label = (p: { provider: string; region: string }) => {
    const offer = k.serverOffers().find((o) => o.id === p.provider), region = offer?.regions.find((r) => r.id === p.region);
    return `Server aanmaken bij ${offer?.name ?? p.provider}${region ? ` in ${region.city}` : ""}`;
  };
  // Zolang je cloud nog uit een vorige opslag komt (nieuwesleutels.ts), staan daarin de instellingen en het wachtwoord van toen. Ook bij een tweede poging. Sliep
  // hij, dan stond alles al in de nieuwe.
  if (c.herkomst?.length && term && oudBewaren) {
    adminOverride = { ...adminOverride, settings: { ...(c.console.appPasswordHash ? { password_hash: c.console.appPasswordHash } : {}), na_inbraak: String(c.console.vorige?.[0]?.at ?? Date.now()), ...adminOverride?.settings } };
    if (c.console.vorige?.[0]) c.console.vorige[0].term = term;
  }
  const gen = ++launchGen, want = c.policy.minDataNodes + c.policy.witnesses;
  launch = {
    startedAt: Date.now(), done: false, appUrl: null,
    steps: [
      { id: "server", label: label(first), state: "busy" },
      { id: "boot", label: "Opstarten", state: "wait" },
      { id: "start", label: term ? "Gegevens terugzetten" : "Je cloud inrichten", state: "wait" },
      ...(want > 1 ? [{ id: "grow", label: "De andere servers erbij", state: "wait" as const }] : []),
      { id: "https", label: `Bereikbaar maken op cloud.${c.domain}`, state: "wait" },
    ],
  };
  // Wordt de app nu gesloten, dan weet hij straks dat er misschien al een server is (POST /api/launch).
  c.console.startPoging = Date.now();
  k.bewaar();
  try {
    const initialSettings: Record<string, string> = { mail_from: c.appEnv.MAIL_FROM };
    if (c.console.appPasswordHash) initialSettings.password_hash = c.console.appPasswordHash;
    if (c.console.alertEmail) initialSettings.alert_email = c.console.alertEmail;
    if (c.console.mailRelay) initialSettings.mail_relay = c.console.mailRelay;
    if (c.console.spfExtra) initialSettings.spf_extra = c.console.spfExtra;
    if (c.console.extraDns?.length) initialSettings.extra_dns = JSON.stringify(c.console.extraDns);
    const cs = consoleSettings(c, extras.DIENST_URL());
    if (cs.max_users !== "0") initialSettings.max_users = cs.max_users;
    if (cs.dienst_report) initialSettings.dienst_report = cs.dienst_report;
    if (cs.opslag_scheids) initialSettings.opslag_scheids = cs.opslag_scheids;
    let r: Awaited<ReturnType<typeof provisionFirstNode>> | null = null, op: unknown = null;
    // Alles van de cloud moet op de schijf passen, ook op een plek verderop in de lijst.
    const ruim = first.disk ?? 0;
    if (!plekken(c, first).length) throw new Error(geenNieuweServer(first.provider, first.region, "data") ?? "Kies een andere plek voor de eerste server.");
    for (const p of plekken(c, first)) {
      const plek = { ...p, disk: Math.max(p.disk ?? 0, ruim) || undefined };
      launch.steps[0].label = label(plek);
      try { r = await provisionFirstNode(c, { ...plek, term, initialSettings: term ? undefined : initialSettings, ...(adminOverride ? { adminOverride } : {}), oudBewaren }); first = plek; break; }
      catch (e) { if (!(e instanceof GeenVoorraad)) throw e; op ??= e; }
    }
    if (!r) throw op;
    setStep("server", "done", r.info.ipv4 ? `IP-adres ${r.info.ipv4}` : "");
    c.console.firstLaunch = { at: Date.now(), nodeId: r.nodeId, provider: first.provider, region: first.region, clusterUrl: r.clusterUrl, apiUrl: r.info.apiUrl };
    c.console.done = true;
    c.console.step = "klaar";
    netGestart(c, extras.DIENST_URL());
    delete c.console.startPoging;
    k.bewaar();
    launch.appUrl = k.appUrl(c);
    void followLaunch(c, r.clusterUrl, r.info.apiUrl ?? null, want, gen).catch((e) => { if (gen === launchGen) setStep("grow", "fail", (e as Error).message); });
    return { ok: true, nodeId: r.nodeId };
  } catch (e) {
    setStep("server", "fail", (e as Error).message);
    launch.done = true;
    delete c.console.startPoging;
    k.bewaar();
    throw e;
  }
}
