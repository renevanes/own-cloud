/** Wat elke actie voor de eigen cloud nodig heeft: de sleutel, vragen aan een server en de plekken voor back-ups. */
import http from "node:http";
import https from "node:https";
import crypto from "node:crypto";
import { seal, open } from "../cluster/crypto.js";
import { BACKUP_ROUTE, adminProof, recoverAdminConfig } from "../cluster/admin.js";
import { sleep } from "../cluster/adapters/http.js";
import { type StoreConfig, makeStore, S3Store } from "../cluster/stores.js";
import type { AdminConfig } from "./vault.js";
import type { Buitenuitslag } from "../cluster/buitentest.js";
import { eigenSleutel } from "./extraopslag.js";
import { sleutelWerkt } from "../cluster/opslagmaken.js";

export type Actie = "opzetten" | "status" | "bijwerken" | "herstarten" | "reserve-herstarten" | "reserve-herstellen" | "reserve-vervangen" | "reserve-schone-schijf" | "hoofd-bijwerken" | "servers-bijwerken" | "opnieuw" | "back-up" | "hersteltest" | "hersteltest-upcloud" | "terug-uit-upcloud" | "firewall-open" | "firewall-dicht" | "vernieuwen" | "oude-schijf-weg" | "naar-scaleway" | "naar-upcloud" | "oude-server-weg" | "formaat" | "tweede-opslag" | "kopie-upcloud" | "reserve" | "reserve-upcloud" | "overname-proef" | "adres-volgt" | "dns-vergelijken" | "opslagsoorten" | "verbruik-lezen" | "back-ups-uitdunnen" | "pasje-aan" | "noodsleutel-aan";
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
  /** Na een back-uptest op een tijdelijke server: de uitslag naar je cloud, zodat hij ook in de app staat. */
  meld?: (u: Omit<Buitenuitslag, "run">) => Promise<unknown>;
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
  /** Bij 'terug-uit-upcloud': zo lang moet het stil zijn geweest in de kopie. */
  stilMs?: number;
}
export const SLEUTEL = "beheer/sleutel.json";
/** De extra back-up: Scaleway in Amsterdam, een ander bedrijf dan UpCloud. De naam begint met de aanbieder, voor de kosten in de app. */
export const EXTRA = "scaleway-nl-ams-backup", EXTRA_BUCKET = "eigen-cloud-backup-", EXTRA_REGIO = "nl-ams";
/** De tweede opslag bij Scaleway, in een ander land. Een eigen begin van de naam: zo ziet `zoekExtra` hem nooit voor de eerste aan. */
export const TWEEDE = "scaleway-fr-par-backup", TWEEDE_BUCKET = "eigen-cloud-tweede-", TWEEDE_REGIO = "fr-par";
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
export function extraConfig(o: Opties, bucket: string): StoreConfig {
  return { name: EXTRA, type: "s3", purpose: "backup", country: "NL", endpoint: o.backupUrl ?? `https://s3.${EXTRA_REGIO}.scw.cloud`, region: EXTRA_REGIO, bucket, accessKey: o.backup!.accessKey, secretKey: o.backup!.secretKey };
}
export function tweedeConfig(o: Opties, bucket: string): StoreConfig {
  return { ...extraConfig(o, bucket), name: TWEEDE, country: "FR", endpoint: o.tweedeUrl ?? `https://s3.${TWEEDE_REGIO}.scw.cloud`, region: TWEEDE_REGIO };
}
/** Sleutel en configuratie uit een extra back-up, of null als die er niet (helemaal) in staan. */
export async function leesExtra(o: Opties, st: StoreConfig): Promise<{ masterKey: string; c: AdminConfig } | null> {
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
