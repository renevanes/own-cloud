import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { isNotLeader } from "../cluster/fence.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { haalOp, haalStroom, veiligAdres } from "../veiligophalen.js";
import { registreerVertrek } from "../vertrek/index.js";
import { boundedWork } from "../work.js";
import { blocked, deelSetup, eigenKeuzes, fail, luisterDeel } from "./basis.js";
import { leesFeed, leesOpml, maakOpml, webadres } from "./feed.js";
import { leesHoofdstukken, overslaan, type Hoofdstuk } from "./reclame.js";
import { lees, platteTekst } from "./tekst.js";

/**
 * Podcasts: volgen, luisteren en verdergaan waar je was, op elk toestel. Afleveringen komen rechtstreeks van de maker; in je cloud
 * staan je abonnementen, wat je hoorde en je wachtrij. Zoeken gaat via de openbare zoekdienst van Apple, zonder iets over jou.
 */
export const PODCAST_FEATURE = "podcasts-v1", GEMIST_FEATURE = "podcasts-gemist-v1";
luisterDeel("podcasts", "Podcasts", "Volgen, luisteren en verdergaan waar je was, op je telefoon en je computer.", "geluid");
registreerSoort({ id: "podcasts.nieuw", onderdeel: "luisteren", naam: "Nieuwe aflevering van een podcast", uitleg: "Alleen van podcasts waarbij je dat aanzet.", standaard: { belang: "stil" } });

const MIN = 60_000, UUR = 36e5, DAG = 864e5, MAX_PODCASTS = 300, MAX_AFLEVERINGEN = 300, HEEL = 40, ELKE = UUR;
/** na: wat er vanzelf komt als een aflevering klaar is. Spoelen in seconden. */
interface Keuzes { na: "stop" | "hierna" | "zelfde" | "nieuw"; terug: number; vooruit: number; snelheid: number; reclame: boolean; gemist: boolean }
const keuzes = eigenKeuzes<Keuzes>("podcasts", { na: "zelfde", terug: 15, vooruit: 30, snelheid: 1, reclame: true, gemist: true });
registreerVertrek({ id: "podcasts", naam: "Podcasts", eigen: true, tabellen: ["podcast_gemist", "podcast_hierna", "podcast_stand", "podcast_afleveringen", "podcasts"],
  wissen: (wie) => { db.prepare("DELETE FROM settings WHERE key = ?").run(keuzes.sleutel(wie)); } });

interface Podcast { id: number; user_id: number; feed: string; titel: string; maker: string; beeld: string; tekst: string; link: string; gevolgd: number | null; melding: number; snelheid: number | null; begin: number; eind: number; gemaakt: number; etag: string; gelukt: number | null; volgende: number; fout: string | null }
interface Rij { id: number; podcast_id: number; titel: string; url: string; type: string; beeld: string; begin_tekst: string; datum: number; duur: number; grootte: number; plek: number | null; klaar: number | null; podcast: string; podcast_beeld: string; hierna: number | null }

// ───────── Bijwerken ─────────

