#!/usr/bin/env node
// Zet in web/kluis/hulp wat de Wachtwoordkluis en Authenticator van anderen gebruiken: QR-codes lezen (jsQR) en tekenen (qrcode), en Argon2 en scrypt
// (hash-wasm) voor bestanden van andere programma’s. Alleen wat we gebruiken; de kluis haalt nooit iets van buiten op.
// Nieuwe versie in package.json: draai `npm ci && node scripts/kluishulp.mjs`. test/kluis-hulp.test.ts merkt het als dat vergeten is.
import fs from "node:fs";
import { build } from "esbuild";

const uit = process.argv[2] ?? "web/kluis/hulp", versie = (naam) => JSON.parse(fs.readFileSync(`node_modules/${naam}/package.json`, "utf8")).version;
const HULP = {
  jsqr: ["qrlezer", `import lees from "jsqr"; export default lees;`, "Apache-2.0", "LICENSE"],
  qrcode: ["qrtekenaar", `export { create } from "qrcode/lib/core/qrcode.js";`, "MIT", "license"],
  "hash-wasm": ["argon", `export { argon2d, argon2id, scrypt } from "hash-wasm";`, "MIT", "LICENSE"],
};
fs.mkdirSync(uit, { recursive: true });
for (const [naam, [bestand, contents, soort]] of Object.entries(HULP)) await build({
  stdin: { contents, resolveDir: "." }, bundle: true, minify: true, format: "esm", platform: "browser", target: "es2022", legalComments: "none", outfile: `${uit}/${bestand}.mjs`, logLevel: "error",
  banner: { js: `/* ${naam} ${versie(naam)} (${soort}, zie LICENTIES.txt) */` },
});
fs.writeFileSync(`${uit}/LICENTIES.txt`, Object.entries(HULP).map(([n, [, , , l]]) => `${n} ${versie(n)}\n\n${fs.readFileSync(`node_modules/${n}/${l}`, "utf8").trim()}\n`).join("\n\n"));
