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
import { adminProof, provisionFirstNode, readManifest, recoverAdminConfig, saveAdminCopy, type Manifest } from "../cluster/admin.js";
import { chainHealth, listChain } from "../cluster/backup.js";
import { oefeningUserData } from "../cluster/cloudinit.js";
import { DEFAULT_POLICY, keysFor } from "../cluster/config.js";
import { open, openJson, randomKeyHex, seal, sealJson } from "../cluster/crypto.js";
import { oefenSleutel, type OefenOpdracht, type OefenUitslag } from "../cluster/oefening.js";
import { makeProvider } from "../cluster/providers.js";
import { makeStore, type ObjectStore, type StoreConfig } from "../cluster/stores.js";
import { pickSize } from "./catalog.js";
import { ExtraOpslag, type ScalewaySleutels } from "./extraopslag.js";
import type { AdminConfig } from "./vault.js";

export const ACTIES = ["opzetten", "status", "bijwerken", "herstarten", "opnieuw", "back-up", "oefenen"] as const;
export type Actie = (typeof ACTIES)[number];
export interface Antwoord { status: number; json: any }
export interface Opties {
  upcloudToken: string;
  /** Leeg: je zet zelf één DNS-regel; de cloud haalt zijn certificaat dan over poort 80. */
  desecToken?: string;
  wachtwoord: string;
  /** Voor de extra back-up bij Scaleway (actie back-up), en om die terug te vinden als bij UpCloud alles weg is. */
  scaleway?: ScalewaySleutels;
  /** Leeg: het adres van de bestaande cloud, anders het enige domein bij deSEC. */
  domein?: string;
  /** Deel vóór de @ van je adres. */
  naam?: string;
  regio?: string;
  log: (regel: string) => void;
  /** Voor tests. */
  opslagUrl?: (adres: string) => string;
  extraUrl?: () => string;
  vraag?: (ip: string, host: string, pad: string, body?: unknown, token?: string) => Promise<Antwoord>;
  webserver?: (ip: string, host: string) => Promise<boolean>;
  zoekAdres?: (host: string) => Promise<string[]>;
  wachtMs?: number;
  maxWachtMs?: number;
}

const tijd = (ts: number) => new Date(ts).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam" });
const SLEUTEL = "beheer/sleutel.json";
const SCRYPT = { N: 1 << 17, r: 8, p: 1 };
const afleiden = (ww: string, salt: Buffer, k: { N: number; r: number; p: number }) =>
  crypto.scryptSync(ww.normalize("NFKC"), salt, 32, { N: k.N, r: k.r, p: k.p, maxmem: 256 * 1024 * 1024 });

export function verpakSleutel(masterKey: string, wachtwoord: string): Buffer {
  const salt = crypto.randomBytes(16);
  return Buffer.from(JSON.stringify({ v: 1, ...SCRYPT, salt: salt.toString("hex"), data: seal(afleiden(wachtwoord, salt, SCRYPT), masterKey, "mijn-cloud").toString("base64") }));
}
export function openSleutel(buf: Buffer, wachtwoord: string): string {
  const j = JSON.parse(buf.toString("utf8")) as { N: number; r: number; p: number; salt: string; data: string };
  const key = afleiden(wachtwoord, Buffer.from(j.salt, "hex"), j);
  try { return open(key, Buffer.from(j.data, "base64"), "mijn-cloud").toString("utf8"); } catch {
    throw new Error("CLOUD_WACHTWOORD past niet bij je bestaande cloud. Zet het wachtwoord terug waarmee je hem hebt opgezet.");
  }
}

