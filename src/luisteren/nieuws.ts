import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { isNotLeader } from "../cluster/fence.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { haalOp, veiligAdres } from "../veiligophalen.js";
import { registreerVertrek } from "../vertrek/index.js";
import { boundedWork } from "../work.js";
import { artikelUit, kopVan, uitSitemap } from "./artikel.js";
import { blocked, deelSetup, fail, luisterDeel } from "./basis.js";
import { feedsOpPagina, leesFeed, leesOpml, maakOpml, type Stuk } from "./feed.js";
import { blokken, lees, type Blok } from "./tekst.js";

/** Nieuws: je eigen krant uit de feeds van sites die je kiest, zonder reclame en zonder dat een site ziet wat je leest. */
export const NIEUWS_FEATURE = "nieuws-v1";
luisterDeel("nieuws", "Nieuws", "Je eigen krant uit de nieuwssites die je kiest, rustig en zonder reclame.", "nieuws");
registreerVertrek({ id: "nieuws", naam: "Nieuws", eigen: true, tabellen: ["nieuws_berichten", "nieuws_bronnen"] });

const MIN = 60_000, DAG = 864e5, ELKE = 20 * MIN, MAX_BRONNEN = 100, PER_BRON = 100;
/** Bekende sites: één tik om te volgen. `alleen`: het begin van de link, als de feed ook andere dingen heeft. */
export const BEKEND: { naam: string; url: string; alleen?: string; eerste?: boolean }[] = [
  { naam: "NOS Nieuws", url: "https://feeds.nos.nl/nosnieuwsalgemeen", eerste: true }, { naam: "Rijnmond", url: "https://www.rijnmond.nl/rss/index.xml" }, { naam: "NOS Sport", url: "https://feeds.nos.nl/nossportalgemeen" },
  { naam: "NU.nl", url: "https://www.nu.nl/rss/Algemeen", eerste: true }, { naam: "RTL Nieuws", url: "https://www.rtl.nl/rss.xml" }, { naam: "NRC", url: "https://www.nrc.nl/rss/" }, { naam: "de Volkskrant", url: "https://www.volkskrant.nl/voorpagina/rss.xml" }, { naam: "AD", url: "https://www.ad.nl/home/rss.xml" },
  { naam: "Tweakers", url: "https://tweakers.net/feeds/mixed.xml", alleen: "tweakers.net/nieuws/" }, { naam: "BBC News", url: "https://feeds.bbci.co.uk/news/rss.xml" }, { naam: "The Guardian", url: "https://www.theguardian.com/world/rss" }, { naam: "AI Report", url: "https://www.aireport.nl/sitemap.xml", alleen: "aireport.nl/artikel/" },
];
interface Bron { id: number; user_id: number; url: string; naam: string; alleen: string; etag: string; gelukt: number | null; volgende: number; fout: string | null }
interface Bericht { id: number; bron_id: number | null; bron: string; titel: string; link: string; beeld: string; maker: string; datum: number; tekst: string; heel: number; gelezen: number | null; bewaard: number | null }
const kort = (u: string) => u.replace(/^https?:\/\/(?:www\.)?/, "").toLowerCase();
/** Meetcodes in een link (utm_…) gaan eraf. */
export function schoon(link: string): string { try { const u = new URL(link); for (const n of [...u.searchParams.keys()]) if (/^(?:utm_|fbclid$|gclid$|at_|cmp$|cmpid$|referrer$|wt_|icid$)/i.test(n)) u.searchParams.delete(n); return u.href; } catch { return link; } }

// ───────── Bijwerken ─────────

