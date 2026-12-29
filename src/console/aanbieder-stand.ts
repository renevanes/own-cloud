/** Wat de console van je eigen Dienst bewaart. */
import type { AdminConfig } from "./vault.js";

/** Waar een Dienst van vóór de keuze van aanbieder staat (alleen Scaleway kon toen). */
const SERVER_REGION = "nl-ams-1";
const SERVER_SIZE = "DEV1-S";
export const STEPS = ["bedrijf", "accounts", "adres", "server", "opzetten", "klaar"] as const;
export type Step = (typeof STEPS)[number];
export interface AanbiederState {
  step: Step;
  /** vatPercent (tekst, bijv. "21") en enforce (bewaker zet extra servers uit) alleen als ze zijn ingevuld. */
  company?: { name: string; address: string[]; kvk: string; vat: string; email: string; vatPercent?: string; enforce?: boolean };
  url?: string;
  accounts?: { scalewaySecretKey?: string; scalewayOrgId?: string; mollieKey?: string; desecToken?: string; smtpUrl?: string; openproviderUser?: string; openproviderPass?: string; adresUrl?: string; mailFrom?: string; upcloudToken?: string; hetznerToken?: string; ovhAppKey?: string; ovhAppSecret?: string; ovhConsumerKey?: string };
  checked?: Record<string, boolean>;
  projectId?: string;
  /** Waar de server van de Dienst komt: een aanbieder met servers uit de registry, regio en (kleinste geschikte) formaat. */
  hosting?: { provider: string; region: string; size: string; monthly: number | null };
  /** Inloggegevens per aanbieder voor de server (niet voor Scaleway: dat is de sleutel bij Accounts). Nooit in een antwoord. */
  keys?: Record<string, Record<string, string>>;
  /**
   * Back-upopslag (S3) bij een opslag-aanbieder uit de registry (`provider`), of "custom". Scaleway zonder eigen
   * sleutels: de console maakt zelf een sleutel die alleen opslag in het project mag (applicationId/policyId).
   */
  backup?: { provider: string; endpoint: string; region: string; country?: string; bucket?: string; accessKey?: string; secretKey?: string; applicationId?: string; policyId?: string };
  server?: { provider: string; region: string; size: string; serverId: string; ipv4?: string; ipv6?: string; createdAt: number; userDataCleared?: boolean } | null;
  /** BROKER_SECRET van de Dienst (64 hex); de back-ups zijn daarmee versleuteld. */
  secret?: string;
  createdAt?: number;
  lastHealth?: Health | null;
  removed?: boolean;
  /** Vervangen servers die nog weg moeten (vroeger alleen een id: dat was altijd Scaleway). */
  retired?: { provider: string; serverId: string }[];
  /** Vorige adressen (subnaam onder het domein) waarvan de cloud het record moet weghalen. */
  dnsRemove?: string[];
  /**
   * Ook de gratis-adressendienst op deze server (voor de beheerders van het project, zie ADRESSEN.md): de gedeelde zone,
   * een deSEC-token voor het account van die zone (mag zones maken en tokens beheren) en zijn eigen hostnaam.
   */
  adressen?: { zone: string; desecToken: string; host: string };
  /** Wanneer de console dienst.env voor de huidige server schreef (BROKER_ENV_AT). */
  envAt?: number;
  /**
   * Wat er op de server staat (sha256): de instellingen die "Toepassen" kan wijzigen, en wat een nieuwe server vraagt.
   * `keys`: per instelling (sha256 van de waarde), zodat de console per onderdeel kan laten zien wat nog niet is toegepast.
   */
  deployed?: { env: string; shape: string; keys?: Record<string, string> };
  /**
   * Eigen DNS-koppeling van de Dienst (zonder eigen cloud, of als je dat liever hebt): aanbieder uit de registry, de zone
   * waar het adres onder valt, inloggegevens (nooit in een antwoord), en de records die de console daar zette (`set`).
   */
  dns?: { provider: string; zone: string; fields: Record<string, string>; set?: DnsRec[]; error?: string; at?: number; nameservers?: string[] };
  /** Bewust gekozen: je zet het record zelf (anders kiest de console standaard een DNS-aanbieder). */
  dnsHandmatig?: boolean;
  /** Laatste hersteltest: de nieuwste back-up ophalen, ontsleutelen en de database controleren. */
  hersteltest?: { at: number; ok: boolean; backupAt: number | null; detail: string };
}
export interface DnsRec { sub: string; type: "A" | "AAAA"; value: string }
export interface Health { at: number; reachable: boolean; version: string | null; uptime: number | null; lastBackupAt: number | null; backup: string | null; closing: boolean; error?: string }
/**
 * Oudere kluizen (alleen Scaleway) bijwerken naar de vorm van nu: server en back-up krijgen hun aanbieder, vervangen
 * servers worden {provider, serverId}, en een Dienst die er is (of was) krijgt de plek waar hij stond.
 */
export function migrate(a: AanbiederState): AanbiederState {
  const x = a as AanbiederState & { retired?: (string | { provider: string; serverId: string })[] };
  if (x.retired) x.retired = x.retired.map((r) => (typeof r === "string" ? { provider: "scaleway", serverId: r } : r));
  if (a.server && !a.server.provider) (a.server as { provider: string }).provider = "scaleway";
  if (a.backup && !a.backup.provider) a.backup = { ...a.backup, provider: "scaleway", country: a.backup.country ?? "FR" };
  if (!a.hosting && (a.server || a.removed || a.backup?.bucket)) {
    a.hosting = { provider: a.server?.provider ?? "scaleway", region: a.server?.region ?? SERVER_REGION, size: a.server?.size ?? SERVER_SIZE, monthly: null };
  }
  if (a.step === "opzetten" && !a.hosting) a.step = "server";
  return a;
}
export function state(c: AdminConfig): AanbiederState {
  const con = c.console as AdminConfig["console"] & { aanbieder?: AanbiederState };
  return migrate((con.aanbieder ??= { step: "bedrijf" }));
}
export const existing = (c: AdminConfig) => {
  const a = (c.console as { aanbieder?: AanbiederState }).aanbieder;
  return a ? migrate(a) : null;
};
