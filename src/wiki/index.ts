/**
 * Wiki: kennis die blijft, in ruimtes met pagina's onder elkaar. Het scherm is web/uitbreidingen/wiki.js.
 *
 *   basis.ts      wie waar bij mag
 *   paginas.ts    maken, wijzigen, verplaatsen, weggooien
 *   samen.ts      tegelijk typen (src/samen)
 *   versies.ts    hoe het eerder was
 *   bijlagen.ts   plaatjes en bestanden
 *   dingen.ts     verwijzen naar en vanuit andere onderdelen (src/verwijzen.ts)
 *   tekst.ts      hoe een pagina is opgeschreven (web/shared/wikitekst.js)
 *
 * Een ruimte deel je zoals een map: met mensen of een groep, om te lezen of om samen te schrijven. Gasten en andere clouds kunnen er niet bij.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { persoon, requireAuth } from "../auth.js";
import { db } from "../db.js";
import { gedeeld } from "../delen/toegang.js";
import { onderdeelAan, registreerOnderdeel, requireOnderdeel } from "../gebruik/index.js";
import { runtime } from "../cluster/runtime.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { inOmgevingSql, metOmgeving, plaatsNieuw } from "../omgevingen/index.js";
import { plat } from "../plat.js";
import { bewaarDagen, eersteGrens, verlopen } from "../prullenbak.js";
import { bewaarNu } from "../samen/index.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { withSharing } from "../sharing.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { registreerVertrek } from "../vertrek/index.js";
import { verwijzingenNaar } from "../verwijzen.js";
import { bladzijde, perWoord, zoekbron } from "../zoeken.js";
import { beheertRuimte, DEEL, fout, GEEN_PAGINA, heet, KOP, LANGST, kopRij, magPagina, magRuimte, mens, pagina, paginaRij, ruimte, ruimteRij, RUIMTES, TITEL, wikiDicht, type Kop, type Pagina, type Ruimte } from "./basis.js";
import { HOE, ontvang, ruimLosse, stuurBijlage, toonBijlage } from "./bijlagen.js";
import { dingenIn } from "./dingen.js";
import { gooiWeg, kopieer, maak, metWeg, onder, pad, schrijf, verplaats, wis, wisRuimte, zetTerug, type Bijlage, type Nieuw } from "./paginas.js";
import { zetVink } from "./tekst.js";
import { lijstVersies, ruimVersies, versie } from "./versies.js";
import "./samen.js";

registreerOnderdeel({ id: DEEL, naam: "Wiki", uitleg: "Pagina's met kennis die blijft, om samen te schrijven en terug te vinden.", voor: ["gezin", "vereniging", "zelfstandige", "bedrijf"], label: "proef", icoon: "wiki", scherm: true,
  kan: ["Pagina's onder elkaar, per ruimte", "Samen tegelijk schrijven, met alle eerdere versies", "Verwijzen naar taken, bestanden en andere pagina's"],
  gegevens: "Pagina's staan in je eigen cloud. Alleen met wie je een ruimte deelt kan ze lezen. Plaatjes en bestanden staan in Bestanden, in de map Wiki.",
});
registreerSoort({ id: "wiki.reactie", onderdeel: "wiki", deel: DEEL, naam: "Nieuwe reactie op een wikipagina", uitleg: "Op een pagina die je zelf maakte, of waar je ook op reageerde.", kort: "Er is een nieuwe reactie", standaard: { telefoon: false, computer: false, belang: "stil" }, direct: true });
registreerVertrek({ id: "wiki", naam: "Wiki", tabellen: ["wiki_ruimtes"], wissen: (wie) => { for (const r of db.prepare("SELECT id FROM wiki_ruimtes WHERE user_id = ?").all(wie) as Ruimte[]) wisRuimte(r); } });
registreerVertrek({ id: "wiki-ster", naam: "Sterren in de wiki", eigen: true, tabellen: ["wiki_ster"] });

zoekbron({ soort: DEEL, titel: "Wiki", icoon: "wiki", async zoek(me, woorden, aantal, vanaf, k) {
  return onderdeelAan(DEEL, me) ? zoek(me, woorden, { omgeving: k.omgeving }, aantal, vanaf) : { totaal: 0, items: [] };
} });
/** Eerst wat zo heet, dan wat er het laatst over geschreven is. */
async function zoek(me: number, woorden: string[], bij: { ruimte?: number; label?: string; omgeving?: number }, aantal: number, vanaf: number) {
  const w = perWoord("instr(plat(concat_ws(' ', p.titel, p.labels, p.kaal)), ?)", woorden), waar = [`p.deleted_at IS NULL AND p.sjabloon = 0 AND p.ruimte_id IN ${RUIMTES} AND ${w.sql}`, inOmgevingSql(me, bij.omgeving, "wiki", "r.id", "r.user_id")], params: unknown[] = [woorden[0] ?? "", me, me, ...w.params];
  if (bij.ruimte) { waar.push("p.ruimte_id = ?"); params.push(bij.ruimte); }
  if (bij.label) { waar.push("EXISTS (SELECT 1 FROM json_each(p.labels) WHERE value = ?)"); params.push(bij.label); }
  const r = await bladzijde(`p.id, p.titel, p.gewijzigd, r.name AS ruimte, substr(p.kaal, max(1, instr(plat(p.kaal), z.woord) - 60), 260) AS stuk, instr(plat(p.kaal), z.woord) > 61 AS midden${metOmgeving(me, "wiki", "r.id", "r.user_id")}`,
    `FROM (SELECT ? AS woord) z CROSS JOIN wiki_paginas p JOIN wiki_ruimtes r ON r.id = p.ruimte_id WHERE ${waar.join(" AND ")}`, params, "instr(plat(p.titel), z.woord) = 0, p.gewijzigd DESC, p.id", aantal, vanaf);
  return { totaal: r.totaal, items: (r.rijen as { id: number; titel: string; gewijzigd: number; ruimte: string; stuk: string; midden: number; omgeving?: number }[]).map((p) => ({ id: p.id, titel: p.titel || "Pagina zonder titel", sub: p.ruimte, tekst: `${p.midden ? "… " : ""}${p.stuk.replace(/\s+/g, " ").trim().slice(0, 160)}`, datum: p.gewijzigd, naar: `#deel/${DEEL}/${p.id}`, ...(p.omgeving ? { omgeving: p.omgeving } : {}) })) };
}

