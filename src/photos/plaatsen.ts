/**
 * Waar een foto gemaakt is, in gewone woorden, en andersom: foto's bij een plaats of land. De plaatsen staan in web/kaart/plaatsen.txt
 * (scripts/kaart.mjs); er gaat dus nooit een locatie naar een dienst van buiten. Er wordt niets bij de foto bewaard.
 */
import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { object } from "../apiContract.js";
import { db } from "../db.js";
import { ernaast } from "../leesdraad.js";
import { BASIS, taalVan } from "../taal/index.js";
import { plat } from "../plat.js";
import { fotosMet } from "./inhoud/index.js";
import { inOmgevingSql } from "../omgevingen/index.js";

const BESTAND = new URL("../../web/kaart/plaatsen.txt", import.meta.url);
/** Zo ver van een plaats noemen we hem nog, in kilometers. */
const VER = 50;

/** Op volgorde van grootte. Een regel is naam|Nederlandse naam|land|breedte|lengte|inwoners in honderdtallen. */
interface Lijst { regels: string[]; lat: Float32Array; lon: Float32Array; straal: Float32Array; vakken: Map<number, number[]> }
let lijst: Lijst | null = null;
const vak = (lat: number, lon: number) => (Math.floor(lat) + 90) * 360 + ((Math.floor(lon) + 540) % 360);
function plaatsen(): Lijst {
  if (lijst) return lijst;
  let regels: string[] = [];
  try { regels = fs.readFileSync(BESTAND, "utf8").trim().split("\n"); } catch { console.error("[fotos] de lijst met plaatsen ontbreekt"); }
  const l: Lijst = { regels, lat: new Float32Array(regels.length), lon: new Float32Array(regels.length), straal: new Float32Array(regels.length), vakken: new Map() };
  regels.forEach((r, i) => {
    const d = r.split("|"); l.lat[i] = Number(d[3]); l.lon[i] = Number(d[4]);
    l.straal[i] = 0.6 * Math.sqrt(Number(d[5]) / 100); // hoe ver een stad ongeveer reikt: een miljoen inwoners is 6 km
    const v = vak(l.lat[i], l.lon[i]); l.vakken.set(v, [...(l.vakken.get(v) ?? []), i]);
  });
  return (lijst = l);
}

const onthouden = new Map<string, number>();
/** De plaats waar dit punt bij hoort (nummer in de lijst), of -1. In een grote stad wint de stad van een dorp aan de rand. */
function dichtbij(lat: number, lon: number): number {
  const sleutel = `${lat.toFixed(3)},${lon.toFixed(3)}`, al = onthouden.get(sleutel); if (al !== undefined) return al;
  const l = plaatsen(), krimp = Math.max(0.05, Math.cos((lat * Math.PI) / 180)), breed = Math.min(12, Math.ceil(VER / 111 / krimp)); let beste = -1, score = Infinity;
  for (let y = -1; y <= 1; y++) for (let x = -breed; x <= breed; x++) for (const i of l.vakken.get(vak(lat + y, lon + x)) ?? []) {
    const dLon = Math.abs(l.lon[i] - lon), km = Math.hypot(l.lat[i] - lat, Math.min(dLon, 360 - dLon) * krimp) * 111.2;
    if (km <= VER && km - l.straal[i] < score) { score = km - l.straal[i]; beste = i; }
  }
  if (onthouden.size > 300_000) onthouden.clear();
  onthouden.set(sleutel, beste); return beste;
}
const landen = new Map<string, Intl.DisplayNames>();
function land(code: string, taal: string) {
  let n = landen.get(taal); if (!n) landen.set(taal, (n = new Intl.DisplayNames([taal], { type: "region" })));
  try { return n.of(code) ?? code; } catch { return code; }
}
const naam = (i: number, taal: string) => { const [n, nl] = plaatsen().regels[i].split("|"); return (taal === BASIS && nl) || n; };

