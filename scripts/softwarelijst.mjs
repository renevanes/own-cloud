#!/usr/bin/env node
// Alle onderdelen van anderen in Eigen Cloud, als CycloneDX 1.6 (een SBOM). Een klant, een auditor of een beveiliger zoekt hierin op of een onderdeel met een
// bekend lek erin zit; de Cyber Resilience Act vraagt er vanaf december 2027 om (cra/LEESMIJ.md). Gebruik: node scripts/softwarelijst.mjs <uitvoer> [versie]
// De CI zet hem bij elke uitgave en in het server-image (app-dist/). De versies komen uit de bestanden zelf, dus hier hoeft niets bijgehouden te worden.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const lees = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const licentie = (l) => (!l ? undefined : / (?:OR|AND|WITH) /.test(l) ? [{ expression: l }] : /^[\w.+-]+$/.test(l) ? [{ license: { id: l } }] : [{ license: { name: l } }]);

/** Welke versie een bouwscript vastzet: TAG="v1.2.3" of TAG="${NAAM:-v1.2.3}". */
function vastgezet(bestand) {
  const m = /^TAG="(?:\$\{\w+:-)?([^"}]+)/m.exec(lees(bestand));
  if (!m) throw new Error(`Geen vaste versie gevonden in ${bestand}`);
  return m[1];
}