let losGekeken = 0;
/** Elk uur wat lang genoeg in de prullenbak lag en oude versies, en één keer per dag bijlagen die nergens meer staan: daarvoor leest hij de teksten. */
export async function ruimWiki(nu = Date.now()) {
  if (!runtime.isLeader() || wikiDicht()) return;
  const grens = eersteGrens(nu);
  for (const r of verlopen(db.prepare("SELECT id, user_id, deleted_at FROM wiki_ruimtes WHERE deleted_at < ?").all(grens) as { id: number; user_id: number; deleted_at: number }[], nu)) wisRuimte(r);
  wis(verlopen(db.prepare("SELECT p.id, r.user_id, p.deleted_at FROM wiki_paginas p JOIN wiki_ruimtes r ON r.id = p.ruimte_id WHERE p.deleted_at < ?").all(grens) as { id: number; user_id: number; deleted_at: number }[], nu).map((p) => p.id));
  ruimVersies(nu); if (Math.abs(nu - losGekeken) > 20 * 36e5) { losGekeken = nu; await ruimLosse(nu); }
}

const nummer = { params: object({ id: integer(1) }) }, naam = { ...string(80), minLength: 1 }, geenOf = (s: object) => ({ anyOf: [s, { type: "null" }] }), labels = list(string(200), 30);
type Id = { Params: { id: number } };

