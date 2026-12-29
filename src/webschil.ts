/**
 * De webapp zoals hij naar een toestel gaat: welke onderdelen er zijn (/features/lijst.js), alles samengevoegd in een paar bestanden (webbundel.ts), en
 * wat de app zonder verbinding nodig heeft (bovenaan /sw.js). Dat komt uit de bestanden zelf, dus niemand hoeft het bij te houden en twee wijzigingen
 * botsen er niet op. De naam van de offline verzameling volgt uit de inhoud: wijzigt er iets, dan halen browsers vanzelf de nieuwe app op.
 *
 * Snel openen: in de kop `X-Eigen-Schil` staat de naam van de verzameling. Heeft een toestel precies die al, dan haalt sw.js de rest niet nog eens op.
 * Wie al is ingelogd krijgt in de pagina ook alvast te horen wat de app als eerste gaat vragen (VOORUIT), zodat dat tegelijk met de app binnenkomt. Een gast niet: die krijgt
 * een eigen scherm en mag die dingen niet zien.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { alsBlok } from "./alsblok.js";
import { tokenFrom, tokenUser } from "./auth.js";
import { regels } from "./inlogregels.js";
import { BASIS, TALEN, taalVan, vertaalBestand } from "./taal/index.js";
import { bundel, type Bestanden, type Bundel } from "./webbundel.js";

const VAST = ["/index.html", "/style.css", "/app.js", "/icon.svg", "/yjs/yjs.mjs"];
const WERKER = ["/sw.js", "/sw-voorraad.js", "/sw-wachtrij.js", "/sw-zoeken.js"], SLOT = "/sw-slot.js";
const LIJST = "/features/lijst.js", STUKKEN = "/stukken/lijst.js", UIT = "/uitbreidingen/";
/** Wat de app bij het openen altijd vraagt (boot in web/schermen/inloggen.js). Alleen op "/": /index.html moet voor iedereen gelijk zijn (`heel`). */
const VOORUIT = ["/api/me", "/api/postvakken", "/api/omgevingen", "/api/stand"].map((u) => `<link rel="preload" href="${u}" as="fetch" crossorigin>`).join("");

export async function webSchil(root: string, taal = BASIS) {
  const map = (naam: string, soort: RegExp) => fs.readdirSync(path.join(root, naam)).filter((f) => soort.test(f)).sort().map((f) => `/${naam}/${f}`);
  const features = map("features", /\.js$/), stukken = fs.existsSync(path.join(root, "stukken")) ? map("stukken", /\.js$/) : [], letters = map("fonts", /\.woff2$/), app = [...VAST, ...map("schermen", /\.js$/), ...features, ...stukken, ...map("shared", /\.(js|css)$/), ...letters];
  // Uitbreidingen laden pas als ze aan staan (web/features/uitbreidingen.js); per onderdeel staat hier wat er dan bewaard wordt.
  const extra = !fs.existsSync(path.join(root, UIT)) ? [] : (fs.readdirSync(path.join(root, UIT), { recursive: true }) as string[]).map((f) => UIT + f.replaceAll(path.sep, "/"))
    .filter((f) => /\.(js|css|json|wasm)$/.test(f)).sort();
  // Alles vertalen kost een kleine server 4 tot 6 seconden. Elk bestand daarom één keer, en met een adempauze ertussen: anders staat de cloud zolang stil voor iedereen.
  const gelezen = new Map<string, Buffer>(), lees = (bestand: string) => {
    const data = gelezen.get(bestand); if (!data) throw new Error(`${bestand} is niet ingelezen`);
    return data;
  };
  let begin = performance.now();
  for (const f of new Set([...app, ...extra, ...WERKER, SLOT])) {
    const data = fs.readFileSync(path.join(root, f));
    gelezen.set(f, taal !== BASIS && /\.(js|html)$/.test(f) ? Buffer.from(vertaalBestand(taal, `web${f}`, data.toString())) : data);
    if (performance.now() - begin > 15) { await new Promise((r) => setImmediate(r)); begin = performance.now(); }
  }
  const lijstVan = (bestanden: string[], wat: string) => bestanden.filter((f) => new RegExp(`^export const ${wat}\\b`, "m").test(lees(f).toString()))
    .map((f) => { const naam = path.basename(f, ".js"); return `export { ${wat} as ${naam} } from "./${naam}.js";\n`; }).join("");
  const lijst = lijstVan(features, "onderdeel"), stuklijst = lijstVan(stukken, "stuk");
  const alles: Bestanden = new Map(app.map((f) => [f, lees(f)]));
  alles.set(LIJST, lijst); alles.set(STUKKEN, stuklijst);
  const uitbreidingen: Record<string, string[]> = {};
  for (const f of extra) (uitbreidingen[/^[a-z-]+/.exec(f.slice(UIT.length))?.[0] ?? ""] ??= []).push(f);
  // Lukt samenvoegen niet, dan gaat de app zoals hij in web/ staat: trager, maar hij opent.
  const b: Bundel = await bundel(alles, new Map(extra.map((f) => [f, lees(f)]))).catch((e: Error) => {
    console.error("De webapp samenvoegen lukte niet, hij gaat nu als losse bestanden:", e.message);
    return { bestanden: alles, uitbreidingen: new Map(), kaart: Buffer.alloc(0), app: "" };
  });
  // Wat er in de pagina zelf los staat, of pas later nodig is, gaat er ongewijzigd bij.
  const los = ["/icon.svg", "/yjs/yjs.mjs", "/shared/begin.js", "/shared/deelscherm.css", ...letters], inhoud: Bestanden = new Map([...b.bestanden, ...los.filter((f) => alles.has(f)).map((f) => [f, alles.get(f)!] as const)]);
  const hash = crypto.createHash("sha256");
  for (const [naam, data] of [...inhoud, ...extra.map((f) => [f, b.uitbreidingen.get(f) ?? lees(f)] as const)]) hash.update(`${naam}\0${data.length}\0`).update(data);
  // Waaraan een toestel ziet dat zijn verzameling heel is: tijdens een update kan een andere server er een ouder bestand tussen hebben gestopt.
  const heel = crypto.createHash("sha256"); for (const data of inhoud.values()) heel.update(data);
  const schil = { naam: `eigen-shell-${hash.digest("hex").slice(0, 16)}`, bestanden: ["/", ...inhoud.keys()], heel: heel.digest("hex"), uitbreidingen };
  const werker = WERKER.map(lees).join("\n"), blok = (...f: string[]) => alsBlok(f.map((naam) => lees(`/shared/${naam}.js`)).join("\n"));
  return { lijst, stuklijst, schil, begin: String(inhoud.get("/index.html")), app: b.app, kaart: b.kaart, gemaakt: new Map([...b.bestanden, ...b.uitbreidingen]), sw: `self.EIGEN_SCHIL = ${JSON.stringify(schil)};\n${werker}\n${blok("verschil", "tekstverschil")}\n${blok("slotvak")}\n${lees(SLOT)}` };
}

