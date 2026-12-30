import fs from "node:fs";
import { deriveKey, parseKey } from "./crypto.js";
import { alsLid, metBewijs } from "./transport.js";
import type { Oefening } from "./oefening/soort.js";
import type { Herkomst } from "./herkomst.js";
import type { StoreConfig } from "./stores.js";

export interface Member {
  id: string;
  kind: "data" | "witness";
  clusterUrl: string; // http://ip:7946 — versleutelde node-tot-node berichten
  apiUrl?: string; // https://ip — webapp/API (voor doorsturen naar de leider)
  voter: boolean;
  /** Geen server maar de telefoon van de eigenaar (telefoon/): stemt alleen, en houdt zelf een lijn open. clusterUrl is dan niet te bellen. */
  telefoon?: boolean;
  /** Ook geen server, maar je eigen opslag met deze naam (opslagstem/). Voor de verkiezing is dat hetzelfde als een telefoon: `telefoon` staat dan ook aan. */
  opslag?: string;
  /** Van wat meestemt zonder server te zijn: de laagste gaat voor. */
  rang?: number;
}

export interface Placement {
  provider: string;
  region: string;
  size: string;
  country?: string;
  /** Schijf in GB, bij een aanbieder waar je die zelf kiest. */
  disk?: number;
  /** alleen voor deze soort node */
  kind?: "data" | "witness";
}

export interface Policy {
  /** Gewenst aantal data-nodes (incl. leider). 2 = leider + warme stand-by. */
  minDataNodes: number;
  /** Aantal witnesses (alleen stemmen, geen data). 1 maakt automatische failover mogelijk met 2 data-nodes. */
  witnesses: number;
  /** Zelf nodes bijmaken/vervangen. */
  autoHeal: boolean;
  /** Na hoeveel minuten onbereikbaar een node vervangen wordt. */
  autoReplaceAfterMin: number;
  /** Waar nieuwe nodes mogen komen, in volgorde van voorkeur. */
  placement: Placement[];
  snapshotEveryHours: number;
  retentionDays: number;
  drillEveryDays: number;
  segmentEverySec: number;
  /** Na een hapering vanzelf terug naar de gekozen hoofdcloud (terug.ts). Ontbreekt = aan. */
  terugNaarHoofd?: boolean;
}

export interface DnsConfig {
  /** Id van een adapter met DNS (desec, hetzner, scaleway, exoscale, ovh, …) of "file" (tests). */
  type: string;
  name: string;
  token?: string;
  zone?: string;
  /** Overige inloggegevens voor de DNS-adapter (bijv. apiKey/apiSecret bij Exoscale); `token` staat los. */
  fields?: Record<string, string>;
  file?: string; // type file: voor tests
  /** deSEC: andere basis-URL (bijv. de DNS-proxy van de Eigen Cloud Dienst); standaard https://desec.io/api/v1 */
  api?: string;
  /** acme-dns-account voor certificaten (bij de Eigen Cloud Dienst; Caddy-module acmedns). */
  acme?: { username: string; password: string; subdomain: string; server_url: string };
  /** Alleen de adressen van cloud.<domein> en mail.<domein> bijhouden, geen mailregels en geen certificaten via DNS (adresvolgt.ts). */
  alleenAdressen?: boolean;
  /** Met alleenAdressen: houd in `zone` één naam bij in plaats van cloud en mail. Het domein van de cloud verwijst daarheen (CNAME). */
  naam?: string;
}

