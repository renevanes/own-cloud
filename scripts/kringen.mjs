/**
 * Bestanden die elkaar rondom nodig hebben, zoals a → b → c → a. In zo'n kring kun je niets los testen of verplaatsen, en de volgorde van
 * laden kan fout gaan: zo kon een server een keer niet starten. Wat alleen een type haalt telt niet mee, dat is er bij het draaien niet.
 *   node scripts/kringen.mjs                 alle kringen in src
 *   node scripts/kringen.mjs src/auth.ts     waarom dit bestand in een kring zit: wat het uit de kring haalt, en wie het daar nodig heeft
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Uit welke bestanden dit bestand bij het laden iets haalt. */
export function haalt(tekst) {
  const uit = [];
  for (const m of tekst.matchAll(/^(?:import|export)\s+(?!type\b)(?:([^;"']*?)\s+from\s+)?["'](\.[^"']+)["']/gm)) {
    const namen = m[1]?.match(/^\{([^}]*)\}$/s)?.[1].split(",").map((n) => n.trim()).filter(Boolean);
    if (!namen?.length || namen.some((n) => !n.startsWith("type "))) uit.push(m[2]);
  }
  return uit;
}
export function leesNet(map) {
  const net = new Map();
  for (const f of fs.readdirSync(map, { recursive: true })) if (f.endsWith(".ts")) {
    const pad = path.join(map, f);
    net.set(pad, haalt(fs.readFileSync(pad, "utf8")).map((d) => path.join(path.dirname(pad), d.replace(/\.js$/, ".ts"))));
  }
  return net;
}
/** Groepen bestanden die elkaar allemaal nodig hebben, de grootste eerst (Tarjan). */
export function kringen(net) {
  const nr = new Map(), laag = new Map(), stapel = [], uit = [];
  const bezoek = (v) => {
    nr.set(v, nr.size); laag.set(v, nr.get(v)); stapel.push(v);
    for (const w of net.get(v) ?? []) {
      if (!nr.has(w)) { bezoek(w); laag.set(v, Math.min(laag.get(v), laag.get(w))); }
      else if (stapel.includes(w)) laag.set(v, Math.min(laag.get(v), nr.get(w)));
    }
    if (laag.get(v) === nr.get(v)) { const kring = stapel.splice(stapel.indexOf(v)); if (kring.length > 1) uit.push(kring.sort()); }
  };
  for (const v of net.keys()) if (!nr.has(v)) bezoek(v);
  return uit.sort((a, b) => b.length - a.length);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const net = leesNet("src"), alle = kringen(net), wie = process.argv[2] && path.normalize(process.argv[2]);
  if (!wie) for (const k of alle) console.log(`${k.length} bestanden: ${k.join(", ")}\n`);
  else {
    const kring = alle.find((k) => k.includes(wie));
    if (!kring) console.log(`${wie} zit in geen kring.`);
    else {
      console.log(`${wie} zit in een kring van ${kring.length} bestanden.`);
      console.log(`Haalt uit de kring:\n  ${[...new Set(net.get(wie))].filter((f) => kring.includes(f)).join("\n  ")}`);
      console.log(`Is in de kring nodig voor:\n  ${kring.filter((f) => net.get(f).includes(wie)).join("\n  ")}`);
    }
  }
}
