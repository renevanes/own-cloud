/**
 * Mijn cloud opzetten, bekijken of opnieuw starten; zie MIJN-CLOUD.md. Draait in GitHub ("Mijn cloud"), of zelf:
 *
 *   UPCLOUD_TOKEN=… CLOUD_WACHTWOORD=… CLOUD_DOMEIN=… npm run mijn-cloud -- opzetten|status|bijwerken|herstarten|opnieuw|back-up|hersteltest|hersteltest-upcloud|firewall-open|firewall-dicht|naar-scaleway|naar-upcloud
 *
 * De logboeken van GitHub zijn openbaar: er komen geen adressen, IP-adressen of sleutels in.
 */
import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Actie } from "../src/console/mijncloud-basis.js";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "mijn-cloud-"));
const { mijnCloud } = await import("../src/console/mijncloud.js"), { haalPasje, meldUitslag, metPasje } = await import("../src/console/metpasje.js");

const env = (k: string) => process.env[k]?.trim() || "";
const actie = process.argv[2] ?? "status";
const verberg = (s: string) => {
  for (const k of ["UPCLOUD_TOKEN", "DESEC_TOKEN", "CLOUD_WACHTWOORD", "NOODSLEUTEL", "SCALEWAY_ACCESS_KEY", "SCALEWAY_SECRET_KEY", "HCLOUD_TOKEN", "DNS_DESEC", "DNS_OVH", "CLOUD_ADRES", "CLOUD_DOMEIN"]) if (env(k)) s = s.split(env(k)).join("•••");
  const zone = env("CLOUD_ADRES").split(".").slice(1).join(".");
  if (zone) s = s.split(zone).join("•••");
  // Foutmeldingen van opslag kunnen een bucketnaam, bestandspad of het antwoord van de aanbieder bevatten.
  s = s.replace(/<(\?xml|Error)[^]*/, "•••").replace(/eigen-cloud-(backup|tweede|werk)-[\w-]+/g, "•••").replace(/\b(PUT|GET|HEAD|DELETE|LIST) \S+/g, "$1 •••");
  return s.replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "•••").replace(/[a-z0-9.-]+\.(dedyn\.io|upcloudobjects\.com|scw\.cloud)/gi, "•••");
};
/**
 * Wat je voor de DNS-regel nodig hebt (IP-adres, nameservers van het domein, waar de naam nu heen wijst), versleuteld met de
 * openbare sleutel uit LEES_SLEUTEL (RSA, SPKI in base64). Alleen wie de geheime sleutel heeft, kan de regel lezen.
 */