/** "Rome, Italië", of alleen de plaats met `kort`. Null als er niets in de buurt ligt of de foto geen plaats heeft. */
export function plekVan(lat: number | null, lon: number | null, taal: string, kort = false): string | null {
  if (lat === null || lon === null || (!lat && !lon)) return null; // 0,0 is een camera die het niet wist
  const i = dichtbij(lat, lon); if (i < 0) return null;
  return kort ? naam(i, taal) : `${naam(i, taal)}, ${land(plaatsen().regels[i].split("|")[2], taal)}`;
}

/** Eigen foto's gemaakt in een plaats of land dat zo begint: "Rome", "den haag", "Italië" of "Italy". */
export function fotosBij(me: number, vraag: string): number[] {
  const q = plat(vraag).trim().replace(/\s+/g, " "); if (q.length < 3) return [];
  const raak = new Map<number, boolean>(), past = (i: number) => {
    let r = raak.get(i);
    if (r === undefined) {
      const [n, nl, code] = plaatsen().regels[i].split("|");
      r = [n, nl, land(code, "nl"), land(code, "en")].some((s) => ` ${plat(s).replaceAll("-", " ")}`.includes(` ${q.replaceAll("-", " ")}`)); raak.set(i, r);
    }
    return r;
  };
  return (db.prepare("SELECT id, lat, lon FROM photos WHERE user_id = ? AND deleted_at IS NULL AND lat IS NOT NULL AND lon IS NOT NULL AND (lat <> 0 OR lon <> 0)").all(me) as { id: number; lat: number; lon: number }[])
    .filter((f) => { const i = dichtbij(f.lat, f.lon); return i >= 0 && past(i); }).map((f) => f.id);
}
/** Alles wat zoeken bij foto's vindt buiten hun eigen tekst om: wat erop staat (inhoud) en waar ze gemaakt zijn. */
export const fotosVoor = async (me: number, vraag: string) => [...new Set([...fotosBij(me, vraag), ...(await fotosMet(me, vraag).catch(() => []))])];

/** "west,zuid,oost,noord" in graden. */
export const GEBIED = { type: "string", pattern: "^-?\\d{1,3}(\\.\\d{1,9})?(,-?\\d{1,3}(\\.\\d{1,9})?){3}$" };
export const gebiedVan = (s: string) => { const [west, zuid, oost, noord] = s.split(",").map(Number); return { west, zuid, oost, noord }; };

export function plaatsRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  /** Alle eigen foto's met een plaats, voor de kaart (web/features/fotokaart.js). */
  app.get<{ Querystring: { omgeving?: string } }>("/api/photos/map", async (req) => ernaast(`SELECT id, ROUND(lat, 6) AS lat, ROUND(lon, 6) AS lon, taken_at FROM photos WHERE user_id = ? AND deleted_at IS NULL AND lat BETWEEN -90 AND 90 AND lon BETWEEN -180 AND 180 AND (lat <> 0 OR lon <> 0) AND ${inOmgevingSql(uid(req), Number(req.query.omgeving) || undefined, "foto", "photos.id")} ORDER BY taken_at DESC LIMIT 50000`).all(uid(req)));
  /** De grootste plaatsen in beeld, voor de namen op de kaart. */
  app.get<{ Querystring: { gebied: string } }>("/api/kaart/plaatsen", { schema: { querystring: object({ gebied: GEBIED }, ["gebied"]) } }, async (req) => {
    const g = gebiedVan(req.query.gebied), l = plaatsen(), taal = taalVan(req), uit: { naam: string; lat: number; lon: number }[] = [];
    for (let i = 0; i < l.regels.length && uit.length < 80; i++) if (l.lat[i] >= g.zuid && l.lat[i] <= g.noord && l.lon[i] >= g.west && l.lon[i] <= g.oost) uit.push({ naam: naam(i, taal), lat: Number(l.lat[i].toFixed(3)), lon: Number(l.lon[i].toFixed(3)) });
    return uit;
  });
  app.get<{ Querystring: { lat: number; lon: number } }>("/api/kaart/plek", { schema: { querystring: object({ lat: { type: "number", minimum: -90, maximum: 90 }, lon: { type: "number", minimum: -180, maximum: 180 } }, ["lat", "lon"]) } }, async (req) => ({ plek: plekVan(req.query.lat, req.query.lon, taalVan(req)) }));
}
