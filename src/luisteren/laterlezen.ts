import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { isNotLeader } from "../cluster/fence.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { haalOp, veiligAdres } from "../veiligophalen.js";
import { registreerVertrek } from "../vertrek/index.js";
import { boundedWork, reserveSpace } from "../work.js";
import { plat, zoekbron } from "../zoeken.js";
import { artikelUit, kopVan } from "./artikel.js";
import { blocked, deelSetup, fail, luisterDeel } from "./basis.js";
import { leesBladwijzers, maakBladwijzers } from "./bladwijzers.js";
import { kap, lees, regel, type Blok } from "./tekst.js";
import { alsBytes, alsTekst } from "../bytes.js";

/**
 * Later lezen: een webpagina bewaren met de tekst erbij, en bladwijzers. Je cloud haalt de pagina één keer op, zonder iets over jou mee te
 * sturen; daarna staat hij hier, ook als de site hem weghaalt. Adressen in een eigen netwerk haalt hij nooit op (src/veiligophalen.ts).
 */
export const LATER_FEATURE = "later-lezen-v1";
const DEEL = "later-lezen";
luisterDeel(DEEL, "Later lezen", "Bewaar webpagina's en bladwijzers, en lees ze wanneer het jou uitkomt, ook zonder internet.", "bladwijzer",
  ["Een adres plakken, of delen vanuit een andere app", "Rustig lezen zonder reclame", "Bladwijzers uit je browser overnemen"], "Je cloud haalt de pagina op en bewaart een eigen kopie.");
registreerVertrek({ id: DEEL, naam: "Later lezen", eigen: true, tabellen: ["later_lezen"] });

const MIN = 60_000, DAG = 864e5, MAX = 5000, MAX_TEKST = 500_000, MEE = 300, MEE_KEER = 25;
/** Lukt het ophalen niet, dan na zoveel tijd nog eens. Daarna blijft het een link. */
const OPNIEUW = [5 * MIN, 60 * MIN, DAG];
interface Stuk { id: number; user_id: number; url: string; titel: string; map: string; maker: string; begin: string; tekst: string; beeld: number; gemaakt: number; gewijzigd: number; gelezen: number | null; bladwijzer: number | null; weg: number | null; plek: number; stand: "wacht" | "klaar" | "link" | "fout"; fout: string | null; pogingen: number }
const KOLOMMEN = "id, user_id, url, titel, map, maker, begin, tekst, beeld IS NOT NULL AS beeld, gemaakt, gewijzigd, gelezen, bladwijzer, weg, plek, stand, fout, pogingen";

/** Meetcodes in een link (utm_…) gaan eraf. */
function schoon(link: string): string { try { const u = new URL(link); for (const n of [...u.searchParams.keys()]) if (/^(?:utm_|fbclid$|gclid$|at_|cmp$|cmpid$|referrer$|wt_|icid$)/i.test(n)) u.searchParams.delete(n); return u.href; } catch { return link; } }
/** De link zoals je hem bewaart. Ook een adres in je eigen netwerk mag een bladwijzer zijn; ophalen doen we het dan niet. */
export function netteLink(invoer: string): string {
  const s = invoer.trim(); let u: URL;
  try { u = new URL(/^[a-z][a-z\d+.-]*:/i.test(s) && !/^[^/]+:\d+(?:\/|$)/.test(s) ? s : `https://${s}`); } catch { throw fail(400, "Dit is geen geldig webadres"); }
  if (!/^https?:$/.test(u.protocol) || !u.hostname) throw fail(400, "Dit is geen geldig webadres");
  if (u.username || u.password) throw fail(400, "Haal eerst het wachtwoord uit het adres");
  u.hash = u.hash.slice(1).split(":~:text=")[0]; // een stuk tekst dat de browser geel maakt
  return schoon(u.href);
}
const siteVan = (url: string) => new URL(url).hostname.replace(/^www\./, "");
/** Zonder titel: het laatste stuk van het adres, dat zegt meestal waar het over gaat. */
function naamUit(url: string): string {
  const u = new URL(url), eind = u.pathname.split("/").filter(Boolean).at(-1) ?? ""; let naam = eind; try { naam = decodeURIComponent(eind); } catch { /* zoals het is */ }
  naam = naam.replace(/\.(?:html?|php|aspx?)$/i, "").replace(/[-_+]+/g, " ").trim();
  return /\p{L}{3}/u.test(naam) ? kap(naam[0].toUpperCase() + naam.slice(1), 200) : siteVan(url);
}
const woordenVan = (s: { url: string; titel: string; map: string; maker: string; begin: string }, tekst: Blok[]) => plat([s.titel, s.map, s.maker, siteVan(s.url), s.begin, ...tekst.map((b) => b.t)].join("\n"));

