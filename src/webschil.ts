/**
 * De lijsten die de webapp nodig heeft, uit de bestanden zelf: welke onderdelen er zijn (/features/lijst.js) en wat de app
 * zonder verbinding nodig heeft (bovenaan /sw.js). Zo hoeft niemand ze bij te houden, en botsen twee wijzigingen er niet op.
 * De naam van de offline verzameling volgt uit de inhoud: wijzigt er iets, dan halen browsers vanzelf de nieuwe app op.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { alsBlok } from "./alsblok.js";
import { BASIS, taalVan, vertaalBestand } from "./taal/index.js";

const VAST = ["/index.html", "/style.css", "/app.js", "/icon.svg"];
const LIJST = "/features/lijst.js", UIT = "/uitbreidingen/";

export function webSchil(root: string, taal = BASIS) {
  const map = (naam: string, soort: RegExp) => fs.readdirSync(path.join(root, naam)).filter((f) => soort.test(f)).sort().map((f) => `/${naam}/${f}`);
  const lees = (bestand: string) => {
    const data = fs.readFileSync(path.join(root, bestand));
    return taal !== BASIS && /\.(js|html)$/.test(bestand) ? Buffer.from(vertaalBestand(taal, `web${bestand}`, data.toString())) : data;
  };
  const features = map("features", /\.js$/);
  const lijst = features.filter((f) => /^export const onderdeel\b/m.test(lees(f).toString()))
    .map((f) => { const naam = path.basename(f, ".js"); return `export { onderdeel as ${naam} } from "./${naam}.js";\n`; }).join("");
  const inhoud = new Map<string, Buffer | string>([...VAST, ...map("schermen", /\.js$/), ...features, ...map("shared", /\.(js|css)$/), ...map("fonts", /\.woff2$/)].map((f) => [f, lees(f)]));
  inhoud.set(LIJST, lijst);
  // Uitbreidingen laden pas als ze aan staan (web/features/uitbreidingen.js); per onderdeel staat hier wat er dan bewaard wordt.
  const extra = !fs.existsSync(path.join(root, UIT)) ? [] : (fs.readdirSync(path.join(root, UIT), { recursive: true }) as string[]).map((f) => UIT + f.replaceAll(path.sep, "/"))
    .filter((f) => /\.(js|css|json|wasm)$/.test(f)).sort();
  const uitbreidingen: Record<string, string[]> = {};
  for (const f of extra) (uitbreidingen[/^[a-z-]+/.exec(f.slice(UIT.length))?.[0] ?? ""] ??= []).push(f);
  const hash = crypto.createHash("sha256");
  for (const [naam, data] of [...inhoud, ...extra.map((f) => [f, lees(f)] as const)]) hash.update(`${naam}\0${data.length}\0`).update(data);
  const schil = { naam: `eigen-shell-${hash.digest("hex").slice(0, 16)}`, bestanden: ["/", ...inhoud.keys()], uitbreidingen };
  const werker = ["/sw.js", "/sw-wachtrij.js", "/sw-zoeken.js"].map(lees).join("\n"), slot = `${alsBlok(lees("/shared/slotvak.js").toString())}\n${lees("/sw-slot.js")}`;
  return { lijst, schil, sw: `self.EIGEN_SCHIL = ${JSON.stringify(schil)};\n${werker}\n${slot}` };
}

export function webSchilRoutes(app: FastifyInstance, root: string) {
  // Per taal een eigen verzameling: kiest iemand een andere taal, dan haalt de browser vanzelf die schermen op.
  const klaar = new Map<string, ReturnType<typeof webSchil>>();
  const schil = (taal: string) => { let s = klaar.get(taal); if (!s) klaar.set(taal, (s = webSchil(root, taal))); return s; };
  schil(BASIS);
  for (const [url, welke] of [[LIJST, "lijst"], ["/sw.js", "sw"]] as const)
    app.get(url, async (req, reply) => reply.type("text/javascript; charset=utf-8").header("Cache-Control", "public, max-age=0").header("Vary", "Accept-Language, Cookie").send(schil(taalVan(req))[welke]));
}
