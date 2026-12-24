/**
 * Meet foto's zoeken op inhoud met het echte model (workflow Fotozoek-proef): geheugen, snelheid, en hoe goed Nederlandse
 * zoekwoorden de goede foto's vinden. De foto's komen uit COCO val2017, waar mensen bij hebben gezet wat erop staat.
 * Gebruik: tsx scripts/fotozoek-proef.ts <map met model> <map met foto's> <antwoorden.json> [beeld|tekst|beide]
 */
import fs from "node:fs";
import path from "node:path";
import { Rekenaar } from "../src/photos/inhoud/rekenen.js";
import { naarEngels } from "../src/photos/inhoud/woorden.js";

const [modellen, fotos, antwoorden, wat = "beide"] = process.argv.slice(2);
const r = new Rekenaar({ beeld: path.join(modellen, "beeld.onnx"), tekst: path.join(modellen, "tekst.onnx"), woorden: path.join(modellen, "woorden.model") });
const mb = (s: string) => Math.round(Number(new RegExp(`^${s}:\\s+(\\d+)`, "m").exec(fs.readFileSync("/proc/self/status", "utf8"))![1]) / 1024);
const geheugen = () => `nu ${mb("VmRSS")} MB, hoogste ${mb("VmHWM")} MB`;
const { items, categorieen } = JSON.parse(fs.readFileSync(antwoorden, "utf8")) as { items: { bestand: string; wat: string[] }[]; categorieen: Record<string, string> };

console.log(`begin: ${geheugen()}`);
const vectoren: Float32Array[] = [];
if (wat !== "tekst") {
  let t = performance.now(); await r.foto(path.join(fotos, items[0].bestand)); console.log(`eerste foto (met laden): ${Math.round(performance.now() - t)} ms; ${geheugen()}`);
  t = performance.now();
  for (const i of items) vectoren.push(await r.foto(path.join(fotos, i.bestand)));
  console.log(`${items.length} foto's: ${Math.round((performance.now() - t) / items.length)} ms per foto; ${geheugen()}`);
}
if (wat !== "beeld") {
  let t = performance.now(); await r.zin("een hond op het strand"); console.log(`eerste zoekzin (met laden): ${Math.round(performance.now() - t)} ms; ${geheugen()}`);
  t = performance.now(); for (let i = 0; i < 5; i++) await r.zin(`zin ${i}`); console.log(`volgende zoekzin: ${Math.round((performance.now() - t) / 5)} ms; ${geheugen()}`);
}
if (wat === "beide") {
  const punt = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  for (const [naam, zin] of [["Zoals in de app: Nederlands, omgezet", (nl: string) => naarEngels(nl)], ["Nederlands, niet omgezet", (nl: string) => nl], ["Engels", (_: string, en: string) => en]] as [string, (nl: string, en: string) => string][]) {
    let goed = 0, totaal = 0; const alle: [number, boolean][] = [], slecht: string[] = [];
    for (const [en, nl] of Object.entries(categorieen)) {
      const echt = items.map((i) => i.wat.includes(en)), aantal = echt.filter(Boolean).length; if (aantal < 5) continue;
      const v = await r.zin(zin(nl, en)), lijst = vectoren.map((f, i) => [punt(v, f), echt[i]] as [number, boolean]).sort((a, b) => b[0] - a[0]);
      const raak = lijst.slice(0, 5).filter((x) => x[1]).length;
      goed += raak; totaal += 5; if (raak < 3) slecht.push(`${nl} ${raak}/5`);
      alle.push(...lijst);
    }
    console.log(`\n${naam}: ${goed} van ${totaal} goed bij de eerste vijf (${Math.round((goed / totaal) * 100)}%). Minder goed: ${slecht.join(", ") || "geen"}`);
    const echt = alle.filter((x) => x[1]).length;
    for (const grens of [0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.1, 0.12]) {
      const boven = alle.filter((x) => x[0] >= grens), raak = boven.filter((x) => x[1]).length;
      console.log(`  grens ${grens}: ${Math.round((raak / (boven.length || 1)) * 100)}% van wat we tonen klopt, ${Math.round((raak / echt) * 100)}% gevonden`);
    }
  }
}