export function wikiRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", requireOnderdeel(DEEL));
  app.addHook("preHandler", async (req, reply) => { const why = req.method === "GET" ? null : wikiDicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });
  const nr = (req: FastifyRequest) => (req.params as { id: number }).id;
  const kort = (p: Pick<Kop, "id" | "titel" | "ruimte_id" | "gewijzigd" | "door">, ik: number) => ({ id: p.id, titel: p.titel, ruimte: p.ruimte_id, gewijzigd: p.gewijzigd, door: mens(p.door, ik) });
  const toonRuimte = (r: Ruimte & { aantal?: number; omgeving?: number }, ik: number) => {
    const [d] = withSharing("wiki", [{ id: r.id, ownerId: r.user_id }], ik);
    return { id: r.id, naam: r.name, uitleg: r.uitleg, eigenaar: d.ownerName, gedeeld: d.shared, deling: d.shareId, beheer: d.beheer, schrijven: magRuimte(r.id, ik, true), ...(r.aantal === undefined ? {} : { aantal: r.aantal }), ...(r.omgeving ? { omgeving: r.omgeving } : {}) };
  };
  const toon = (p: Pagina, ik: number) => {
    const r = ruimteRij(p.ruimte_id)!;
    return { ...kort(p, ik), ruimte: { id: r.id, naam: r.name }, pad: pad(p.boven), boven: p.boven, tekst: p.tekst, labels: JSON.parse(p.labels) as string[], sjabloon: !!p.sjabloon, gemaakt: p.gemaakt, maker: mens(p.maker, ik), schrijven: magRuimte(p.ruimte_id, ik, true),
      ster: !!db.prepare("SELECT 1 FROM wiki_ster WHERE user_id = ? AND pagina_id = ?").get(ik, p.id), onder: p.sjabloon ? [] : onder(p.ruimte_id, p.id).map((x) => ({ id: x.id, titel: x.titel })), dingen: dingenIn(p.tekst, ik), hierheen: p.sjabloon ? [] : verwijzingenNaar(ik, DEEL, String(p.id)),
      bijlagen: Object.fromEntries((db.prepare("SELECT * FROM wiki_bijlagen WHERE pagina_id = ? ORDER BY id").all(p.id) as Bijlage[]).map((b) => [b.id, toonBijlage(b)])), reacties: reacties(p.id, ik), versies: db.prepare("SELECT COUNT(*) FROM wiki_versies WHERE pagina_id = ?").pluck().get(p.id) as number };
  };
  const reacties = (id: number, ik: number) => (db.prepare("SELECT * FROM wiki_reacties WHERE pagina_id = ? ORDER BY id").all(id) as { id: number; maker: number; tekst: string; citaat: string; gemaakt: number; gewijzigd: number | null }[])
    .map((r) => ({ id: r.id, van: mens(r.maker, ik), tekst: r.tekst, citaat: r.citaat, op: r.gemaakt, gewijzigd: r.gewijzigd }));

  // ───────── Ruimtes ─────────

  app.get("/api/wiki", async (req) => {
    const ik = persoon(req), om = metOmgeving(ik, "wiki", "r.id", "r.user_id"), dag = bewaarDagen(ik);
    const ruimtes = (db.prepare(`SELECT r.*, (SELECT COUNT(*) FROM wiki_paginas p WHERE p.ruimte_id = r.id AND p.deleted_at IS NULL AND p.sjabloon = 0) AS aantal${om} FROM wiki_ruimtes r WHERE r.id IN ${RUIMTES} ORDER BY r.name COLLATE NOCASE, r.id`).all(ik, ik) as (Ruimte & { aantal: number })[]).map((r) => toonRuimte(r, ik));
    const lijst = (sql: string, ...w: unknown[]) => (db.prepare(`SELECT ${KOP} FROM wiki_paginas p ${sql}`).all(...w) as Kop[]).map((p) => kort(p, ik));
    return { ruimtes, bewaarDagen: dag, weg: wegVan(ik).length,
      ster: lijst(`JOIN wiki_ster s ON s.pagina_id = p.id AND s.user_id = ? WHERE p.deleted_at IS NULL AND p.ruimte_id IN ${RUIMTES} ORDER BY p.titel COLLATE NOCASE, p.id LIMIT 200`, ik, ik, ik),
      // Per ruimte via de index op tijd, dan samen: zo leest een grote wiki niet elke pagina.
      net: ruimtes.flatMap((r) => lijst("WHERE p.ruimte_id = ? AND p.deleted_at IS NULL AND p.sjabloon = 0 ORDER BY p.gewijzigd DESC LIMIT 20", r.id)).sort((a, b) => b.gewijzigd - a.gewijzigd).slice(0, 20) };
  });
  app.post<{ Body: { naam: string; uitleg?: string } }>("/api/wiki/ruimtes", { schema: { body: object({ naam, uitleg: string(300) }, ["naam"]) } }, async (req) => {
    const ik = persoon(req), nu = Date.now(), n = req.body.naam.trim(); if (!n) throw fout(400, "Geef de ruimte een naam"); checkRateLimit(`wiki-ruimte:${ik}`, 30);
    if ((db.prepare("SELECT COUNT(*) FROM wiki_ruimtes WHERE user_id = ?").pluck().get(ik) as number) >= 200) throw fout(400, "Je hebt te veel ruimtes. Gooi eerst een oude weg.");
    const id = Number(db.prepare("INSERT INTO wiki_ruimtes (user_id, name, uitleg, gemaakt, gewijzigd) VALUES (?,?,?,?,?)").run(ik, n, req.body.uitleg?.trim() ?? "", nu, nu).lastInsertRowid);
    plaatsNieuw(req, ik, "wiki", id); return toonRuimte(ruimteRij(id)!, ik);
  });
  /** Een ruimte met de namen van alle pagina's. De teksten komen pas als je er een opent. */
  app.get<Id>("/api/wiki/ruimtes/:id", { schema: nummer }, async (req) => {
    const ik = persoon(req), r = ruimte(nr(req), ik);
    const rijen = db.prepare("SELECT id, boven, titel, sjabloon, gewijzigd FROM wiki_paginas WHERE ruimte_id = ? AND deleted_at IS NULL ORDER BY plek, id").all(r.id) as Pick<Kop, "id" | "boven" | "titel" | "sjabloon" | "gewijzigd">[];
    const telling = db.prepare("SELECT l.value AS label, COUNT(*) AS aantal FROM wiki_paginas p, json_each(p.labels) l WHERE p.ruimte_id = ? AND p.deleted_at IS NULL AND p.sjabloon = 0 AND p.labels <> '[]' GROUP BY l.value ORDER BY l.value").all(r.id);
    return { ...toonRuimte(r, ik), paginas: rijen.filter((p) => !p.sjabloon).map(({ id, boven, titel, gewijzigd }) => ({ id, boven, titel, op: gewijzigd })), sjablonen: rijen.filter((p) => p.sjabloon).map(({ id, titel }) => ({ id, titel })), labels: telling };
  });
  app.patch<Id & { Body: { naam?: string; uitleg?: string } }>("/api/wiki/ruimtes/:id", { schema: { ...nummer, body: object({ naam, uitleg: string(300) }) } }, async (req) => {
    const ik = persoon(req), r = mijnRuimte(nr(req), ik); db.prepare("UPDATE wiki_ruimtes SET name = ?, uitleg = ?, gewijzigd = ? WHERE id = ?").run(req.body.naam?.trim() || r.name, req.body.uitleg?.trim() ?? r.uitleg, Date.now(), r.id); return toonRuimte(ruimteRij(r.id)!, ik);
  });
  const mijnRuimte = (id: number, ik: number) => { const r = ruimte(id, ik); if (!beheertRuimte(r, ik)) throw fout(403, "Dit kan alleen wie de ruimte maakte"); return r; };
  /** Naar de prullenbak. Wie hem deelde blijft staan: haal je hem terug, dan ziet iedereen hem weer. */
  app.delete<Id>("/api/wiki/ruimtes/:id", { schema: nummer }, async (req) => {
    const r = mijnRuimte(nr(req), persoon(req)); for (const id of db.prepare("SELECT id FROM wiki_paginas WHERE ruimte_id = ? AND deleted_at IS NULL").pluck().all(r.id) as number[]) bewaarNu("wiki", id);
    db.prepare("UPDATE wiki_ruimtes SET deleted_at = ? WHERE id = ?").run(Date.now(), r.id); return { ok: true };
  });

  // ───────── Pagina's ─────────

  const nieuw = { ruimte: integer(1), boven: geenOf(integer(1)), titel: string(TITEL), tekst: string(LANGST), labels, sjabloon: { type: "boolean" } };
  app.post<{ Body: Nieuw }>("/api/wiki/paginas", { schema: { body: object(nieuw, ["ruimte", "titel"]) } }, async (req) => {
    const ik = persoon(req); ruimte(req.body.ruimte, ik, true); checkRateLimit(`wiki-nieuw:${ik}`, 120); return toon(paginaRij(maak(req.body, ik))!, ik);
  });
  app.get<Id>("/api/wiki/paginas/:id", { schema: nummer }, async (req) => { const ik = persoon(req); return toon(pagina(nr(req), ik), ik); });
  /** `basis` = de versie die je aan het bewerken was. Is de pagina intussen elders gewijzigd, dan wordt er niets overschreven. */
  app.patch<Id & { Body: { titel?: string; tekst?: string; labels?: string[]; basis?: number } }>("/api/wiki/paginas/:id", { schema: { ...nummer, body: object({ titel: string(TITEL), tekst: string(LANGST), labels, basis: integer() }) } }, async (req) => {
    const ik = persoon(req), b = req.body, tekst = b.titel !== undefined || b.tekst !== undefined; bewaarNu("wiki", nr(req)); // typt er iemand in, dan is dit niet meer de nieuwste
    const p = pagina(nr(req), ik, true); if (tekst && b.basis === undefined) throw fout(400, "Haal eerst de nieuwste versie op");
    if (tekst && b.basis !== p.gewijzigd) throw fout(409, "Deze pagina is intussen ergens anders gewijzigd");
    db.transaction(() => schrijf(p, b, [ik]))(); const nu = paginaRij(p.id)!; return { ...kort(nu, ik), labels: JSON.parse(nu.labels) as string[], dingen: dingenIn(nu.tekst, ik) };
  });
  /** Iets afvinken terwijl je leest. `tekst` = de regel zoals jij hem zag: schoof hij intussen op, dan vinden we hem nog. */
  app.post<Id & { Body: { regel: number; tekst: string; aan: boolean } }>("/api/wiki/paginas/:id/vink", { schema: { ...nummer, body: object({ regel: integer(0), tekst: string(20_000), aan: { type: "boolean" } }, ["regel", "tekst", "aan"]) } }, async (req) => {
    const ik = persoon(req), b = req.body; bewaarNu("wiki", nr(req)); const p = pagina(nr(req), ik, true), regels = p.tekst.split("\n"), zelfde = regels.flatMap((r, i) => (r === b.tekst ? [i] : []));
    const at = regels[b.regel] === b.tekst ? b.regel : zelfde.length === 1 ? zelfde[0] : -1, om = at < 0 ? null : zetVink(regels[at], b.aan); if (om === null) throw fout(409, "Deze pagina is intussen ergens anders gewijzigd");
    regels[at] = om; db.transaction(() => schrijf(p, { tekst: regels.join("\n") }, [ik]))(); return toon(paginaRij(p.id)!, ik);
  });
  app.post<Id & { Body: { ruimte?: number; boven: number | null; voor?: number | null } }>("/api/wiki/paginas/:id/plek", { schema: { ...nummer, body: object({ ruimte: integer(1), boven: geenOf(integer(1)), voor: geenOf(integer(1)) }, ["boven"]) } }, async (req) => {
    const ik = persoon(req), p = pagina(nr(req), ik, true), naar = req.body.ruimte ?? p.ruimte_id; ruimte(naar, ik, true); if (p.sjabloon) throw fout(400, "Een sjabloon staat niet tussen de pagina's");
    verplaats(p, { ruimte: naar, boven: req.body.boven, voor: req.body.voor }); return { ok: true, was: { ruimte: p.ruimte_id, boven: p.boven } };
  });
  app.post<Id & { Body: { ruimte?: number; boven?: number | null; titel: string; mee?: boolean; sjabloon?: boolean } }>("/api/wiki/paginas/:id/kopie", { schema: { ...nummer, body: object({ ruimte: integer(1), boven: geenOf(integer(1)), titel: string(TITEL), mee: { type: "boolean" }, sjabloon: { type: "boolean" } }, ["titel"]) } }, async (req) => {
    const ik = persoon(req), b = req.body; bewaarNu("wiki", nr(req)); const p = pagina(nr(req), ik), naar = b.ruimte ?? p.ruimte_id; ruimte(naar, ik, true); checkRateLimit(`wiki-nieuw:${ik}`, 120);
    return toon(paginaRij(kopieer(p, { ruimte: naar, boven: b.boven !== undefined ? b.boven : naar === p.ruimte_id && !p.sjabloon ? p.boven : null, titel: b.titel, sjabloon: b.sjabloon }, ik, b.mee && !b.sjabloon))!, ik);
  });
  app.delete<Id>("/api/wiki/paginas/:id", { schema: nummer }, async (req) => { const ik = persoon(req); return { ok: true, aantal: gooiWeg(pagina(nr(req), ik, true)) }; });
  app.put<Id & { Body: { aan: boolean } }>("/api/wiki/paginas/:id/ster", { schema: { ...nummer, body: object({ aan: { type: "boolean" } }, ["aan"]) } }, async (req) => {
    const ik = persoon(req), p = pagina(nr(req), ik);
    if (req.body.aan) db.prepare("INSERT OR IGNORE INTO wiki_ster (user_id, pagina_id, op) VALUES (?,?,?)").run(ik, p.id, Date.now()); else db.prepare("DELETE FROM wiki_ster WHERE user_id = ? AND pagina_id = ?").run(ik, p.id);
    return { ok: true };
  });

  // ───────── De prullenbak ─────────

  /** Wat iemand terug kan zetten: weggegooide ruimtes die hij beheert, en pagina's uit ruimtes waar hij in mag schrijven. */
  const wegVan = (ik: number) => [
    ...(db.prepare("SELECT * FROM wiki_ruimtes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC").all() as Ruimte[]).filter((r) => beheertRuimte(r, ik)).map((r) => ({ soort: "ruimte", id: r.id, naam: r.name, in: "", op: r.deleted_at!, aantal: 0 })),
    ...(db.prepare(`SELECT ${KOP}, r.name AS ruimte, (SELECT COUNT(*) FROM wiki_paginas x WHERE x.trash_root = p.id) - 1 AS aantal FROM wiki_paginas p JOIN wiki_ruimtes r ON r.id = p.ruimte_id AND r.deleted_at IS NULL WHERE p.deleted_at IS NOT NULL AND p.trash_root = p.id AND p.ruimte_id IN ${RUIMTES} ORDER BY p.deleted_at DESC LIMIT 500`).all(ik, ik) as (Kop & { ruimte: string; aantal: number })[])
      .filter((p) => magRuimte(p.ruimte_id, ik, true)).map((p) => ({ soort: "pagina", id: p.id, naam: p.titel, in: p.ruimte, op: p.deleted_at!, aantal: p.aantal })),
  ];
  app.get("/api/wiki/weg", async (req) => { const ik = persoon(req); return { dagen: bewaarDagen(ik), items: wegVan(ik) }; });
  const WAT = { params: object({ soort: { enum: ["ruimte", "pagina"] }, id: integer(1) }) };
  type Weg = { Params: { soort: "ruimte" | "pagina"; id: number } };
  const uitBak = (req: FastifyRequest) => { const w = req.params as Weg["Params"]; if (!wegVan(persoon(req)).some((x) => x.soort === w.soort && x.id === w.id)) throw fout(404, "Dit ligt niet meer in de prullenbak"); return w; };
  app.post<Weg>("/api/wiki/weg/:soort/:id/terug", { schema: WAT }, async (req) => {
    const w = uitBak(req); if (w.soort === "ruimte") db.prepare("UPDATE wiki_ruimtes SET deleted_at = NULL WHERE id = ?").run(w.id); else zetTerug(kopRij(w.id)!); return { ok: true };
  });
  app.delete<Weg>("/api/wiki/weg/:soort/:id", { schema: WAT }, async (req) => { const w = uitBak(req); if (w.soort === "ruimte") wisRuimte(w); else wis(metWeg(w.id)); return { ok: true }; });

  // ───────── Versies, reacties en bijlagen ─────────

  app.get<Id>("/api/wiki/paginas/:id/versies", { schema: nummer }, async (req) => { const ik = persoon(req); return lijstVersies(pagina(nr(req), ik), ik); });
  const bijVersie = { params: object({ id: integer(1), versie: integer(1) }) }, eerder = (req: FastifyRequest, schrijven = false) => { const p = pagina(nr(req), persoon(req), schrijven), v = versie(p, (req.params as { versie: number }).versie, persoon(req)); if (!v) throw fout(404, "Deze versie is er niet meer"); return { p, v }; };
  /** Met de versie erna erbij, om te laten zien wat er toen veranderde. */
  app.get("/api/wiki/paginas/:id/versies/:versie", { schema: bijVersie }, async (req) => {
    const { p, v } = eerder(req), na = db.prepare("SELECT titel, tekst FROM wiki_versies WHERE pagina_id = ? AND id > ? ORDER BY id LIMIT 1").get(p.id, v.id) as { titel: string; tekst: string } | undefined;
    return { id: v.id, titel: v.titel, tekst: v.tekst, op: v.versie, na: na ?? { titel: p.titel, tekst: p.tekst } };
  });
  app.post("/api/wiki/paginas/:id/versies/:versie/terug", { schema: bijVersie }, async (req) => {
    bewaarNu("wiki", nr(req)); const ik = persoon(req), { p, v } = eerder(req, true); db.transaction(() => schrijf(p, { titel: v.titel, tekst: v.tekst }, [ik], true))(); return toon(paginaRij(p.id)!, ik);
  });

  const reactie = { tekst: { ...string(4000), minLength: 1 }, citaat: string(300) };
  app.post<Id & { Body: { tekst: string; citaat?: string } }>("/api/wiki/paginas/:id/reacties", { schema: { ...nummer, body: object(reactie, ["tekst"]) } }, async (req) => {
    const ik = persoon(req), p = pagina(nr(req), ik), tekst = req.body.tekst.trim(); if (!tekst) throw fout(400, "Je reactie is nog leeg"); checkRateLimit(`wiki-reactie:${ik}`, 60);
    const al = db.prepare("SELECT DISTINCT maker FROM wiki_reacties WHERE pagina_id = ?").pluck().all(p.id) as number[];
    const id = Number(db.prepare("INSERT INTO wiki_reacties (pagina_id, maker, tekst, citaat, gemaakt) VALUES (?,?,?,?,?)").run(p.id, ik, tekst, req.body.citaat?.trim() ?? "", Date.now()).lastInsertRowid);
    for (const wie of new Set([p.maker, ...al])) if (wie !== ik && magPagina(p.id, wie) && onderdeelAan(DEEL, wie)) meld(wie, "wiki.reactie", { titel: vertaalBericht(taalVoor(wie), `${heet(ik)} reageerde op ${p.titel || "een pagina"}`), vertaald: true, tekst: tekst.slice(0, 200), link: `deel/${DEEL}/${p.id}`, sleutel: `wiki-reactie:${id}` });
    return { reacties: reacties(p.id, ik) };
  });
  const mijnReactie = (req: FastifyRequest, ook: "schrijver" | null) => {
    const ik = persoon(req), r = db.prepare("SELECT * FROM wiki_reacties WHERE id = ?").get(nr(req)) as { id: number; pagina_id: number; maker: number } | undefined; if (!r) throw fout(404, "Deze reactie is er niet meer");
    const p = pagina(r.pagina_id, ik); if (r.maker !== ik && !(ook && magRuimte(p.ruimte_id, ik, true))) throw fout(403, "Dit is een reactie van een ander"); return r;
  };
  app.patch<Id & { Body: { tekst: string } }>("/api/wiki/reacties/:id", { schema: { ...nummer, body: object({ tekst: reactie.tekst }, ["tekst"]) } }, async (req) => { const r = mijnReactie(req, null); db.prepare("UPDATE wiki_reacties SET tekst = ?, gewijzigd = ? WHERE id = ?").run(req.body.tekst.trim(), Date.now(), r.id); return { reacties: reacties(r.pagina_id, persoon(req)) }; });
  app.delete<Id>("/api/wiki/reacties/:id", { schema: nummer }, async (req) => { const r = mijnReactie(req, "schrijver"); db.prepare("DELETE FROM wiki_reacties WHERE id = ?").run(r.id); return { reacties: reacties(r.pagina_id, persoon(req)) }; });

  app.post<Id>("/api/wiki/paginas/:id/bijlage", { schema: nummer }, async (req) => { const ik = persoon(req), p = pagina(nr(req), ik, true); return ontvang(req, ruimteRij(p.ruimte_id)!, p, ik, () => void pagina(p.id, ik, true)); });
  app.get<{ Params: { id: number; hoe: (typeof HOE)[number] }; Querystring: { download?: string } }>("/api/wiki/bijlage/:id/:hoe", { schema: { params: object({ id: integer(1), hoe: { enum: HOE } }), querystring: object({ download: string(5) }) } }, async (req, reply) => {
    const b = db.prepare("SELECT * FROM wiki_bijlagen WHERE id = ?").get(req.params.id) as Bijlage | undefined; if (!b || !magPagina(b.pagina_id, persoon(req))) throw fout(404, GEEN_PAGINA);
    return stuurBijlage(req, reply, b, req.params.hoe, !!req.query.download);
  });

  app.get<{ Querystring: { q?: string; ruimte?: number; label?: string; vanaf?: number } }>("/api/wiki/zoek", { schema: { querystring: object({ q: string(200), ruimte: integer(1), label: string(60), vanaf: integer(0) }) } }, async (req) => {
    const { q = "", ruimte: r, label, vanaf = 0 } = req.query, w = plat(q).split(/\s+/).filter(Boolean).slice(0, 10); return w.length || label ? zoek(persoon(req), w, { ruimte: r, label }, 30, vanaf) : { totaal: 0, items: [] };
  });
}
