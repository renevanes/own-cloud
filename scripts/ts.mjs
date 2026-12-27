// Laadt TypeScript voor de tests: `node --import ./scripts/ts.mjs bestand.ts`. Doet hetzelfde als tsx, maar start twee keer zo snel, en dat telt
// omdat elke test (en elke proefserver) een eigen proces is. Wat eenmaal is omgezet, ligt op inhoud bewaard in node_modules/.cache/ts.
import crypto from "node:crypto";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, ".."), CACHE = path.join(root, "node_modules/.cache/ts");
const VERSIE = JSON.parse(fs.readFileSync(path.join(root, "node_modules/esbuild/package.json"), "utf8")).version;
const opties = (bestand) => ({ loader: "ts", format: "esm", platform: "node", target: "node22", sourcemap: "inline", sourcefile: pathToFileURL(bestand).href });
const plek = (bestand, bron) => path.join(CACHE, `${crypto.createHash("sha1").update(VERSIE).update(bestand).update("\0").update(bron).digest("hex")}.js`);
/** Eerst een eigen naam en dan hernoemen: meer processen maken soms tegelijk hetzelfde bestand. */
function bewaar(naar, code) { const tijdelijk = `${naar}.${process.pid}`; fs.writeFileSync(tijdelijk, code); fs.renameSync(tijdelijk, naar); }

/** Alles onder deze mappen vast omzetten, zodat de processen daarna alleen nog lezen. */
export async function zetKlaar(mappen) {
  fs.mkdirSync(CACHE, { recursive: true });
  const { transform } = await import("esbuild"), nodig = new Set();
  await Promise.all(mappen.flatMap((m) => fs.readdirSync(path.join(root, m), { recursive: true }).filter((f) => f.endsWith(".ts")).map(async (f) => {
    const bestand = path.join(root, m, f), bron = fs.readFileSync(bestand, "utf8"), naar = plek(bestand, bron); nodig.add(path.basename(naar));
    if (!fs.existsSync(naar)) bewaar(naar, (await transform(bron, opties(bestand))).code);
  })));
  for (const f of fs.readdirSync(CACHE)) if (!nodig.has(f) && Date.now() - fs.statSync(path.join(CACHE, f)).mtimeMs > 7 * 864e5) fs.rmSync(path.join(CACHE, f), { force: true });
}

let esbuild;
process.setSourceMapsEnabled(true);
registerHooks({
  resolve(wat, context, verder) {
    // In de code staat "./x.js", zoals het na het bouwen heet; het bestand is dan nog x.ts.
    if (/\.js(\?|$)/.test(wat) && /^(\.|file:|\/)/.test(wat)) {
      const url = new URL(wat, context.parentURL ?? pathToFileURL(`${process.cwd()}/`)), ts = fileURLToPath(url).replace(/\.js$/, ".ts");
      if (!ts.includes("node_modules") && fs.existsSync(ts)) return { url: pathToFileURL(ts).href + url.search, format: "module", shortCircuit: true };
    }
    return verder(wat, context);
  },
  load(url, context, verder) {
    if (!/^file:.*\.ts(\?|$)/.test(url)) return verder(url, context);
    const bestand = fileURLToPath(url), bron = fs.readFileSync(bestand, "utf8"), naar = plek(bestand, bron);
    let source; try { source = fs.readFileSync(naar, "utf8"); } catch {
      esbuild ??= process.getBuiltinModule("node:module").createRequire(import.meta.url)("esbuild");
      source = esbuild.transformSync(bron, opties(bestand)).code; fs.mkdirSync(CACHE, { recursive: true }); bewaar(naar, source);
    }
    return { format: "module", source, shortCircuit: true };
  },
});
