// taal: niet vertalen, want hier staan alleen stukjes code en meldingen voor het logboek; de teksten van de app zijn al vertaald als ze hier komen
/**
 * De webapp in een paar bestanden in plaats van honderden losse. De code blijft in losse bestanden staan (web/); de server plakt ze zelf aan elkaar als
 * iemand ze voor het eerst nodig heeft, dus er is geen aparte stap om te bouwen. Een telefoon heeft de app zo veel sneller open, en haalt na een update
 * één bestand op in plaats van alles stuk voor stuk na te vragen.
 *
 *   /app.js                 app.js met alles wat het nodig heeft
 *   /style.css, /bundel/…   de opmaak uit index.html, in dezelfde volgorde; opmaak die de server per cloud maakt (huisstijl) blijft op zijn plek
 *   /bundel/shared/x.js     een doorverwijzing: een uitbreiding gebruikt zo precies dezelfde shared/x.js als de app zelf, en niet een tweede met een eigen stand
 *
 * De losse bestanden blijven ook gewoon op te vragen: de kluis en andere pagina's gebruiken ze, en een toestel met een oudere versie van de app ook.
 */
import crypto from "node:crypto";
import { SourceMap } from "node:module";
import path from "node:path";
import zlib from "node:zlib";
import type * as Esbuild from "esbuild";

export type Bestanden = Map<string, Buffer | string>;
/** `app`: waaraan te zien is welke app.js iemand heeft. Hoort bij `kaart`, waarmee een plek in dat bestand terug te vinden is (plekken). */
export interface Bundel { bestanden: Bestanden; uitbreidingen: Bestanden; kaart: Buffer; app: string }

/** Waar een uitbreiding iets uit de app zelf haalt. */
const HAALT = /\b(from\s*|import\s*\(\s*|import\s*)"(\/(?!pdf\/|yjs\/|uitbreidingen\/)[^"]+\.js)"/g;
const OPMAAK = /(?:\s*<link rel="stylesheet" href="[^"]+">)+/g;
export const DOELEN = ["chrome100", "firefox104", "safari15.6"];
/** De naam waaronder app.js iets doorgeeft. Blijft gelijk zolang bestand en naam dat doen: een uitbreiding van een nieuwere versie past dan nog. */
const doorgeef = (bestand: string, naam: string) => `${bestand.slice(1, -3).replace(/\W/g, "_")}$${naam}`;

let esbuild: typeof Esbuild | undefined, bezig = 0, rust: NodeJS.Timeout | undefined;
/** esbuild draait als eigen programma ernaast; na een paar seconden rust mag dat weer weg. */
export async function metEsbuild<T>(werk: (e: typeof Esbuild) => Promise<T>): Promise<T> {
  clearTimeout(rust); bezig++;
  try { return await werk((esbuild ??= await import("esbuild"))); }
  finally { if (!--bezig) rust = setTimeout(() => void esbuild?.stop(), 5000).unref(); }
}