// ───────── Ophalen ─────────

const BEELD = [/^\xff\xd8\xff/, /^\x89PNG/, /^RIFF[\s\S]{4}WEBP/, /^GIF8/, /^[\s\S]{4}ftypavif/];
/** Het plaatje van de pagina, klein. Zo hoeft je toestel het nooit bij de site zelf op te halen. */
async function beeldVan(adres: string): Promise<Buffer | null> {
  if (!adres) return null;
  try {
    const r = await haalOp(adres, { accept: "image/*", max: 8 * 1024 ** 2, tijd: 6000 });
    if (r.status !== 200 || !BEELD.some((b) => b.test(r.data.subarray(0, 16).toString("latin1")))) return null;
    return await boundedWork("later-beeld", 1, () => sharp(r.data, { limitInputPixels: 40_000_000 }).rotate().resize(800, 450, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).webp({ quality: 62 }).toBuffer());
  } catch { return null; }
}
/** Een tussenpagina die eerst om toestemming of inloggen vraagt, op een ander adres dan de pagina zelf. */
const poort = (van: string, naar: string) => siteVan(van) !== siteVan(naar) && /(?:^|\.)(?:my)?(?:privacy|consent|cookies?|login|inloggen|auth|accounts?|sso|id)[.-]/i.test(new URL(naar).hostname);
const blijvend = (status: number) => status >= 400 && status < 500 && ![408, 425, 429].includes(status);
const GEEN_TEKST = "Van deze pagina is geen tekst te bewaren. Open hem op de site zelf.";

