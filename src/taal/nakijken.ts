/** Welke teksten staan er in de code, en welke hebben nog geen vertaling? Voor scripts/taal.ts en test/taal.test.ts. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { vertaalJs, vertaalTekst } from "./bron.js";
import { BASIS, TALEN } from "./index.js";

const TOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** De mappen die al in alle talen bestaan. Een nieuw bestand hierin hoort er vanzelf bij. */
const MAPPEN = ["web"];
const OVERSLAAN = /(^|\/)(pdf|fonts|node_modules)\//;

const lijst = (map: string): string[] => fs.readdirSync(path.join(TOP, map), { recursive: true, withFileTypes: true }).filter((d) => d.isFile())
  .map((d) => path.relative(TOP, path.join(d.parentPath, d.name)).replaceAll(path.sep, "/")).filter((f) => /\.(js|html)$/.test(f) && !OVERSLAAN.test(f)).sort();

/** Per bestand elke tekst die erin staat, met of het zeker tekst is. */
export function teksten(): Map<string, Map<string, boolean>> {
  const uit = new Map<string, Map<string, boolean>>();
  for (const f of MAPPEN.flatMap(lijst)) {
    const gevonden = new Map<string, boolean>(), bron = fs.readFileSync(path.join(TOP, f), "utf8");
    const noteer = (sleutel: string, zeker: boolean) => { gevonden.set(sleutel, zeker || !!gevonden.get(sleutel)); return undefined; };
    if (f.endsWith(".html")) vertaalTekst(bron, noteer); else vertaalJs(bron, noteer);
    uit.set(f, gevonden);
  }
  return uit;
}

const boekPad = (taal: string, bestand: string) => path.join(TOP, "taal", taal, `${bestand}.json`);
function boeken(taal: string): Map<string, Record<string, string>> {
  const map = path.join(TOP, "taal", taal);
  return new Map((fs.readdirSync(map, { recursive: true }) as string[]).filter((f) => f.endsWith(".json") && f !== "taal.json")
    .map((f) => [f.slice(0, -5).replaceAll(path.sep, "/"), JSON.parse(fs.readFileSync(path.join(map, f), "utf8"))]));
}
const vakken = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort().join();
const tags = (s: string) => (s.match(/<\/?[a-z]+>/g) ?? []).sort().join();

export function ontbreekt(alles = teksten()): { taal: string; bestand: string; sleutel: string }[] {
  return TALEN.filter((t) => t !== BASIS).flatMap((taal) => {
    const b = boeken(taal), overal = new Set<string>(), soms = new Map<string, string>();
    // Staat een tekst op twee plaatsen anders vertaald ("Aan": On of To), dan kiest elk ander bestand zelf.
    for (const m of b.values()) for (const [k, v] of Object.entries(m)) if (v) { if (soms.has(k) && soms.get(k) !== v) overal.delete(k); else if (!soms.has(k)) { soms.set(k, v); overal.add(k); } }
    return [...alles].flatMap(([bestand, m]) => [...m].filter(([s, zeker]) => (zeker ? !overal.has(s) && !b.get(bestand)?.[s] : b.get(bestand)?.[s] === "")).map(([sleutel]) => ({ taal, bestand, sleutel })));
  });
}
/** Vertalingen waarin een ingevulde waarde of een tag is weggevallen of verzonnen. */
export function kapot(): string[] {
  return TALEN.filter((t) => t !== BASIS).flatMap((taal) => [...boeken(taal)].flatMap(([bestand, m]) => Object.entries(m)
    .filter(([k, v]) => v && (vakken(k) !== vakken(v) || tags(k) !== tags(v))).map(([k, v]) => `${taal}/${bestand}: ${k} → ${v}`)));
}

export function bijwerken(): string[] {
  const alles = teksten(), uit: string[] = [], overal = new Set([...alles.values()].flatMap((m) => [...m.keys()]));
  for (const taal of TALEN.filter((t) => t !== BASIS)) {
    for (const [bestand, m] of boeken(taal)) {
      const over = Object.entries(m).filter(([k]) => overal.has(k));
      if (over.length === Object.keys(m).length) continue;
      uit.push(`${taal}/${bestand}: ${Object.keys(m).length - over.length} oude teksten weg`);
      if (over.length) fs.writeFileSync(boekPad(taal, bestand), JSON.stringify(Object.fromEntries(over), null, 1) + "\n"); else fs.rmSync(boekPad(taal, bestand));
    }
    for (const { bestand, sleutel } of ontbreekt(alles).filter((o) => o.taal === taal)) {
      const pad = boekPad(taal, bestand), m = fs.existsSync(pad) ? JSON.parse(fs.readFileSync(pad, "utf8")) : {};
      if (sleutel in m) continue;
      m[sleutel] = ""; uit.push(`${taal}/${bestand}: + ${sleutel}`);
      fs.mkdirSync(path.dirname(pad), { recursive: true }); fs.writeFileSync(pad, JSON.stringify(m, null, 1) + "\n");
    }
  }
  return uit;
}
