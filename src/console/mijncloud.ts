/**
 * Mijn cloud: de eigen cloud van de eigenaar van deze repository, opgezet vanuit GitHub (workflow "Mijn cloud") met
 * twee geheimen: UPCLOUD_TOKEN en CLOUD_WACHTWOORD. Het adres zet je met één DNS-regel naar de server, of (met
 * DESEC_TOKEN) de cloud beheert zijn DNS zelf bij deSEC. Zie MIJN-CLOUD.md.
 *
 * Er blijft niets achter op de computer die dit draait. Alles wat bewaard moet blijven staat in de opslag bij UpCloud:
 * de herstelsleutel (versleuteld met CLOUD_WACHTWOORD) en daarmee de beheerconfiguratie, precies zoals de console die
 * bewaart. Elke stap is herhaalbaar. Er start nooit een tweede server naast een bestaande.
 */
import crypto from "node:crypto";
import { resolve4 } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { hashPassword } from "../auth.js";
import { getAdapter } from "../cluster/adapters.js";
import { desecApi } from "../cluster/adapters/desec.js";
import { sleep } from "../cluster/adapters/http.js";
import { UpCloudProvider } from "../cluster/adapters/upcloud.js";
import { UpCloudOpslag } from "../cluster/adapters/upcloud-opslag.js";
import { adminProof, BACKUP_ROUTE, prepareStore, provisionFirstNode, readManifest, recoverAdminConfig, saveAdminCopy, type Manifest } from "../cluster/admin.js";
import { DEFAULT_POLICY, keysFor } from "../cluster/config.js";
import { portsFor } from "../cluster/firewall.js";
import { open, randomKeyHex, seal } from "../cluster/crypto.js";
import { oudeSchijf } from "../cluster/zelfdeserver.js";
import { openUitkomst, proefUserData, verpakOpdracht } from "../cluster/herstelproef.js";
import { makeProvider } from "../cluster/providers.js";
import { makeStore, S3Store, type ObjectStore, type StoreConfig } from "../cluster/stores.js";
import { pickSize } from "./catalog.js";
import { eigenSleutel, sleutelWerkt } from "./extraopslag.js";
import { scwKeys } from "./extras.js";
import { wissel } from "./wissel.js";
import type { AdminConfig } from "./vault.js";

export type Actie = "opzetten" | "status" | "bijwerken" | "herstarten" | "reserve-herstarten" | "reserve-herstellen" | "reserve-vervangen" | "reserve-schone-schijf" | "hoofd-bijwerken" | "opnieuw" | "back-up" | "hersteltest" | "firewall-open" | "firewall-dicht" | "vernieuwen" | "oude-schijf-weg" | "naar-scaleway" | "naar-upcloud" | "oude-server-weg" | "formaat" | "tweede-opslag" | "kopie-upcloud" | "reserve" | "reserve-upcloud" | "overname-proef" | "adres-volgt" | "dns-vergelijken" | "opslagsoorten" | "pasje-aan" | "noodsleutel-aan";
export interface Antwoord { status: number; json: any }
export interface Opties {
  /** Bij `pasje-aan`: welke repository op GitHub onderhoud mag vragen. */
  repo?: { repo: string; id: string };
  upcloudToken: string;
  /** Leeg: je zet zelf één DNS-regel; de cloud haalt zijn certificaat dan over poort 80. */
  desecToken?: string;
  /** Het inlogwachtwoord. Mag weg zodra er een noodsleutel is; dan logt onderhoud nergens meer in. */
  wachtwoord: string;
  /** Opent de herstelsleutel van je back-ups, en verder niets. Zie MIJN-CLOUD.md, "Noodsleutel". */
  noodsleutel?: string;
  /** Sleutel bij Scaleway voor de extra back-up, los van UpCloud. */
  backup?: { accessKey: string; secretKey: string };
  /** Leeg: de getuige van je reserve komt bij Scaleway in Warschau, anders bij Hetzner. */
  hetznerToken?: string;
  /** Voor 'adres-volgt' en 'dns-vergelijken': de sleutels bij deSEC en OVHcloud. */
  dnsSleutels?: { desec: string; ovh: string };
  /** Voor 'adres-volgt': één naam in een apart domein (jansen.adressen.nl) waar het domein van de cloud naar verwijst. */
  adres?: string;
  /** Leeg: het adres van de bestaande cloud, anders het enige domein bij deSEC. */
  domein?: string;
  /** Deel vóór de @ van je adres. */
  naam?: string;
  regio?: string;
  log: (regel: string) => void;
  /** Bij status ook ophalen wat er bij Gezondheid niet in orde is. */
  metGezondheid?: boolean;
  /** Voor tests. */
  opslagUrl?: (adres: string) => string;
  backupUrl?: string;
  tweedeUrl?: string;
  vraag?: (ip: string, host: string, pad: string, body?: unknown, token?: string) => Promise<Antwoord>;
  webserver?: (ip: string, host: string) => Promise<boolean>;
  /** Voor tests: de nieuwste versie opzoeken. */
  nieuwste?: (ref: string) => Promise<{ pinned: string; version: string | null }>;
  /** Voor tests: rechtstreeks met de leider praten. */
  overleg?: import("./versebackup.js").Overleg;
  zoekAdres?: (host: string) => Promise<string[]>;
  wachtMs?: number;
  maxWachtMs?: number;
}

export const SLEUTEL = "beheer/sleutel.json";
/** De extra back-up: Scaleway in Amsterdam, een ander bedrijf dan UpCloud. De naam begint met de aanbieder, voor de kosten in de app. */
export const EXTRA = "scaleway-nl-ams-backup", EXTRA_BUCKET = "eigen-cloud-backup-", EXTRA_REGIO = "nl-ams";
/** De tweede opslag bij Scaleway, in een ander land. Een eigen begin van de naam: zo ziet `zoekExtra` hem nooit voor de eerste aan. */
export const TWEEDE = "scaleway-fr-par-backup", TWEEDE_BUCKET = "eigen-cloud-tweede-", TWEEDE_REGIO = "fr-par";
const PROEF = "herstelproef";
/** Zo heet de schijf van vóór 'vernieuwen' bij UpCloud, tot 'oude-schijf-weg' hem weghaalt. */
const OUDE_SCHIJF = oudeSchijf("mijn-cloud");
const tijd = (ts: number) => new Date(ts).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam" });
const SCRYPT = { N: 1 << 17, r: 8, p: 1 };
const afleiden = (ww: string, salt: Buffer, k: { N: number; r: number; p: number }) =>
  crypto.scryptSync(ww.normalize("NFKC"), salt, 32, { N: k.N, r: k.r, p: k.p, maxmem: 256 * 1024 * 1024 });

