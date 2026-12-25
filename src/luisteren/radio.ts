import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { db } from "../db.js";
import { haalOp, haalStroom, veiligAdres } from "../veiligophalen.js";
import { registreerVertrek } from "../vertrek/index.js";
import { boundedWork } from "../work.js";
import { deelSetup, fail, luisterDeel } from "./basis.js";
import { webadres } from "./feed.js";
import { tekens } from "./tekst.js";

/**
 * Radio: zenders van over de hele wereld uit de open lijst van radio-browser.info, je favorieten in je cloud, en wat er nu speelt. Het
 * geluid komt rechtstreeks van de zender naar je toestel.
 */
export const RADIO_FEATURE = "radio-v1";
luisterDeel("radio", "Radio", "Zenders uit de hele wereld, je favorieten bovenaan en wat er nu te horen is.", "radio");
registreerVertrek({ id: "radio", naam: "Radio", eigen: true, tabellen: ["radio_zenders"] });

interface Zender { bron: string; naam: string; url: string; beeld: string; site: string; soort: string; land: string }
interface Rij extends Zender { id: number; volgorde: number | null; laatst: number | null }
const UUR = 36e5, MAX = 200;

/** De servers van de lijst; de eerste die antwoordt is goed. Aan te passen door tests. */
export const servers = { lijst: ["https://de1.api.radio-browser.info", "https://de2.api.radio-browser.info", "https://fi1.api.radio-browser.info", "https://all.api.radio-browser.info"] };
async function vraag(pad: string): Promise<Record<string, unknown>[]> {
  for (const s of [...servers.lijst]) try {
    const r = await haalOp(s + pad, { accept: "application/json", tijd: 8000 }), d = r.status === 200 ? JSON.parse(r.tekst) : null;
    if (!Array.isArray(d)) continue;
    servers.lijst.sort((a, b) => Number(b === s) - Number(a === s)); // de volgende keer meteen deze
    return d;
  } catch (e) { console.error("radio:", s, (e as Error).message); }
  throw fail(502, "De lijst met zenders is nu niet op te halen. Probeer het zo opnieuw.");
}
const kaal = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}|[^\p{L}\p{N}]|\b(?:nl|hd|aac|mp3|\d{2,3}k(?:bps)?)\b/gu, "");
/** Alleen wat je toestel echt kan spelen, en elke zender één keer: de meest beluisterde eerst. */
export function netjes(lijst: Record<string, unknown>[], max = 100): Zender[] {
  const gezien = new Set<string>(), uit: Zender[] = [];
  for (const z of lijst) {
    const url = String(z.url_resolved || z.url || ""), naam = tekens(String(z.name ?? "")).replace(/\s+/g, " ").trim().slice(0, 120), sleutel = kaal(naam);
    if (!naam || !url.startsWith("https://") || z.hls === 1 || /\.(?:m3u8?|pls|asx)(?:\?|$)/i.test(url) || url.length > 1000 || gezien.has(sleutel)) continue;
    gezien.add(sleutel);
    uit.push({ bron: String(z.stationuuid ?? "").slice(0, 60), naam, url, beeld: webadres(String(z.favicon ?? "")), site: webadres(String(z.homepage ?? "")), soort: String(z.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean).slice(0, 3).join(", ").slice(0, 80), land: String(z.countrycode ?? "").slice(0, 2).toUpperCase() });
    if (uit.length >= max) break;
  }
  return uit;
}
const bewaard = new Map<string, { op: number; lijst: Zender[] }>();
async function zoek(q: string, land: string, soort: string): Promise<Zender[]> {
  const p = new URLSearchParams({ hidebroken: "true", order: "clickcount", reverse: "true", limit: "250" });
  if (q) p.set("name", q); if (land) p.set("countrycode", land); if (soort) p.set("tag", soort);
  const sleutel = p.toString(), had = bewaard.get(sleutel); if (had && Date.now() - had.op < 6 * UUR) return had.lijst;
  const lijst = netjes(await vraag(`/json/stations/search?${p}`));
  if (bewaard.size > 200) bewaard.clear();
  bewaard.set(sleutel, { op: Date.now(), lijst }); return lijst;
}

