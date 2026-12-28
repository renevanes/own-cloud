/**
 * De lijsten die de webapp nodig heeft, uit de bestanden zelf: welke onderdelen er zijn (/features/lijst.js) en wat de app
 * zonder verbinding nodig heeft (bovenaan /sw.js). Zo hoeft niemand ze bij te houden, en botsen twee wijzigingen er niet op.
 * De naam van de offline verzameling volgt uit de inhoud: wijzigt er iets, dan halen browsers vanzelf de nieuwe app op.
 *
 * Snel openen: de beginpagina noemt alle losse bestanden meteen (modulepreload), zodat de browser ze niet laag voor laag hoeft te ontdekken, en in
 * de kop `X-Eigen-Schil` staat de naam van de verzameling. Heeft een toestel precies die al, dan haalt sw.js de rest niet nog eens op.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { alsBlok } from "./alsblok.js";
import { BASIS, taalVan, vertaalBestand } from "./taal/index.js";

const VAST = ["/index.html", "/style.css", "/app.js", "/icon.svg", "/yjs/yjs.mjs"];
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
  inhoud.set("/index.html", String(inhoud.get("/index.html")).replace("</head>", `${modules(inhoud).map((f) => `<link rel="modulepreload" href="${f}">`).join("")}</head>`));
  // Uitbreidingen laden pas als ze aan staan (web/features/uitbreidingen.js); per onderdeel staat hier wat er dan bewaard wordt.
  const extra = !fs.existsSync(path.join(root, UIT)) ? [] : (fs.readdirSync(path.join(root, UIT), { recursive: true }) as string[]).map((f) => UIT + f.replaceAll(path.sep, "/"))
    .filter((f) => /\.(js|css|json|wasm)$/.test(f)).sort();
  const uitbreidingen: Record<string, string[]> = {};
  for (const f of extra) (uitbreidingen[/^[a-z-]+/.exec(f.slice(UIT.length))?.[0] ?? ""] ??= []).push(f);
  const hash = crypto.createHash("sha256");
  for (const [naam, data] of [...inhoud, ...extra.map((f) => [f, lees(f)] as const)]) hash.update(`${naam}\0${data.length}\0`).update(data);
  // Waaraan een toestel ziet dat zijn verzameling heel is: tijdens een update kan een andere server er een ouder bestand tussen hebben gestopt.
  const heel = crypto.createHash("sha256"); for (const data of inhoud.values()) heel.update(data);
  const schil = { naam: `eigen-shell-${hash.digest("hex").slice(0, 16)}`, bestanden: ["/", ...inhoud.keys()], heel: heel.digest("hex"), uitbreidingen };
  const werker = ["/sw.js", "/sw-voorraad.js", "/sw-wachtrij.js", "/sw-zoeken.js"].map(lees).join("\n"), blok = (...f: string[]) => alsBlok(f.map((naam) => lees(`/shared/${naam}.js`)).join("\n"));
  return { lijst, schil, begin: String(inhoud.get("/index.html")), sw: `self.EIGEN_SCHIL = ${JSON.stringify(schil)};\n${werker}\n${blok("verschil", "tekstverschil")}\n${blok("slotvak")}\n${lees("/sw-slot.js")}` };
}

/** Alles wat app.js nodig heeft, direct of via een ander bestand; wat het dichtst bij staat eerst. */
function modules(inhoud: Map<string, Buffer | string>) {
  const uit = new Set(["/app.js"]);
  for (const f of uit) for (const m of String(inhoud.get(f)).matchAll(/^(?:import|export)\b(?:[^;"'`]*\bfrom)?\s*"([./][^"]+)"/gm)) { const doel = path.posix.join(path.posix.dirname(f), m[1].startsWith("/") ? path.posix.relative(path.posix.dirname(f), m[1]) : m[1]); if (inhoud.has(doel)) uit.add(doel); }
  return [...uit];
}

/** Aanroepen vóór taalSchermen: de beginpagina komt altijd hiervandaan. */
export function webSchilRoutes(app: FastifyInstance, root: string) {
  // Per taal een eigen verzameling: kiest iemand een andere taal, dan haalt de browser vanzelf die schermen op.
  const klaar = new Map<string, ReturnType<typeof webSchil> & { op: number }>();
  // Wie aan de app werkt wijzigt bestanden terwijl de server draait; in het echt zitten ze vast in de versie.
  const gewijzigd = () => (process.env.NODE_ENV === "production" ? 0 : Math.max(...(fs.readdirSync(root, { recursive: true }) as string[]).map((f) => fs.statSync(path.join(root, f)).mtimeMs)));
  const schil = (taal: string) => { const op = gewijzigd(); let s = klaar.get(taal); if (s?.op !== op) klaar.set(taal, (s = { ...webSchil(root, taal), op })); return s!; };
  schil(BASIS);
  const kop = (reply: FastifyReply) => reply.header("Cache-Control", "public, max-age=0").header("Vary", "Accept-Language, Cookie");
  for (const [url, welke] of [[LIJST, "lijst"], ["/sw.js", "sw"]] as const)
    app.get(url, async (req, reply) => kop(reply).type("text/javascript; charset=utf-8").send(schil(taalVan(req))[welke]));
  app.addHook("onRequest", async (req, reply) => {
    if (!["GET", "HEAD"].includes(req.method) || !/^\/(?:index\.html)?(?:\?|$)/.test(req.url)) return;
    const taal = taalVan(req), { begin, schil: { naam } } = schil(taal), etag = `"${taal}-${naam}"`;
    kop(reply).header("ETag", etag).header("X-Eigen-Schil", naam);
    return req.headers["if-none-match"] === etag ? reply.code(304).send() : reply.type("text/html; charset=utf-8").send(begin);
  });
}