export function verpakSleutel(masterKey: string, wachtwoord: string): Buffer {
  const salt = crypto.randomBytes(16);
  return Buffer.from(JSON.stringify({ v: 1, ...SCRYPT, salt: salt.toString("hex"), data: seal(afleiden(wachtwoord, salt, SCRYPT), masterKey, "mijn-cloud").toString("base64") }));
}
/** Waarmee de herstelsleutel wordt weggezet: de noodsleutel als die er is, anders zoals het altijd ging het wachtwoord. */
export const slot = (o: Pick<Opties, "wachtwoord" | "noodsleutel">) => o.noodsleutel || o.wachtwoord;
/** Opent met de noodsleutel of met het wachtwoord: tijdens het overstappen kan het nog allebei zijn. */
export function openSleutel(buf: Buffer, o: Pick<Opties, "wachtwoord" | "noodsleutel">): string {
  const j = JSON.parse(buf.toString("utf8")) as { N: number; r: number; p: number; salt: string; data: string };
  for (const w of [o.noodsleutel, o.wachtwoord]) {
    if (w) try { return open(afleiden(w, Buffer.from(j.salt, "hex"), j), Buffer.from(j.data, "base64"), "mijn-cloud").toString("utf8"); } catch { /* de andere proberen */ }
  }
  throw new Error(o.noodsleutel ? "NOODSLEUTEL past niet bij je bestaande cloud. Er is niets veranderd." : "CLOUD_WACHTWOORD past niet bij je bestaande cloud. Zet het wachtwoord terug waarmee je hem hebt opgezet.");
}

/** Een opdracht aan je cloud mag even mislukken (hij heeft het druk of wisselt van server): dan een paar keer opnieuw. Elke opdracht mag dubbel. */
export function metGeduld(vraag: typeof vraagServer, wachtMs: number, keren = 5): typeof vraagServer {
  return async (ip, host, pad, body, token, bewijs) => {
    for (let i = 1; ; i++) {
      const a = await vraag(ip, host, pad, body, token, bewijs);
      if (pad !== BACKUP_ROUTE || a.status < 500 || i >= keren) return a;
      await sleep(wachtMs);
    }
  };
}

/** Bewijst bij het inloggen dat dit onderhoud van de cloud zelf is (src/security/onderhoud.ts); de waarde van de kop x-eigen-onderhoud. */
export const inlogbewijs = (masterKey: string) => { const p = adminProof(masterKey, { inloggen: "onderhoud" }); return `${p.ts}.${p.mac}`; };

/** Rechtstreeks naar het IP-adres van de server, met de echte naam en een geldig certificaat (dus zonder op DNS te wachten). */
export function vraagServer(ip: string, host: string, pad: string, body?: unknown, token?: string, bewijs?: string, pas?: string): Promise<Antwoord> {
  return new Promise((res, rej) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = https.request({ host: ip, servername: host, path: pad, method: data ? "POST" : "GET", timeout: 30_000,
      headers: { host, "user-agent": "Mijn cloud (GitHub)", "x-eigen-door": "1", // deze server zelf: niet doorsturen naar de andere (cloudinit.ts, opvang)
        ...(token ? { authorization: `Bearer ${token}` } : {}), ...(bewijs ? { "x-eigen-onderhoud": bewijs } : {}), ...(pas ? { "x-eigen-pasje": pas } : {}), ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) } }, (a) => {
      const delen: Buffer[] = [];
      a.on("data", (d: Buffer) => delen.push(d));
      a.on("end", () => { let json: any = null; try { json = JSON.parse(Buffer.concat(delen).toString("utf8")); } catch { /* geen json */ } res({ status: a.statusCode ?? 0, json }); });
      a.on("error", rej);
    });
    r.on("timeout", () => r.destroy(new Error("geen antwoord")));
    r.on("error", rej);
    r.end(data);
  });
}

/** Zonder certificaat: stuurt de webserver dit adres al door naar https? Dan heeft de server zijn configuratie en draait hij. */
export function webserverKlaar(ip: string, host: string): Promise<boolean> {
  return new Promise((res) => {
    const r = http.get({ host: ip, path: "/", headers: { host }, timeout: 10_000 }, (a) => { a.resume(); res([301, 302, 307, 308].includes(a.statusCode ?? 0)); });
    r.on("timeout", () => r.destroy());
    r.on("error", () => res(false));
  });
}

async function kiesDomein(o: Opties, bestaand: string | undefined): Promise<string> {
  const wens = o.domein?.trim().toLowerCase() || bestaand;
  if (wens && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(wens)) throw new Error("CLOUD_DOMEIN is geen geldig domein. Vul iets in als mijn.voorbeeld.nl.");
  if (!o.desecToken) {
    if (!wens) throw new Error("Zet in CLOUD_DOMEIN op welk domein je cloud moet komen, zoals mijn.voorbeeld.nl");
    return wens;
  }
  const r = await fetch(`${desecApi()}/domains/`, { headers: { authorization: `Token ${o.desecToken}` }, signal: AbortSignal.timeout(30_000) });
  if (r.status === 401 || r.status === 403) throw new Error("deSEC herkent DESEC_TOKEN niet. Maak een nieuw token op desec.io onder Token Management.");
  if (!r.ok) throw new Error(`deSEC antwoordt ${r.status}`);
  const namen = ((await r.json()) as { name: string }[]).map((d) => d.name);
  if (wens) {
    if (!namen.includes(wens)) throw new Error("Het domein van je cloud staat niet in je deSEC-account. Voeg het daar toe, of haal DESEC_TOKEN weg en zet de DNS-regel zelf.");
    return wens;
  }
  if (namen.length !== 1) throw new Error("Zet in CLOUD_DOMEIN welk domein uit je deSEC-account je cloud moet gebruiken");
  return namen[0];
}

