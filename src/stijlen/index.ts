/**
 * De stijlen die iemand kan kiezen: pakketten uit de map stijlen/ (wat een pakket is staat in pakket.ts). De app krijgt met /api/me de beschrijving van de
 * gekozen stijl mee en haalt alleen die ene op. Elk pakket heeft een eigen versie en een adres dat met de inhoud mee verandert.
 */
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth.js";
import { taalVan } from "../taal/index.js";
import { DOELEN, metEsbuild } from "../webbundel.js";
import { BOUWSTENEN, fout, maakPakket, SOORT, type Bestanden, type Pakket, type Stijl } from "./pakket.js";

/** De schermen waar een stijl een plaatje van heeft, voor de plank in Meer (scripts/stijlbeelden.mjs maakt ze). */
const BEELDEN = ["vandaag", "mail", "agenda"];
const MAP = path.resolve(import.meta.dirname, "../../stijlen");

/** Een pakket van de schijf. Klopt het niet, dan doet het niet mee: een fout in een stijl mag de cloud nooit tegenhouden. */
export function lees(id: string, map = MAP): Pakket {
  const hier = path.join(map, id), stijl = JSON.parse(fs.readFileSync(path.join(hier, "stijl.json"), "utf8")) as Stijl;
  const bestanden: Bestanden = new Map(fs.readdirSync(hier).filter((f) => f !== "stijl.json").sort().map((f) => [f, fs.readFileSync(path.join(hier, f))])), mis = fout(id, stijl, bestanden);
  if (mis) throw new Error(`stijlen/${id}: ${mis}`);
  return maakPakket(stijl, bestanden);
}
const mappen = () => (fs.existsSync(MAP) ? fs.readdirSync(MAP, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : []);
const pakketten = new Map<string, Pakket>();
for (const id of mappen()) try { const p = lees(id); if (p.stijl.bouwstenen <= BOUWSTENEN) pakketten.set(id, p); } catch (e) { console.error((e as Error).message); }
// Wie aan een stijl werkt ziet een wijziging meteen; in het echt zit hij vast in de versie.
const vers = (id: string) => { if (process.env.NODE_ENV !== "production" && pakketten.has(id)) try { pakketten.set(id, lees(id)); } catch (e) { console.error((e as Error).message); } return pakketten.get(id); };

/** Wat een toestel nodig heeft om de stijl te gebruiken. */
export interface Kort extends Pick<Stijl, "id" | "naam" | "versie" | "kleur" | "held" | "boven" | "hoeken" | "letter" | "vormen"> { pad: string }
const kort = ({ stijl: { id, naam, versie, kleur, held, boven, hoeken, letter, vormen }, pad }: Pakket): Kort => ({ id, naam, versie, kleur, ...(held ? { held } : {}), ...(boven ? { boven } : {}), ...(hoeken ? { hoeken } : {}), ...(letter ? { letter } : {}), vormen, pad });
export const stijl = (id: string | undefined): Kort | undefined => { const p = id ? vers(id) : undefined; return p && kort(p); };
/** Alle stijlen, als [id, naam]: zo staan ze ook bij Regels en bij de gewone vormen (src/thema.ts). */
export const stijlnamen = (): [string, string][] => [...pakketten.values()].map((p) => [p.stijl.id, p.stijl.naam]);

/** Opmaak mag genest geschreven zijn; oudere toestellen kennen dat niet, dus dat rekenen we hier uit. */
const klaar = new Map<string, Promise<string>>();
function opmaak(p: Pakket) {
  let css = klaar.get(p.pad);
  if (!css) klaar.set(p.pad, (css = metEsbuild(({ transform }) => transform(p.bestanden.get("stijl.css")!.toString(), { loader: "css", minify: true, target: DOELEN, charset: "utf8", logLevel: "silent" })).then((r) => r.code)));
  css.catch(() => klaar.delete(p.pad)); return css;
}

export function stijlRoutes(app: FastifyInstance) {
  app.get("/api/stijlen", { preHandler: requireAuth }, async (req) => { const taal = taalVan(req); return { stijlen: [...pakketten.keys()].map((id) => { const p = vers(id)!; return { ...kort(p), over: p.stijl.over[taal] ?? p.stijl.over.nl, beelden: BEELDEN.filter((b) => p.bestanden.has(`${b}.webp`)) }; }) }; });
  // Zonder inloggen: het inlogscherm heeft je eigen stijl ook. Er staat niets van iemand in.
  app.get<{ Params: { id: string; versie: string; bestand: string } }>("/stijlen/:id/:versie/:bestand", async (req, reply) => {
    const { id, versie, bestand } = req.params, p = vers(id), data = p?.bestanden.get(bestand), soort = SOORT[bestand.split(".").pop() ?? ""];
    if (!p || !data || !soort) return reply.code(404).send();
    // Tijdens een update kan een andere server nog de vorige versie hebben: dan nu wel gebruiken, maar niet onder dit adres bewaren.
    reply.header("Cache-Control", p.pad.endsWith(`/${versie}`) ? "public, max-age=31536000, immutable" : "no-store").header("X-Content-Type-Options", "nosniff").type(soort);
    if (bestand.endsWith(".svg")) reply.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
    return reply.send(bestand === "stijl.css" ? await opmaak(p) : data);
  });
}