type Uitslag = { stand: "klaar" | "link"; fout: string | null; titel?: string; maker?: string; begin?: string; tekst?: Blok[]; beeld?: Buffer | null };
async function haalPagina(url: string): Promise<Uitslag> {
  try { veiligAdres(url); } catch { return { stand: "link", fout: "Dit adres is niet via internet te bereiken. Alleen de link is bewaard." }; }
  const r = await haalOp(url, { accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1", max: 6 * 1024 ** 2, tijd: 15_000, doorverwijzen: 8, kap: true });
  if (blijvend(r.status)) return { stand: "link", fout: r.status === 404 || r.status === 410 ? "Deze pagina bestaat niet (meer). Alleen de link is bewaard." : GEEN_TEKST };
  if (r.status !== 200) throw fail(400, "De site geeft de pagina nu niet.");
  if (!/html/i.test(r.type) && !/^\s*<(?:!doctype html|html)/i.test(r.tekst.slice(0, 500)) || poort(url, r.adres)) return { stand: "link", fout: GEEN_TEKST };
  const html = lees(r.data, r.type), k = kopVan(html, r.adres); let over = MAX_TEKST;
  const tekst = artikelUit(html).filter((b) => (over -= b.t.length) > 0);
  return { stand: "klaar", fout: tekst.length ? null : GEEN_TEKST, titel: k.titel, maker: k.maker, begin: k.tekst, tekst, beeld: await beeldVan(k.beeld) };
}
const stukOp = (id: unknown) => db.prepare(`SELECT ${KOLOMMEN} FROM later_lezen WHERE id = ?`).get(id) as Stuk | undefined;
/** Een titel die iemand zelf gaf, of die uit een andere app meekwam, blijft staan. */
async function haal(id: number, nu = Date.now()): Promise<void> {
  const s = stukOp(id); if (!s) return;
  let uit: Uitslag | null = null, mis = "";
  try { uit = await haalPagina(s.url); } catch (e) { if (isNotLeader(e)) return; if (!(e as { statusCode?: number }).statusCode) console.error("later lezen:", (e as Error).message); mis = (e as { statusCode?: number }).statusCode ? (e as Error).message : "Deze pagina is niet te lezen"; }
  const nog = stukOp(id); if (!nog) return; // intussen weg
  if (!uit) {
    const wacht = OPNIEUW[nog.pogingen];
    db.prepare("UPDATE later_lezen SET stand = ?, fout = ?, pogingen = pogingen + 1, volgende = ?, gewijzigd = ? WHERE id = ?").run(wacht ? "wacht" : "fout", mis, nu + (wacht ?? 0), Date.now(), id); return;
  }
  // Gaf de site eerder wel tekst en nu niet, dan blijft wat we hadden.
  const had = JSON.parse(nog.tekst) as Blok[], tekst = uit.tekst?.length ? uit.tekst : had, vers = { url: nog.url, map: nog.map, titel: nog.titel === naamUit(nog.url) && uit.titel ? uit.titel : nog.titel, maker: uit.maker || nog.maker, begin: uit.begin || nog.begin };
  const woorden = woordenVan(vers, tekst), json = JSON.stringify(tekst);
  db.prepare("UPDATE later_lezen SET stand = ?, fout = ?, titel = ?, maker = ?, begin = ?, tekst = ?, woorden = ?, beeld = COALESCE(?, beeld), grootte = ?, pogingen = 0, gewijzigd = ? WHERE id = ?")
    .run(tekst.length ? "klaar" : uit.stand, tekst.length ? null : uit.fout, vers.titel, vers.maker, vers.begin, json, woorden, uit.beeld ? alsTekst(uit.beeld) : null, Buffer.byteLength(json) + Buffer.byteLength(woorden) + (uit.beeld?.length ?? 0), Date.now(), id);
}
/** Hooguit drie tegelijk per persoon; wie er veel achter elkaar bewaart wacht op de ronde. */
const haalVoor = (me: number, id: number) => boundedWork(`later-lezen:${me}`, 3, () => haal(id));

let bezig = false;
export async function laterRonde(nu = Date.now()) {
  if (bezig || !runtime.isLeader() || blocked(LATER_FEATURE) || !onderdeelAan(DEEL)) return;
  bezig = true;
  try {
    db.prepare("DELETE FROM later_lezen WHERE weg < ?").run(nu - DAG);
    const rij = (db.prepare("SELECT id, user_id FROM later_lezen WHERE stand = 'wacht' AND weg IS NULL AND volgende <= ? ORDER BY volgende, id LIMIT 60").all(nu) as { id: number; user_id: number }[]).filter((s) => onderdeelAan(DEEL, s.user_id)).slice(0, 25);
    await Promise.all(Array.from({ length: 4 }, async () => { for (let s; (s = rij.shift());) await haal(s.id, nu).catch((e) => { if (!isNotLeader(e)) console.error("later lezen:", (e as Error).message); }); }));
  } finally { bezig = false; }
}

// ───────── Lezen en ordenen ─────────

const LIJSTEN = { lezen: "gelezen IS NULL", bladwijzers: "bladwijzer IS NOT NULL", gelezen: "gelezen IS NOT NULL AND bladwijzer IS NULL" } as const, VOLGORDE = { lezen: "gemaakt", bladwijzers: "bladwijzer", gelezen: "gelezen" } as const;
type Lijst = keyof typeof LIJSTEN;
const kort = (s: Stuk) => ({ id: s.id, url: s.url, site: siteVan(s.url), titel: s.titel, begin: s.begin.slice(0, 220), map: s.map, beeld: s.beeld ? `/api/later-lezen/${s.id}/beeld?v=${s.gemaakt}` : "", datum: s.gemaakt, gelezen: !!s.gelezen, bladwijzer: !!s.bladwijzer, stand: s.stand, minuten: Math.round((JSON.parse(s.tekst) as Blok[]).reduce((n, b) => n + b.t.length, 0) / 1200) });
const heel = (s: Stuk) => ({ ...kort(s), maker: s.maker, uitleg: s.begin, tekst: JSON.parse(s.tekst) as Blok[], fout: s.fout, plek: s.plek, gewijzigd: s.gewijzigd });
const mijn = (me: number, id: unknown) => { const s = db.prepare(`SELECT ${KOLOMMEN} FROM later_lezen WHERE id = ? AND user_id = ? AND weg IS NULL`).get(id, me) as Stuk | undefined; if (!s) throw fail(404, "Deze pagina is er niet meer"); return s; };
const zoekDeel = (woorden: string[]) => ({ sql: woorden.map(() => "AND instr(woorden, ?)").join(" "), w: woorden });
const hoeveel = (me: number) => db.prepare("SELECT COUNT(*) FROM later_lezen WHERE user_id = ?").pluck().get(me) as number;
const netteMap = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 80);

zoekbron({ soort: DEEL, titel: "Later lezen", icoon: "bladwijzer", zoek(me, woorden, aantal, vanaf) {
  if (!onderdeelAan(DEEL, me)) return { totaal: 0, items: [] };
  const z = zoekDeel(woorden), waar = `FROM later_lezen WHERE user_id = ? AND weg IS NULL ${z.sql}`;
  return { totaal: db.prepare(`SELECT COUNT(*) ${waar}`).pluck().get(me, ...z.w) as number, items: (db.prepare(`SELECT ${KOLOMMEN} ${waar} ORDER BY gemaakt DESC, id DESC LIMIT ? OFFSET ?`).all(me, ...z.w, aantal, vanaf) as Stuk[]).map((s) => {
    const buiten = woorden.find((w) => !plat(`${s.titel} ${siteVan(s.url)}`).includes(w)), blok = buiten && (JSON.parse(s.tekst) as Blok[]).find((b) => plat(b.t).includes(buiten));
    return { id: s.id, titel: s.titel, sub: [siteVan(s.url), s.map].filter(Boolean).join(" · "), datum: s.gemaakt, naar: `#deel/${DEEL}/p${s.id}`, ...(blok ? { tekst: blok.t.slice(0, 160) } : {}) };
  }) };
} });

const nummers = { schema: { params: object({ id: integer(1) }) } }, jaNee = { type: "boolean" };
export function laterRoutes(app: FastifyInstance) {
  deelSetup(app, DEEL, LATER_FEATURE);

  app.get<{ Querystring: { lijst?: Lijst; map?: string; q?: string; vanaf?: number; aantal?: number } }>("/api/later-lezen", {
    schema: { querystring: object({ lijst: { type: "string", enum: Object.keys(LIJSTEN) }, map: string(80), q: string(200), vanaf: integer(0, 100_000), aantal: integer(1, 100) }) },
  }, async (req) => {
    const me = uid(req), { lijst = "lezen", map = "", q = "", vanaf = 0, aantal = 20 } = req.query, z = zoekDeel(plat(q).split(/\s+/).filter(Boolean).slice(0, 10));
    // Zoeken gaat door alles, in welke lijst je ook staat.
    const waar = `FROM later_lezen WHERE user_id = ? AND weg IS NULL ${z.w.length ? z.sql : `AND ${LIJSTEN[lijst]}`} ${map && !z.w.length ? "AND map = ?" : ""}`, w = [me, ...z.w, ...(map && !z.w.length ? [map] : [])];
    const tel = db.prepare(`SELECT ${Object.entries(LIJSTEN).map(([n, s]) => `COALESCE(SUM(${s}), 0) AS ${n}`).join(", ")} FROM later_lezen WHERE user_id = ? AND weg IS NULL`).get(me);
    return {
      totaal: db.prepare(`SELECT COUNT(*) ${waar}`).pluck().get(...w), aantallen: tel,
      mappen: db.prepare("SELECT DISTINCT map FROM later_lezen WHERE user_id = ? AND weg IS NULL AND map <> '' AND bladwijzer IS NOT NULL ORDER BY map COLLATE NOCASE").pluck().all(me),
      items: (db.prepare(`SELECT ${KOLOMMEN} ${waar} ORDER BY ${z.w.length ? "gemaakt" : VOLGORDE[lijst]} DESC, id DESC LIMIT ? OFFSET ?`).all(...w, aantal, vanaf) as Stuk[]).map(kort),
    };
  });

  /** Bewaren. Had je de pagina al, dan staat hij weer bovenaan. De link is meteen veilig; lukt het ophalen niet, dan proberen we het later. */
  app.post<{ Body: { url: string; titel?: string; map?: string; bladwijzer?: boolean } }>("/api/later-lezen", { schema: { body: object({ url: string(4000), titel: string(300), map: string(80), bladwijzer: jaNee }, ["url"]) } }, async (req) => {
    const me = uid(req), url = netteLink(req.body.url), nu = Date.now(), al = db.prepare("SELECT id, stand, weg FROM later_lezen WHERE user_id = ? AND url = ?").get(me, url) as { id: number; stand: string; weg: number | null } | undefined;
    let id = al?.id;
    if (!id) reserveSpace(me, 200_000, { voor: "post" })(); // vol is vol, ook hier
    if (id) db.prepare("UPDATE later_lezen SET weg = NULL, gelezen = NULL, plek = 0, gemaakt = ?, gewijzigd = ?, bladwijzer = CASE WHEN ? THEN COALESCE(bladwijzer, ?) ELSE bladwijzer END WHERE id = ?").run(nu, nu, req.body.bladwijzer ? 1 : 0, nu, id);
    else {
      if (hoeveel(me) >= MAX) throw fail(400, "Je hebt al 5000 pagina's bewaard. Haal er eerst een paar weg.");
      const s = { url, titel: regel(req.body.titel ?? "") || naamUit(url), map: netteMap(req.body.map ?? ""), maker: "", begin: "" };
      id = Number(db.prepare("INSERT INTO later_lezen (user_id, url, titel, map, woorden, gemaakt, gewijzigd, bladwijzer, volgende) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(me, url, s.titel, s.map, woordenVan(s, []), nu, nu, req.body.bladwijzer ? nu : null, nu + 2 * MIN).lastInsertRowid);
    }
    if (al?.stand !== "klaar") await haalVoor(me, id).catch((e) => { if ((e as { statusCode?: number }).statusCode !== 429) throw e; });
    return { ...kort(mijn(me, id)), al: !!al && !al.weg };
  });

  /** Voor lezen zonder internet: wat er in je leeslijst en bladwijzers staat (nummer en laatste wijziging), of met `ids` die pagina's zelf. */
  app.get<{ Querystring: { ids?: string } }>("/api/later-lezen/mee", { schema: { querystring: object({ ids: { type: "string", pattern: `^\\d{1,15}(,\\d{1,15}){0,${MEE_KEER - 1}}$` } }) } }, async (req) => {
    const me = uid(req);
    if (req.query.ids) return { items: (db.prepare(`SELECT ${KOLOMMEN} FROM later_lezen WHERE user_id = ? AND weg IS NULL AND id IN (SELECT value FROM json_each(?))`).all(me, `[${req.query.ids}]`) as Stuk[]).map(heel) };
    return { stukken: db.prepare("SELECT id, gewijzigd FROM later_lezen WHERE user_id = ? AND weg IS NULL AND (gelezen IS NULL OR bladwijzer IS NOT NULL) ORDER BY gelezen IS NOT NULL, gemaakt DESC, id DESC LIMIT ?").raw().all(me, MEE), perKeer: MEE_KEER };
  });

  /** Bladwijzers uit een browser. Alleen de links: de tekst halen we op als je er een opent, niet duizend sites in één keer. */
  app.post<{ Body: { html: string } }>("/api/later-lezen/overnemen", { schema: { body: object({ html: string(8_000_000) }, ["html"]) } }, async (req) => {
    const me = uid(req), lijst = leesBladwijzers(req.body.html), nu = Date.now(); let nieuw = 0, n = hoeveel(me);
    const erin = db.prepare("INSERT INTO later_lezen (user_id, url, titel, map, woorden, gemaakt, gewijzigd, gelezen, bladwijzer, stand) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'link') ON CONFLICT DO NOTHING");
    db.transaction(() => {
      for (const b of lijst) {
        if (n >= MAX) break;
        let url: string; try { url = netteLink(b.url); } catch { continue; }
        const s = { url, titel: regel(b.titel) || naamUit(url), map: netteMap(b.map), maker: "", begin: "" }, op = b.datum && b.datum < nu ? b.datum : nu, c = erin.run(me, url, s.titel, s.map, woordenVan(s, []), op, nu, op, op).changes; nieuw += c; n += c;
      }
    })();
    return { gevonden: lijst.length, nieuw, vol: n >= MAX };
  });
  app.get("/api/later-lezen/bladwijzers.html", async (req, reply) => reply.type("text/html; charset=utf-8").header("Content-Disposition", 'attachment; filename="bladwijzers.html"').header("Content-Security-Policy", "sandbox; default-src 'none'")
    .send(maakBladwijzers(db.prepare("SELECT url, titel, map, gemaakt AS datum FROM later_lezen WHERE user_id = ? AND weg IS NULL ORDER BY map COLLATE NOCASE, gemaakt DESC").all(uid(req)) as { url: string; titel: string; map: string; datum: number }[])));

  app.get<{ Params: { id: string } }>("/api/later-lezen/:id", nummers, async (req) => heel(mijn(uid(req), req.params.id)));
  app.get<{ Params: { id: string } }>("/api/later-lezen/:id/beeld", { schema: { params: nummers.schema.params, querystring: object({ v: string(20) }) } }, async (req, reply) => {
    const beeld = db.prepare("SELECT beeld FROM later_lezen WHERE id = ? AND user_id = ?").pluck().get(req.params.id, uid(req)) as string | Buffer | null | undefined; if (!beeld) throw fail(404, "Hier hoort geen plaatje bij");
    return reply.type("image/webp").header("Cache-Control", "private, max-age=604800").header("X-Content-Type-Options", "nosniff").send(alsBytes(beeld));
  });
  app.patch<{ Params: { id: string }; Body: { titel?: string; map?: string; gelezen?: boolean; bladwijzer?: boolean; plek?: number } }>("/api/later-lezen/:id", { schema: { ...nummers.schema, body: object({ titel: string(300), map: string(80), gelezen: jaNee, bladwijzer: jaNee, plek: integer(0, 10_000) }) } }, async (req) => {
    const me = uid(req), s = mijn(me, req.params.id), b = req.body, nu = Date.now(), zet = (oud: number | null, wil?: boolean) => (wil === undefined ? oud : wil ? oud ?? nu : null);
    const map = b.map === undefined ? s.map : netteMap(b.map), vers = { ...s, titel: b.titel?.trim() || s.titel, map }, gelezen = zet(s.gelezen, b.gelezen);
    db.prepare("UPDATE later_lezen SET titel = ?, map = ?, woorden = CASE WHEN ? THEN ? ELSE woorden END, gelezen = ?, bladwijzer = ?, plek = ?, gewijzigd = ? WHERE id = ?")
      .run(vers.titel, map, b.titel !== undefined || b.map !== undefined ? 1 : 0, woordenVan(vers, JSON.parse(s.tekst)), gelezen, zet(s.bladwijzer, b.bladwijzer), b.plek ?? (b.gelezen ? 0 : s.plek), nu, s.id);
    return heel(mijn(me, s.id));
  });
  /** Nog eens ophalen: bij een bladwijzer uit je browser, of als het eerder niet lukte. */
  app.post<{ Params: { id: string } }>("/api/later-lezen/:id/ophalen", nummers, async (req) => { const me = uid(req), s = mijn(me, req.params.id); await haalVoor(me, s.id); return heel(mijn(me, s.id)); });
  /** Een dag lang terug te draaien. */
  app.delete<{ Params: { id: string } }>("/api/later-lezen/:id", nummers, async (req) => { const s = mijn(uid(req), req.params.id); db.prepare("UPDATE later_lezen SET weg = ? WHERE id = ?").run(Date.now(), s.id); return { ok: true }; });
  app.post<{ Params: { id: string } }>("/api/later-lezen/:id/terug", nummers, async (req) => {
    const me = uid(req); db.prepare("UPDATE later_lezen SET weg = NULL, gewijzigd = ? WHERE id = ? AND user_id = ?").run(Date.now(), req.params.id, me); return heel(mijn(me, req.params.id));
  });
}