/** Haalt de feed op. De eerste keer is een fout voor wie hem toevoegt; daarna blijft staan wat er stond. */
async function werkBij(p: Podcast, nu = Date.now()) {
  const r = await haalOp(p.feed, { accept: "application/rss+xml, application/xml;q=0.9, */*;q=0.5", max: 25 * 1024 ** 2, tijd: 40_000, doorverwijzen: 8, koppen: p.etag ? { "If-None-Match": p.etag } : {} });
  if (r.status === 304) { db.prepare("UPDATE podcasts SET gelukt = ?, volgende = ?, fout = NULL WHERE id = ?").run(nu, nu + ELKE, p.id); return; }
  if (r.status === 404 || r.status === 410) throw fail(400, "Op dit adres staat geen podcast (meer)");
  if (r.status !== 200) throw fail(400, "Deze podcast is nu niet op te halen");
  const f = leesFeed(lees(r.data, r.type), r.adres, MAX_AFLEVERINGEN), alle = f.stukken.filter((s) => s.geluid);
  if (!alle.length) throw fail(400, "In deze feed staan geen afleveringen om te luisteren");
  // Sommige feeds geven elke aflevering hetzelfde kenmerk: dan telt het adres van het geluid.
  const vaak = new Map<string, number>(); for (const s of alle) vaak.set(s.guid, (vaak.get(s.guid) ?? 0) + 1);
  const erin = db.prepare(`INSERT INTO podcast_afleveringen (user_id, podcast_id, guid, titel, url, type, beeld, tekst, datum, duur, grootte, hoofdstukken) VALUES (@user, @podcast, @guid, @titel, @url, @type, @beeld, @tekst, @datum, @duur, @grootte, @hoofdstukken)
    ON CONFLICT(podcast_id, guid) DO UPDATE SET titel=excluded.titel, url=excluded.url, type=excluded.type, beeld=excluded.beeld, tekst=excluded.tekst, duur=CASE WHEN excluded.duur > 0 THEN excluded.duur ELSE duur END, grootte=excluded.grootte, hoofdstukken=excluded.hoofdstukken
    WHERE titel<>excluded.titel OR url<>excluded.url OR tekst<>excluded.tekst OR beeld<>excluded.beeld OR hoofdstukken<>excluded.hoofdstukken`);
  const nieuw: { id: number; titel: string }[] = [];
  db.transaction(() => {
    const kende = new Set(db.prepare("SELECT guid FROM podcast_afleveringen WHERE podcast_id = ?").pluck().all(p.id) as string[]), eerste = !p.gelukt, blijft = new Set<string>();
    alle.forEach((s, i) => {
      const guid = vaak.get(s.guid)! > 1 ? s.geluid : s.guid; if (blijft.has(guid)) return; blijft.add(guid);
      const id = erin.run({ user: p.user_id, podcast: p.id, guid, titel: s.titel || "Aflevering", url: s.geluid, type: s.type, beeld: s.beeld === f.beeld ? "" : s.beeld, tekst: platteTekst(s.html, i < HEEL ? 8000 : 400), datum: s.datum || nu, duur: s.duur, grootte: s.grootte, hoofdstukken: s.hoofdstukken }).lastInsertRowid;
      if (!eerste && !kende.has(guid) && s.datum > nu - 7 * DAG) nieuw.push({ id: Number(id), titel: s.titel });
    });
    // Wat uit de feed verdween gaat weg, behalve als je ernaar luisterde of het nog wilt horen.
    for (const a of db.prepare("SELECT id, guid FROM podcast_afleveringen a WHERE podcast_id = ? AND NOT EXISTS (SELECT 1 FROM podcast_stand s WHERE s.aflevering_id = a.id) AND NOT EXISTS (SELECT 1 FROM podcast_hierna h WHERE h.aflevering_id = a.id)").all(p.id) as { id: number; guid: string }[])
      if (!blijft.has(a.guid)) db.prepare("DELETE FROM podcast_afleveringen WHERE id = ?").run(a.id);
    db.prepare("UPDATE podcasts SET titel = ?, maker = ?, beeld = ?, tekst = ?, link = ?, etag = ?, gelukt = ?, volgende = ?, fout = NULL WHERE id = ?")
      .run(f.titel || p.titel || "Podcast", f.maker, f.beeld || p.beeld, f.tekst, f.link, r.etag.slice(0, 200), nu, nu + ELKE, p.id);
  })();
  if (p.gevolgd && p.melding && nieuw.length) {
    const n = nieuw[0];
    meld(p.user_id, "podcasts.nieuw", { titel: f.titel, tekst: n.titel, link: `deel/podcasts/a${n.id}`, sleutel: `podcast:${n.id}`, vertaald: true }, nu);
  }
}
async function probeer(p: Podcast, nu = Date.now()) {
  try { await werkBij(p, nu); } catch (e) {
    if (isNotLeader(e)) return;
    const uitleg = (e as { statusCode?: number }).statusCode;
    if (!uitleg) console.error("podcast:", (e as Error).message);
    db.prepare("UPDATE podcasts SET fout = ?, volgende = ? WHERE id = ?").run(uitleg ? (e as Error).message : "Deze podcast is niet te lezen", nu + ELKE, p.id);
  }
}
/** Een paar tegelijk; zo is een lange lijst snel klaar zonder één server te overvragen. */
async function samen(lijst: Podcast[], nu = Date.now()) {
  const rij = [...lijst]; await Promise.all(Array.from({ length: 4 }, async () => { for (let p; (p = rij.shift());) await probeer(p, nu); }));
}
let bezig = false;
export async function podcastRonde(nu = Date.now()) {
  if (bezig || !runtime.isLeader() || blocked(PODCAST_FEATURE) || !onderdeelAan("podcasts")) return;
  bezig = true;
  try {
    await samen((db.prepare("SELECT * FROM podcasts WHERE gevolgd IS NOT NULL AND volgende <= ? ORDER BY volgende LIMIT 40").all(nu) as Podcast[]).filter((p) => onderdeelAan("podcasts", p.user_id)).slice(0, 20), nu);
    // Alleen even bekeken en nooit geluisterd: na een maand opruimen.
    db.prepare(`DELETE FROM podcasts WHERE gevolgd IS NULL AND gemaakt < ? AND NOT EXISTS (SELECT 1 FROM podcast_afleveringen a WHERE a.podcast_id = podcasts.id
      AND (EXISTS (SELECT 1 FROM podcast_stand s WHERE s.aflevering_id = a.id) OR EXISTS (SELECT 1 FROM podcast_hierna h WHERE h.aflevering_id = a.id)))`).run(nu - 30 * DAG);
  } finally { bezig = false; }
}