type Nieuw = Pick<Stuk, "guid" | "titel" | "link" | "beeld" | "maker" | "datum"> & { tekst: Blok[] };
/** Een site zonder feed: de nieuwste pagina's uit de sitemap, en van elke nieuwe de titel en het begin. */
async function vanSitemap(b: Bron, xml: string, kent: Set<string>, nu: number): Promise<Nieuw[]> {
  const nieuw = uitSitemap(xml).filter((x) => kort(x.link).startsWith(b.alleen) && !kent.has(x.link)).sort((p, q) => q.datum - p.datum).slice(0, 15), uit: Nieuw[] = [];
  for (const x of nieuw) try {
    const r = await haalOp(x.link, { accept: "text/html", max: 4 * 1024 ** 2, tijd: 10_000 }); if (r.status !== 200) continue;
    const k = kopVan(lees(r.data, r.type), r.adres); if (k.titel) uit.push({ guid: x.link, link: x.link, titel: k.titel, beeld: k.beeld, maker: "", datum: Math.min(k.datum || x.datum || nu, nu), tekst: k.tekst ? [{ s: "p", t: k.tekst }] : [] });
  } catch { /* deze pagina een volgende keer */ }
  return uit;
}
async function werkBij(b: Bron, nu = Date.now(), diep = 0): Promise<void> {
  const r = await haalOp(b.url, { accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/html;q=0.5", max: 12 * 1024 ** 2, koppen: b.etag ? { "If-None-Match": b.etag } : {} });
  const klaar = (naam: string, etag: string) => db.prepare("UPDATE nieuws_bronnen SET naam = ?, etag = ?, gelukt = ?, volgende = ?, fout = NULL WHERE id = ?").run(naam, etag, nu, nu + ELKE, b.id);
  if (r.status === 304) { klaar(b.naam, b.etag); return; }
  if (r.status !== 200) throw fail(400, r.status === 404 || r.status === 410 ? "Op dit adres staat geen nieuws (meer)" : "Deze site is nu niet op te halen");
  const xml = lees(r.data, r.type), kent = new Set(db.prepare("SELECT guid FROM nieuws_berichten WHERE bron_id = ?").pluck().all(b.id) as string[]);
  let stukken: Nieuw[], naam = b.naam;
  if (/<urlset[\s>]/i.test(xml.slice(0, 3000))) { if (!b.alleen) throw fail(400, "Deze site heeft geen feed"); stukken = await vanSitemap(b, xml, kent, nu); }
  else {
    // Een gewoon webadres: volg de feed die de pagina zelf noemt.
    if (!b.gelukt && !diep && /<html[\s>]/i.test(xml.slice(0, 5000)) && !/<(?:rss|feed|rdf:RDF)[\s>]/i.test(xml.slice(0, 5000))) {
      const feed = feedsOpPagina(xml, r.adres)[0]; if (!feed) throw fail(400, "Deze site heeft geen feed om te volgen");
      if (db.prepare("SELECT 1 FROM nieuws_bronnen WHERE user_id = ? AND url = ?").get(b.user_id, feed)) throw fail(400, "Deze site volg je al");
      db.prepare("UPDATE nieuws_bronnen SET url = ? WHERE id = ?").run(feed, b.id); return werkBij({ ...b, url: feed }, nu, 1);
    }
    const f = leesFeed(xml, r.adres, PER_BRON); naam ||= f.titel || new URL(b.url).hostname.replace(/^www\./, "");
    stukken = f.stukken.filter((s) => s.titel && (!b.alleen || kort(s.link).startsWith(b.alleen))).map((s) => ({ ...s, link: schoon(s.link), datum: Math.min(s.datum || nu, nu), tekst: blokken(s.html, 300) }));
  }
  db.transaction(() => {
    const erin = db.prepare(`INSERT INTO nieuws_berichten (user_id, bron_id, bron, guid, titel, link, beeld, maker, datum, tekst) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, bron_id, guid) DO UPDATE SET titel=excluded.titel, link=excluded.link, beeld=CASE WHEN excluded.beeld<>'' THEN excluded.beeld ELSE beeld END, tekst=CASE WHEN heel=1 THEN tekst ELSE excluded.tekst END WHERE titel<>excluded.titel OR (heel=0 AND tekst<>excluded.tekst)`);
    for (const s of stukken) if (s.datum > nu - 30 * DAG || !kent.size) erin.run(b.user_id, b.id, naam, s.guid || s.link, s.titel, s.link, s.beeld, s.maker, s.datum, JSON.stringify(s.tekst));
    db.prepare("DELETE FROM nieuws_berichten WHERE bron_id = ? AND bewaard IS NULL AND id NOT IN (SELECT id FROM nieuws_berichten WHERE bron_id = ? ORDER BY datum DESC, id DESC LIMIT ?)").run(b.id, b.id, PER_BRON * 2);
    klaar(naam, r.etag.slice(0, 200));
  })();
}
async function probeer(b: Bron, nu = Date.now()) {
  try { await werkBij(b, nu); } catch (e) {
    if (isNotLeader(e)) return;
    const uitleg = (e as { statusCode?: number }).statusCode; if (!uitleg) console.error("nieuws:", (e as Error).message);
    db.prepare("UPDATE nieuws_bronnen SET fout = ?, volgende = ? WHERE id = ?").run(uitleg ? (e as Error).message : "Deze site is niet te lezen", nu + 3 * ELKE, b.id);
  }
}
async function samen(lijst: Bron[], nu = Date.now()) { const rij = [...lijst]; await Promise.all(Array.from({ length: 5 }, async () => { for (let b; (b = rij.shift());) await probeer(b, nu); })); }
let bezig = false;
export async function nieuwsRonde(nu = Date.now()) {
  if (bezig || !runtime.isLeader() || blocked(NIEUWS_FEATURE) || !onderdeelAan("nieuws")) return;
  bezig = true;
  try { await samen((db.prepare("SELECT * FROM nieuws_bronnen WHERE volgende <= ? ORDER BY volgende LIMIT 60").all(nu) as Bron[]).filter((b) => onderdeelAan("nieuws", b.user_id)).slice(0, 25), nu); } finally { bezig = false; }
}

// ───────── Lezen ─────────

const begin = (t: string) => (JSON.parse(t) as Blok[]).filter((b) => b.s !== "h").map((b) => b.t).join(" ").slice(0, 220);
const kortVan = (b: Bericht) => ({ id: b.id, bron: b.bron, bronId: b.bron_id, titel: b.titel, begin: begin(b.tekst), beeld: b.beeld, datum: b.datum, gelezen: !!b.gelezen, bewaard: !!b.bewaard });
const mijnBericht = (me: number, id: unknown) => { const b = db.prepare("SELECT * FROM nieuws_berichten WHERE id = ? AND user_id = ?").get(id, me) as Bericht | undefined; if (!b) throw fail(404, "Dit bericht is er niet meer"); return b; };
const heelVan = (b: Bericht) => ({ ...kortVan(b), link: b.link, maker: b.maker, tekst: JSON.parse(b.tekst) as Blok[], heel: !!b.heel });
const mijnBron = (me: number, id: unknown) => { const b = db.prepare("SELECT * FROM nieuws_bronnen WHERE id = ? AND user_id = ?").get(id, me) as Bron | undefined; if (!b) throw fail(404, "Deze bron volg je niet meer"); return b; };
const bronnenVan = (me: number) => (db.prepare("SELECT b.*, (SELECT COUNT(*) FROM nieuws_berichten x WHERE x.bron_id = b.id AND x.gelezen IS NULL) AS nieuw FROM nieuws_bronnen b WHERE user_id = ? ORDER BY naam COLLATE NOCASE").all(me) as (Bron & { nieuw: number })[]).map((b) => ({ id: b.id, naam: b.naam || kort(b.url), url: b.url, alleen: b.alleen, nieuw: b.nieuw, fout: b.fout, gelukt: b.gelukt }));

const nummers = { schema: { params: object({ id: integer(1) }) } }, jaNee = { type: "boolean" };
const alleenNetjes = (s = "") => kort(s.trim()).slice(0, 200);
export function nieuwsRoutes(app: FastifyInstance) {
  deelSetup(app, "nieuws", NIEUWS_FEATURE);

  app.get<{ Querystring: { lijst?: "nieuw" | "alles" | "bewaard"; bron?: number; q?: string; vanaf?: number; aantal?: number } }>("/api/nieuws", {
    schema: { querystring: object({ lijst: { type: "string", enum: ["nieuw", "alles", "bewaard"] }, bron: integer(1), q: string(200), vanaf: integer(0, 100_000), aantal: integer(1, 100) }) },
  }, async (req) => {
    const me = uid(req), { lijst = "nieuw", bron, q = "", vanaf = 0, aantal = 20 } = req.query, zoek = `%${q.trim().replace(/[\\%_]/g, "\\$&")}%`;
    const waar = `FROM nieuws_berichten WHERE user_id = ? ${{ nieuw: "AND gelezen IS NULL", alles: "", bewaard: "AND bewaard IS NOT NULL" }[lijst]} ${bron ? "AND bron_id = ?" : ""} AND (titel LIKE ? ESCAPE '\\' OR tekst LIKE ? ESCAPE '\\')`, w = [me, ...(bron ? [bron] : []), zoek, zoek];
    return { bronnen: bronnenVan(me), totaal: db.prepare(`SELECT COUNT(*) ${waar}`).pluck().get(...w), items: (db.prepare(`SELECT * ${waar} ORDER BY ${lijst === "bewaard" ? "bewaard" : "datum"} DESC, id DESC LIMIT ? OFFSET ?`).all(...w, aantal, vanaf) as Bericht[]).map(kortVan) };
  });
  app.get("/api/nieuws/bronnen", async (req) => { const b = bronnenVan(uid(req)), al = new Set(b.map((x) => x.url)); return { bronnen: b, bekend: BEKEND.map((x) => ({ ...x, gevolgd: al.has(x.url) })) }; });
  app.post<{ Body: { url: string; naam?: string; alleen?: string } }>("/api/nieuws/bronnen", { schema: { body: object({ url: string(2000), naam: string(120), alleen: string(200) }, ["url"]) } }, async (req) => {
    const me = uid(req), invoer = req.body.url.trim(), url = veiligAdres(/^[a-z]+:\/\//i.test(invoer) ? invoer : `https://${invoer}`).href, vast = BEKEND.find((b) => b.url === url || kort(b.url).split("/")[0] === kort(url).replace(/\/$/, "")), adres = vast?.url ?? url;
    const al = db.prepare("SELECT id FROM nieuws_bronnen WHERE user_id = ? AND url = ?").pluck().get(me, adres); if (al) return { id: al };
    if ((db.prepare("SELECT COUNT(*) FROM nieuws_bronnen WHERE user_id = ?").pluck().get(me) as number) >= MAX_BRONNEN) throw fail(400, "Je volgt al honderd bronnen. Haal er eerst een weg.");
    const id = Number(db.prepare("INSERT INTO nieuws_bronnen (user_id, url, naam, alleen, gemaakt) VALUES (?, ?, ?, ?, ?)").run(me, adres, req.body.naam?.trim() || vast?.naam || "", alleenNetjes(req.body.alleen ?? vast?.alleen), Date.now()).lastInsertRowid);
    try { await werkBij(mijnBron(me, id)); } catch (e) {
      // Een bekende site die even niet meewerkt blijft staan en komt later; een eigen adres dat niet klopt niet.
      if (vast) { await probeer(mijnBron(me, id)); return { id }; }
      db.prepare("DELETE FROM nieuws_bronnen WHERE id = ?").run(id); throw e;
    }
    return { id };
  });
  app.patch<{ Params: { id: string }; Body: { naam?: string; alleen?: string } }>("/api/nieuws/bronnen/:id", { schema: { ...nummers.schema, body: object({ naam: string(120), alleen: string(200) }) } }, async (req) => {
    const b = mijnBron(uid(req), req.params.id), naam = req.body.naam?.trim() || b.naam;
    db.transaction(() => { db.prepare("UPDATE nieuws_bronnen SET naam = ?, alleen = ?, etag = '', volgende = 0 WHERE id = ?").run(naam, alleenNetjes(req.body.alleen ?? b.alleen), b.id); db.prepare("UPDATE nieuws_berichten SET bron = ? WHERE bron_id = ?").run(naam, b.id); })();
    return { ok: true };
  });
  /** Wat je bewaarde blijft, ook als je de bron niet meer volgt. */
  app.delete<{ Params: { id: string } }>("/api/nieuws/bronnen/:id", nummers, async (req) => {
    const b = mijnBron(uid(req), req.params.id);
    db.transaction(() => { db.prepare("DELETE FROM nieuws_berichten WHERE bron_id = ? AND bewaard IS NULL").run(b.id); db.prepare("UPDATE nieuws_berichten SET bron_id = NULL WHERE bron_id = ?").run(b.id); db.prepare("DELETE FROM nieuws_bronnen WHERE id = ?").run(b.id); })();
    return { ok: true };
  });
  app.post("/api/nieuws/ververs", async (req) => { await samen(db.prepare("SELECT * FROM nieuws_bronnen WHERE user_id = ? AND COALESCE(gelukt, 0) < ? LIMIT 100").all(uid(req), Date.now() - MIN) as Bron[]); return { ok: true }; });
  /** Alles gelezen tot en met het bericht dat je bovenaan zag: wat intussen binnenkwam blijft nieuw. */
  app.post<{ Body: { tot: number; bron?: number } }>("/api/nieuws/gelezen", { schema: { body: object({ tot: integer(0), bron: integer(1) }, ["tot"]) } }, async (req) => {
    const nu = Date.now(), n = db.prepare(`UPDATE nieuws_berichten SET gelezen = ? WHERE user_id = ? AND gelezen IS NULL AND datum <= ? ${req.body.bron ? "AND bron_id = ?" : ""}`).run(...[nu, uid(req), req.body.tot, ...(req.body.bron ? [req.body.bron] : [])]).changes; return { aantal: n, op: nu };
  });
  app.post<{ Body: { op: number } }>("/api/nieuws/ongelezen", { schema: { body: object({ op: integer(1) }, ["op"]) } }, async (req) => ({ aantal: db.prepare("UPDATE nieuws_berichten SET gelezen = NULL WHERE user_id = ? AND gelezen = ?").run(uid(req), req.body.op).changes }));

  app.get("/api/nieuws/opml", async (req, reply) => reply.type("text/x-opml; charset=utf-8").header("Content-Disposition", 'attachment; filename="nieuws.opml"').send(maakOpml("Nieuws", bronnenVan(uid(req)).map((b) => ({ titel: b.naam, feed: b.url })))));
  app.post<{ Body: { opml: string } }>("/api/nieuws/opml", { schema: { body: object({ opml: string(3_000_000) }, ["opml"]) } }, async (req) => {
    const me = uid(req), lijst = leesOpml(req.body.opml); let nieuw = 0, n = db.prepare("SELECT COUNT(*) FROM nieuws_bronnen WHERE user_id = ?").pluck().get(me) as number;
    db.transaction(() => { for (const a of lijst) { if (n >= MAX_BRONNEN) break; let url: string; try { url = veiligAdres(a.feed).href; } catch { continue; } const c = db.prepare("INSERT INTO nieuws_bronnen (user_id, url, naam, gemaakt) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").run(me, url, a.titel, Date.now()).changes; nieuw += c; n += c; } })();
    setTimeout(() => void nieuwsRonde().catch((e) => console.error("nieuws:", (e as Error).message)), 0).unref();
    return { gevonden: lijst.length, nieuw };
  });

  app.get<{ Params: { id: string } }>("/api/nieuws/:id", nummers, async (req) => heelVan(mijnBericht(uid(req), req.params.id)));
  app.patch<{ Params: { id: string }; Body: { gelezen?: boolean; bewaard?: boolean } }>("/api/nieuws/:id", { schema: { ...nummers.schema, body: object({ gelezen: jaNee, bewaard: jaNee }) } }, async (req) => {
    const me = uid(req), b = mijnBericht(me, req.params.id), nu = Date.now(), zet = (oud: number | null, wil?: boolean) => (wil === undefined ? oud : wil ? oud ?? nu : null);
    db.prepare("UPDATE nieuws_berichten SET gelezen = ?, bewaard = ? WHERE id = ?").run(zet(b.gelezen, req.body.gelezen), zet(b.bewaard, req.body.bewaard), b.id);
    return heelVan(mijnBericht(me, b.id));
  });
  /** De hele tekst van de site zelf, als de feed alleen het begin geeft. Je cloud haalt hem op; de site ziet jou niet. */
  app.post<{ Params: { id: string } }>("/api/nieuws/:id/heel", nummers, async (req) => {
    const me = uid(req), b = mijnBericht(me, req.params.id); if (b.heel || !b.link) return heelVan(b);
    const tekst = await boundedWork(`nieuws-heel:${me}`, 3, async () => { const r = await haalOp(b.link, { accept: "text/html", max: 6 * 1024 ** 2, tijd: 15_000, doorverwijzen: 8 }); return r.status === 200 ? artikelUit(lees(r.data, r.type)) : []; });
    const lang = (x: Blok[]) => x.reduce((n, y) => n + y.t.length, 0);
    if (lang(tekst) < 300 || lang(tekst) <= lang(JSON.parse(b.tekst))) throw fail(400, "De site geeft niet meer tekst dan dit. Open het bericht op de site zelf.");
    db.prepare("UPDATE nieuws_berichten SET tekst = ?, heel = 1 WHERE id = ?").run(JSON.stringify(tekst), b.id);
    return heelVan(mijnBericht(me, b.id));
  });
}
