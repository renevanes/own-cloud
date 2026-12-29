/**
 * De console voor in de Android-app: src/console/telefoon.ts met alles wat hij nodig heeft in één bestand. Onderdelen van Node die een
 * webweergave niet heeft, komen uit src/console/telefoon/; de rest (bestanden, processen) wordt leeg en geeft een fout als iets het toch gebruikt.
 *   node scripts/telefoonkern.mjs <uitvoer.js>
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { build } from "esbuild";

const top = path.resolve(import.meta.dirname, ".."), hier = path.join(top, "src/console/telefoon");
const EIGEN = { "node:crypto": "crypto.ts", "node:dns/promises": "dns.ts", "node:stream": "stroom.ts", "node:stream/promises": "stroom.ts", "node:zlib": "zlib.ts" };

/** De bundel, met ernaast in kern-routes.json welke vragen hij beantwoordt. */
export async function bundel(outfile) {
  const r = await maak(outfile), w = vm.createContext({ console, URL, URLSearchParams, TextEncoder, TextDecoder, setTimeout, clearTimeout });
  vm.runInContext(fs.readFileSync(outfile, "utf8"), w);
  fs.writeFileSync(path.join(path.dirname(outfile), "kern-routes.json"), JSON.stringify(w.__kernRoutes()));
  await herhaling(path.join(path.dirname(outfile), "herhaling.js"));
  return r;
}
/** Het uitrekenen van herhaalde afspraken, dezelfde code als in de cloud, voor de kopie op je telefoon (www/kopie.js). */
export const herhaling = (outfile) => build({ entryPoints: [path.join(top, "src/calendar/recurrence.ts")], outfile, bundle: true, format: "esm", platform: "browser", target: "chrome100", charset: "utf8", logLevel: "warning", mainFields: ["main"] });
const maak = (outfile) => build({
  entryPoints: [path.join(hier, "begin.ts")], outfile, bundle: true, format: "iife", platform: "browser", target: "chrome100", charset: "utf8", metafile: true, logLevel: "warning",
  inject: [path.join(hier, "buffer.ts")],
  define: { "process.env.EIGEN_CONSOLE_LOCAL": "undefined", "process.env.DATA_DIR": "undefined", "process.env": "globalThis.__kernOmgeving" },
  banner: { js: "globalThis.__kernOmgeving = {};" },
  plugins: [{
    name: "telefoon",
    setup(b) {
      b.onResolve({ filter: /\/verkeer\.js$/ }, () => ({ path: path.join(hier, "verkeer.ts") }));
      b.onResolve({ filter: /\/transferFile\.js$/ }, () => ({ path: path.join(hier, "bestand.ts") }));
      b.onResolve({ filter: /\/meegeleverd\.js$/ }, () => ({ path: "meegeleverd", namespace: "mee" }));
      // Het adres van de Dienst hoort bij de app (BuildConfig) en komt mee met elke vraag.
      b.onLoad({ filter: /.*/, namespace: "mee" }, () => ({ loader: "js", contents: `export const dienstUrl = () => "", aanbieders = () => ${JSON.stringify(fs.readFileSync(path.join(top, "aanbieders.json"), "utf8"))};` }));
      b.onResolve({ filter: /^nodemailer$/ }, () => ({ path: path.join(hier, "mail.ts") }));
      b.onResolve({ filter: /^node:/ }, (a) => (EIGEN[a.path] ? { path: path.join(hier, EIGEN[a.path]) } : { path: a.path, namespace: "leeg" }));
      // De nepaanbieder voor tests start echte processen; die hoort niet in de app.
      b.onResolve({ filter: /\/adapters\/local\.js$/ }, () => ({ path: "local", namespace: "zonder" }));
      b.onLoad({ filter: /.*/, namespace: "zonder" }, () => ({ loader: "js", contents: 'export const local = { id: "local", name: "Lokaal", testOnly: true };' }));
      b.onLoad({ filter: /.*/, namespace: "leeg" }, (a) => ({ loader: "js", contents: `const nee = (n) => () => { throw new Error("${a.path} " + n + " kan niet op de telefoon"); };
        module.exports = new Proxy({}, { get: (_, n) => n === "__esModule" ? false : n === "default" ? undefined : typeof n === "string" ? nee(n) : undefined });` }));
    },
  }],
});
if (import.meta.main) {
  if (!process.argv[2]) throw new Error("Geef het bestand voor de uitvoer op");
  const r = await bundel(process.argv[2]), eigen = Object.keys(r.metafile.inputs).filter((f) => f.startsWith("src/"));
  console.log(`${process.argv[2]}: ${Math.round(Object.values(r.metafile.outputs)[0].bytes / 1024)} kB, uit ${eigen.length} eigen bestanden`);
}