export interface ClusterConfig {
  cluster: string;
  nodeId: string;
  kind: "data" | "witness";
  /** Hoofdsleutel (hex) — alleen op data-nodes en je eigen beheer-CLI. */
  masterKey?: string;
  /** Alleen bij een witness, die de hoofdsleutel niet krijgt: zijn eigen sleutel (hex), of nog de clustersleutel van alle servers (getuigesleutel.ts). */
  clusterKey?: string;
  /** `clusterKey` is alleen van deze witness. */
  eigenSleutel?: boolean;
  /** De clustersleutel die hij eerst had, tot het eerste bericht met zijn eigen sleutel binnen is. */
  vorigeSleutel?: string;
  clusterPort: number;
  advertise: { clusterUrl: string; apiUrl?: string; ipv4?: string; ipv6?: string };
  seeds: Member[];
  /** Start als enige leider (eerste node, of wakker worden). */
  bootstrapLeader?: boolean;
  /** Term waarmee een wekkende leider moet beginnen (hoger dan alles van vóór het slapen). */
  bootstrapTerm?: number;
  /** Wanneer deze cloud hier begon (opvolging.ts). */
  opvolging?: number;
  /** Je cloud viel uit en gaat hier verder: de oude servers niet zomaar weggooien (oudeservers.ts). */
  oudBewaren?: boolean;
  joinToken?: string;
  /** Domein, bijv. jouwdomein.nl; records cloud.<domein> en mail.<domein> worden beheerd. */
  domain?: string;
  /** Servernaam voor TLS bij doorsturen naar de leider (bijv. cloud.jouwdomein.nl). */
  apiServername?: string;
  stores: StoreConfig[];
  providers: Record<string, Record<string, string>>;
  dns: DnsConfig[];
  image: { url?: string; ref?: string };
  /** Over deze server zelf (aanbieder, server-id) — nodig om zichzelf op te heffen bij slapen. */
  selfInfo?: { provider?: string; region?: string | null; size?: string | null; serverId?: string | null; country?: string | null };
  /** Eenmalig over te nemen instellingen bij de allereerste start (wachtwoord-hash, meldadres, relay …). */
  initialSettings?: Record<string, string>;
  /**
   * Wekken na overstappen naar een andere aanbieder: de opslag, aanbieders, DNS en plaatsing uit déze configuratie
   * gelden, niet wat de console eerder in de (teruggezette) database zette; settings worden overschreven.
   * Wordt bij het opstarten als leider toegepast en daarna weggehaald.
   */
  adminOverride?: { settings: Record<string, string>; /** De eigenaar koos zelf deze plek: niet vanzelf terug naar het profiel. */ nietVanzelf?: boolean };
  /** Alleen op een tijdelijke server: dit is niet je cloud maar een oefening (oefening/soort.ts). */
  oefening?: Oefening;
  /** Je cloud begon opnieuw met nieuwe sleutels: hier staat nog wat niet in de nieuwe opslag is (herkomst.ts). Weg zodra alles over is. */
  herkomst?: Herkomst[];
  /** De geheimen van voor de nieuwe sleutels (hex), om open te maken wat er toen in de database op slot ging (slotsleutel.ts). */
  vorigeGeheimen?: string[];
  /** Alleen op een kastje thuis (kastje/config.ts). */
  kastje?: { sleutel?: string };
  /** Extra omgevingsvariabelen voor de app (MAIL_DOMAINS, MAIL_FROM, SMTP_RELAY, …). */
  appEnv: Record<string, string>;
  policy: Policy;
}

/**
 * Waarmee de startgegevens van een nieuwe server op slot gaan. Ging je cloud terug naar een eerder moment (gat.ts) of kreeg hij nieuwe sleutels (herkomst.ts),
 * dan is dat iets anders: een server met een versie die dat nog niet kent zou zonder iets te zeggen de laatste back-up terugzetten, of leeg beginnen. Nu kan
 * hij de startgegevens niet openen en begint hij niet.
 */
export const startvak = (c: Partial<Pick<ClusterConfig, "stores" | "herkomst">>) => (c.herkomst?.length || c.stores?.some((s) => s.over?.length) ? "bootstrap-gat" : "bootstrap");
/** Een nieuwe server weet van tevoren niet welke van de twee het is. */
export const STARTVAKKEN = ["bootstrap", "bootstrap-gat"];

export const DEFAULT_POLICY: Policy = {
  minDataNodes: 2,
  witnesses: 1,
  autoHeal: true,
  autoReplaceAfterMin: 15,
  placement: [],
  snapshotEveryHours: 24,
  retentionDays: 30,
  drillEveryDays: 7,
  segmentEverySec: 5,
};

export function loadClusterConfig(file: string): ClusterConfig {
  const c = JSON.parse(fs.readFileSync(file, "utf8")) as ClusterConfig;
  c.policy = { ...DEFAULT_POLICY, ...(c.policy ?? {}) };
  c.seeds ??= [];
  c.stores ??= [];
  c.providers ??= {};
  c.dns ??= [];
  c.image ??= {};
  c.appEnv ??= {};
  return c;
}

export function writeClusterConfig(file: string, c: ClusterConfig) {
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(c, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export interface Keys {
  master?: Buffer;
  cluster: Buffer;
  db?: Buffer;
  blobs?: Buffer;
  manifest?: Buffer;
}

export function keysFor(c: Pick<ClusterConfig, "masterKey" | "clusterKey" | "eigenSleutel"> & Partial<Pick<ClusterConfig, "nodeId">>): Keys {
  if (c.masterKey) {
    const m = parseKey(c.masterKey);
    return { master: m, cluster: metBewijs(deriveKey(m, "cluster"), deriveKey(m, "cluster-gegevens"), (id) => deriveKey(m, `getuige:${id}`)), db: deriveKey(m, "db"), blobs: deriveKey(m, "blobs"), manifest: deriveKey(m, "manifest") };
  }
  if (c.clusterKey) { const k = parseKey(c.clusterKey); return { cluster: c.eigenSleutel && c.nodeId ? alsLid(k, c.nodeId) : k }; }
  throw new Error("Geen sleutel in clusterconfiguratie");
}

/** Tijden (ms). LEASE < STICKY < ELECTION_MIN is essentieel: een oude leider stopt met schrijven vóórdat er een nieuwe gekozen kan worden. */
export function timings() {
  const fast = process.env.CLUSTER_FAST === "1";
  // Alleen voor proeven. Korter dan dit, en op een drukke machine (vier proeven tegelijk) wisselt de leiding vanzelf.
  return fast
    ? { heartbeat: 150, lease: 3000, sticky: 3700, electionMin: 4000, electionMax: 5500, rpcTimeout: 1000 }
    : { heartbeat: 500, lease: 4000, sticky: 6000, electionMin: 7000, electionMax: 10000, rpcTimeout: 2500 };
}