/** Leest alles uit `inhoud` en niets van de schijf. "/begin" is het bestand waar esbuild begint. */
const uitGeheugen = (inhoud: Bestanden, begin: string): Esbuild.Plugin => ({
  name: "web",
  setup(b) {
    b.onResolve({ filter: /.*/ }, ({ path: naam, importer, kind }) => {
      if (kind === "url-token") return { path: naam, external: true }; // plaatjes en letters in de opmaak
      const doel = kind === "entry-point" ? naam : path.posix.resolve(path.posix.dirname(importer), naam);
      if (/^\/(pdf|yjs|uitbreidingen)\//.test(doel)) return { path: doel, external: true };
      if (doel === "/begin" || inhoud.has(doel)) return { path: doel, namespace: "web" };
      return { errors: [{ text: `${importer} gebruikt ${naam}, en dat bestand is er niet` }] };
    });
    b.onLoad({ filter: /.*/, namespace: "web" }, ({ path: naam }) => ({ contents: naam === "/begin" ? begin : inhoud.get(naam)!, loader: naam.endsWith(".css") ? "css" : "js" }));
  },
});

/** `inhoud`: alle bestanden van de app per adres, al in de goede taal. `extra`: de bestanden van de uitbreidingen. */
export const bundel = (inhoud: Bestanden, extra: Bestanden) => metEsbuild(async ({ build }): Promise<Bundel> => {
  const vast = { bundle: true, write: false, outdir: "/", charset: "utf8", legalComments: "none", minifyWhitespace: true, logLevel: "silent" } as const;
  // De namen van functies blijven staan: dan zegt een foutmelding nog waar het misging.
  const code = (begin: string, meer: Esbuild.BuildOptions) => build({ ...vast, format: "esm", minifySyntax: true, target: DOELEN, plugins: [uitGeheugen(inhoud, begin)], ...meer });

  // Wat uitbreidingen uit de app zelf gebruiken, en welke namen daar in staan.
  const gedeeld = [...new Set([...extra].filter(([f]) => f.endsWith(".js")).flatMap(([, tekst]) => [...String(tekst).matchAll(HAALT)].map((m) => m[2])))].filter((f) => inhoud.has(f)).sort();
  const namen = new Map<string, string[]>();
  if (gedeeld.length) for (const o of Object.values((await code("", { entryPoints: gedeeld, metafile: true })).metafile!.outputs)) namen.set(o.entryPoint!.replace(/^web:/, ""), o.exports);

  const begin = [`import "/app.js";`, ...gedeeld.map((f) => `export { ${namen.get(f)!.map((n) => `${n} as ${doorgeef(f, n)}`).join(", ")} } from "${f}";`)].join("\n");
  const uit = (await code(begin, { entryPoints: ["/begin"], sourcemap: "external", sourcesContent: false })).outputFiles!;
  const bestanden: Bestanden = new Map([["/app.js", uit.find((f) => f.path.endsWith(".js"))!.text]]);
  for (const f of gedeeld) bestanden.set(`/bundel${f}`, `export { ${namen.get(f)!.map((n) => `${doorgeef(f, n)} as ${n}`).join(", ")} } from "/app.js";\n`);

  // Opmaak die in de pagina achter elkaar staat, wordt één bestand. Wat niet van ons is (de huisstijl) houdt zijn plek in de rij.
  let html = String(inhoud.get("/index.html")), nr = 0;
  const plak = async (rij: string[]) => {
    const naam = nr++ ? `/bundel/opmaak${nr}.css` : "/style.css";
    bestanden.set(naam, (await build({ ...vast, stdin: { contents: rij.map((f) => `@import "${f}";`).join("\n"), loader: "css", sourcefile: "/begin.css" }, plugins: [uitGeheugen(inhoud, "")] })).outputFiles[0].text);
    return naam;
  };
  for (const [stuk] of html.matchAll(OPMAAK)) {
    const links: string[] = []; let rij: string[] = [];
    for (const [, naam] of stuk.matchAll(/href="([^"]+)"/g)) {
      const f = path.posix.resolve("/", naam);
      if (inhoud.has(f)) { rij.push(f); continue; }
      if (rij.length) links.push(await plak(rij));
      rij = []; links.push(naam);
    }
    if (rij.length) links.push(await plak(rij));
    html = html.replace(stuk, () => links.map((f) => `\n  <link rel="stylesheet" href="${f}">`).join(""));
  }
  const app = crypto.createHash("sha256").update(bestanden.get("/app.js")!).digest("hex").slice(0, 12);
  bestanden.set("/index.html", html.replace("</head>", `<meta name="app" content="${app}"><link rel="modulepreload" href="/app.js"></head>`));

  const verwijs = (tekst: string) => tekst.replace(HAALT, (heel, voor: string, naam: string) => (inhoud.has(naam) ? `${voor}"/bundel${naam}"` : heel));
  return { bestanden, uitbreidingen: new Map([...extra].map(([f, tekst]) => [f, f.endsWith(".js") ? verwijs(String(tekst)) : tekst])), kaart: zlib.gzipSync(uit.find((f) => f.path.endsWith(".map"))!.contents), app };
});

/** Van een plek in het samengevoegde app.js ("12:3456") naar het losse bestand en de regel daarin ("/features/taken.js:88"). */
export function plekken(kaart: Buffer, waar: string[]): (string | null)[] {
  const som = new SourceMap(JSON.parse(zlib.gunzipSync(kaart).toString()));
  return waar.map((w) => {
    const [regel, kolom] = w.split(":").map(Number), e = som.findEntry(regel - 1, kolom - 1);
    return "originalSource" in e && e.generatedLine === regel - 1 ? `${e.originalSource.replace(/^[^/]*/, "")}:${e.originalLine + 1}` : null;
  });
}
