/**
 * De lijsten die de webapp nodig heeft, uit de bestanden zelf: welke onderdelen er zijn (/features/lijst.js) en wat de app
 * zonder verbinding nodig heeft (bovenaan /sw.js). Zo hoeft niemand ze bij te houden, en botsen twee wijzigingen er niet op.
 * De naam van de offline verzameling volgt uit de inhoud: wijzigt er iets, dan halen browsers vanzelf de nieuwe app op.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";

const VAST = ["/index.html", "/style.css", "/app.js", "/icon.svg"];
const LIJST = "/features/lijst.js";

export function webSchil(root: string) {
  const map = (naam: string, soort: RegExp) => fs.readdirSync(path.join(root, naam)).filter((f) => soort.test(f)).sort().map((f) => `/${naam}/${f}`);
  const lees = (bestand: string) => fs.readFileSync(path.join(root, bestand));
  const features = map("features", /\.js$/);
  const lijst = features.filter((f) => /^export const onderdeel\b/m.test(lees(f).toString()))
    .map((f) => { const naam = path.basename(f, ".js"); return `export { onderdeel as ${naam} } from "./${naam}.js";\n`; }).join("");
  const inhoud = new Map<string, Buffer | string>([...VAST, ...features, ...map("shared", /\.(js|css)$/), ...map("fonts", /\.woff2$/)].map((f) => [f, lees(f)]));
  inhoud.set(LIJST, lijst);
  const hash = crypto.createHash("sha256");
  for (const [naam, data] of inhoud) hash.update(`${naam}\0${data.length}\0`).update(data);
  const schil = { naam: `eigen-shell-${hash.digest("hex").slice(0, 16)}`, bestanden: ["/", ...inhoud.keys()] };
  return { lijst, schil, sw: `self.EIGEN_SCHIL = ${JSON.stringify(schil)};\n${lees("/sw.js")}` };
}

export function webSchilRoutes(app: FastifyInstance, root: string) {
  const { lijst, sw } = webSchil(root);
  for (const [url, tekst] of [[LIJST, lijst], ["/sw.js", sw]])
    app.get(url, async (_req, reply) => reply.type("text/javascript; charset=utf-8").header("Cache-Control", "public, max-age=0").send(tekst));
}
