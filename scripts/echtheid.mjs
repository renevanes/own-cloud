/**
 * Het echtheidskenmerk van een uitgave maken (src/cluster/uitgave.ts, TRUST.md "Is een versie echt?"). Alleen voor de taak "onderteken" in
 * .github/workflows/ci.yml. Gebruikt niets van buiten Node: de volgende stap in die taak heeft de sleutel, dus er hoort hier geen code van anderen.
 *   node scripts/echtheid.mjs tekst ghcr.io/renevanes 1.275 <commit> <map>   wat er precies bij deze versie hoort → <map>/kenmerk.txt
 *   scripts/echt-ondertekenen.sh <map>                                       de handtekening → <map>/handtekening
 *   node scripts/echtheid.mjs pasje <map>                                    de verklaring van GitHub → <map>/pasje
 *   node scripts/echtheid.mjs bundel <map>                                   alles samen, voor oras → <map>/annotaties.json
 * Lukt één van de twee bewijzen niet, dan is het andere genoeg; bij `bundel` moet er minstens één zijn.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SOORTEN = "application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json", KOP = "nl.eigencloud.echt";
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const wacht = (ms) => new Promise((r) => setTimeout(r, ms));
async function nogEens(doe, keer = 4) {
  for (let i = 1; ; i++) try { return await doe(); } catch (e) { if (i >= keer) throw e; await wacht(i * Number(process.env.NOGEENS_WACHT ?? 10) * 1000); }
}
const haal = async (url, kop = {}) => {
  const r = await fetch(url, { headers: kop, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`${new URL(url).host} antwoordt ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
};

/** De vingerafdruk van een pakket met zijn versienummer, zelf uitgerekend, en alleen als het bij deze commit hoort. */
async function vingerafdruk(naam, versie, commit) {
  const [host, ...rest] = naam.split("/"), repo = rest.join("/"), basis = process.env.EIGEN_REGISTRY || `https://${host}`;
  const token = JSON.parse(String(await haal(`${basis}/token?service=${host}&scope=repository:${repo}:pull`))).token;
  const b = await haal(`${basis}/v2/${repo}/manifests/v${versie}`, { accept: SOORTEN, authorization: `Bearer ${token}` }), a = JSON.parse(String(b)).annotations ?? {};
  if (a["org.opencontainers.image.version"] !== versie || a["org.opencontainers.image.revision"] !== commit) throw new Error(`${naam}:v${versie} hoort niet bij deze commit`);
  return `sha256:${sha(b)}`;
}

/** Precies deze vorm, met een regeleinde aan het eind: een server leest hem letterlijk zo (VORM in uitgave.ts). */
export async function maakTekst(naam, versie, commit, nu = new Date()) {
  if (!/^\d+(\.\d+)+$/.test(versie) || !/^[0-9a-f]{40}$/.test(commit)) throw new Error("Geef een versie en een commit");
  const [server, web] = [await nogEens(() => vingerafdruk(`${naam}/eigen-cloud`, versie, commit)), await nogEens(() => vingerafdruk(`${naam}/eigen-caddy`, versie, commit))];
  return `eigen-cloud-servers 1\nversie ${versie}\ncommit ${commit}\nserver ${server}\nwebserver ${web}\ngemaakt ${nu.toISOString().replace(/\.\d+Z$/, "Z")}\n`;
}

/** GitHub verklaart dat deze taak, op main, deze ene tekst maakte. */
export async function haalPasje(tekst, env = process.env) {
  const url = env.ACTIONS_ID_TOKEN_REQUEST_URL, sleutel = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!url || !sleutel) throw new Error("Deze taak mag geen pasje vragen (id-token: write)");
  return nogEens(async () => {
    const v = JSON.parse(String(await haal(`${url}&audience=${encodeURIComponent(`eigen-cloud-uitgave:${sha(tekst)}`)}`, { authorization: `Bearer ${sleutel}` }))).value;
    if (typeof v !== "string") throw new Error("GitHub gaf geen pasje");
    return v;
  });
}

/** Wat er in de registry bij het kenmerk komt te staan. */
export function bundel(tekst, handtekening, pasje) {
  if (!handtekening && !pasje) throw new Error("Geen van beide bewijzen is gelukt; zo zou geen enkele server deze versie installeren");
  return { $manifest: { [KOP]: tekst, ...(handtekening ? { [`${KOP}.handtekening`]: handtekening } : {}), ...(pasje ? { [`${KOP}.github`]: pasje } : {}),
    "org.opencontainers.image.version": /^versie (.+)$/m.exec(tekst)[1], "org.opencontainers.image.revision": /^commit (.+)$/m.exec(tekst)[1] } };
}

if (import.meta.main ?? process.argv[1]?.endsWith("echtheid.mjs")) {
  const [wat, ...a] = process.argv.slice(2), lees = (map, f) => { try { return fs.readFileSync(path.join(map, f), "utf8"); } catch { return ""; } };
  if (wat === "tekst") { const t = await maakTekst(a[0], a[1], a[2]); fs.mkdirSync(a[3], { recursive: true }); fs.writeFileSync(path.join(a[3], "kenmerk.txt"), t); process.stdout.write(t); }
  else if (wat === "pasje") {
    try { fs.writeFileSync(path.join(a[0], "pasje"), await haalPasje(fs.readFileSync(path.join(a[0], "kenmerk.txt"), "utf8")), { mode: 0o600 }); console.log("De verklaring van GitHub is er"); }
    catch (e) { console.log(`::warning::De verklaring van GitHub lukte niet (${e.message}). Deze versie heeft alleen onze eigen handtekening.`); }
  } else if (wat === "bundel") fs.writeFileSync(path.join(a[0], "annotaties.json"), JSON.stringify(bundel(lees(a[0], "kenmerk.txt"), lees(a[0], "handtekening").trim(), lees(a[0], "pasje").trim())));
  else { console.error("Kies tekst, pasje of bundel"); process.exit(1); }
}
