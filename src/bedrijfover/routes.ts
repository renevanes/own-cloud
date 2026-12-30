/** Het scherm Een bedrijf overzetten (alleen de eigenaar), en voor iedereen: wat er van hem is overgezet. */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { persoon, requireAuth, requireOwner, uid } from "../auth.js";
import { plekkenVan } from "../bijhouden/index.js";
import { db } from "../db.js";
import { alleGroepen } from "../groepen/index.js";
import { fout, veldenVan, type Rij } from "../koppelingen/basis.js";
import { maak } from "../koppelingen/index.js";
import { dienst } from "../koppelingen/basis.js";
import { leesPeriode } from "../mail/periode.js";
import { plat } from "../plat.js";
import { allePostvakken, postvak } from "../postvakken/toegang.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { getUser, listUsers, mailDomain } from "../users.js";
import { begin, koppelBedrijf, nieuweDelen, nu, rondAf, stop, tochAf, uitzonderingen, uitval, watKan, watMist } from "./index.js";
import { leestNog, mailTelling } from "./mail.js";
import { RECHTEN, TENANT } from "./rechten.js";
import { blocked, DAG, delenVan, DUUR, huidig, laatste, mensVan, zetOver, type Delen, type Mens, type Over, type Schijf } from "./stand.js";
import { BEDRIJF } from "./toegang.js";
import { houdVast, viaAanbieder, vraagDienst } from "./viadienst.js";

const tel = (sql: string, ...w: unknown[]) => db.prepare(sql).pluck().get(...w) as number;
interface BestandTel { koppeling_id: string; hier: number; nog: number; mis: number }
/** Van elke koppeling: hoeveel bestanden er zijn, moeten komen en niet lukken. */
const bestanden = (ids: string[]) => new Map((db.prepare(`SELECT koppeling_id, SUM(gezet IS NOT NULL) AS hier, SUM(hier <> 'weg' AND (gezet IS NULL OR gezet <> versie OR verplaatst = 1) AND keer < 6) AS nog, SUM(keer >= 6) AS mis
  FROM gdrive_ding WHERE mee = 1 AND is_map = 0 AND koppeling_id IN (SELECT value FROM json_each(?)) GROUP BY koppeling_id`).all(JSON.stringify(ids)) as BestandTel[]).map((r) => [r.koppeling_id, r]));
/** Hoeveel bestanden er van iemand of van een schijf zijn. Is het klaar, dan is dat het aantal van toen. */
function tellingen(l: Pick<Mens, "lezer_id" | "stand" | "aantal">[]) {
  const b = bestanden(l.flatMap((x) => x.lezer_id ?? []));
  return (x: Pick<Mens, "lezer_id" | "stand" | "aantal">) => { const t = x.lezer_id ? b.get(x.lezer_id) : undefined; return x.stand === "klaar" ? { hier: x.aantal, nog: 0 } : t ? { hier: t.hier, nog: t.nog } : null; };
}