// ───────── Lezen ─────────

const VELDEN = `a.id, a.podcast_id, a.titel, a.url, a.type, a.beeld, substr(a.tekst, 1, 200) AS begin_tekst, a.datum, a.duur, a.grootte, s.plek, s.klaar, p.titel AS podcast, p.beeld AS podcast_beeld, h.volgorde AS hierna
  FROM podcast_afleveringen a JOIN podcasts p ON p.id = a.podcast_id LEFT JOIN podcast_stand s ON s.aflevering_id = a.id LEFT JOIN podcast_hierna h ON h.aflevering_id = a.id`;
const toon = (r: Rij) => ({ id: r.id, podcastId: r.podcast_id, podcast: r.podcast, titel: r.titel, url: r.url, video: r.type.startsWith("video"), beeld: r.beeld || r.podcast_beeld, begin: r.begin_tekst.replace(/\s+/g, " "), datum: r.datum, duur: r.duur, grootte: r.grootte, plek: r.plek ?? 0, klaar: !!r.klaar, hierna: r.hierna !== null });
const vraag = (rest: string, ...w: unknown[]) => (db.prepare(`SELECT ${VELDEN} ${rest}`).all(...w) as Rij[]).map(toon);
/** Nieuw = sinds je volgt (en een week ervoor), nog niet begonnen, en niet ouder dan een maand. */
const NIEUW = "a.user_id = ? AND p.gevolgd IS NOT NULL AND s.aflevering_id IS NULL AND a.datum > MAX(p.gevolgd - 604800000, ? - 2592000000)";
const mijn = (me: number, id: unknown) => { const p = db.prepare("SELECT * FROM podcasts WHERE id = ? AND user_id = ?").get(id, me) as Podcast | undefined; if (!p) throw fail(404, "Deze podcast is er niet meer"); return p; };
const aflevering = (me: number, id: unknown) => { const a = db.prepare("SELECT * FROM podcast_afleveringen WHERE id = ? AND user_id = ?").get(id, me) as { id: number; podcast_id: number; url: string; tekst: string; duur: number; datum: number; hoofdstukken: string } | undefined; if (!a) throw fail(404, "Deze aflevering is er niet meer"); return a; };
const toonPodcast = (p: Podcast) => ({ id: p.id, feed: p.feed, titel: p.titel || new URL(p.feed).hostname, maker: p.maker, beeld: p.beeld, tekst: p.tekst, link: p.link, gevolgd: !!p.gevolgd, melding: !!p.melding, snelheid: p.snelheid, begin: p.begin, eind: p.eind, gelukt: p.gelukt, fout: p.fout });

