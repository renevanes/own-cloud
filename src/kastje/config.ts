/**
 * De instellingen van een cloud die thuis op een kastje draait (kastje/LEESMIJ.md): één server, zonder domein, zonder aanbieder en zonder internet te
 * werken. Hij is alleen op je eigen netwerk te vinden, dus er komt geen mail binnen en er gaat ook niets vanzelf de deur uit.
 */
import crypto from "node:crypto";
import { PROFIELEN } from "../cluster/bewaarschema.js";
import { DEFAULT_POLICY, type ClusterConfig } from "../cluster/config.js";
import { nieuweSleutels } from "../console/herstelsleutel.js";
import { maakSlot } from "../slot.js";

/** Een kastje heeft geen domein. ".internal" is wereldwijd vrijgehouden voor thuis: zo'n adres bestaat op internet nooit. */
export const THUISDOMEIN = "thuis.internal";

/** Een schijf thuis is een keer vol: na dertig dagen blijft er één back-up per maand. De eigenaar verandert dat bij Back-ups. */
const BACKUPS = JSON.stringify({ standaard: PROFIELEN.find((p) => p.id === "jaar")!.schema });

export interface Kastje {
  /** Wat er op papier hoort (console/herstelsleutel.ts). Hier staat hij naast de hoofdsleutel, die net zoveel opent: zo kan de eigenaar hem later nog eens bekijken. */
  sleutel?: string;
}

/** Het stukje voor het apenstaartje: een naam zonder accenten en spaties. */
export const adresNaam = (naam: string) => naam.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().split(/\s+/)[0].replace(/[^a-z0-9._-]/g, "").slice(0, 30) || "ik";

export function kastjeConfig(b: { naam: string; wachtwoord: string }, nu = Date.now()): ClusterConfig & { kastje: Kastje } {
  const { masterKey, herstel } = nieuweSleutels(nu), adres = `${adresNaam(b.naam)}@${THUISDOMEIN}`;
  return {
    cluster: "thuis", nodeId: `n-${crypto.randomBytes(3).toString("hex")}`, kind: "data", masterKey, clusterPort: 7946,
    advertise: { clusterUrl: "http://127.0.0.1:7946" }, seeds: [], bootstrapLeader: true, bootstrapTerm: 0, opvolging: nu,
    stores: [], providers: {}, dns: [],
    image: { ref: "ghcr.io/renevanes/eigen-cloud:latest", caddyRef: "ghcr.io/renevanes/eigen-caddy:latest" } as ClusterConfig["image"],
    selfInfo: { provider: "manual", region: "thuis" },
    initialSettings: { mail_from: adres, owner_name: b.naam.trim(), password_hash: maakSlot(b.wachtwoord, "scrypt"), backup_schema: BACKUPS },
    appEnv: { MAIL_DOMAINS: THUISDOMEIN, MAIL_FROM: adres, HOSTNAME_FQDN: `mail.${THUISDOMEIN}`, NODE_ENV: "production", DISABLE_SMTP: "1", DISABLE_IMAP: "1" },
    policy: { ...DEFAULT_POLICY, minDataNodes: 1, witnesses: 0, autoHeal: false },
    kastje: { sleutel: herstel.sleutel },
  };
}
