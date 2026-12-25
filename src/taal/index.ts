/**
 * De taal van een verzoek, en de schermen in die taal. Nederlands staat in de code; elke andere taal is een map in taal/
 * (taal/LEESMIJ.md). Een scherm in een andere taal ontstaat hier, bij het eerste verzoek, uit het gewone bestand.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { vertaalHtml, vertaalJs } from "./bron.js";

const MAP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../taal");
export const BASIS = "nl";

interface Boek { naam: string; streek: string; perBestand: Map<string, Map<string, string>>; alles: Map<string, string> }

function lees(taal: string): Boek {
  const map = path.join(MAP, taal), perBestand = new Map<string, Map<string, string>>(), alles = new Map<string, string>();
  for (const f of (fs.readdirSync(map, { recursive: true }) as string[]).filter((x) => x.endsWith(".json") && x !== "taal.json").sort()) {
    const m = new Map(Object.entries(JSON.parse(fs.readFileSync(path.join(map, f), "utf8")) as Record<string, string>).filter(([, v]) => v));
    perBestand.set(f.slice(0, -5).replaceAll(path.sep, "/"), m);
    for (const [k, v] of m) if (!alles.has(k)) alles.set(k, v);
  }
  return { ...(JSON.parse(fs.readFileSync(path.join(map, "taal.json"), "utf8")) as { naam: string; streek: string }), perBestand, alles };
}

const boeken = new Map<string, Boek>();
/** Alle talen die er zijn, Nederlands eerst. */
export const TALEN = [BASIS, ...(fs.existsSync(MAP) ? fs.readdirSync(MAP).filter((d) => fs.existsSync(path.join(MAP, d, "taal.json"))).sort() : [])];
export const isTaal = (t: unknown): t is string => typeof t === "string" && TALEN.includes(t);
export const boek = (taal: string) => { let b = boeken.get(taal); if (!b) boeken.set(taal, (b = lees(taal))); return b; };
export const streek = (taal: string) => (taal === BASIS || !isTaal(taal) ? "nl-NL" : boek(taal).streek);

/**
 * De vertaling van een tekst uit `bestand`. Staat hij daar niet bij, dan geldt de vertaling uit een ander bestand; een los woord
 * ("map", "open") kan elders iets anders betekenen en telt alleen mee als het bij dit bestand zelf staat.
 */
export const vertaling = (taal: string, bestand: string) => (sleutel: string, zeker: boolean) => {
  const b = boek(taal);
  return b.perBestand.get(bestand)?.get(sleutel) ?? (zeker ? b.alles.get(sleutel) : undefined);
};

/** Een scherm (.js of .html) in `taal`. `bestand` is het pad vanaf de hoofdmap van de repository. */
export function vertaalBestand(taal: string, bestand: string, bron: string): string {
  if (taal === BASIS || /^web\/pdf\//.test(bestand)) return bron;
  const zoek = vertaling(taal, bestand);
  return bestand.endsWith(".html") ? vertaalHtml(bron, zoek, taal) : vertaalJs(bron, zoek, boek(taal).streek);
}

// ───────── Welke taal ─────────

type Kop = { headers: Record<string, string | string[] | undefined> };
/** Wat er op dit toestel gekozen is (cookie), anders de taal van het toestel, anders Nederlands. */
export function taalVan(req: Kop): string {
  const keuze = /(?:^|;\s*)taal=([a-z]{2})\b/.exec(String(req.headers.cookie ?? ""))?.[1];
  if (isTaal(keuze)) return keuze;
  const wens = String(req.headers["accept-language"] ?? "").split(",").slice(0, 20).map((x, i) => {
    const [code, ...rest] = x.trim().toLowerCase().split(";"), q = Number(/q=([\d.]+)/.exec(rest.join(";"))?.[1] ?? 1);
    return { taal: code.split("-")[0], q, i };
  }).filter((w) => w.q > 0).sort((a, b) => b.q - a.q || a.i - b.i);
  return wens.find((w) => isTaal(w.taal))?.taal ?? BASIS;
}

const VARY = "Accept-Language, Cookie";
/**
 * De schermen in `root` in de taal van wie kijkt; `map` is dezelfde map vanaf de hoofdmap van de repository. Staan sommige
 * adressen ergens anders ("/shared/" in de console), dan staan die in `ook`: [begin van het adres, map op schijf, map in de
 * repository]. Nederlands gaat gewoon naar de statische bestanden. Aanroepen vóór fastifyStatic. /taal/kies/<taal> bewaart de
 * keuze op dit toestel.
 */
export function taalSchermen(app: FastifyInstance, root: string, map: string, ook: [string, string, string][] = []) {
  const klaar = new Map<string, { mtime: number; tekst: string; etag: string }>();
  app.addHook("onRequest", async (req, reply) => {
    if (req.method !== "GET" && req.method !== "HEAD") return;
    let pad: string;
    try { pad = decodeURIComponent(req.url.split("?")[0]); } catch { return; }
    if (pad.endsWith("/")) pad += "index.html";
    if (!/\.(js|html)$/.test(pad) || pad.includes("..") || pad.includes("\0") || pad === "/sw.js") return;
    const elders = ook.find(([begin]) => pad.startsWith(begin)), rest = elders ? pad.slice(elders[0].length - 1) : pad;
    const taal = taalVan(req), bestand = path.join(elders?.[1] ?? root, rest), stand = fs.statSync(bestand, { throwIfNoEntry: false });
    if (!stand?.isFile()) return;
    reply.header("Vary", VARY);
    if (taal === BASIS) return;
    const sleutel = `${taal}:${pad}`;
    let k = klaar.get(sleutel);
    if (!k || k.mtime !== stand.mtimeMs) {
      let tekst = fs.readFileSync(bestand, "utf8");
      // Liever een scherm in het Nederlands dan geen scherm.
      try { tekst = vertaalBestand(taal, `${elders?.[2] ?? map}${rest}`, tekst); } catch (e) { console.error(`taal ${taal} ${pad}:`, (e as Error).message); }
      k = { mtime: stand.mtimeMs, tekst, etag: `"${taal}-${crypto.createHash("sha256").update(tekst).digest("base64url").slice(0, 22)}"` };
      klaar.set(sleutel, k);
    }
    reply.header("ETag", k.etag).header("Cache-Control", "public, max-age=0");
    if (req.headers["if-none-match"] === k.etag) return reply.code(304).send();
    return reply.type(pad.endsWith(".html") ? "text/html; charset=utf-8" : "text/javascript; charset=utf-8").send(k.tekst);
  });
  app.get<{ Params: { taal: string } }>("/taal/kies/:taal", async (req, reply) => {
    const t = req.params.taal;
    if (t !== "auto" && !isTaal(t)) return reply.code(404).send({ error: "Deze taal is er nog niet." });
    return reply.header("Set-Cookie", `taal=${t === "auto" ? "" : t}; Path=/; Max-Age=${t === "auto" ? 0 : 31536000}; SameSite=Lax`).header("Cache-Control", "no-store").send({ ok: true });
  });
}
