/**
 * Mijn cloud opzetten, bekijken of opnieuw starten; zie MIJN-CLOUD.md. Draait in GitHub ("Mijn cloud"), of zelf:
 *
 *   UPCLOUD_TOKEN=… DESEC_TOKEN=… CLOUD_WACHTWOORD=… npm run mijn-cloud -- opzetten|status|opnieuw
 *
 * De logboeken van GitHub zijn openbaar: er komen geen adressen, IP-adressen of sleutels in.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "mijn-cloud-"));
const { mijnCloud } = await import("../src/console/mijncloud.js");

const env = (k: string) => process.env[k]?.trim() || "";
const actie = process.argv[2] ?? "status";
const verberg = (s: string) => {
  for (const k of ["UPCLOUD_TOKEN", "DESEC_TOKEN", "CLOUD_WACHTWOORD", "CLOUD_DOMEIN"]) if (env(k)) s = s.split(env(k)).join("•••");
  return s.replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "•••").replace(/[a-z0-9.-]+\.(dedyn\.io|upcloudobjects\.com)/gi, "•••");
};
let code = 0;
try {
  if (actie !== "opzetten" && actie !== "status" && actie !== "opnieuw") throw new Error("Kies opzetten, status of opnieuw");
  const r = await mijnCloud(actie, {
    upcloudToken: env("UPCLOUD_TOKEN"), desecToken: env("DESEC_TOKEN"), wachtwoord: env("CLOUD_WACHTWOORD"),
    domein: env("CLOUD_DOMEIN"), naam: env("CLOUD_NAAM"), regio: env("CLOUD_REGIO"), eigenaar: env("GITHUB_REPOSITORY_OWNER"),
    log: (s) => console.log(verberg(s)),
  });
  if (actie !== "status" && !r.draait) code = 1;
} catch (e) {
  console.log(`✗ ${verberg((e as Error).message)}`);
  code = 1;
} finally {
  fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true });
}
process.exit(code);
