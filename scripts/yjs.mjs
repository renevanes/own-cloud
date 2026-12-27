#!/usr/bin/env node
// Zet Yjs (MIT) in web/yjs: daarmee typen mensen tegelijk in dezelfde tekst (web/features/samen.js). Alleen wat de app gebruikt.
// Nieuwe versie van yjs in package.json: draai `npm ci && node scripts/yjs.mjs`. test/samen.test.ts merkt het als dat vergeten is.
import fs from "node:fs";
import { build } from "esbuild";

const versie = (naam) => JSON.parse(fs.readFileSync(`node_modules/${naam}/package.json`, "utf8")).version;
await build({
  stdin: { contents: `export { Doc, UndoManager, applyUpdate, encodeStateAsUpdate, encodeStateVector, mergeUpdates, createRelativePositionFromTypeIndex, createAbsolutePositionFromRelativePosition, encodeRelativePosition, decodeRelativePosition } from "yjs";`, resolveDir: "." },
  bundle: true, minify: true, format: "esm", platform: "browser", target: "es2022", legalComments: "none", outfile: "web/yjs/yjs.mjs",
  banner: { js: `/* yjs ${versie("yjs")}, lib0 ${versie("lib0")} (MIT, zie LICENSE.txt) */` },
});
fs.writeFileSync("web/yjs/LICENSE.txt", ["yjs", "lib0"].map((n) => `${n} ${versie(n)}\n\n${fs.readFileSync(`node_modules/${n}/LICENSE`, "utf8").trim()}\n`).join("\n\n"));