/** Wat er na deze aflevering vanzelf komt, of null. Eerst altijd je eigen wachtrij. */
function volgende(me: number, a: { id: number; podcast_id: number; datum: number }, nu = Date.now()) {
  const k = keuzes.lees(me).na; if (k === "stop") return null;
  const rij = vraag("WHERE h.user_id = ? AND a.id <> ? ORDER BY h.volgorde LIMIT 1", me, a.id)[0];
  if (rij || k === "hierna") return rij ?? null;
  const zelfde = (na: string, richting: string) => vraag(`WHERE a.user_id = ? AND a.podcast_id = ? AND a.id <> ? AND COALESCE(s.klaar, 0) = 0 AND a.datum ${na} ? ORDER BY a.datum ${richting} LIMIT 1`, me, a.podcast_id, a.id, a.datum)[0];
  return zelfde(">", "ASC") ?? (k === "nieuw" ? vraag(`WHERE ${NIEUW} AND a.id <> ? ORDER BY a.datum DESC LIMIT 1`, me, nu, a.id)[0] : zelfde("<=", "DESC")) ?? null;
}

// ───────── Ontdekken (Apple) ─────────

/** Aan te passen door tests. */
export const bronnen = { zoek: "https://itunes.apple.com/search", lijst: "https://rss.applemarketingtools.com/api/v2/nl/podcasts/top/40/podcasts.json", opzoek: "https://itunes.apple.com/lookup" };
interface Gevonden { feed: string; titel: string; maker: string; beeld: string; soort: string }
const uitApple = (r: Record<string, unknown>): Gevonden[] => { const feed = webadres(String(r.feedUrl ?? "")); return feed ? [{ feed, titel: String(r.collectionName ?? r.trackName ?? ""), maker: String(r.artistName ?? ""), beeld: webadres(String(r.artworkUrl600 ?? r.artworkUrl100 ?? "")), soort: String(r.primaryGenreName ?? "") }] : []; };
async function apple(url: string): Promise<{ results?: Record<string, unknown>[]; feed?: { results?: { id?: string }[] } }> {
  try { const r = await haalOp(url, { accept: "application/json", tijd: 15_000 }); if (r.status === 200) return JSON.parse(r.tekst); } catch (e) { console.error("podcasts zoeken:", (e as Error).message); }
  throw fail(502, "Zoeken naar podcasts lukt nu niet. Probeer het zo opnieuw.");
}
let populair: { op: number; lijst: Gevonden[] } | null = null;
async function top(): Promise<Gevonden[]> {
  if (populair && Date.now() - populair.op < 12 * UUR) return populair.lijst;
  const ids = ((await apple(bronnen.lijst)).feed?.results ?? []).map((r) => String(r.id)).filter((id) => /^\d+$/.test(id));
  const per = new Map(((await apple(`${bronnen.opzoek}?entity=podcast&country=NL&id=${ids.join(",")}`)).results ?? []).map((r) => [String(r.collectionId), r]));
  const lijst = ids.flatMap((id) => (per.has(id) ? uitApple(per.get(id)!) : []));
  if (lijst.length) populair = { op: Date.now(), lijst };
  return lijst;
}

/** Voegt toe of vindt terug. Lukt de eerste keer ophalen niet, dan blijft er niets staan. */
async function voegToe(me: number, adres: string, volg: boolean): Promise<number> {
  const feed = veiligAdres(adres).href, nu = Date.now(), al = db.prepare("SELECT * FROM podcasts WHERE user_id = ? AND feed = ?").get(me, feed) as Podcast | undefined;
  if (al) {
    if (volg && !al.gevolgd) db.prepare("UPDATE podcasts SET gevolgd = ? WHERE id = ?").run(nu, al.id);
    if (!al.gelukt || nu - al.gelukt > 30 * MIN) await probeer(al, nu);
    return al.id;
  }
  if ((db.prepare("SELECT COUNT(*) FROM podcasts WHERE user_id = ?").pluck().get(me) as number) >= MAX_PODCASTS) throw fail(400, "Je hebt al heel veel podcasts. Stop eerst met er een te volgen.");
  const id = Number(db.prepare("INSERT INTO podcasts (user_id, feed, gevolgd, gemaakt) VALUES (?, ?, ?, ?)").run(me, feed, volg ? nu : null, nu).lastInsertRowid);
  try { await werkBij(mijn(me, id), nu); } catch (e) { db.prepare("DELETE FROM podcasts WHERE id = ?").run(id); throw e; }
  return id;
}