/** Rechtstreeks naar het IP-adres van de server, met de echte naam en een geldig certificaat (dus zonder op DNS te wachten). */
export function vraagServer(ip: string, host: string, pad: string, body?: unknown, token?: string): Promise<Antwoord> {
  return new Promise((res, rej) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = https.request({ host: ip, servername: host, path: pad, method: data ? "POST" : "GET", timeout: 30_000,
      headers: { host, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) } }, (a) => {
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

export async function mijnCloud(actie: Actie, o: Opties): Promise<{ domein: string | null; draait: boolean; wachtOpDns?: boolean; ip?: string }> {
  for (const [k, v] of [["UPCLOUD_TOKEN", o.upcloudToken], ["CLOUD_WACHTWOORD", o.wachtwoord]]) if (!v) throw new Error(`De secret ${k} ontbreekt`);
  if (o.wachtwoord.length < 16) throw new Error("CLOUD_WACHTWOORD moet minstens 16 tekens hebben: het beschermt ook de sleutel van je back-ups");
  const naam = o.naam || "rene";
  if (!/^[a-z0-9._+-]+$/.test(naam)) throw new Error("De naam voor je adres mag alleen kleine letters, cijfers en . _ + - bevatten");
  const wacht = o.wachtMs ?? 5000, vraag = o.vraag ?? vraagServer, webserver = o.webserver ?? webserverKlaar, zoekAdres = o.zoekAdres ?? resolve4, regio = o.regio || "nl-ams1";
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
    let verpakt = await tot(() => store.getBuffer(SLEUTEL), wacht);
    // Niets bij UpCloud (nieuw account, of alles weg), maar wel een extra back-up elders: dan komt de cloud daaruit terug.
    const extra = o.scaleway ? new ExtraOpslag(o.scaleway, o.log, wacht, o.extraUrl) : null;
    const redding = !verpakt && actie === "opzetten" ? await extra?.zoek() ?? null : null;
    if (redding && (verpakt = await makeStore(redding).getBuffer(SLEUTEL))) o.log("  Bij UpCloud staat geen back-up; je cloud komt terug uit de extra back-up bij Scaleway");
    const masterKey = verpakt ? openSleutel(verpakt, o.wachtwoord) : null;
    // Vorige keer gestopt tussen de sleutel en de configuratie? Dan verder met dezelfde sleutel.
    const uitRedding = !!redding && !!masterKey;
    const c = uitRedding ? ((await recoverAdminConfig(masterKey, redding)) as AdminConfig)
      : masterKey && (await tot(() => store.head("admin-config.enc"), wacht)) ? ((await recoverAdminConfig(masterKey, beheer)) as AdminConfig) : null;
    if (c && uitRedding) {
      // De oude opslag bij UpCloud bestaat niet meer: een lege nieuwe ervoor in de plaats, die de cloud zelf weer vult.
      c.stores = [opslagConfig(await opslag.nieuweSleutel(plek.uuid, "cloud")), c.stores.find((s) => s.bucket === redding.bucket) ?? redding];
      await store.put(SLEUTEL, verpakt!);
    }
    const manifest = c ? await readManifest(c) : null;

    const domein = actie === "status" && c ? c.domain! : await kiesDomein(o, c?.domain);
    const host = `cloud.${domein}`;
    const anderAdres = !!c && c.domain !== domein;

    const ipVan = (m: Manifest | null) => m?.nodes.find((n) => n.status !== "removed" && n.kind === "data" && n.ipv4)?.ipv4 ?? null;
    const leeft = async (ip: string | null) => !!ip && (await vraag(ip, host, "/healthz").catch(() => null))?.status === 200;

    if (actie === "opzetten" && bestaand.length && anderAdres) throw new Error("Je cloud draait nog op zijn vorige adres. Kies 'opnieuw' om hem op het nieuwe adres te zetten; hij is dan ongeveer tien minuten weg.");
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
      const login = await vraag(ip, host, "/api/login", { password: o.wachtwoord });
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
          if (u && !u.running && u.current !== begin.current) { stap(`Je cloud draait nu versie ${u.current}`); return { domein, draait: true }; }
          if (Date.now() > eind) throw new Error("Het bijwerken duurt te lang. Kies over een kwartier 'status'.");
        }
      } finally { await vraag(ip, host, "/api/logout", {}, token).catch(() => {}); }
    }
    if (actie === "back-up") {
      if (!c || !masterKey || !verpakt) throw new Error("Er is nog geen cloud. Kies eerst 'opzetten'.");
      if (!extra) throw new Error("De secrets SCALEWAY_ACCESS_KEY en SCALEWAY_SECRET_KEY ontbreken");
      const ip = ipVan(manifest) ?? c.console.firstLaunch?.apiUrl?.replace(/^https:\/\//, "") ?? null;
      if (!ip || !(await leeft(ip))) throw new Error("Je cloud antwoordt niet. Kies 'status' om te kijken wat er is.");
      const nieuw = await extra.zorgVoor(c.stores.find((s) => s.name === extra.naam));
      const elders = makeStore(nieuw);
      // De herstelsleutel (versleuteld met CLOUD_WACHTWOORD) hoort erbij: zonder die sleutel is de back-up onleesbaar.
      if (!(await elders.getBuffer(SLEUTEL))?.equals(verpakt)) await elders.put(SLEUTEL, verpakt);
      if (openSleutel((await elders.getBuffer(SLEUTEL))!, o.wachtwoord) !== masterKey) throw new Error("De herstelsleutel kon niet veilig bij Scaleway worden bewaard");
      const stores = JSON.parse(JSON.stringify([...c.stores.filter((s) => s.name !== extra.naam), nieuw])) as StoreConfig[];
      const r = await vraag(ip, host, "/cluster-beheer/opslag", { stores, proof: adminProof(masterKey, { stores }) });
      if (r.status === 404) throw new Error("Je cloud draait nog een versie die dit niet kan. Kies eerst 'bijwerken'.");
      if (r.status !== 200) throw new Error(`Je cloud nam de extra back-up niet over (${r.status})`);
      c.stores = stores;
      if ((await saveAdminCopy(c)) < stores.length) throw new Error("De instellingen konden niet overal worden bewaard. Kies opnieuw 'back-up'.");
      await extra.opruimen().catch(() => o.log("! Een oude sleutel bij Scaleway kon niet worden weggehaald; de volgende keer gebeurt dat alsnog."));
      stap("Je cloud schrijft nu ook naar Scaleway");
      o.log("  Alles kopiëren en testen of terugzetten werkt");
      const eind = Date.now() + (o.maxWachtMs ?? 45 * 60_000);
      for (;;) {
        const test = await getest(c, elders);
        if (test) {
          if (!test.goed) throw new Error("De test van de back-ups is mislukt. Kijk in de app bij Gezondheid wat er mis is.");
          stap("Getest: je cloud kan worden teruggezet uit elke opslag apart");
          return { domein, draait: true };
        }
        if (Date.now() > eind) { o.log("○ Het kopiëren loopt nog. Je cloud gaat vanzelf door; kies later 'status'."); return { domein, draait: true }; }
        await sleep(wacht);
      }
    }
    if (actie === "oefenen") {
      if (!c || !masterKey) throw new Error("Er is nog geen cloud. Kies eerst 'opzetten'.");
      await oefenen(c, masterKey, store);
      return { domein, draait: true };
    }
    if (actie === "status" || (actie === "opzetten" && bestaand.length)) {
      const ip = ipVan(manifest) ?? c?.console.firstLaunch?.apiUrl?.replace(/^https:\/\//, "") ?? null;
      const ok = await leeft(ip);
      if (manifest) o.log(`  Laatste back-up: ${tijd(manifest.updated)}`);
      const versie = ok ? (await vraag(ip!, host, "/api/login/info").catch(() => null))?.json?.version : null;
      if (versie) o.log(`  Versie ${versie}`);
      if (c) await extraStand(c);
      const wachtOpDns = !ok && !!ip && !c?.dns.length && await webserver(ip, host);
      if (wachtOpDns && await dnsKlopt(host, ip)) o.log("○ De DNS-regel klopt, maar het certificaat is er nog niet. Je cloud probeert het vanzelf opnieuw; met 'herstarten' gaat dat meteen.");
      else if (wachtOpDns) dnsUitleg();
      else if (bestaand.length) o.log(ok ? "✓ Je cloud draait" : "✗ Je server bestaat, maar je cloud antwoordt niet. Is hij net gestart, wacht dan een kwartier. Kies anders 'opnieuw'.");
      else o.log("○ Er draait nu geen server. Kies 'opzetten': dan komt je cloud terug uit de back-up.");
      return { domein, draait: ok, ...(ip && bestaand.length ? { ip } : {}) };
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

    const maat = pickSize(await upc.servers!.fetchSizes(velden, regio), "data");
    if (!maat) throw new Error("UpCloud heeft geen geschikt formaat voor de server");
    const cfg = c ?? await verseConfig(masterKey ?? await nieuweSleutel(store), domein, maat.size);
    // Een ander adres of een vernieuwd token geldt boven wat er in de back-up staat.
    // DNS die je in de app bij een andere aanbieder koppelde, blijft staan.
    const eigenDns = !!c && c.dns.some((d) => d.type !== "desec" || !!d.api);
    const andereDns = !!c && !eigenDns && (c.dns[0]?.token ?? "") !== (o.desecToken ?? "");
    const gewijzigd = !!c && (uitRedding || anderAdres || andereDns || c.providers.upcloud?.token !== o.upcloudToken);
    if (anderAdres || andereDns) Object.assign(cfg, adres(domein));
    if (gewijzigd) cfg.providers = { ...cfg.providers, upcloud: { ...cfg.providers.upcloud, ...velden } };
    await saveAdminCopy(cfg);

    const eerste = { provider: "upcloud", region: regio, size: maat.size, country: servers.country(regio) };
    const gestart = await provisionFirstNode(cfg, {
      ...eerste, term: manifest ? manifest.term + 1 : 0,
      ...(manifest ? {} : { initialSettings: { mail_from: cfg.appEnv.MAIL_FROM, password_hash: hashPassword(o.wachtwoord) } }),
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
    if (!manifest) {
      const r = await tot(async () => {
        const a = await vraag(ip, host, "/api/login", { password: o.wachtwoord });
        if (a.status >= 500) throw new Error(`inloggen gaf ${a.status}`);
        return a;
      }, wacht);
      if (r.status !== 200) throw new Error(`Je cloud draait, maar inloggen met CLOUD_WACHTWOORD lukt niet (${r.status})`);
      stap("Inloggen met je wachtwoord werkt");
    }
    return { domein, draait: true };
  } finally {
    await opslag.sleutelsWeg(plek.uuid, "beheer").catch(() => o.log("! De tijdelijke opslagsleutel kon niet worden weggehaald; de volgende keer gebeurt dat alsnog."));
  }

  /** Is terugzetten getest sinds deze opslag zijn eerste volledige back-up kreeg? */
  async function getest(c: AdminConfig, elders: ObjectStore): Promise<{ goed: boolean; ts: number } | null> {
    try {
      const { snapshots } = await listChain(elders);
      const d = (await readManifest(c))?.lastDrill;
      return snapshots.length && d && d.ts > Math.min(...snapshots.map((s) => s.ts)) ? { goed: /geslaagd/.test(d.message), ts: d.ts } : null;
    } catch { return null; }
  }

  async function extraStand(c: AdminConfig) {
    const elders = c.stores.find((s) => s.purpose === "backup");
    if (!elders) return o.log("○ Nog geen extra back-up bij een andere aanbieder. Kies 'back-up' om die te maken.");
    try {
      const s = makeStore(elders), hoofd = c.stores.find((x) => x.purpose === "replica");
      const [hier, daar, test] = await Promise.all([hoofd ? chainHealth(makeStore(hoofd)).catch(() => null) : null, chainHealth(s), getest(c, s)]);
      const bij = daar.recoverable > 0 && (!hier || hier.recoverable - daar.recoverable < 200);
      o.log(`${bij ? "✓" : "✗"} Extra back-up bij een andere aanbieder: ${bij ? "helemaal bij" : "loopt achter"}${test ? `; terugzetten ${test.goed ? "getest" : "mislukte bij de test"} op ${tijd(test.ts)}` : "; terugzetten nog niet getest"}`);
    } catch { o.log("✗ De extra back-up bij een andere aanbieder is nu niet te lezen"); }
  }

  /** De back-up echt terugzetten op een tijdelijke server; zie src/cluster/oefening.ts. */
  async function oefenen(c: AdminConfig, masterKey: string, store: ObjectStore) {
    const label = `${cluster}-oefening`;
    const opruimen = async () => {
      for (const s of await servers.list(label)) await servers.destroy(s.serverId);
      if ((await servers.list(label)).length) throw new Error("De tijdelijke server kon niet worden weggehaald. Haal hem weg in UpCloud Hub bij Servers.");
    };
    await opruimen();
    const maat = pickSize(await upc.servers!.fetchSizes(velden, regio), "data");
    if (!maat) throw new Error("UpCloud heeft geen geschikt formaat voor de tijdelijke server");
    const id = crypto.randomBytes(4).toString("hex"), token = crypto.randomBytes(32).toString("hex");
    const heen = `bootstrap/oefening-${id}.enc`, terug = `bootstrap/oefening-${id}.uitslag`;
    const keys = keysFor({ masterKey }), geheim = oefenSleutel(token);
    const opdracht: OefenOpdracht = {
      dbKey: keys.db!.toString("hex"), blobsKey: keys.blobs!.toString("hex"), appEnv: c.appEnv,
      // Bij UpCloud met de tijdelijke sleutel van deze keer, die straks vervalt.
      stores: c.stores.map((s) => (s.endpoint === beheer.endpoint && s.bucket === beheer.bucket ? { ...s, accessKey: beheer.accessKey, secretKey: beheer.secretKey } : s)),
      uitslagUrl: store.presignPut!(terug, 7200)!,
    };
    let uitslag: OefenUitslag | null = null;
    try {
      await store.put(heen, sealJson(geheim, opdracht, "oefening"));
      await servers.create({ cluster: label, nodeId: `o-${id}`, kind: "data", region: regio, size: maat.size, userData: oefeningUserData((c.image as { ref?: string }).ref ?? "ghcr.io/renevanes/eigen-cloud:latest", store.presignGet(heen, 7200), token) });
      stap("Tijdelijke server gemaakt; je echte cloud draait gewoon door");
      o.log("  Je cloud daar terugzetten uit elke back-up (meestal 5 tot 15 minuten)");
      const eind = Date.now() + (o.maxWachtMs ?? 60 * 60_000);
      while (!uitslag) {
        const buf = await store.getBuffer(terug).catch(() => null);
        if (buf) uitslag = openJson<OefenUitslag>(geheim, buf, "oefening-uitslag");
        else if (Date.now() > eind) throw new Error("De oefening duurde te lang en is gestopt. Je echte cloud heeft er niets van gemerkt.");
        else await sleep(wacht);
      }
    } finally {
      for (const k of [heen, terug]) await store.delete(k).catch(() => {});
      await opruimen();
      stap("Tijdelijke server weer weggehaald");
    }
    for (const s of uitslag.stores) {
      const plek = s.name.startsWith("upcloud") ? "UpCloud" : s.name.startsWith("scaleway") ? "Scaleway" : "een andere opslag";
      // De echte foutmelding kan namen van bestanden bevatten; dit logboek is openbaar.
      if (s.ok) stap(`Teruggezet uit ${plek} in ${s.seconds < 90 ? `${s.seconds} seconden` : `${Math.round(s.seconds / 60)} minuten`}: alles tot ${tijd(s.upTo ?? 0)}, alle bestanden kloppen en de app werkt ermee`);
      else o.log(`✗ Terugzetten uit ${plek} lukte niet: ${s.missing || s.damaged ? "er ontbreken bestanden of ze zijn beschadigd" : s.upTo && !s.app ? "de app start niet met de teruggezette gegevens" : "de back-up is niet te lezen"}`);
    }
    if (!uitslag.stores.length || uitslag.stores.some((s) => !s.ok)) throw new Error("De oefening is niet helemaal gelukt");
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
    await store.put(SLEUTEL, verpakSleutel(masterKey, o.wachtwoord));
    const terug = await store.getBuffer(SLEUTEL);
    if (!terug || openSleutel(terug, o.wachtwoord) !== masterKey) throw new Error("De sleutel van je cloud kon niet veilig worden opgeslagen");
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
