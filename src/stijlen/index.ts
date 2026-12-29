/**
 * De stijlen die iemand kan kiezen: pakketten (wat dat is staat in pakket.ts). Wat bij de uitgave in de map stijlen/ zat is er meteen. Nieuwe en
 * verbeterde stijlen komen los uit de winkel (winkel.ts), zonder nieuwe versie van de cloud, en staan dan in de database: zo heeft elke server ze, en
 * een teruggezette back-up ook. Van dezelfde stijl telt de hoogste versie.
 *
 * De app krijgt met /api/me de beschrijving van de gekozen stijl mee en haalt alleen die ene op, onder een adres dat met de inhoud mee verandert.
 */
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { requireAuth, tokenFrom, tokenUser } from "../auth.js";
import { cloudGeldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { db } from "../db.js";
import { taalVan } from "../taal/index.js";
import { DOELEN, metEsbuild } from "../webbundel.js";
import { BOUWSTENEN, inpakken, leesMap, mappen, SOORT, uitpakken, type Pakket, type Stijl } from "./pakket.js";
import { dicht, inWinkel, kijk, pakketUit, winkel } from "./winkel.js";
import { alsBytes, alsTekst } from "../bytes.js";

registreerInstelling({ id: "stijlen-bijwerken", naam: "Stijlen vanzelf bijwerken", icoon: "ophalen", uitleg: "Je cloud kijkt elke dag bij GitHub, waar wij de stijlen uitgeven, of er een nieuwe versie is van een stijl die iemand gebruikt. Zet je dit uit, dan kies je zelf wanneer.",
  soort: "aan", vak: "server", standaard: true, alleenCloud: true });

/** De schermen waar een stijl een plaatje van heeft, voor de plank in Meer (scripts/stijlbeelden.mjs maakt ze). */
const BEELDEN = ["vandaag", "mail", "agenda"], UUR = 3_600_000;
const MAP = path.resolve(import.meta.dirname, "../../stijlen");
/** 424: het ligt aan iets buiten deze cloud, en daar is de zin voor. */
const mis = (tekst: string, statusCode: number) => Object.assign(new Error(tekst), { statusCode });

// ───────── Wat er in deze cloud is ─────────

/** Uit de map. Klopt er een niet, dan doet hij niet mee: een fout in een stijl mag de cloud nooit tegenhouden. */
const uitMap = new Map<string, Pakket>();
for (const id of mappen(MAP)) try { const p = leesMap(MAP, id); if (p.stijl.bouwstenen <= BOUWSTENEN) uitMap.set(id, p); } catch (e) { console.error((e as Error).message); }
// Wie aan een stijl werkt ziet een wijziging meteen; in het echt zit hij vast in de versie.
const vers = (id: string) => { if (process.env.NODE_ENV !== "production" && uitMap.has(id)) try { uitMap.set(id, leesMap(MAP, id)); } catch (e) { console.error((e as Error).message); } return uitMap.get(id); };

/** Uit de winkel. Uitpakken hoeft maar één keer per versie. */
const uitgepakt = new Map<string, { versie: number; pakket: Pakket | undefined }>();
function opgehaald(id: string): Pakket | undefined {
  const versie = db.prepare("SELECT versie FROM stijlen WHERE id = ?").pluck().get(id) as number | undefined; if (versie === undefined) return undefined;
  let u = uitgepakt.get(id);
  if (u?.versie !== versie) {
    let pakket: Pakket | undefined;
    // Een cloud die terugging naar een vorige versie kan een stijl hebben die meer bouwstenen nodig heeft: dan telt wat er in de map zit.
    try { const p = uitpakken(id, alsBytes(db.prepare("SELECT inhoud FROM stijlen WHERE id = ?").pluck().get(id) as string | Buffer)); if (p.stijl.bouwstenen <= BOUWSTENEN) pakket = p; } catch (e) { console.error((e as Error).message); }
    uitgepakt.set(id, (u = { versie, pakket }));
  }
  return u.pakket;
}
function beste(id: string): Pakket | undefined { const a = vers(id), b = opgehaald(id); return b && b.stijl.versie > (a?.stijl.versie ?? 0) ? b : a; }
const aanwezig = () => [...new Set([...uitMap.keys(), ...(db.prepare("SELECT id FROM stijlen").pluck().all() as string[])])].filter(beste).sort();
/** De regel uit de winkel, als die nieuwer is dan wat er in de cloud is. */
const nieuwer = (id: string) => { const u = inWinkel(id); return u && u.stijl.versie > (beste(id)?.stijl.versie ?? 0) ? u : undefined; };

/** Zorgt dat de nieuwste versie van een stijl in de cloud staat. Is de winkel er niet, dan geldt wat er al was. */
export async function neem(id: string): Promise<Pakket> {
  await kijk(); const al = beste(id); if (!nieuwer(id)) { if (al) return al; throw dicht() ? mis("De winkel met stijlen is nu niet te bereiken. Probeer het straks opnieuw.", 424) : mis("Deze stijl bestaat niet", 404); }
  try {
    const p = (await pakketUit(id))!;
    db.prepare("INSERT INTO stijlen (id, versie, opgehaald, inhoud) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET versie = excluded.versie, opgehaald = excluded.opgehaald, inhoud = excluded.inhoud").run(id, p.stijl.versie, Date.now(), alsTekst(inpakken(p)));
    return p;
  } catch (e) {
    console.error("stijlen:", (e as Error).message); if (al) return al;
    throw mis("Deze stijl is nu niet op te halen. Probeer het straks opnieuw.", 424);
  }
}
/** Een stijl die iemand gebruikt bijhouden, zonder dat hij erop wacht. */
const geprobeerd = new Map<string, number>();
function houdBij(id: string, er: boolean) {
  if (er && !(nieuwer(id) && cloudGeldt("stijlen-bijwerken"))) return;
  if (Date.now() - (geprobeerd.get(id) ?? 0) < UUR / 4) return; geprobeerd.set(id, Date.now());
  void neem(id).catch(() => { /* staat al in het logboek; de app houdt zijn gewone vorm */ });
}
/** Elke dag één keer in de winkel kijken; wat iemand gebruikt komt daarna vanzelf mee (houdBij). */
export async function stijlRonde() { if (cloudGeldt("stijlen-bijwerken")) await kijk(24 * UUR); }

// ───────── Voor de app ─────────

/** Wat een toestel nodig heeft om de stijl te gebruiken. */
export interface Kort extends Pick<Stijl, "id" | "naam" | "versie" | "kleur" | "held" | "boven" | "stand" | "hoeken" | "letter" | "vormen" | "opbouw"> { pad: string }
const kort = ({ stijl: { id, naam, versie, kleur, held, boven, stand, hoeken, letter, vormen, opbouw }, pad }: Pick<Pakket, "stijl" | "pad">): Kort => ({ id, naam, versie, kleur, ...(held ? { held } : {}), ...(boven ? { boven } : {}), ...(stand ? { stand } : {}), ...(hoeken ? { hoeken } : {}), ...(letter ? { letter } : {}), vormen, ...(opbouw ? { opbouw } : {}), pad });
/** De stijl die iemand koos. */
export function stijl(id: string): Kort | undefined { const p = beste(id); houdBij(id, !!p); return p && kort(p); }
/** Alles wat er te kiezen is, als [id, naam], ook wat nog in de winkel staat: zo staan ze ook bij Regels en bij de gewone vormen (src/thema.ts). */
export const stijlnamen = (): [string, string][] => [...new Map([...winkel().map((u): [string, string] => [u.stijl.id, u.stijl.naam]), ...aanwezig().map((id): [string, string] => [id, beste(id)!.stijl.naam])])].sort(([a], [b]) => (a < b ? -1 : 1));

/** Eén stijl op de plank. `heeft`: hij is al in je cloud. `nieuwer`: er is een nieuwere versie, en die komt mee zodra iemand de stijl kiest of bijwerkt. */
function opPlank(id: string, taal: string) {
  const p = beste(id), u = nieuwer(id), van = p ?? u!, zin = (z?: Record<string, string>) => z?.[taal] ?? z?.nl;
  const pad = (p ?? u!).pad, beelden = p ? BEELDEN.filter((b) => p.bestanden.has(`${b}.webp`)) : BEELDEN;
  return { ...kort(van), bouwstenen: van.stijl.bouwstenen, over: zin(van.stijl.over), ...(van.stijl.nieuw ? { nieuw: zin(van.stijl.nieuw) } : {}), heeft: !!p, beelden: Object.fromEntries(beelden.map((b) => [b, `${pad}/${b}.webp`])), ...(p && u ? { nieuwer: { versie: u.stijl.versie, nieuw: zin(u.stijl.nieuw) } } : {}) };
}

/**
 * Opmaak mag genest geschreven zijn; oudere toestellen kennen dat niet, dus dat rekenen we hier uit. Bestanden krijgen hun hele adres: staat er een in een waarde
 * (`--kop-vlak: url("lijnen.svg")`), dan zoekt een browser hem anders naast de opmaak die de waarde gebruikt, en dat is die van de app.
 */
const klaar = new Map<string, Promise<string>>();
const metAdres = (p: Pakket) => p.bestanden.get("stijl.css")!.toString().replace(/url\(\s*(["']?)([a-z0-9-]+\.[a-z0-9]+)\1\s*\)/gi, `url("${p.pad}/$2")`);
function opmaak(p: Pakket) {
  let css = klaar.get(p.pad);
  if (!css) klaar.set(p.pad, (css = metEsbuild(({ transform }) => transform(metAdres(p), { loader: "css", minify: true, target: DOELEN, charset: "utf8", logLevel: "silent" })).then((r) => r.code)));
  css.catch(() => klaar.delete(p.pad)); return css;
}

export function stijlRoutes(app: FastifyInstance) {
  app.get("/api/stijlen", { preHandler: requireAuth }, async (req) => {
    // Een trage winkel houdt de plank niet op: dan staat er wat je cloud al heeft.
    let klok: NodeJS.Timeout; await Promise.race([kijk(), new Promise((r) => { klok = setTimeout(r, 2500); })]).finally(() => clearTimeout(klok));
    const taal = taalVan(req); return { stijlen: stijlnamen().map(([id]) => opPlank(id, taal)), dicht: dicht() };
  });
  app.post<{ Params: { id: string } }>("/api/stijlen/:id", { preHandler: requireAuth }, async (req) => { await neem(req.params.id); return { stijl: opPlank(req.params.id, taalVan(req)) }; });
  // Zonder inloggen: het inlogscherm heeft je eigen stijl ook. Er staat niets van iemand in.
  app.get<{ Params: { id: string; versie: string; bestand: string } }>("/stijlen/:id/:versie/:bestand", async (req, reply) => {
    const { id, versie, bestand } = req.params, soort = SOORT[bestand.split(".").pop() ?? ""]; let p = beste(id);
    // Een plaatje van een stijl die nog in de winkel ligt loopt langs je cloud: je toestel hoeft zelf nergens heen. Alleen voor wie is ingelogd.
    if (!p && soort === SOORT.webp && inWinkel(id)?.pad.endsWith(`/${versie}`) && tokenUser(tokenFrom(req)) !== null) p = await pakketUit(id).catch(() => undefined);
    const data = p?.bestanden.get(bestand);
    if (!p || !data || !soort) return reply.code(404).send();
    // Tijdens een update kan een andere server nog de vorige versie hebben: dan nu wel gebruiken, maar niet onder dit adres bewaren.
    reply.header("Cache-Control", p.pad.endsWith(`/${versie}`) ? "public, max-age=31536000, immutable" : "no-store").header("X-Content-Type-Options", "nosniff").type(soort);
    if (bestand.endsWith(".svg")) reply.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
    return reply.send(bestand === "stijl.css" ? await opmaak(p) : data);
  });
}