// ───────── Wat er nu speelt ─────────

/** Uit de tekst die een zender tussen het geluid door stuurt: StreamTitle='Artiest - Nummer'; */
export function titelUit(blok: Buffer): string {
  let s: string; try { s = new TextDecoder("utf-8", { fatal: true }).decode(blok); } catch { s = blok.toString("latin1"); }
  const t = tekens(/StreamTitle='([\s\S]*?)';/.exec(s)?.[1] ?? "").replace(/[\0\s]+/g, " ").trim().slice(0, 200);
  return /^[-\s]*$/.test(t) || /^(?:https?:|adw_ad|unknown)/i.test(t) ? "" : t;
}
async function luisterNaarTitel(url: string): Promise<string> {
  const stop = new AbortController(), klok = setTimeout(() => stop.abort(), 8000);
  try {
    const r = await haalStroom(url, { stop: stop.signal, tijd: 6000, koppen: { "Icy-MetaData": "1" } }), elke = Number(r.headers.get("icy-metaint"));
    if (r.status !== 200 || !r.body || !(elke > 0 && elke <= 256_000)) return "";
    let buf = Buffer.alloc(0), vanaf = elke, keren = 0;
    for await (const s of r.body as unknown as AsyncIterable<Uint8Array>) {
      buf = Buffer.concat([buf, s]);
      // Vaak is het eerste blok leeg en staat de titel pas in het volgende.
      while (buf.length > vanaf) {
        const lang = buf[vanaf] * 16; if (buf.length < vanaf + 1 + lang) break;
        const t = titelUit(buf.subarray(vanaf + 1, vanaf + 1 + lang)); if (t || ++keren > 2) return t;
        vanaf += 1 + lang + elke;
      }
      if (buf.length > 1_000_000) return "";
    }
    return "";
  } catch { return ""; } finally { clearTimeout(klok); stop.abort(); }
}
const speelt = new Map<string, { op: number; titel: Promise<string> }>();