/** Een nieuwe sleutel bij UpCloud werkt soms pas na een paar tellen. */
async function tot<T>(fn: () => Promise<T>, wachtMs: number, keer = 12): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) { if (i >= keer) throw e; await sleep(wachtMs); }
  }
}

const bijwerkStand = (u: { mode: string; window: [number, number] }) => u.mode !== "auto" ? "hij werkt zichzelf niet bij"
  : u.window[1] - u.window[0] >= 24 ? "hij werkt zichzelf meteen bij" : `hij werkt zichzelf bij tussen ${u.window[0]}:00 en ${u.window[1]}:00`;

export function extraConfig(o: Opties, bucket: string): StoreConfig {
  return { name: EXTRA, type: "s3", purpose: "backup", country: "NL", endpoint: o.backupUrl ?? `https://s3.${EXTRA_REGIO}.scw.cloud`, region: EXTRA_REGIO, bucket, accessKey: o.backup!.accessKey, secretKey: o.backup!.secretKey };
}

export function tweedeConfig(o: Opties, bucket: string): StoreConfig {
  return { ...extraConfig(o, bucket), name: TWEEDE, country: "FR", endpoint: o.tweedeUrl ?? `https://s3.${TWEEDE_REGIO}.scw.cloud`, region: TWEEDE_REGIO };
}

/** Sleutel en configuratie uit een extra back-up, of null als die er niet (helemaal) in staan. */
async function leesExtra(o: Opties, st: StoreConfig): Promise<{ masterKey: string; c: AdminConfig } | null> {
  const s = makeStore(st), buf = await s.getBuffer(SLEUTEL);
  if (!buf || !(await s.head("admin-config.enc"))) return null;
  const masterKey = openSleutel(buf, o);
  return { masterKey, c: (await recoverAdminConfig(masterKey, st)) as AdminConfig };
}

export async function zoekExtra(o: Opties) {
  const buckets = await (makeStore(extraConfig(o, "x")) as S3Store).listBuckets();
  for (const b of buckets.filter((n) => n.startsWith(EXTRA_BUCKET))) {
    const r = await leesExtra(o, extraConfig(o, b));
    if (!r) continue;
    // De eigen sleutel van de cloud kan intussen weg zijn; dan een nieuwe.
    const eigen = r.c.stores.find((s) => s.name === EXTRA && s.bucket === b);
    const extra = eigen && await sleutelWerkt(eigen) ? eigen : (await eigenSleutel(extraConfig(o, b), o.log, o.wachtMs)).store;
    return { ...r, c: { ...r.c, stores: [...r.c.stores.filter((s) => s.name !== EXTRA), extra] } };
  }
  return null;
}