function stand(o: Over) {
  const r = db.prepare("SELECT * FROM koppelingen WHERE id = ?").get(o.koppeling_id) as Rij | undefined, id = o.koppeling_id;
  const mensen = db.prepare(`SELECT COUNT(*) AS alle, COALESCE(SUM(doel <> 'niet'), 0) AS mee, COALESCE(SUM(doel = 'nieuw' AND stand = ''), 0) AS nieuw, COALESCE(SUM(doel <> 'niet' AND stand = ''), 0) AS wacht, COALESCE(SUM(stand = 'bezig'), 0) AS bezig, COALESCE(SUM(stand = 'klaar'), 0) AS klaar, COALESCE(SUM(fout IS NOT NULL AND stand <> ''), 0) AS mis, COALESCE(SUM(gezet), 0) AS mail FROM bedrijf_over_mens WHERE koppeling_id = ?`).get(id) as Record<string, number>;
  const schijven = db.prepare("SELECT COUNT(*) AS alle, COALESCE(SUM(doel <> 'niet'), 0) AS mee, COALESCE(SUM(doel <> 'niet' AND stand = ''), 0) AS wacht, COALESCE(SUM(stand = 'bezig'), 0) AS bezig, COALESCE(SUM(stand = 'klaar'), 0) AS klaar FROM bedrijf_over_schijf WHERE koppeling_id = ?").get(id) as Record<string, number>;
  const lezers = db.prepare("SELECT lezer_id FROM bedrijf_over_mens WHERE koppeling_id = ? AND stand = 'bezig' AND lezer_id IS NOT NULL UNION SELECT lezer_id FROM bedrijf_over_schijf WHERE koppeling_id = ? AND stand = 'bezig' AND lezer_id IS NOT NULL").pluck().all(id, id) as string[];
  const eerder = uitval(id);
  const b = [...bestanden(lezers).values()], som = (n: "hier" | "nog" | "mis") => b.reduce((t, x) => t + (x[n] ?? 0), 0);
  return {
    uitzonderingen: uitzonderingen(o) || !!mensen.wacht || !!schijven.wacht, bronnenMis: eerder.bronnen,
    naam: o.naam, stand: o.stand, delen: delenVan(o), kan: watKan(o), mist: watMist(o), tot: o.tot, gelezen: o.gelezen, gemaakt: o.gemaakt, gestart: o.gestart, binnen: o.binnen, afronden: o.afronden, klaar: o.klaar,
    fout: r?.fout ?? o.fout, opnieuw: !!r?.fout, via: r ? veldenVan(r)._via === "dienst" ? "dienst" : "eigen" : null, mensen, schijven,
    mail: { hier: mensen.mail, nog: tel("SELECT COUNT(*) FROM bedrijf_over_mail WHERE opnieuw < 9e15 AND mens_id IN (SELECT id FROM bedrijf_over_mens WHERE koppeling_id = ?)", id), mis: eerder.mail + tel("SELECT COUNT(*) FROM bedrijf_over_mail WHERE opnieuw >= 9e15 AND mens_id IN (SELECT id FROM bedrijf_over_mens WHERE koppeling_id = ?)", id) },
    bestanden: { hier: som("hier") + tel("SELECT COALESCE(SUM(aantal), 0) FROM (SELECT aantal FROM bedrijf_over_mens WHERE koppeling_id = ? UNION ALL SELECT aantal FROM bedrijf_over_schijf WHERE koppeling_id = ?)", id, id), nog: som("nog"), mis: eerder.bestanden + som("mis") },
  };
}
const overzicht = () => { const o = laatste(); return { reden: blocked(), via: viaAanbieder(), rechten: RECHTEN, domein: mailDomain(), stand: o ? stand(o) : null }; };
/** Wie of wat dit hier is, in woorden. */
const hier = (id: number | null) => { const u = id ? getUser(id) : null, p = id ? postvak(id) : undefined; return u ? { id, naam: u.name, adres: u.address } : p ? { id, naam: p.name, adres: p.localpart ? `${p.localpart}@${mailDomain()}` : p.address ?? "" } : null; };