const kaal = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "");
const zoekApple = async (q: string) => ((await apple(`${bronnen.zoek}?media=podcast&entity=podcast&limit=40&country=NL&term=${encodeURIComponent(q)}`)).results ?? []).flatMap(uitApple);
/** Volgt de podcast met precies deze naam. Is die er niet, dan null: liever niets dan de verkeerde. */
export async function volgOpNaam(me: number, naam: string): Promise<number | null> { const g = (await zoekApple(naam)).find((x) => kaal(x.titel) === kaal(naam)); return g ? voegToe(me, g.feed, true) : null; }

const hoofdstukken = new Map<string, Hoofdstuk[]>();
async function hoofdstukkenVan(url: string): Promise<Hoofdstuk[]> {
  if (!url) return [];
  const had = hoofdstukken.get(url); if (had) return had;
  try {
    const r = await haalOp(url, { max: 2 * 1024 ** 2, tijd: 8000 }), h = r.status === 200 ? leesHoofdstukken(r.tekst) : [];
    if (hoofdstukken.size > 200) hoofdstukken.clear();
    hoofdstukken.set(url, h); return h;
  } catch { return []; }
}

/** Wat afliep terwijl je misschien sliep. Na twee weken vragen we er niet meer naar. */
const gemist = (me: number, nu = Date.now()) => { const plek = new Map((db.prepare("SELECT aflevering_id AS id, plek FROM podcast_gemist WHERE user_id = ? AND op > ?").all(me, nu - 14 * DAG) as { id: number; plek: number }[]).map((r) => [r.id, r.plek])); return vraag("JOIN podcast_gemist g ON g.aflevering_id = a.id WHERE g.user_id = ? AND g.op > ? ORDER BY g.op DESC LIMIT 30", me, nu - 14 * DAG).map((a) => ({ ...a, wakker: plek.get(a.id) ?? 0 })); };

