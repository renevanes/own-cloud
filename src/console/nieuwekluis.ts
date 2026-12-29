/** Wat er in een nieuwe kluis staat: voor een eigen cloud, of alleen voor een Eigen Cloud Dienst. */
import { DEFAULT_POLICY, type Placement } from "../cluster/config.js";
import { maakSlot } from "../slot.js";
import { nieuweSleutels } from "./herstelsleutel.js";
import { normalizeDomain } from "./koppelen.js";
import type { AdminConfig } from "./vault.js";
import * as wachtwoorden from "./wachtwoorden.js";

function adminPolicy(placement: Placement[]) {
  return { ...DEFAULT_POLICY, placement };
}

/** `bewaarWachtwoord`: het scherm maakte het inlogwachtwoord zelf; de kluis bewaart het (later op te vragen bij Wachtwoorden). */
export type CloudInput = { domain: string; domainMode?: "own" | "free" | "buy" | "sub"; mailbox: string; alertEmail?: string; appPassword: string; bewaarWachtwoord?: boolean };

/** Het gemaakte inlogwachtwoord in de kluis bewaren (bij bewaarWachtwoord). */
export function bewaarLogin(c: AdminConfig, b: CloudInput) {
  if (b.bewaarWachtwoord === true) wachtwoorden.bewaar(c, wachtwoorden.LOGIN_NAAM, c.appEnv.MAIL_FROM ?? "", b.appPassword);
}

/** Een nieuwe kluis voor een cloud (eerste stap "Jij en je adres"); gooit een fout in gewone taal. */
export function cloudConfig(b: CloudInput): AdminConfig {
  const mode = b.domainMode ?? "own";
  const domain = normalizeDomain(b.domain, mode);
  if (!/^[a-z0-9._+-]+$/i.test(b.mailbox ?? "")) throw new Error("Vul het deel vóór de @ in, zoals rene");
  if ((b.appPassword ?? "").length < 10) throw new Error("Kies een inlogwachtwoord van minstens 10 tekens");
  if (b.alertEmail && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(b.alertEmail)) throw new Error("Het meldadres is geen geldig e-mailadres");
  if (b.alertEmail?.endsWith("@" + domain)) throw new Error("Kies voor meldingen een adres buiten je eigen domein, zodat een melding je ook bereikt als je mail stuk is");
  const { masterKey, herstel } = nieuweSleutels();
  return {
    cluster: domain.split(".")[0].replace(/[^a-z0-9-]/g, "").slice(0, 20) || "eigen",
    nodeId: "beheer", kind: "data", masterKey, clusterPort: 7946, advertise: { clusterUrl: "" }, seeds: [], domain,
    stores: [], providers: {}, dns: [],
    image: { ref: "ghcr.io/renevanes/eigen-cloud:latest", caddyRef: "ghcr.io/renevanes/eigen-caddy:latest" } as AdminConfig["image"],
    appEnv: { MAIL_DOMAINS: domain, MAIL_FROM: `${b.mailbox}@${domain}`, HOSTNAME_FQDN: `mail.${domain}`, NODE_ENV: "production" },
    policy: adminPolicy([]),
    console: { step: "sleutel", done: false, keyConfirmed: false, herstel, appPasswordHash: maakSlot(b.appPassword, "scrypt"), alertEmail: b.alertEmail ?? "", domainMode: mode },
  };
}

/** Een kluis voor wie een cloud bij een aanbieder neemt: het adres komt later (POST /api/setup/cloud), dus tot die tijd is het er een zonder cloud. */
export function klantConfig(): AdminConfig {
  const c = dienstConfig();
  return { ...c, console: { ...c.console, step: "klant" } };
}

/** Een kluis alleen voor de Eigen Cloud Dienst (aanbieder worden zonder eigen cloud). */
export function dienstConfig(): AdminConfig {
  const { masterKey, herstel } = nieuweSleutels();
  return {
    cluster: "eigen", nodeId: "beheer", kind: "data", masterKey, clusterPort: 7946, advertise: { clusterUrl: "" }, seeds: [],
    stores: [], providers: {}, dns: [],
    image: { ref: "ghcr.io/renevanes/eigen-cloud:latest", caddyRef: "ghcr.io/renevanes/eigen-caddy:latest" } as AdminConfig["image"],
    appEnv: { NODE_ENV: "production" },
    policy: adminPolicy([]),
    console: { step: "sleutel", done: false, keyConfirmed: false, herstel, alleenDienst: true },
  };
}