export function bedrijfOverRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const eigenaar = { preHandler: [requireOwner, async (req: FastifyRequest) => { if (req.method === "GET") return; const why = blocked(); if (why) throw fout(why, 409); checkRateLimit(`bedrijfover:${uid(req)}`, 240); }] };
  const nuBezig = (...mag: Over["stand"][]): Over => { const o = huidig(); if (!o) throw fout("Er wordt nu geen bedrijf overgezet", 409); if (mag.length && !mag.includes(o.stand)) throw fout("Dit kan nu niet. Ververs het scherm.", 409); return o; };

  app.get("/api/bedrijfover", eigenaar, async () => overzicht());

  const lijst = { type: "object", properties: { zoek: string(100), blad: integer(0), per: { type: "integer", minimum: 1, maximum: 50, default: 25 }, alleen: { enum: ["mee", "mis", ""] } } }, vraag = (q: { zoek?: string; blad?: number; per?: number }) => ({ zoek: plat(q.zoek ?? "").trim(), per: q.per ?? 25, vanaf: (q.blad ?? 0) * (q.per ?? 25) });
  app.get<{ Querystring: { zoek?: string; blad?: number; per?: number; alleen?: string } }>("/api/bedrijfover/mensen", { ...eigenaar, schema: { querystring: lijst } }, async (req) => {
    const o = laatste(); if (!o) return { mensen: [], meer: false, wie: [] };
    const { zoek, per, vanaf } = vraag(req.query), waar = `koppeling_id = ? AND (? = '' OR instr(plat(concat_ws(' ', naam, adres)), ?)) ${req.query.alleen === "mee" ? "AND doel!='niet'" : req.query.alleen === "mis" ? "AND fout IS NOT NULL" : ""}`;
    const l = db.prepare(`SELECT * FROM bedrijf_over_mens WHERE ${waar} ORDER BY uit, naam COLLATE NOCASE, id LIMIT ? OFFSET ?`).all(o.koppeling_id, zoek, zoek, per + 1, vanaf) as Mens[], hierop = l.slice(0, per), m = mailTelling(hierop.map((x) => x.id)), telling = tellingen(hierop);
    return {
      meer: l.length > per,
      mensen: hierop.map((x) => ({ id: x.id, naam: x.naam, adres: x.adres, uit: !!x.uit, doel: x.doel, lokaal: x.lokaal, hier: hier(x.user_id), stand: x.stand, fout: x.fout, leest: x.stand === "bezig" && leestNog(x), mail: { hier: x.gezet, nog: m.get(x.id)?.nog ?? 0, mis: m.get(x.id)?.mis ?? 0 }, bestanden: telling(x) })),
      wie: [...listUsers().map((u) => ({ id: u.id, naam: u.name, adres: u.address })), ...allePostvakken().map((p) => ({ id: p.id, naam: p.name, adres: p.localpart ? `${p.localpart}@${mailDomain()}` : p.address ?? "" }))],
    };
  });
  app.get<{ Querystring: { zoek?: string; blad?: number; per?: number } }>("/api/bedrijfover/schijven", { ...eigenaar, schema: { querystring: lijst } }, async (req) => {
    const o = laatste(); if (!o) return { schijven: [], meer: false, groepen: [] };
    const { zoek, per, vanaf } = vraag(req.query), l = db.prepare("SELECT * FROM bedrijf_over_schijf WHERE koppeling_id = ? AND (? = '' OR instr(plat(naam), ?)) ORDER BY naam COLLATE NOCASE, id LIMIT ? OFFSET ?").all(o.koppeling_id, zoek, zoek, per + 1, vanaf) as Schijf[], hierop = l.slice(0, per), telling = tellingen(hierop);
    return { meer: l.length > per, groepen: alleGroepen().map((g) => ({ id: g.id, naam: g.naam })), schijven: hierop.map((s) => ({ id: s.id, naam: s.naam, grootte: s.grootte, leden: (JSON.parse(s.leden) as string[]).length, doel: s.doel, groep: s.user_id ? alleGroepen().find((g) => g.id === s.user_id)?.naam ?? null : null, groepId: s.user_id, stand: s.stand, fout: s.fout ?? (s.lezer_id ? (db.prepare("SELECT fout FROM gdrive_bron WHERE koppeling_id = ?").pluck().get(s.lezer_id) as string | null | undefined) ?? null : null), bestanden: telling(s) })) };
  });

  // ───────── Akkoord ─────────

  app.post("/api/bedrijfover/aanmelden", eigenaar, async () => {
    if (!viaAanbieder()) throw fout("Je aanbieder heeft dit nog niet aanstaan", 409);
    const { status, b } = await vraagDienst("begin"); if (status !== 200 || typeof b.adres !== "string" || !/^https?:\/\//.test(b.adres)) throw fout("Inloggen bij Microsoft kan nu niet via je aanbieder. Probeer het later opnieuw.", 424);
    return { adres: b.adres };
  });
  app.post<{ Body: { code: string } }>("/api/bedrijfover/code", { ...eigenaar, schema: { body: object({ code: string(20) }, ["code"]) } }, async (req) => {
    checkRateLimit(`bedrijfover-code:${uid(req)}`, 20);
    const code = req.body.code.replace(/\D/g, ""); if (code.length !== 6) throw fout("De code heeft zes cijfers");
    const { status, b } = await vraagDienst("afronden", { code });
    if (status === 409) throw fout("Dit bedrijf wordt al naar een andere cloud overgezet. Rond het daar eerst af.", 409);
    if (status !== 200 || typeof b.tenant !== "string" || !TENANT.test(b.tenant)) throw fout(status >= 500 ? "Je aanbieder is nu niet bereikbaar. Probeer het zo nog eens." : "Deze code klopt niet of is verlopen. Log opnieuw in bij Microsoft.");
    houdVast(); koppelBedrijf(uid(req), { _via: "dienst", tenant: b.tenant.toLowerCase() }); return overzicht();
  });
  /** Met een eigen aanmelding bij Microsoft, voor wie zijn cloud zelf beheert. */
  app.post<{ Body: { tenant: string; id: string; geheim: string } }>("/api/bedrijfover/eigen", { ...eigenaar, schema: { body: object({ tenant: string(80), id: string(80), geheim: string(400) }, ["tenant", "id", "geheim"]) } }, async (req) => {
    const v = { tenant: req.body.tenant.trim().toLowerCase(), id: req.body.id.trim().toLowerCase(), geheim: req.body.geheim.trim() };
    if (!TENANT.test(v.tenant) || !TENANT.test(v.id) || !v.geheim) throw fout("Neem de twee nummers en het geheim precies over van het scherm van Microsoft");
    const d = dienst(BEDRIJF)!, id = `proef:${crypto.randomUUID()}`; try { await d.test!(maak(id, d, { ...v })); } catch (e) { if ((e as { statusCode?: number }).statusCode === 401) (e as { statusCode: number }).statusCode = 400; throw e; }
    koppelBedrijf(uid(req), v); return overzicht();
  });

  // ───────── Kiezen en beginnen ─────────

  const janee = { type: "boolean" }, delen = object({ mail: janee, agenda: janee, contacten: janee, taken: janee, bestanden: janee, vanaf: { type: ["string", "null"], pattern: "^\\d{4}-\\d{2}-\\d{2}$" } });
  interface Kies { delen?: Partial<Delen>; mensen?: { id: number; doel: Mens["doel"]; lokaal?: string; wie?: number }[]; schijven?: { id: number; doel: Schijf["doel"]; groep?: number }[]; alles?: { mensen?: boolean; schijven?: boolean } }
  app.put<{ Body: Kies }>("/api/bedrijfover/kies", { ...eigenaar, schema: { body: object({ delen, alles: object({ mensen: janee, schijven: janee }),
    mensen: { type: "array", maxItems: 100, items: object({ id: integer(1), doel: { enum: ["niet", "nieuw", "bestaand", "postvak"] }, lokaal: string(64), wie: integer(1) }, ["id", "doel"]) },
    schijven: { type: "array", maxItems: 100, items: object({ id: integer(1), doel: { enum: ["niet", "nieuw", "groep"] }, groep: integer(1) }, ["id", "doel"]) } }) } }, async (req) => {
    const o = nuBezig("kiezen", "loopt"), b = req.body, id = o.koppeling_id; if (b.delen?.vanaf) leesPeriode(b.delen.vanaf);
    db.transaction(() => {
      // Iedereen of niemand: wie hier al is blijft bij zichzelf, en wie daar niet kan inloggen kies je apart.
      if (b.alles?.mensen !== undefined) db.prepare(`UPDATE bedrijf_over_mens SET doel = ${b.alles.mensen ? "CASE WHEN user_id IS NOT NULL THEN 'bestaand' ELSE 'nieuw' END" : "'niet'"} WHERE koppeling_id = ? AND stand = '' ${b.alles.mensen ? "AND uit=0 AND doel='niet'" : ""}`).run(id);
      if (b.alles?.schijven !== undefined) db.prepare(`UPDATE bedrijf_over_schijf SET doel = ? WHERE koppeling_id = ? AND stand = '' ${b.alles.schijven ? "AND doel='niet'" : ""}`).run(b.alles.schijven ? "nieuw" : "niet", id);
      for (const m of b.mensen ?? []) {
        const er = mensVan(m.id); if (!er || er.koppeling_id !== id || er.stand) throw fout("Deze persoon staat niet meer in de lijst. Ververs het scherm.", 409);
        const wie = m.doel === "bestaand" ? m.wie ?? er.user_id : er.user_id; if (m.doel === "bestaand" && !hier(wie ?? null)) throw fout("Kies van wie dit hier is");
        db.prepare("UPDATE bedrijf_over_mens SET doel = ?, user_id = ?, lokaal = ? WHERE id = ?").run(m.doel, wie ?? null, (m.lokaal?.trim().toLowerCase() || er.lokaal).slice(0, 64), m.id);
      }
      for (const s of b.schijven ?? []) {
        if (s.doel === "groep" && !alleGroepen().some((g) => g.id === s.groep)) throw fout("Kies een groep");
        if (!db.prepare("UPDATE bedrijf_over_schijf SET doel = ?, user_id = ? WHERE id = ? AND koppeling_id = ? AND stand = ''").run(s.doel, s.doel === "groep" ? s.groep! : null, s.id, id).changes) throw fout("Deze schijf staat niet meer in de lijst. Ververs het scherm.", 409);
      }
    })();
    if (b.delen) { const d = { ...delenVan(o), ...b.delen }; if (!(d.mail || d.agenda || d.contacten || d.taken || d.bestanden)) throw fout("Kies minstens één ding om over te zetten"); nieuweDelen(o, d); }
    return overzicht();
  });
  app.post<{ Body: { proef?: number } }>("/api/bedrijfover/begin", { ...eigenaar, schema: { body: object({ proef: integer(1) }) } }, async (req) => { const mensen = begin(req, nuBezig("kiezen", "loopt"), uid(req), req.body?.proef); return { ...overzicht(), nieuw: mensen }; });
  app.post("/api/bedrijfover/nu", eigenaar, async () => { nu(nuBezig()); return overzicht(); });
  app.post("/api/bedrijfover/langer", eigenaar, async () => { const o = nuBezig("lezen", "kiezen", "loopt"); zetOver(o.koppeling_id, { tot: Date.now() + DUUR }); return overzicht(); });
  app.post<{ Body: { toch?: boolean; gezien?: boolean } }>("/api/bedrijfover/afronden", { ...eigenaar, schema: { body: object({ toch: janee, gezien: janee }) } }, async (req) => { const o = nuBezig("loopt", "afronden"); if (!req.body?.toch && !req.body?.gezien && stand(o).uitzonderingen) throw fout("Bekijk de uitzonderingen en bevestig het afronden.", 409); if (req.body?.toch) tochAf(o); else if (o.stand === "loopt") rondAf(o); return overzicht(); });
  app.post("/api/bedrijfover/stop", eigenaar, async () => { stop(nuBezig()); return overzicht(); });

  // ───────── Voor iedereen ─────────

  app.get("/api/bedrijfover/mij", async (req) => {
    const l = db.prepare("SELECT m.* FROM bedrijf_over_mens m WHERE m.user_id = ? AND m.stand <> '' ORDER BY m.id").all(persoon(req)) as Mens[], t = mailTelling(l.map((m) => m.id)), telling = tellingen(l);
    return { van: l.map((m) => { const o = db.prepare("SELECT * FROM bedrijf_over WHERE koppeling_id = ?").get(m.koppeling_id) as Over, d = watKan(o);
      return { bedrijf: o.naam, adres: m.adres, sinds: o.gestart, klaar: m.klaar, stand: m.stand, delen: d, mail: { hier: m.gezet, nog: t.get(m.id)?.nog ?? 0, mis: t.get(m.id)?.mis ?? 0 }, bestanden: telling(m), agendas: m.lezer_id ? plekkenVan(m.lezer_id).filter((p) => p.aan).length : 0 }; }) };
  });
}
/** Voor het menu: is er iets van deze persoon overgezet? Tot een maand nadat het klaar is. */
export const overgezet = (userId: number) => !!db.prepare("SELECT 1 FROM bedrijf_over_mens WHERE user_id = ? AND stand <> '' AND (klaar IS NULL OR klaar > ?) LIMIT 1").get(userId, Date.now() - 30 * DAG);