const jaNee = { type: "boolean" }, getal = (min: number, max: number) => ({ type: "number", minimum: min, maximum: max }), nummers = { schema: { params: object({ id: integer(1) }) } };
export function podcastRoutes(app: FastifyInstance) {
  deelSetup(app, "podcasts", PODCAST_FEATURE);

  app.get("/api/podcasts", async (req) => {
    const me = uid(req), nu = Date.now(), tel = new Map((db.prepare(`SELECT a.podcast_id AS id, COUNT(*) AS n FROM podcast_afleveringen a JOIN podcasts p ON p.id = a.podcast_id LEFT JOIN podcast_stand s ON s.aflevering_id = a.id WHERE ${NIEUW} GROUP BY a.podcast_id`).all(me, nu) as { id: number; n: number }[]).map((r) => [r.id, r.n]));
    return {
      podcasts: (db.prepare("SELECT * FROM podcasts WHERE user_id = ? AND gevolgd IS NOT NULL ORDER BY titel COLLATE NOCASE").all(me) as Podcast[]).map((p) => ({ ...toonPodcast(p), tekst: undefined, nieuw: tel.get(p.id) ?? 0 })),
      nieuw: vraag(`WHERE ${NIEUW} ORDER BY a.datum DESC LIMIT 100`, me, nu), verder: vraag("WHERE s.user_id = ? AND s.klaar = 0 AND s.plek > 0 ORDER BY s.gewijzigd DESC LIMIT 30", me),
      hierna: vraag("WHERE h.user_id = ? ORDER BY h.volgorde", me), gemist: gemist(me), keuzes: keuzes.lees(me),
    };
  });
  app.get<{ Querystring: { q?: string } }>("/api/podcasts/zoeken", { schema: { querystring: object({ q: string(200) }) } }, async (req) => {
    const q = (req.query.q ?? "").trim(), volgt = new Set(db.prepare("SELECT feed FROM podcasts WHERE user_id = ? AND gevolgd IS NOT NULL").pluck().all(uid(req)) as string[]);
    const items = q ? await zoekApple(q) : await top();
    return { items: items.map((i) => ({ ...i, gevolgd: volgt.has(i.feed) })) };
  });
  app.post<{ Body: { feed: string; volg?: boolean } }>("/api/podcasts", { schema: { body: object({ feed: string(2000), volg: jaNee }, ["feed"]) } }, async (req) => ({ id: await voegToe(uid(req), req.body.feed, req.body.volg !== false) }));
  app.post("/api/podcasts/ververs", async (req) => {
    const me = uid(req); await samen(db.prepare("SELECT * FROM podcasts WHERE user_id = ? AND gevolgd IS NOT NULL AND COALESCE(gelukt, 0) < ? ORDER BY gelukt LIMIT 60").all(me, Date.now() - 2 * MIN) as Podcast[]);
    return { ok: true };
  });
  app.get<{ Params: { id: string }; Querystring: { vanaf?: number; aantal?: number; q?: string } }>("/api/podcasts/:id", { schema: { ...nummers.schema, querystring: object({ vanaf: integer(0, 10_000), aantal: integer(1, 100), q: string(200) }) } }, async (req) => {
    const me = uid(req), p = mijn(me, req.params.id), { vanaf = 0, aantal = 20 } = req.query, q = `%${(req.query.q ?? "").trim().replace(/[\\%_]/g, "\\$&")}%`;
    const waar = "WHERE a.podcast_id = ? AND a.user_id = ? AND (a.titel LIKE ? ESCAPE '\\' OR a.tekst LIKE ? ESCAPE '\\')";
    return { podcast: toonPodcast(p), totaal: db.prepare(`SELECT COUNT(*) FROM podcast_afleveringen a ${waar}`).pluck().get(p.id, me, q, q), items: vraag(`${waar} ORDER BY a.datum DESC, a.id DESC LIMIT ? OFFSET ?`, p.id, me, q, q, aantal, vanaf) };
  });
  app.patch<{ Params: { id: string }; Body: Partial<{ gevolgd: boolean; melding: boolean; snelheid: number | null; begin: number; eind: number }> }>("/api/podcasts/:id", { schema: { ...nummers.schema, body: object({ gevolgd: jaNee, melding: jaNee, snelheid: { ...getal(0.5, 3), type: ["number", "null"] }, begin: integer(0, 600), eind: integer(0, 600) }) } }, async (req) => {
    const p = mijn(uid(req), req.params.id), b = req.body;
    db.prepare("UPDATE podcasts SET gevolgd = ?, melding = ?, snelheid = ?, begin = ?, eind = ? WHERE id = ?")
      .run(b.gevolgd === undefined ? p.gevolgd : b.gevolgd ? p.gevolgd ?? Date.now() : null, Number(b.melding ?? !!p.melding), b.snelheid === undefined ? p.snelheid : b.snelheid, b.begin ?? p.begin, b.eind ?? p.eind, p.id);
    return toonPodcast(mijn(uid(req), p.id));
  });

  /** Alles om hem te laten spelen: het adres, waar je was, en welke stukken je overslaat. */
  app.get<{ Params: { id: string } }>("/api/podcasts/aflevering/:id", nummers, async (req) => {
    const me = uid(req), a = aflevering(me, req.params.id), p = mijn(me, a.podcast_id), k = keuzes.lees(me), h = await hoofdstukkenVan(a.hoofdstukken);
    return { ...vraag("WHERE a.id = ?", a.id)[0], tekst: a.tekst, hoofdstukken: h, over: overslaan(h, a.duur, { reclame: k.reclame, begin: p.begin, eind: p.eind }), snelheid: p.snelheid ?? k.snelheid, daarna: volgende(me, a) };
  });
  app.put<{ Params: { id: string }; Body: { plek?: number; duur?: number; klaar?: boolean; gemist?: number } }>("/api/podcasts/aflevering/:id/stand", { schema: { ...nummers.schema, body: object({ plek: getal(0, 1e6), duur: getal(0, 1e6), klaar: jaNee, gemist: getal(0, 1e6) }) } }, async (req) => {
    const me = uid(req), a = aflevering(me, req.params.id), { plek = 0, duur = 0, klaar = false } = req.body;
    db.transaction(() => {
      if (duur >= 1 && Math.abs(duur - a.duur) > 2) db.prepare("UPDATE podcast_afleveringen SET duur = ? WHERE id = ?").run(Math.round(duur), a.id);
      if (!plek && !klaar) db.prepare("DELETE FROM podcast_stand WHERE aflevering_id = ?").run(a.id);
      else db.prepare("INSERT INTO podcast_stand (aflevering_id, user_id, plek, klaar, gewijzigd) VALUES (?, ?, ?, ?, ?) ON CONFLICT(aflevering_id) DO UPDATE SET plek=excluded.plek, klaar=excluded.klaar, gewijzigd=excluded.gewijzigd").run(a.id, me, klaar ? 0 : Math.round(plek), Number(klaar), Date.now());
      if (!blocked(GEMIST_FEATURE)) {
        db.prepare("DELETE FROM podcast_gemist WHERE aflevering_id = ? OR (user_id = ? AND op < ?)").run(a.id, me, Date.now() - 14 * DAG);
        if (klaar && req.body.gemist !== undefined && keuzes.lees(me).gemist) db.prepare("INSERT INTO podcast_gemist (aflevering_id, user_id, plek, op) VALUES (?, ?, ?, ?)").run(a.id, me, Math.round(req.body.gemist), Date.now());
      }
      if (klaar) db.prepare("DELETE FROM podcast_hierna WHERE aflevering_id = ?").run(a.id);
    })();
    return { ok: true };
  });
  /** Toch gehoord, of niet: dan staat hij weer open op de plek waar je nog wakker was. */
  app.post<{ Body: { ids: number[]; gehoord: boolean } }>("/api/podcasts/gemist", { schema: { body: object({ ids: list(integer(1), 100), gehoord: jaNee }, ["ids", "gehoord"]) } }, async (req) => {
    const why = blocked(GEMIST_FEATURE); if (why) throw fail(503, why);
    const me = uid(req);
    db.transaction(() => { for (const id of req.body.ids) {
      const g = db.prepare("DELETE FROM podcast_gemist WHERE aflevering_id = ? AND user_id = ? RETURNING plek").get(id, me) as { plek: number } | undefined; if (!g || req.body.gehoord) continue;
      if (g.plek < 3) db.prepare("DELETE FROM podcast_stand WHERE aflevering_id = ? AND user_id = ?").run(id, me);
      else db.prepare("UPDATE podcast_stand SET plek = ?, klaar = 0, gewijzigd = ? WHERE aflevering_id = ? AND user_id = ?").run(g.plek, Date.now(), id, me);
    } })();
    return { ok: true };
  });
  /** De hele wachtrij in de goede volgorde: zo kan slepen, toevoegen en weghalen met één verzoek. */
  app.put<{ Body: { ids: number[] } }>("/api/podcasts/hierna", { schema: { body: object({ ids: list(integer(1), 200) }, ["ids"]) } }, async (req) => {
    const me = uid(req);
    db.transaction(() => {
      db.prepare("DELETE FROM podcast_hierna WHERE user_id = ?").run(me);
      [...new Set(req.body.ids)].forEach((id, i) => db.prepare("INSERT INTO podcast_hierna (aflevering_id, user_id, volgorde) SELECT id, user_id, ? FROM podcast_afleveringen WHERE id = ? AND user_id = ?").run(i, id, me));
    })();
    return { hierna: vraag("WHERE h.user_id = ? ORDER BY h.volgorde", me) };
  });
  app.put<{ Body: Partial<Keuzes> }>("/api/podcasts/keuzes", { schema: { body: object({ na: { enum: ["stop", "hierna", "zelfde", "nieuw"] }, terug: integer(5, 120), vooruit: integer(5, 120), snelheid: getal(0.5, 3), reclame: jaNee, gemist: jaNee }) } }, async (req) => keuzes.zet(uid(req), req.body));

  /**
   * Het geluid via je cloud: om te bewaren voor onderweg, of als het rechtstreeks niet lukt. Normaal haalt je toestel het bij de maker.
   * De maker ziet dan je cloud en niet je toestel.
   */
  app.get<{ Params: { id: string } }>("/api/podcasts/aflevering/:id/geluid", nummers, async (req, reply) => boundedWork(`podcast-geluid:${uid(req)}`, 4, async () => {
    const a = aflevering(uid(req), req.params.id), weg = new AbortController(); reply.raw.on("close", () => weg.abort());
    const range = /^bytes=\d+-\d*$/.exec(String(req.headers.range ?? ""))?.[0];
    const r = await haalStroom(a.url, { stop: weg.signal, koppen: range ? { Range: range } : {} }), type = r.headers.get("content-type") ?? "";
    if (![200, 206].includes(r.status) || !r.body || /^text\//.test(type)) { await r.body?.cancel(); throw fail(502, "Deze aflevering is nu niet op te halen bij de maker"); }
    reply.code(r.status).type(/^(?:audio|video)\/[\w.+-]+$/.test(type) ? type : "audio/mpeg").header("Accept-Ranges", "bytes");
    for (const h of ["content-length", "content-range"]) { const v = r.headers.get(h); if (v) reply.header(h, v); }
    const stroom = Readable.fromWeb(r.body as never); stroom.on("error", () => reply.raw.destroy());
    await reply.send(stroom); return reply;
  }));

  app.get("/api/podcasts/opml", async (req, reply) => reply.type("text/x-opml; charset=utf-8").header("Content-Disposition", 'attachment; filename="podcasts.opml"')
    .send(maakOpml("Podcasts", db.prepare("SELECT titel, feed FROM podcasts WHERE user_id = ? AND gevolgd IS NOT NULL ORDER BY titel COLLATE NOCASE").all(uid(req)) as { titel: string; feed: string }[])));
  /** Overnemen uit een andere app. De afleveringen komen daarna vanzelf; zo hoef je niet te wachten op de traagste maker. */
  app.post<{ Body: { opml: string } }>("/api/podcasts/opml", { schema: { body: object({ opml: string(3_000_000) }, ["opml"]) } }, async (req) => neemOver(uid(req), leesOpml(req.body.opml)));
}

export function neemOver(me: number, lijst: { titel: string; feed: string }[]) {
  const nu = Date.now(); let nieuw = 0;
  db.transaction(() => {
    let n = db.prepare("SELECT COUNT(*) FROM podcasts WHERE user_id = ?").pluck().get(me) as number;
    for (const a of lijst) {
      let feed: string; try { feed = veiligAdres(a.feed).href; } catch { continue; }
      const al = db.prepare("SELECT gevolgd FROM podcasts WHERE user_id = ? AND feed = ?").get(me, feed) as { gevolgd: number | null } | undefined;
      if (al?.gevolgd) continue;
      if (al) db.prepare("UPDATE podcasts SET gevolgd = ? WHERE user_id = ? AND feed = ?").run(nu, me, feed);
      else { if (n++ >= MAX_PODCASTS) break; db.prepare("INSERT INTO podcasts (user_id, feed, titel, gevolgd, gemaakt) VALUES (?, ?, ?, ?, ?)").run(me, feed, a.titel, nu, nu); }
      nieuw++;
    }
  })();
  setTimeout(() => void podcastRonde().catch((e) => console.error("podcasts:", (e as Error).message)), 0).unref();
  return { gevonden: lijst.length, nieuw };
}