async function dnsGegevens(ip: string, domein: string, reserveIp?: string) {
  const key = crypto.createPublicKey({ key: Buffer.from(env("LEES_SLEUTEL"), "base64"), format: "der", type: "spki" });
  const regel = (naam: string, waarde: string) => console.log(`versleuteld ${naam} ${crypto.publicEncrypt({ key, oaepHash: "sha256" }, Buffer.from(waarde.slice(0, 180))).toString("base64")}`);
  regel("ip", ip);
  if (reserveIp) regel("reserve", reserveIp);
  regel("nu", (await dns.resolve4(`cloud.${domein}`).catch((e) => [String(e.code)])).join(" "));
  regel("ipv6", (await dns.resolve6(`cloud.${domein}`).catch((e) => [String(e.code)])).join(" "));
  for (let zone = domein; zone.includes("."); zone = zone.slice(zone.indexOf(".") + 1)) {
    const ns = await dns.resolveNs(zone).catch(() => []);
    if (ns.length) { regel("nameservers", `${zone}: ${ns.join(" ")}`); break; }
  }
}
/** Een langere tekst voor wie de geheime sleutel heeft: elke regel in stukken die in één RSA-blok passen, aangevuld tot vaste lengte. */
function leesbaarVoorEigenaar(naam: string, regels: string[]) {
  const key = crypto.createPublicKey({ key: Buffer.from(env("LEES_SLEUTEL"), "base64"), format: "der", type: "spki" });
  const alles = Buffer.from(regels.join("\n") || "alles in orde");
  // Altijd evenveel blokken, zodat ook het aantal niets zegt over wat er aan de hand is.
  for (let i = 0; i < 240; i++) console.log(`versleuteld ${naam} ${crypto.publicEncrypt({ key, oaepHash: "sha256" }, alles.subarray(i * 180, (i + 1) * 180)).toString("base64")}`);
}
let code = 0;
try {
  const acties: string[] = ["opzetten", "status", "bijwerken", "herstarten", "reserve-herstarten", "reserve-herstellen", "reserve-vervangen", "reserve-schone-schijf", "hoofd-schone-schijf", "hoofd-bijwerken", "servers-bijwerken", "opnieuw", "back-up", "hersteltest", "hersteltest-upcloud", "uitslag-melden", "terug-uit-upcloud", "firewall-open", "firewall-dicht", "vernieuwen", "oude-schijf-weg", "naar-scaleway", "naar-upcloud", "oude-server-weg", "formaat", "tweede-opslag", "werkopslag", "kopie-upcloud", "reserve", "reserve-upcloud", "overname-proef", "adres-volgt", "dns-vergelijken", "opslagsoorten", "verbruik-lezen", "back-ups-uitdunnen", "pasje-aan", "noodsleutel-aan"];
  if (!acties.includes(actie)) throw new Error(`Kies ${acties.join(", ")}`);
  if (!env("SCALEWAY_ACCESS_KEY") !== !env("SCALEWAY_SECRET_KEY")) throw new Error("Zet SCALEWAY_ACCESS_KEY en SCALEWAY_SECRET_KEY allebei, of geen van beide");
  const backup = env("SCALEWAY_ACCESS_KEY") && env("SCALEWAY_SECRET_KEY") ? { accessKey: env("SCALEWAY_ACCESS_KEY"), secretKey: env("SCALEWAY_SECRET_KEY") } : undefined;
  const pas = { domein: env("CLOUD_DOMEIN"), pasje: haalPasje, log: (s: string) => console.log(verberg(s)) };
  // De uitslag van een eerdere hersteltest alsnog in de app zetten. Uit het bestand van GitHub en niet uit de omgeving: die staat in het openbare logboek.
  const eerder = async () => {
    const uitslag = JSON.parse(JSON.parse(fs.readFileSync(env("GITHUB_EVENT_PATH"), "utf8")).inputs?.uitslag || "null");
    if (!uitslag) throw new Error("Vul bij 'uitslag' in wat er uit de test kwam; zie MIJN-CLOUD.md");
    return { draait: await meldUitslag(pas, uitslag) };
  };
  // Eerst zonder wachtwoord. Kent je cloud het pasje nog niet, dan zoals het altijd ging. NOOD: meteen met de sleutels, na goedkeuring in GitHub.
  const zonder = actie === "uitslag-melden" ? await eerder() : env("NOOD") === "true" ? null : await metPasje(actie, { ...pas, lees: !!env("LEES_SLEUTEL") });
  if (!zonder && actie === "hoofd-schone-schijf") throw new Error("Je cloud antwoordt niet, neemt het pasje niet aan of kent dit nog niet. Er is niets veranderd.");
  if (!zonder && !env("NOODSLEUTEL") && !env("CLOUD_WACHTWOORD")) throw new Error("Je cloud antwoordt niet of neemt het pasje niet aan. Kies het opnieuw met 'noodgeval' aangevinkt; GitHub vraagt dan eerst de goedkeuring van de eigenaar.");
  const r = zonder ? { domein: null, wachtOpDns: false, ip: undefined, reserveIp: undefined, ...zonder } : await mijnCloud(actie as Actie, {
    repo: env("GITHUB_REPOSITORY") && env("GITHUB_REPOSITORY_ID") ? { repo: env("GITHUB_REPOSITORY"), id: env("GITHUB_REPOSITORY_ID") } : undefined,
    upcloudToken: env("UPCLOUD_TOKEN"), desecToken: env("DESEC_TOKEN"), wachtwoord: env("CLOUD_WACHTWOORD"), noodsleutel: env("NOODSLEUTEL") || undefined, backup, hetznerToken: env("HCLOUD_TOKEN"),
    adres: env("CLOUD_ADRES") || undefined,
    dnsSleutels: env("DNS_DESEC") && env("DNS_OVH") ? { desec: env("DNS_DESEC"), ovh: env("DNS_OVH") } : undefined,
    domein: env("CLOUD_DOMEIN"), naam: env("CLOUD_NAAM"), regio: env("CLOUD_REGIO"),
    log: (s) => console.log(verberg(s)), metGezondheid: ["status", "reserve-herstellen"].includes(actie) && !!env("LEES_SLEUTEL"),
    ...(Number(env("GITHUB_RUN_ID")) ? { meld: (u) => meldUitslag(pas, { ...u, run: Number(env("GITHUB_RUN_ID")) }) } : {}),
  });
  if (r.gezondheid) leesbaarVoorEigenaar("gezondheid", r.gezondheid);
  if (env("LEES_SLEUTEL") && r.ip && r.domein) await dnsGegevens(r.ip, r.domein, r.reserveIp);
  if (actie !== "status" && !r.draait && !r.wachtOpDns) code = 1;
} catch (e) {
  console.log(`✗ ${verberg((e as Error).message)}`);
  // Wat er bij de hersteltest precies misging, kan namen uit je bestanden bevatten.
  const details = (e as { details?: string[] }).details;
  if (details && env("LEES_SLEUTEL")) leesbaarVoorEigenaar("gezondheid", details);
  code = 1;
} finally {
  fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true });
}
process.exit(code);