function onderdelen() {
  const uit = new Map();
  const zet = (deel, purl, o) => {
    const er = uit.get(purl);
    if (er) { const p = er.properties[0]; if (!p.value.split(", ").includes(deel)) p.value += `, ${deel}`; return; }
    uit.set(purl, { type: "library", "bom-ref": purl, ...o, purl, properties: [{ name: "eigencloud:deel", value: deel }] });
  };
  const npm = (naam, versie) => `pkg:npm/${naam.split("/").map(encodeURIComponent).join("/")}@${versie}`;
  for (const [plek, p] of Object.entries(JSON.parse(lees("package-lock.json")).packages)) {
    if (!plek || p.dev || p.link) continue;
    const naam = plek.slice(plek.lastIndexOf("node_modules/") + 13), som = /^(sha\d+)-(.+)$/.exec(p.integrity ?? "");
    zet("server", npm(naam, p.version), { name: naam, version: p.version, scope: p.optional ? "optional" : "required", licenses: licentie(p.license),
      ...(som ? { hashes: [{ alg: som[1].replace("sha", "SHA-"), content: Buffer.from(som[2], "base64").toString("hex") }] } : {}) });
  }
  // Wat in de webapp zit, en dus ook in de Android-app.
  const pdfjs = lees("web/pdf/VERSIE.txt").trim(), pdflib = lees("web/pdf/PDF-LIB-LICENSE.txt").split("\n")[0].split(" ").at(-1);
  zet("webapp", npm("pdfjs-dist", pdfjs), { name: "pdfjs-dist", version: pdfjs, licenses: licentie("Apache-2.0") });
  zet("webapp", npm("@cantoo/pdf-lib", pdflib), { name: "@cantoo/pdf-lib", version: pdflib, licenses: licentie("MIT") });
  for (const m of lees("web/yjs/yjs.mjs").split("\n")[0].matchAll(/(\w+) (\d[\w.]*)/g)) zet("webapp", npm(m[1], m[2]), { name: m[1], version: m[2], licenses: licentie("MIT") });
  // Tekst lezen op het eigen toestel, in de Kluis. In het bestand zelf staat geen versie van het pakket, daarom hangt die hier aan de inhoud.
  if (crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, "web/kluis/ocr/tesseract-core-simd-lstm.wasm"))).digest("hex").slice(0, 12) !== "187d76742dfc") throw new Error("web/kluis/ocr heeft een andere Tesseract: zet hier de nieuwe versie en vingerafdruk");
  zet("webapp", npm("tesseract.js-core", "6.1.2"), { name: "tesseract.js-core", version: "6.1.2", licenses: licentie("Apache-2.0") });
  // Het programma op je computer.
  const go = lees("computer/go.mod"), taal = /^toolchain go(\S+)/m.exec(go)?.[1] ?? /^go (\S+)/m.exec(go)[1];
  zet("computerprogramma", `pkg:golang/std@${taal}`, { name: "Go", version: taal, licenses: licentie("BSD-3-Clause") });
  for (const m of go.matchAll(/^\s*([\w.-]+\.[a-z]+\/\S+) (v\S+)/gm)) zet("computerprogramma", `pkg:golang/${m[1]}@${m[2]}`, { name: m[1], version: m[2] });
  // De motoren van de assistent en van spraak naar tekst.
  for (const [deel, bestand, repo] of [["assistent", "motor/bouw.sh", "ggml-org/llama.cpp"], ["spraak naar tekst", "spraak/bouw.sh", "ggml-org/whisper.cpp"]]) {
    const v = vastgezet(bestand); zet(deel, `pkg:github/${repo}@${v}`, { name: repo.split("/")[1], version: v, licenses: licentie("MIT") });
  }
  // De voordeur van een server.
  for (const m of lees("Dockerfile.caddy").matchAll(/--with (\S+)@(v[\w.]+)/g)) zet("voordeur", `pkg:golang/${m[1]}@${m[2]}`, { name: m[1], version: m[2] });
  // Waar de containers op staan, en de programma's van Debian die in de server meegaan. Debian houdt binnen een uitgave zelf bij welke versie veilig is, dus
  // hier staat de uitgave en niet het precieze nummer. Wat alleen nodig is om te bouwen (de eerste stap) telt niet mee.
  const laatste = (f) => lees(f).split(/^FROM /m).at(-1), server = laatste("Dockerfile"), debian = /^node:\S*?-(\w+)-slim/.exec(server)[1];
  for (const [deel, f] of [["server", server], ["voordeur", laatste("Dockerfile.caddy")]]) { const [naam, v] = f.split(/\s/)[0].split(":"); zet(deel, `pkg:docker/${naam}@${v}`, { type: "container", name: naam, version: v }); }
  for (const m of server.matchAll(/apt-get install -y --no-install-recommends ([^&|]+)/g)) for (const p of m[1].trim().split(/\s+/)) zet("server", `pkg:deb/debian/${p}?distro=${debian}`, { name: p, version: `Debian ${debian}` });
  // Gezichten herkennen op foto's. De naam van het bestand is de versie.
  for (const [bestand, naam, l] of [["face_detection_yunet_", "yunet", "MIT"], ["face_recognition_sface_", "sface", "Apache-2.0"]]) {
    const v = new RegExp(`${bestand}(\\w+)\\.onnx`).exec(lees("scripts/face-models.mjs"))[1]; zet("server", `pkg:generic/opencv-zoo/${naam}@${v}`, { type: "machine-learning-model", name: naam, version: v, licenses: licentie(l) });
  }
  // De iconen.
  const iconen = /^VERSIE=(\S+)/m.exec(lees("scripts/iconen.sh"))[1]; zet("webapp", npm("lucide-static", iconen), { name: "lucide-static", version: iconen, licenses: licentie("ISC") });
  return [...uit.values()].sort((a, b) => (a.purl < b.purl ? -1 : 1));
}

/** Hetzelfde nummer bij dezelfde inhoud: de lijst in het server-image en die bij de uitgave zijn dan herkenbaar dezelfde. */
function nummer(inhoud) {
  const h = crypto.createHash("sha256").update(inhoud).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function softwarelijst(versie, nu = new Date()) {
  const components = onderdelen();
  return {
    bomFormat: "CycloneDX", specVersion: "1.6", serialNumber: `urn:uuid:${nummer(`${versie} ${JSON.stringify(components)}`)}`, version: 1,
    metadata: { timestamp: nu.toISOString().replace(/\.\d+Z$/, "Z"), component: { type: "application", "bom-ref": "eigen-cloud", name: "Eigen Cloud", version: versie } },
    components,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [uitvoer, versie = /^VERSION_NAME=(\S+)/m.exec(lees("VERSION"))[1]] = process.argv.slice(2);
  if (!uitvoer) { console.error("Gebruik: node scripts/softwarelijst.mjs <uitvoer> [versie]"); process.exit(1); }
  const l = softwarelijst(versie);
  fs.writeFileSync(uitvoer, `${JSON.stringify(l, null, 1)}\n`);
  console.log(`${l.components.length} onderdelen in ${uitvoer}`);
}