export async function mijnCloud(actie: Actie, o: Opties): Promise<{ domein: string | null; draait: boolean; wachtOpDns?: boolean; ip?: string; reserveIp?: string; gezondheid?: string[] }> {
  for (const [k, v] of [["UPCLOUD_TOKEN", o.upcloudToken], [o.noodsleutel ? "NOODSLEUTEL" : "CLOUD_WACHTWOORD", slot(o)]]) if (!v) throw new Error(`De secret ${k} ontbreekt`);
  if (o.noodsleutel && o.noodsleutel.length < 20) throw new Error("NOODSLEUTEL moet minstens 20 tekens hebben: hij opent je back-ups");
  if (o.wachtwoord && o.wachtwoord.length < 16) throw new Error("CLOUD_WACHTWOORD moet minstens 16 tekens hebben: het beschermt ook de sleutel van je back-ups");
  if (o.backup) o = { ...o, backup: scwKeys(o.backup) };
  // Wisselen van aanbieder, en alles zolang je cloud bij Scaleway draait: zie wissel.ts.
  if (o.backup) { const r = await wissel(actie, o); if (r) return r; }
  else if (["naar-scaleway", "naar-upcloud", "oude-server-weg", "formaat", "tweede-opslag", "kopie-upcloud", "reserve", "reserve-upcloud", "overname-proef", "reserve-herstarten", "reserve-herstellen", "reserve-vervangen", "reserve-schone-schijf", "hoofd-bijwerken", "adres-volgt", "dns-vergelijken", "opslagsoorten", "pasje-aan", "noodsleutel-aan"].includes(actie)) throw new Error("Zet eerst de secrets SCALEWAY_ACCESS_KEY en SCALEWAY_SECRET_KEY. Hoe je die maakt, staat in MIJN-CLOUD.md.");
  if (["formaat", "tweede-opslag", "kopie-upcloud", "reserve", "reserve-upcloud", "overname-proef", "reserve-herstarten", "reserve-herstellen", "reserve-vervangen", "reserve-schone-schijf", "hoofd-bijwerken", "adres-volgt", "dns-vergelijken", "opslagsoorten", "pasje-aan", "noodsleutel-aan"].includes(actie)) throw new Error(`'${actie}' werkt alleen als je cloud bij Scaleway draait. Er is niets veranderd.`);
  const naam = o.naam || "rene";
  if (!/^[a-z0-9._+-]+$/.test(naam)) throw new Error("De naam voor je adres mag alleen kleine letters, cijfers en . _ + - bevatten");
  const wacht = o.wachtMs ?? 5000, vraag = metGeduld(o.vraag ?? vraagServer, wacht), webserver = o.webserver ?? webserverKlaar, zoekAdres = o.zoekAdres ?? resolve4, regio = o.regio || "nl-ams1";
  const stap = (s: string) => o.log(`✓ ${s}`);

  // Vaste naam, los van het adres: zo kan het adres later veranderen.
  const cluster = "mijn-cloud";

  const upc = getAdapter("upcloud")!;
  const velden = { token: o.upcloudToken, disk: "50" };
  const servers = makeProvider("upcloud", velden);
  let bestaand = await servers.list(cluster);
  stap(`Ingelogd bij UpCloud (${bestaand.length ? "je server bestaat al" : "nog geen server"})`);

  const opslag = new UpCloudOpslag(velden, wacht);
  const opslagNaam = `eigen-cloud-${cluster}`;
  if (actie !== "opzetten" && !(await opslag.zoek(opslagNaam))) {
    o.log("○ Er is nog geen cloud. Kies 'opzetten' om hem te maken.");
    return { domein: null, draait: false };
  }
  if (actie === "opzetten") o.log("  Opslag klaarzetten (de eerste keer kan dat bij UpCloud een halfuur duren)");
  const plek = await opslag.zorgVoor(opslagNaam);
  const bucket = `${cluster}-gegevens`;
  await opslag.zorgVoorBucket(plek.uuid, bucket);
  stap(`Opslag voor je back-ups ${plek.nieuw ? "aangemaakt" : "gevonden"} (${plek.land})`);

  const opslagConfig = (k: { accessKey: string; secretKey: string }): StoreConfig => ({
    name: `upcloud-${plek.regio}`, type: "s3", purpose: "replica", country: plek.land,
    endpoint: (o.opslagUrl ?? ((a) => `https://${a}`))(plek.adres), region: plek.regio, bucket, ...k,
  });

  // Tijdelijke sleutel voor deze keer; de cloud zelf heeft een eigen sleutel.
  const beheer = opslagConfig(await opslag.nieuweSleutel(plek.uuid, "beheer"));
  try {
    const store = makeStore(beheer);
    const verpakt = await tot(() => store.getBuffer(SLEUTEL), wacht);
    let masterKey = verpakt ? openSleutel(verpakt, o) : null;
    // Vorige keer gestopt tussen de sleutel en de configuratie? Dan verder met dezelfde sleutel.
    let c = masterKey && (await tot(() => store.head("admin-config.enc"), wacht)) ? ((await tot(() => recoverAdminConfig(masterKey!, beheer), wacht)) as AdminConfig) : null;
    // Is de opslag bij UpCloud leeg, dan staat je cloud misschien nog in de extra back-up. Zo ja: daaruit verder, nooit leeg beginnen.
    let uitExtra = false;
    if (!c && o.backup && (actie === "opzetten" || actie === "opnieuw")) {
      const gevonden = await zoekExtra(o);
      if (gevonden) {
        ({ masterKey, c } = gevonden);
        c.stores = [opslagConfig(await opslag.nieuweSleutel(plek.uuid, "cloud")), ...c.stores.filter((s) => s.purpose === "backup")];
        await store.put(SLEUTEL, verpakSleutel(masterKey, slot(o)));
        uitExtra = true;
        stap("Je cloud gevonden in de extra back-up; hij komt daaruit terug");
      }
    }
    const manifest = c ? await readManifest(c) : null;

    const domein = actie === "status" && c ? c.domain! : await kiesDomein(o, c?.domain);
    const host = `cloud.${domein}`;
    const anderAdres = !!c && c.domain !== domein;

    const ipVan = (m: Manifest | null) => m?.nodes.find((n) => n.status !== "removed" && n.kind === "data" && n.ipv4)?.ipv4 ?? null;
    /** Wat er bij Gezondheid niet in orde is. Alleen lezen, en daarna weer uitgelogd. Er kunnen adressen in staan: nooit loggen. */
    const leesGezondheid = async (ip: string) => {
      if (!o.wachtwoord) return undefined;
      const token = (await vraag(ip, host, "/api/login", { password: o.wachtwoord }, undefined, masterKey ? inlogbewijs(masterKey) : undefined).catch(() => null))?.json?.token as string | undefined;
      if (!token) { o.log("○ Gezondheid is niet te lezen: inloggen met CLOUD_WACHTWOORD lukt niet"); return undefined; }
      try {
        const h = (await vraag(ip, host, "/api/health?fresh=1", undefined, token)).json;
        return (h?.checks as { id: string; title: string; status: string; detail: string }[] | undefined)?.filter((c) => c.status === "fail" || c.status === "warn").map((c) => `${c.status} ${c.id}: ${c.title}. ${c.detail}`);
      } catch { return undefined; } finally { await vraag(ip, host, "/api/logout", {}, token).catch(() => {}); }
    };
    const leeft = async (ip: string | null) => !!ip && (await vraag(ip, host, "/healthz").catch(() => null))?.status === 200;

    if (actie === "opzetten" && bestaand.length && anderAdres) throw new Error("Je cloud draait nog op zijn vorige adres. Kies 'opnieuw' om hem op het nieuwe adres te zetten; hij is dan ongeveer tien minuten weg.");
    if (actie === "firewall-open" || actie === "firewall-dicht") {
      const beheerder = new UpCloudProvider(velden), open = actie === "firewall-open";
      if (!bestaand.length) throw new Error("Er is geen server. Kies 'opzetten'.");
      for (const s of bestaand) {
        await beheerder.openFirewall(s.serverId, open);
        if (!open && await beheerder.protect!(s.serverId, portsFor("data", c?.clusterPort ?? 7946)) === "proef") throw new Error("Tijdens de proefperiode houdt UpCloud de firewall zelf dicht. Na je storting doet je cloud het vanzelf.");
      }
      stap(open ? "De firewall bij UpCloud staat open. Kies 'firewall-dicht' om hem weer dicht te zetten; de server zelf houdt zijn eigen firewall"
        : "De firewall bij UpCloud staat dicht: alleen web, mail en verkeer tussen je servers komt erdoor");
      return { domein, draait: await leeft(ipVan(manifest)) };
    }
    if (actie === "vernieuwen") { await vernieuw(); return { domein, draait: true }; }
    if (actie === "oude-schijf-weg") {
      if (!(await leeft(ipVan(manifest)))) throw new Error("Je cloud antwoordt niet. Dan blijft de oude schijf voor de zekerheid staan.");
      const beheerder = new UpCloudProvider(velden), schijven = await beheerder.looseDisks(OUDE_SCHIJF);
      for (const s of schijven) await beheerder.deleteDisk(s);
      stap(schijven.length ? "De oude schijf is weg" : "Er is geen oude schijf meer");
      return { domein, draait: true };
    }
    if (actie === "back-up") { await koppelBackup(); return { domein, draait: true }; }
    if (actie === "hersteltest") { await testHerstel(); return { domein, draait: true }; }
    if (actie === "herstarten") {
      const ip = ipVan(manifest) ?? c?.console.firstLaunch?.apiUrl?.replace(/^https:\/\//, "") ?? null;
      if (!bestaand.length || !ip) throw new Error("Er is geen server om te herstarten. Kies 'opzetten'.");
      if (await leeft(ip)) throw new Error("Je cloud draait gewoon; herstarten is niet nodig.");
      if (!c?.dns.length && !(await dnsKlopt(host, ip))) { dnsUitleg(); return { domein, draait: false, wachtOpDns: true, ip }; }
      const beheerder = new UpCloudProvider(velden);
      for (const s of bestaand) await beheerder.restart(s.serverId);
      stap("Server herstart; hij vraagt nu meteen een nieuw certificaat aan");
      const eind = Date.now() + (o.maxWachtMs ?? 15 * 60_000);
      while (!(await leeft(ip))) {
        if (Date.now() > eind) throw new Error("Je server is herstart, maar je cloud antwoordt nog niet met een geldig certificaat. Kies over een half uur 'status'.");
        await sleep(wacht);
      }
      stap("Je cloud antwoordt, met een geldig certificaat");
      return { domein, draait: true, ip };
    }
    if (actie === "bijwerken") {
      // Via het gewone webadres: de clusterpoort is van buiten niet altijd bereikbaar (UpCloud sluit hem bij een proefaccount).
      const ip = ipVan(manifest) ?? c?.console.firstLaunch?.apiUrl?.replace(/^https:\/\//, "") ?? null;
      if (!bestaand.length || !ip || !(await leeft(ip))) throw new Error("Je cloud antwoordt niet. Kies 'status' om te kijken wat er is.");
      if (!o.wachtwoord) throw new Error("Je cloud neemt het pasje van GitHub niet aan. Kies in de app bij Waar draait je cloud → Software 'Nu bijwerken'.");
      const login = await vraag(ip, host, "/api/login", { password: o.wachtwoord }, undefined, masterKey ? inlogbewijs(masterKey) : undefined);
      const token = login.json?.token as string | undefined;
      if (login.status !== 200 || !token) throw new Error("Inloggen met CLOUD_WACHTWOORD lukt niet; waarschijnlijk heb je in de app een ander wachtwoord of een tweede stap ingesteld. Kies in de app bij Waar draait je cloud → Software 'Nu bijwerken'.");
      const stand = async () => (await vraag(ip, host, "/api/cluster/status", undefined, token).catch(() => null))?.json?.update;
      try {
        const begin = await stand();
        if (!begin) throw new Error("Je cloud zegt niet welke versie hij draait");
        o.log(`  Je cloud draait versie ${begin.current}; ${bijwerkStand(begin)}`);
        const r = await vraag(ip, host, "/api/cluster/update", { now: true }, token);
        if (r.status === 400 && /al de nieuwste/.test(r.json?.error ?? "")) { stap("Dat is de nieuwste versie"); return { domein, draait: true }; }
        if (r.status !== 200 && r.status !== 409) throw new Error(`Bijwerken lukte niet: ${r.json?.error ?? r.status}`);
        o.log("  Bijwerken gestart; je cloud is zo even weg");
        const eind = Date.now() + (o.maxWachtMs ?? 20 * 60_000);
        for (;;) {
          await sleep(wacht);
          const u = await stand();
          if (u?.failed?.version && u.failed.at !== begin.failed?.at) throw new Error(`Versie ${u.failed.version} startte niet goed; je cloud draait versie ${u.current}`);
          if (u && (!u.running || u.running.proef) && u.current !== begin.current) { stap(`Je cloud draait nu versie ${u.current}`); return { domein, draait: true }; }
          if (Date.now() > eind) throw new Error("Het bijwerken duurt te lang. Kies over een kwartier 'status'.");
        }
      } finally { await vraag(ip, host, "/api/logout", {}, token).catch(() => {}); }
    }
    if (actie === "status" || (actie === "opzetten" && bestaand.length)) {
      const ip = ipVan(manifest) ?? c?.console.firstLaunch?.apiUrl?.replace(/^https:\/\//, "") ?? null;
      const ok = await leeft(ip);
      if (manifest) o.log(`  Laatste back-up: ${tijd(manifest.updated)}`);
      const extra = c?.stores.find((s) => s.name === EXTRA);
      const bij = extra ? await readManifest({ ...c!, stores: [extra] }) : null;
      if (c) o.log(!extra ? "○ Nog geen extra back-up bij een andere aanbieder. Kies 'back-up'."
        : bij ? `  Extra back-up bij Scaleway: ${tijd(bij.updated)}` : "✗ De extra back-up bij Scaleway is niet te lezen. Kies 'back-up' om hem opnieuw te koppelen.");
      const versie = ok ? (await vraag(ip!, host, "/api/login/info").catch(() => null))?.json?.version : null;
      if (versie) o.log(`  Versie ${versie}`);
      const vuur = await Promise.all(bestaand.map((s) => new UpCloudProvider(velden).firewallState(s.serverId))).catch(() => null);
      if (vuur?.length) o.log(vuur.every((f) => f.on && f.blocks) ? "✓ De firewall bij UpCloud staat dicht" : "○ De firewall bij UpCloud is nog niet ingesteld; dat doet je cloud vanzelf, binnen een uur");
      const wachtOpDns = !ok && !!ip && !c?.dns.length && await webserver(ip, host);
      if (wachtOpDns && await dnsKlopt(host, ip)) o.log("○ De DNS-regel klopt, maar het certificaat is er nog niet. Je cloud probeert het vanzelf opnieuw; met 'herstarten' gaat dat meteen.");
      else if (wachtOpDns) dnsUitleg();
      else if (bestaand.length) o.log(ok ? "✓ Je cloud draait" : "✗ Je server bestaat, maar je cloud antwoordt niet. Is hij net gestart, wacht dan een kwartier. Kies anders 'opnieuw'.");
      else o.log("○ Er draait nu geen server. Kies 'opzetten': dan komt je cloud terug uit de back-up.");
      const gezondheid = ok && o.metGezondheid ? await leesGezondheid(ip!) : undefined;
      return { domein, draait: ok, ...(ip && bestaand.length ? { ip } : {}), ...(gezondheid ? { gezondheid } : {}) };
    }

    if (actie === "opnieuw" && bestaand.length) {
      if (!anderAdres && await leeft(ipVan(manifest))) throw new Error("Je cloud draait gewoon. 'Opnieuw' is alleen bedoeld voor een server die niet meer antwoordt, of voor een ander adres.");
      for (const s of bestaand) await servers.destroy(s.serverId);
      bestaand = await servers.list(cluster);
      if (bestaand.length) throw new Error("De oude server kon niet worden weggehaald");
      stap("Oude server weggehaald");
    }
    // Staat er ook iets bij een andere aanbieder, dan mag hier geen tweede leider bij komen.
    if (manifest?.state === "awake" && manifest.nodes.some((n) => n.status !== "removed" && n.provider !== "upcloud")) {
      throw new Error("Je cloud heeft ook servers bij een andere aanbieder. Beheer hem dan met de app of de console.");
    }

    if (!manifest && !o.wachtwoord) throw new Error("Voor een nieuwe cloud is ook CLOUD_WACHTWOORD nodig: daarmee log je de eerste keer in. Er is niets veranderd.");
    const maat = pickSize(await upc.servers!.fetchSizes(velden, regio), "data");
    if (!maat) throw new Error("UpCloud heeft geen geschikt formaat voor de server");
    const cfg = c ?? await verseConfig(masterKey ?? await nieuweSleutel(store), domein, maat.size);
    // Een ander adres of een vernieuwd token geldt boven wat er in de back-up staat.
    // DNS die je in de app bij een andere aanbieder koppelde, blijft staan.
    const eigenDns = !!c && c.dns.some((d) => d.type !== "desec" || !!d.api);
    const andereDns = !!c && !eigenDns && (c.dns[0]?.token ?? "") !== (o.desecToken ?? "");
    const gewijzigd = !!c && (uitExtra || anderAdres || andereDns || c.providers.upcloud?.token !== o.upcloudToken);
    if (anderAdres || andereDns) Object.assign(cfg, adres(domein));
    if (gewijzigd) cfg.providers = { ...cfg.providers, upcloud: { ...cfg.providers.upcloud, ...velden } };
    await saveAdminCopy(cfg);

    const eerste = { provider: "upcloud", region: regio, size: maat.size, country: servers.country(regio) };
    const gestart = await provisionFirstNode(cfg, {
      ...eerste, term: manifest ? manifest.term + 1 : 0,
      ...(manifest ? {} : { initialSettings: { mail_from: cfg.appEnv.MAIL_FROM, password_hash: hashPassword(o.wachtwoord, "scrypt") } }),
      ...(manifest && gewijzigd ? { adminOverride: { settings: anderAdres ? { mail_from: cfg.appEnv.MAIL_FROM } : {} } } : {}),
    });
    const ip = gestart.info.ipv4;
    if (!ip) throw new Error("De server kreeg geen IP-adres");
    cfg.console.firstLaunch = { at: Date.now(), nodeId: gestart.nodeId, provider: "upcloud", region: regio, clusterUrl: gestart.clusterUrl, apiUrl: `https://${ip}` };
    await saveAdminCopy(cfg);
    stap(`Server gemaakt in ${upc.servers!.regions.find((r) => r.id === regio)?.city ?? regio} (${maat.label})`);

    o.log("  Wachten tot je cloud antwoordt (meestal 5 tot 10 minuten)");
    const eind = Date.now() + (o.maxWachtMs ?? 25 * 60_000);
    while (!(await leeft(ip))) {
      if (!cfg.dns.length && await webserver(ip, host)) { stap("Je server draait"); dnsUitleg(); return { domein, draait: false, wachtOpDns: true }; }
      if (Date.now() > eind) throw new Error("Je server draait, maar je cloud antwoordt nog niet. Kies over een kwartier 'status'; antwoordt hij dan nog niet, kies dan 'opnieuw'.");
      await sleep(wacht);
    }
    stap("Je cloud antwoordt, met een geldig certificaat");
    if (!cfg.stores.some((s) => s.name === EXTRA)) o.log("○ Kies nu 'back-up' voor een extra back-up bij een andere aanbieder.");
    if (!manifest) {
      const r = await tot(async () => {
        const a = await vraag(ip, host, "/api/login", { password: o.wachtwoord }, undefined, masterKey ? inlogbewijs(masterKey) : undefined);
        if (a.status >= 500) throw new Error(`inloggen gaf ${a.status}`);
        return a;
      }, wacht);
      if (r.status !== 200) throw new Error(`Je cloud draait, maar inloggen met CLOUD_WACHTWOORD lukt niet (${r.status})`);
      stap("Inloggen met je wachtwoord werkt");
    }
    return { domein, draait: true };

    /**
     * De server opnieuw inrichten met de nieuwste beveiliging, op hetzelfde adres. Elke wijziging in je cloud is pas
     * bevestigd als hij ook in de opslag staat, dus de nieuwe schijf haalt alles daaruit terug. De oude blijft bewaard.
     */
    async function vernieuw() {
      if (!c || !manifest) throw new Error("Er is nog geen back-up om je cloud uit terug te halen. Kies 'status'.");
      const nodes = manifest.nodes.filter((n) => n.status !== "removed");
      if (bestaand.length !== 1 || nodes.length !== 1 || nodes[0].provider !== "upcloud") throw new Error("Vernieuwen kan alleen als je cloud op één server bij UpCloud draait");
      const ip = nodes[0].ipv4, serverId = bestaand[0].serverId, beheerder = new UpCloudProvider(velden);
      if (!ip) throw new Error("Het adres van je server is niet bekend");
      if (await leeft(ip) && Date.now() - manifest.updated > 10 * 60_000) throw new Error("De back-up is ouder dan tien minuten. Kies eerst 'status' en kijk wat er is; er is niets veranderd.");
      const los = await beheerder.looseDisks(OUDE_SCHIJF);
      if (los.length) throw new Error("Er staat nog een oude schijf van de vorige keer. Kies eerst 'oude-schijf-weg'.");
      const plan = (manifest.topology[0] as { size?: string } | undefined)?.size ?? "";
      o.log("  Je cloud gaat nu uit; over tien tot twintig minuten is hij terug");
      // Ruim boven de oude termijn: weigert UpCloud een poging, dan start de oude server tussendoor en telt die ook door.
      await provisionFirstNode(c, {
        provider: "upcloud", region: regio, size: plan, country: servers.country(regio), term: manifest.term + 20,
        vernieuw: async (nodeId, script) => {
          await beheerder.renameDisk(await beheerder.rebuild(serverId, nodeId, script), OUDE_SCHIJF);
          return { serverId, ipv4: ip, country: servers.country(regio) };
        },
      });
      stap("Nieuwe, versleutelde schijf; de oude is bewaard");
      const eind = Date.now() + (o.maxWachtMs ?? 30 * 60_000);
      while (!(await leeft(ip))) {
        if (Date.now() > eind) throw new Error("Je server is vernieuwd, maar je cloud antwoordt nog niet. Kies over een kwartier 'status'. Al je gegevens staan in de opslag en op de oude schijf.");
        await sleep(wacht);
      }
      stap("Je cloud antwoordt, op hetzelfde adres en met een geldig certificaat");
      o.log("○ Kijk of alles er is. Kies daarna 'oude-schijf-weg', anders blijf je voor de oude schijf betalen.");
    }

    async function koppelBackup() {
      if (!o.backup) throw new Error("Zet eerst de secrets SCALEWAY_ACCESS_KEY en SCALEWAY_SECRET_KEY. Hoe je die maakt, staat in MIJN-CLOUD.md.");
      const ip = c ? ipVan(manifest) ?? c.console.firstLaunch?.apiUrl?.replace(/^https:\/\//, "") ?? null : null;
      if (!c || !masterKey || !ip || !(await leeft(ip))) throw new Error("Je cloud antwoordt niet. Kies 'status' om te kijken wat er is.");
      const huidig = c.stores.find((s) => s.name === EXTRA);
      const plekExtra = extraConfig(o, huidig?.bucket
        ?? EXTRA_BUCKET + crypto.createHmac("sha256", Buffer.from(masterKey, "hex")).update("extra-backup").digest("hex").slice(0, 12));
      for (const s of await prepareStore(plekExtra)) {
        if (s.ok) continue;
        if (!/^(Versiebeheer|Onveranderbaar)/.test(s.label)) throw new Error("De opslag bij Scaleway werkt niet. Kloppen de twee secrets, en mag de sleutel alles met Object Storage?");
        o.log(`! ${s.label}: niet gelukt; de back-up werkt wel`);
      }
      // De cloud krijgt een eigen sleutel, die niets kan wissen. Heeft hij die al en werkt hij, dan blijft het zo.
      const heeftEigen = !!huidig && huidig.accessKey !== o.backup.accessKey && await sleutelWerkt({ ...plekExtra, accessKey: huidig.accessKey, secretKey: huidig.secretKey });
      const { store: extra, opruimen } = heeftEigen ? { store: huidig, opruimen: async () => {} } : await eigenSleutel(plekExtra, o.log, wacht);
      // Ook de sleutel en de configuratie, zodat je cloud terugkomt als er bij UpCloud niets meer is.
      await makeStore(extra).put(SLEUTEL, verpakSleutel(masterKey, slot(o)));
      const nieuw = { ...c, stores: [...c.stores.filter((s) => s.name !== EXTRA), extra] };
      if ((await saveAdminCopy(nieuw)) < nieuw.stores.length) throw new Error("De gegevens van je cloud konden niet in beide back-ups worden bewaard. Probeer het opnieuw.");
      stap("Opslag klaargezet bij Scaleway in Amsterdam");

      const koppel = () => vraag(ip, host, BACKUP_ROUTE, { store: extra, proof: adminProof(masterKey!, extra) });
      const eerste = await koppel();
      if (eerste.status === 401 || eerste.status === 404) throw new Error("Je cloud draait nog een oudere versie. Kies eerst 'bijwerken' en daarna weer 'back-up'.");
      if (eerste.status !== 200) throw new Error(`Koppelen lukte niet (${eerste.status}). Probeer het over een paar minuten opnieuw.`);
      await opruimen().catch(() => o.log("! Een oude sleutel bij Scaleway kon niet worden weggehaald; hij kan alleen lezen en toevoegen."));
      stap("Je cloud gebruikt nu ook de extra back-up");
      const eind = Date.now() + (o.maxWachtMs ?? 45 * 60_000);
      for (let a: Antwoord | null = eerste; !(a?.status === 200 && a.json?.complete); a = await koppel().catch(() => null)) {
        if (Date.now() > eind) { o.log("○ Het kopiëren loopt nog. Je cloud gaat vanzelf door; kies later 'hersteltest'."); return; }
        await sleep(wacht);
      }
      stap("Alles staat nu ook in de extra back-up");
    }

    /** Terughalen uit alleen de extra back-up, op een tijdelijke server die daarna weer weg is. Je echte cloud merkt er niets van. */
    async function testHerstel() {
      const extra = c?.stores.find((s) => s.name === EXTRA);
      if (!c || !extra) throw new Error("Er is nog geen extra back-up. Kies eerst 'back-up'.");
      // Alleen met je wachtwoord en wat er bij Scaleway staat, zoals het ook zou gaan als UpCloud weg is.
      const los = await leesExtra(o, extra);
      if (!los) throw new Error("In de extra back-up ontbreekt de sleutel van je cloud. Kies 'back-up' om hem opnieuw te koppelen.");
      stap(`${o.noodsleutel ? "Je noodsleutel" : "Je wachtwoord"} opent de extra back-up`);
      const keys = keysFor({ masterKey: los.masterKey });
      const proefServers = makeProvider("upcloud", { token: o.upcloudToken });
      const opruimen = async () => { for (const s of await proefServers.list(PROEF)) await proefServers.destroy(s.serverId); };
      await opruimen();
      const maat = pickSize(await upc.servers!.fetchSizes(velden, regio), "data");
      if (!maat) throw new Error("UpCloud heeft geen geschikt formaat voor de server");
      const id = crypto.randomBytes(6).toString("hex"), token = crypto.randomBytes(32).toString("hex");
      const opdracht = `proef/${id}.enc`, uitkomst = `proef/${id}-uit.enc`;
      try {
        await store.put(opdracht, verpakOpdracht(token, { store: extra, dbKey: keys.db!.toString("hex"), blobKey: keys.blobs!.toString("hex"), uitkomstUrl: store.presignPut!(uitkomst, 7200)! }));
        await proefServers.create({ cluster: PROEF, nodeId: `p-${id}`, kind: "data", region: regio, size: maat.size,
          userData: proefUserData({ image: los.c.image.ref ?? "ghcr.io/renevanes/eigen-cloud:latest", opdrachtUrl: store.presignGet(opdracht, 7200), token }) });
        stap("Tijdelijke server gemaakt");
        o.log("  Je cloud daar terughalen en elk bestand nakijken");
        const eind = Date.now() + (o.maxWachtMs ?? 50 * 60_000);
        let buf: Buffer | null;
        while (!(buf = await store.getBuffer(uitkomst).catch(() => null))) {
          if (Date.now() > eind) throw new Error("De tijdelijke server gaf geen uitkomst. Probeer het later opnieuw; je echte cloud is niet veranderd.");
          await sleep(wacht);
        }
        const u = openUitkomst(token, buf);
        if (!u.ok) throw new Error(`Terughalen uit de extra back-up lukte niet: ${{ database: "de back-up van de gegevens is niet te lezen", bestanden: "er ontbreken bestanden of ze zijn beschadigd", starten: "de app werkt niet met de teruggehaalde gegevens", klaar: "het ging aan het eind mis" }[u.stap]}`); // u.fout kan namen bevatten; dit logboek is openbaar
        stap(`Gegevens teruggehaald${u.lastTs ? `, bijgewerkt tot ${tijd(u.lastTs)}` : ""}`);
        stap("Alle bestanden zijn compleet en onbeschadigd");
        stap("De teruggehaalde cloud start, en je mail, agenda en foto's openen");
      } finally {
        await opruimen().then(() => stap("Tijdelijke server weggehaald"), () => o.log("! De tijdelijke server kon niet worden weggehaald. Haal hem weg in UpCloud Hub (de naam begint met herstelproef), want hij kost geld."));
        for (const k of [opdracht, uitkomst]) await store.delete(k).catch(() => {});
      }
    }
  } finally {
    await opslag.sleutelsWeg(plek.uuid, "beheer").catch(() => o.log("! De tijdelijke opslagsleutel kon niet worden weggehaald; de volgende keer gebeurt dat alsnog."));
  }

  async function dnsKlopt(host: string, ip: string) {
    return (await zoekAdres(host).catch(() => [] as string[])).includes(ip);
  }

  function dnsUitleg() {
    o.log("○ Nu nog de DNS-regel: een A-record voor *.<domein van je cloud> naar het IPv4-adres van je server. Dat adres staat in UpCloud Hub bij Servers.");
    o.log("  Je cloud haalt daarna zelf zijn certificaat op, meestal binnen een half uur. Kies dan 'status'.");
  }

  /** Eerste keer: herstelsleutel maken en eerst veilig wegzetten, dan pas gebruiken. */
  async function nieuweSleutel(store: ObjectStore): Promise<string> {
    const masterKey = randomKeyHex();
    await store.put(SLEUTEL, verpakSleutel(masterKey, slot(o)));
    const terug = await store.getBuffer(SLEUTEL);
    if (!terug || openSleutel(terug, o) !== masterKey) throw new Error("De sleutel van je cloud kon niet veilig worden opgeslagen");
    stap("Sleutel voor je versleutelde back-ups gemaakt");
    return masterKey;
  }

  /** Alles in de configuratie wat van het adres afhangt. */
  function adres(domein: string) {
    return {
      domain: domein,
      dns: o.desecToken ? [{ type: "desec", name: "desec", token: o.desecToken, zone: domein }] : [],
      appEnv: { MAIL_DOMAINS: domein, MAIL_FROM: `${naam}@${domein}`, HOSTNAME_FQDN: `mail.${domein}`, NODE_ENV: "production" },
    };
  }

  async function verseConfig(masterKey: string, domein: string, size: string): Promise<AdminConfig> {
    return {
      cluster, nodeId: "beheer", kind: "data", masterKey, clusterPort: 7946, advertise: { clusterUrl: "" }, seeds: [], ...adres(domein),
      stores: [opslagConfig(await opslag.nieuweSleutel(plek.uuid, "cloud"))],
      providers: { upcloud: velden },
      image: { ref: "ghcr.io/renevanes/eigen-cloud:latest", caddyRef: "ghcr.io/renevanes/eigen-caddy:latest" } as AdminConfig["image"],
      // Eén server en geen witness: genoeg voor één persoon. Uitbreiden kan later in de app (Waar draai ik).
      policy: { ...DEFAULT_POLICY, minDataNodes: 1, witnesses: 0, placement: [{ provider: "upcloud", region: regio, size, country: servers.country(regio), kind: "data" }] },
      console: { step: "klaar", done: true, keyConfirmed: true, dnsMode: o.desecToken ? "desec" : "manual", domainMode: "own" },
    };
  }
}