type Schil = Awaited<ReturnType<typeof webSchil>>;
const WEB = path.resolve(import.meta.dirname, "../web");
// Per taal een eigen verzameling: kiest iemand een andere taal, dan haalt de browser vanzelf die schermen op.
const klaar = new Map<string, { op: number; schil: Promise<Schil> }>();
// Wie aan de app werkt wijzigt bestanden terwijl de server draait; in het echt zitten ze vast in de versie.
const gewijzigd = (root: string) => (process.env.NODE_ENV === "production" ? 0 : Math.max(...(fs.readdirSync(root, { recursive: true }) as string[]).map((f) => fs.statSync(path.join(root, f)).mtimeMs)));
export function schilVan(taal: string, root = WEB): Promise<Schil> {
  const op = gewijzigd(root), sleutel = `${root} ${taal}`, al = klaar.get(sleutel); if (al?.op === op) return al.schil;
  const schil = webSchil(root, taal); klaar.set(sleutel, { op, schil }); schil.catch(() => klaar.delete(sleutel));
  return schil;
}

/** De app in elke taal alvast maken, één voor één. */
async function klaarzetten(root: string) { for (const taal of TALEN) await schilVan(taal, root).catch(() => {}); }

const SOORT: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
/** Aanroepen vóór taalSchermen: de pagina en alles wat is samengevoegd komt altijd hiervandaan. */
export function webSchilRoutes(app: FastifyInstance, root: string) {
  const kop = (reply: FastifyReply) => reply.header("Cache-Control", "public, max-age=0").header("Vary", "Accept-Language, Cookie");
  if (process.env.NODE_ENV === "production") app.addHook("onReady", async () => { void klaarzetten(root); }); // dan hoeft de eerste bezoeker er niet op te wachten
  for (const [url, welke] of [[LIJST, "lijst"], [STUKKEN, "stuklijst"], ["/sw.js", "sw"]] as const)
    app.get(url, async (req, reply) => kop(reply).type("text/javascript; charset=utf-8").send((await schilVan(taalVan(req), root))[welke]));
  app.addHook("onRequest", async (req, reply) => {
    const pad = req.url.split("?")[0], pagina = pad === "/" || pad === "/index.html";
    if (!["GET", "HEAD"].includes(req.method) || !pagina && !/^\/(app\.js|style\.css|bundel\/.+|uitbreidingen\/.+\.js)$/.test(pad)) return;
    const taal = taalVan(req), { begin, gemaakt, schil: { naam } } = await schilVan(taal, root), stuk = pagina ? begin : gemaakt.get(pad); if (stuk === undefined) return;
    const wie = pad === "/" ? tokenUser(tokenFrom(req)) : null, vooruit = wie !== null && !regels.gasten.is(wie), etag = `"${taal}-${naam}${vooruit ? "-in" : ""}"`;
    kop(reply).header("ETag", etag); if (pagina) reply.header("X-Eigen-Schil", naam);
    if (req.headers["if-none-match"] === etag) return reply.code(304).send();
    return reply.type(`${SOORT[path.extname(pad) || ".html"]}; charset=utf-8`).send(vooruit ? begin.replace("</head>", `${VOORUIT}</head>`) : stuk);
  });
}