const nummers = { schema: { params: object({ id: integer(1) }) } };
export function radioRoutes(app: FastifyInstance) {
  deelSetup(app, "radio", RADIO_FEATURE);
  const mijn = (me: number, id: unknown) => { const z = db.prepare("SELECT * FROM radio_zenders WHERE id = ? AND user_id = ?").get(id, me) as Rij | undefined; if (!z) throw fail(404, "Deze zender staat niet meer in je lijst"); return z; };
  const alles = (me: number) => ({
    favorieten: db.prepare("SELECT * FROM radio_zenders WHERE user_id = ? AND volgorde IS NOT NULL ORDER BY volgorde, id").all(me) as Rij[],
    laatst: db.prepare("SELECT * FROM radio_zenders WHERE user_id = ? AND laatst IS NOT NULL ORDER BY laatst DESC LIMIT 20").all(me) as Rij[],
  });

  app.get("/api/radio", async (req) => alles(uid(req)));
  app.get<{ Querystring: { q?: string; land?: string; soort?: string } }>("/api/radio/zoeken", { schema: { querystring: object({ q: string(100), land: { type: "string", pattern: "^[A-Z]{0,2}$" }, soort: { type: "string", pattern: "^[a-z0-9 ]{0,30}$" } }) } }, async (req) => {
    const { q = "", land = "", soort = "" } = req.query; return { items: await zoek(q.trim(), land, soort) };
  });
  /** Een zender kiezen: favoriet, geluisterd, of allebei. Een eigen adres kan ook. */
  app.post<{ Body: Partial<Zender> & { naam: string; url: string; favoriet?: boolean; luister?: boolean } }>("/api/radio", {
    schema: { body: object({ bron: string(60), naam: string(120), url: string(1000), beeld: string(2000), site: string(2000), soort: string(80), land: string(2), favoriet: { type: "boolean" }, luister: { type: "boolean" } }, ["naam", "url"]) },
  }, async (req) => {
    const me = uid(req), b = req.body, url = veiligAdres(b.url).href, naam = b.naam.trim(); if (!naam) throw fail(400, "Geef de zender een naam");
    if ((db.prepare("SELECT COUNT(*) FROM radio_zenders WHERE user_id = ?").pluck().get(me) as number) >= MAX)
      db.prepare("DELETE FROM radio_zenders WHERE id = (SELECT id FROM radio_zenders WHERE user_id = ? AND volgorde IS NULL ORDER BY laatst LIMIT 1)").run(me);
    db.prepare("INSERT INTO radio_zenders (user_id, bron, naam, url, beeld, site, soort, land) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, url) DO NOTHING")
      .run(me, b.bron ?? "", naam, url, webadres(b.beeld ?? ""), webadres(b.site ?? ""), b.soort ?? "", b.land ?? "");
    const z = db.prepare("SELECT * FROM radio_zenders WHERE user_id = ? AND url = ?").get(me, url) as Rij;
    if (b.favoriet !== undefined) db.prepare("UPDATE radio_zenders SET volgorde = ? WHERE id = ?").run(b.favoriet ? z.volgorde ?? ((db.prepare("SELECT COALESCE(MAX(volgorde), 0) + 1 FROM radio_zenders WHERE user_id = ?").pluck().get(me)) as number) : null, z.id);
    if (b.luister) db.prepare("UPDATE radio_zenders SET laatst = ? WHERE id = ?").run(Date.now(), z.id);
    return mijn(me, z.id);
  });
  app.put<{ Body: { ids: number[] } }>("/api/radio/volgorde", { schema: { body: object({ ids: list(integer(1), MAX) }, ["ids"]) } }, async (req) => {
    const me = uid(req); db.transaction(() => req.body.ids.forEach((id, i) => db.prepare("UPDATE radio_zenders SET volgorde = ? WHERE id = ? AND user_id = ? AND volgorde IS NOT NULL").run(i + 1, id, me)))(); return alles(me);
  });
  app.delete<{ Params: { id: string } }>("/api/radio/:id", nummers, async (req) => { db.prepare("DELETE FROM radio_zenders WHERE id = ?").run(mijn(uid(req), req.params.id).id); return { ok: true }; });
  /** Het geluid via je cloud: alleen zo mag de webpagina het bewaren om terug te spoelen (web/shared/band.js). Lukt het niet, dan speelt hij rechtstreeks. */
  app.get<{ Params: { id: string } }>("/api/radio/:id/stroom", nummers, async (req, reply) => {
    const me = uid(req), z = mijn(me, req.params.id);
    return boundedWork("radio-stroom", 60, () => boundedWork(`radio-stroom:${me}`, 4, async () => {
      const weg = new AbortController(); reply.raw.on("close", () => weg.abort());
      const r = await haalStroom(z.url, { stop: weg.signal, tijd: 10_000 }), type = (r.headers.get("content-type") ?? "").split(";")[0].trim();
      if (r.status !== 200 || !r.body || !/^audio\/[\w.+-]+$/.test(type) || /mpegurl/i.test(type)) { await r.body?.cancel(); throw fail(502, "Deze zender is nu niet op te halen"); }
      const stroom = Readable.fromWeb(r.body as never); stroom.on("error", () => reply.raw.destroy());
      await reply.type(type).header("Cache-Control", "no-store").header("X-Accel-Buffering", "no").send(stroom); return reply;
    }, 0), 0);
  });
  /** Je cloud luistert heel even mee om de titel te lezen. Luisteren er meer mensen of toestellen, dan telt dat één keer. */
  app.get<{ Params: { id: string } }>("/api/radio/:id/nu", nummers, async (req) => {
    const { url } = mijn(uid(req), req.params.id); let s = speelt.get(url);
    if (!s || Date.now() - s.op > 15_000) { if (speelt.size > 200) speelt.clear(); speelt.set(url, (s = { op: Date.now(), titel: boundedWork("radio-titels", 6, () => luisterNaarTitel(url)) })); }
    try { return { titel: await s.titel }; } catch { return { titel: "" }; }
  });
}
