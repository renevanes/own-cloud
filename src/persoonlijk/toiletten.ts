/**
 * Toiletten en douches in de buurt. De plekken komen uit OpenStreetMap en staan als één bestand bij René Tools, elke week ververst.
 * De cloud haalt dat bestand op en rekent zelf uit wat dichtbij is: waar jij bent, gaat naar niemand anders dan je eigen cloud.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";
import type { FastifyInstance } from "fastify";
import { fetch } from "../verkeer.js";
import { object } from "../apiContract.js";
import { config } from "../config.js";
import { registreerOnderdeel } from "../gebruik/index.js";
import { beschermd, DAG, mis } from "./bak.js";

const DEEL = "toiletten";
registreerOnderdeel({ id: DEEL, naam: "Toiletten en douches", uitleg: "Vindt openbare toiletten en douches bij jou in de buurt, met wat ze kosten en wanneer ze open zijn.", voor: [], label: "prive", pakket: "persoonlijk", icoon: "plek", scherm: true,
  kan: ["Kiezen op gratis, een douche of geschikt voor een rolstoel", "De afstand en de openingstijden erbij"],
  gegevens: "Waar je bent, gaat alleen naar je eigen cloud.",
});

/** Aan te passen door tests. */
export const bron = { adres: "https://github.com/renevanes/renes-tools/releases/download/toiletten-gegevens" };
type Plek = [id: string, lat: number, lon: number, soort: string, wat: number, naam: string, uren: string];
interface Gegevens { datum: string; plekken: Plek[] }
/** Wat er van een plek bekend is, als vinkjes in één getal. */
export const BIT = { toilet: 1, douche: 2, meestal: 4, gratis: 8, betaald: 16, rolstoel: 32, beperkt: 64, verschoon: 128, klanten: 256, urinoir: 512, altijd: 1024 };
const FILTERS = ["douche", "gratis", "rolstoel", "verschoon", "altijd"] as const;

const map = () => path.join(config.dataDir, "toiletten"), bestand = () => path.join(map(), "nl.json.gz");
let nu: { gegevens: Gegevens; gekeken: number } | null = null, bezig: Promise<void> | null = null;

async function haal(naam: string, max: number): Promise<Buffer> {
  const r = await fetch(`${bron.adres}/${naam}`, { signal: AbortSignal.timeout(60_000), headers: { "User-Agent": "EigenCloud" } });
  if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
  const stukken: Uint8Array[] = []; let n = 0;
  for await (const s of r.body as AsyncIterable<Uint8Array>) { n += s.byteLength; if (n > max) throw new Error("te groot"); stukken.push(s); }
  return Buffer.concat(stukken);
}
const uitpakken = async (gz: Buffer): Promise<Gegevens> => {
  const d = JSON.parse((await promisify(zlib.gunzip)(gz, { maxOutputLength: 50 * 1024 ** 2 })).toString("utf8")) as Gegevens;
  if (!Array.isArray(d.plekken) || !d.plekken.length) throw new Error("geen plekken");
  return d;
};
async function ververs() {
  // Wat er al staat blijft bruikbaar als ophalen niet lukt; morgen weer.
  if (!nu && fs.existsSync(bestand())) try { nu = { gegevens: await uitpakken(fs.readFileSync(bestand())), gekeken: fs.statSync(bestand()).mtimeMs }; } catch { /* opnieuw ophalen */ }
  if (nu && Date.now() - nu.gekeken < 7 * DAG) return;
  try {
    const meta = JSON.parse((await haal("meta.json", 100_000)).toString("utf8")), gz = await haal("toiletten-nl.json.gz", 10 * 1024 ** 2);
    const som = crypto.createHash("sha256").update(gz).digest("hex"); if (!JSON.stringify(meta).includes(som)) throw new Error("het bestand klopt niet met de controlesom");
    const gegevens = await uitpakken(gz);
    fs.mkdirSync(map(), { recursive: true }); fs.writeFileSync(`${bestand()}.nieuw`, gz); fs.renameSync(`${bestand()}.nieuw`, bestand());
    nu = { gegevens, gekeken: Date.now() };
  } catch (e) {
    console.error("toiletten:", (e as Error).message);
    if (!nu) throw mis("De lijst met toiletten is nu niet op te halen. Probeer het straks opnieuw.", 503);
    nu.gekeken = Date.now() - 6 * DAG;
  }
}
async function gegevens(): Promise<Gegevens> { bezig ??= ververs().finally(() => { bezig = null; }); await bezig; return nu!.gegevens; }
export function vergeetVoorTests() { nu = null; }

/** Meters tussen twee punten. */
export function afstand(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = Math.PI / 180, h = Math.sin(((bLat - aLat) * r) / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(((bLon - aLon) * r) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function dichtbij(plekken: Plek[], lat: number, lon: number, filters: readonly string[], klanten: boolean, aantal = 40) {
  // Een douche hoeft geen toilet te zijn; zoek je geen douche, dan tellen alleen toiletten.
  const nodig = filters.reduce((n, f) => n | BIT[f as keyof typeof BIT], filters.includes("douche") ? 0 : BIT.toilet);
  return plekken.filter((p) => (p[4] & nodig) === nodig && (klanten || !(p[4] & BIT.klanten)))
    .map((p) => ({ id: p[0], lat: p[1], lon: p[2], soort: p[3], naam: p[5], uren: p[6], meter: Math.round(afstand(lat, lon, p[1], p[2])), ...Object.fromEntries(Object.entries(BIT).map(([k, b]) => [k, !!(p[4] & b)])) }))
    .sort((a, b) => a.meter - b.meter).slice(0, aantal);
}

export function toiletRoutes(app: FastifyInstance) {
  beschermd(app, DEEL);
  // POST en geen GET: een adres met je plek erin zou in logboeken kunnen komen.
  app.post<{ Body: { lat: number; lon: number; filters?: string[]; klanten?: boolean } }>("/api/toiletten", {
    schema: { body: object({ lat: { type: "number", minimum: -90, maximum: 90 }, lon: { type: "number", minimum: -180, maximum: 180 }, filters: { type: "array", items: { enum: FILTERS }, maxItems: FILTERS.length }, klanten: { type: "boolean" } }, ["lat", "lon"]) },
  }, async (req) => {
    const g = await gegevens(), { lat, lon, filters = [], klanten = true } = req.body;
    return { datum: g.datum, items: dichtbij(g.plekken, lat, lon, filters, klanten) };
  });
}
