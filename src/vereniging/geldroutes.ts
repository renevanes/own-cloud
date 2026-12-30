/** De routes van de contributie. Zien mag met "geld-zien" (penningmeester en kascommissie), innen en afvinken alleen met "geld". */
import type { FastifyInstance, FastifyRequest } from "fastify";
import qrcode from "qrcode";
import { integer, list, object, string } from "../apiContract.js";
import { uid } from "../auth.js";
import { FEATURES } from "../cluster/updates.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { taalVoor } from "../taal/gebruiker.js";
import { csv } from "../werk/basis.js";
import { bankRij, leesBank, nietVanOns, openRijen, verdeel, zoeker, type BankRij } from "./afschrift.js";
import { pain008 } from "./bankbestand.js";
import { boekjaar, eis, fout, magVan, mijnVerenigingen, noteer, vereniging, type Mag, type Vereniging } from "./basis.js";
import { vertaler } from "./bestuur.js";
import { betaalCode, brieven, omschrijving, verzoekTekst, type Verzoek } from "./brief.js";
import { bereken, betaal, betalingen, betalingWeg, eisKeuze, geldDicht, GELD_FEATURE, gooiRondeWeg, herinnerd, HOE, maakRonde, nogErbij, openVan, post, POSTEN, ronde, rondes, standen, voorstel, vulAan, wijzigPost, zoekPosten, type Hoe, type Keuze, type Post, type PostenToon, type Ronde } from "./contributie.js";
import { gooiIncassoWeg, incasso, incassoGedaan, incassos, kandidaten, maakIncasso, mistVoorIncasso, storno, terugTeBoeken, werkdag, type Incasso } from "./incasso.js";
import { heet, lid, mailVan } from "./leden.js";

FEATURES.push(GELD_FEATURE);
const dag = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, v = integer(1), ja = { type: "boolean" }, id = { type: "object", properties: { id: integer(1) }, required: ["id"] }, metV = object({ v }, ["v"]);
const KEUZE = object({ soort: { enum: ["contributie", "bedrag"] }, bedrag: integer(0, 1e8), soorten: list(integer(1), 40), team: string(60), verval: dag, termijnen: integer(1, 12), rato: ja, gezin: integer(0, 100) }, ["soort", "bedrag", "soorten", "team", "verval", "termijnen", "rato", "gezin"]);
type Id = { Params: { id: number } };

export async function contributieRoutes(app: FastifyInstance) {
  const P = "/api/vereniging/contributie", weg = (wat: string) => fout(404, wat);
  /** Zolang niet elke server dit kent, zien we het ook hier niet: anders schrijft de ene wat de andere niet snapt. */
  const mag = (req: FastifyRequest, van: number, wil: Mag = "geld-zien") => { const dicht = geldDicht(); if (dicht) throw fout(503, dicht); const ik = uid(req); return { ik, er: eis(ik, van, wil) }; };
  const van = <T extends { groep_id: number }>(req: FastifyRequest, x: T | undefined, wat: string, wil?: Mag) => { if (!x || !mijnVerenigingen(uid(req)).some((y) => y.id === x.groep_id)) throw weg(wat); return { ...mag(req, x.groep_id, wil), x }; };
  const eenPost = (req: FastifyRequest, wil?: Mag) => van(req, post((req.params as { id: number }).id), "Deze betaling staat er niet meer in", wil), eenRonde = (req: FastifyRequest, wil?: Mag) => van(req, ronde((req.params as { id: number }).id), "Dit staat er niet meer in", wil), eenIncasso = (req: FastifyRequest, wil?: Mag) => van(req, incasso((req.params as { id: number }).id), "Deze incasso is er niet meer", wil);
  const namen = (er: Vereniging) => new Map(rondes(er.id).map((r) => [r.id, r.naam]));
  const kort = (p: Post, n: Map<number, string>) => ({ id: p.id, lid: p.lid_id, naam: p.naam, ronde: n.get(p.ronde_id) ?? "", rondeId: p.ronde_id, kenmerk: p.kenmerk, soort: p.soort, termijn: p.termijn, termijnen: p.termijnen, bedrag: p.bedrag, kwijt: p.kwijt, betaald: p.betaald, open: openVan(p), verval: p.verval, laat: openVan(p) > 0 && p.verval < dagHier(), wijze: p.wijze, incasso: p.incasso_id, herinnerd: p.herinnerd });
  const verzoekVan = (l: Post[], n: Map<number, string>): Verzoek => ({ lid: ((x) => (x && !x.gewist ? x : null))(lid(l[0].lid_id) ?? null), posten: l.map((p) => ({ ...p, ronde: n.get(p.ronde_id) ?? "" })) });

  app.get<{ Querystring: { v: number } }>(P, { schema: { querystring: metV } }, async (req) => {
    const { er } = mag(req, req.query.v), s = await standen(er), i = kandidaten(er, werkdag(dagHier())), l = incassos(er.id);
    return { tel: s.alles, rondes: rondes(er.id).map((r) => ({ id: r.id, naam: r.naam, van: r.van, soort: r.keuze.soort, ...(s.per.get(r.id) ?? { n: 0, bedrag: 0, betaald: 0, kwijt: 0, open: 0, openN: 0, laat: 0, laatN: 0 }) })), bank: db.prepare("SELECT COUNT(*) FROM vereniging_bankregels WHERE groep_id = ? AND stand = 'open'").pluck().get(er.id) as number,
      laatst: db.prepare("SELECT MAX(dag) FROM vereniging_bankregels WHERE groep_id = ?").pluck().get(er.id) as string | null, incasso: { mist: mistVoorIncasso(er), n: i.mee.length, bedrag: i.bedrag, niet: i.niet.length, loopt: l.filter((x) => !x.gedaan).map(kortIncasso) } };
  });

  // ───────── Rondes ─────────
  app.get<{ Querystring: { v: number } }>(`${P}/voorstel`, { schema: { querystring: metV } }, async (req) => { const { er } = mag(req, req.query.v, "geld"); return voorstel(er); });
  app.post<{ Body: { v: number; naam: string; van: string; keuze: Keuze; proef?: boolean } }>(`${P}/rondes`, { schema: { body: object({ v, naam: string(80), van: dag, keuze: KEUZE, proef: ja }, ["v", "naam", "van", "keuze"]) } }, async (req) => {
    const b = req.body, { ik, er } = mag(req, b.v, "geld"); if (!b.proef) return { id: maakRonde(ik, er, b) }; eisKeuze(b.keuze); return voorbeeld(bereken(er, b.keuze, boekjaar(b.van, er.gegevens.boekjaar)));
  });
  const voorbeeld = (w: ReturnType<typeof bereken>) => ({ aantal: w.regels.length, totaal: w.totaal, gratis: w.gratis, zonder: w.zonder.map((l) => ({ id: l.id, naam: heet(l) })).slice(0, 50), rato: w.regels.filter((r) => r.waarom.includes("rato")).length, gezin: w.regels.filter((r) => r.waarom.includes("gezin")).length, incasso: w.regels.filter((r) => r.lid.wijze === "incasso").length, eerste: w.regels.slice(0, 4).map((r) => ({ naam: heet(r.lid), bedrag: r.bedrag })) });
  app.get<Id>(`${P}/rondes/:id`, { schema: { params: id } }, async (req) => { const { er, x: r, ik } = eenRonde(req), s = (await standen(er)).per.get(r.id); return { id: r.id, naam: r.naam, van: r.van, tot: r.tot, keuze: r.keuze, stand: s ?? null, erbij: magVan(ik, er.id).has("geld") ? voorbeeld(nogErbij(er, r)) : null }; });
  app.post<Id & { Body: { verval: string } }>(`${P}/rondes/:id/erbij`, { schema: { params: id, body: object({ verval: dag }, ["verval"]) } }, async (req) => { const { ik, er, x } = eenRonde(req, "geld"); return { aantal: vulAan(ik, er, x, req.body.verval) }; });
  app.patch<Id & { Body: { naam: string } }>(`${P}/rondes/:id`, { schema: { params: id, body: object({ naam: string(80) }, ["naam"]) } }, async (req) => { const { x } = eenRonde(req, "geld"), n = req.body.naam.trim(); if (!n) throw fout(400, "Geef het een naam, zoals Contributie 2027"); db.prepare("UPDATE vereniging_rondes SET naam = ? WHERE id = ?").run(n, x.id); return { ok: true }; });
  app.delete<Id>(`${P}/rondes/:id`, { schema: { params: id } }, async (req) => { const { ik, x } = eenRonde(req, "geld"); gooiRondeWeg(ik, x); return { ok: true }; });

  // ───────── Posten en betalingen ─────────
  const VRAAG = { v, ronde: integer(1), lid: integer(1), toon: { enum: [...POSTEN] }, q: string(200) }; type Vraag = { v: number; ronde?: number; lid?: number; toon?: PostenToon; q?: string };
  app.get<{ Querystring: Vraag & { aantal?: number; vanaf?: number } }>(`${P}/posten`, { schema: { querystring: object({ ...VRAAG, aantal: integer(1, 100), vanaf: integer(0) }, ["v"]) } }, async (req) => { const { er } = mag(req, req.query.v), n = namen(er), r = await zoekPosten(er, { ...req.query, aantal: req.query.aantal ?? 25, vanaf: req.query.vanaf ?? 0 }); return { ...r, items: r.items.map((p) => kort(p, n)) }; });
  const heel = (ik: number, er: Vereniging, p: Post) => {
    const n = namen(er), l = lid(p.lid_id), z = verzoekVan([p], n), open = openVan(p) > 0;
    return { ...kort(p, n), reden: p.reden, herinnerdOp: p.herinnerd_op, betalingen: betalingen(p.id).map((b) => ({ id: b.id, dag: b.dag, bedrag: b.bedrag, hoe: b.hoe, door: b.door })), terug: Math.max(0, terugTeBoeken(p.id)), mail: l && !l.gewist ? mailVan(l) : "", verzoek: open ? { ...verzoekTekst(er, z, taalVoor(ik), dagHier()), qr: !!betaalCode(er, [p]), omschrijving: omschrijving([p]) } : null };
  };
  app.get<Id>(`${P}/posten/:id`, { schema: { params: id } }, async (req) => { const { ik, er, x } = eenPost(req); return heel(ik, er, x); });
  app.get<Id>(`${P}/posten/:id/qr.svg`, { schema: { params: id } }, async (req, reply) => { const { er, x } = eenPost(req), code = betaalCode(er, [x]); if (!code) throw weg("Hier is geen QR-code voor"); return reply.type("image/svg+xml").header("Cache-Control", "private, no-store").send(await qrcode.toString(code, { type: "svg", errorCorrectionLevel: "M", margin: 2 })); });
  app.patch<Id & { Body: { verval?: string; kwijt?: number; reden?: string; wijze?: "zelf" | "incasso" } }>(`${P}/posten/:id`, { schema: { params: id, body: object({ verval: dag, kwijt: integer(0, 1e8), reden: string(300), wijze: { enum: ["zelf", "incasso"] } }) } }, async (req) => { const { ik, er, x } = eenPost(req, "geld"); wijzigPost(ik, x, req.body); return heel(ik, er, post(x.id)!); });
  app.post<Id & { Body: { dag: string; bedrag: number; hoe: Hoe } }>(`${P}/posten/:id/betaald`, { schema: { params: id, body: object({ dag, bedrag: integer(1, 1e8), hoe: { enum: HOE.filter((h) => h !== "storno") } }, ["dag", "bedrag", "hoe"]) } }, async (req) => { const { ik, er, x } = eenPost(req, "geld"); if (x.incasso_id) throw fout(409, "Dit staat in een incasso die klaarstaat. Haal die eerst weg."); betaal(ik, x, req.body); return heel(ik, er, post(x.id)!); });
  app.post<Id & { Body: { dag: string } }>(`${P}/posten/:id/storno`, { schema: { params: id, body: object({ dag }, ["dag"]) } }, async (req) => { const { ik, er, x } = eenPost(req, "geld"); storno(ik, x, req.body.dag); return heel(ik, er, post(x.id)!); });
  app.delete<Id>(`${P}/betalingen/:id`, { schema: { params: id } }, async (req) => { const b = db.prepare("SELECT groep_id FROM vereniging_betalingen WHERE id = ?").get(req.params.id) as { groep_id: number } | undefined, { ik } = van(req, b, "Deze betaling is er niet meer", "geld"); betalingWeg(ik, req.params.id); return { ok: true }; });
  app.post<{ Body: { v: number; posten: number[] } }>(`${P}/herinnerd`, { schema: { body: object({ v, posten: list(integer(1), 5000) }, ["v", "posten"]) } }, async (req) => { const { er } = mag(req, req.body.v, "geld"), l = req.body.posten.filter((x) => post(x)?.groep_id === er.id); herinnerd(l); return { aantal: l.length }; });

  // ───────── Afschrift ─────────
  const rijen = (er: Vereniging) => { const n = namen(er), z = zoeker(er); return { items: openRijen(er.id).slice(0, 200).map((r) => { const w = z.voor(r); return { id: r.id, dag: r.dag, bedrag: r.bedrag, naam: r.naam, tekst: r.tekst, voorstel: w ? { posten: w.posten.map((p) => kort(p, n)), waarom: w.waarom } : null }; }) }; };
  app.get<{ Querystring: { v: number } }>(`${P}/bank`, { schema: { querystring: metV } }, async (req) => rijen(mag(req, req.query.v, "geld").er));
  app.post<{ Querystring: { v: number }; Body: Buffer }>(`${P}/bank`, { bodyLimit: 20 * 1024 ** 2, schema: { querystring: metV } }, async (req) => {
    const { ik, er } = mag(req, req.query.v, "geld"); if (!Buffer.isBuffer(req.body) || !req.body.length) throw fout(400, "Kies een bestand"); const s = req.body.toString("utf8"), uit = leesBank(ik, er, s.includes("\ufffd") ? req.body.toString("latin1") : s); return { ...uit, ...rijen(vereniging(er.id)!) };
  });
  const eenRij = (req: FastifyRequest, vv: number, rij: string): { ik: number; er: Vereniging; r: BankRij } => { const m = mag(req, vv, "geld"), r = bankRij(vv, rij); if (!r) throw weg("Deze regel is er niet meer"); if (r.stand !== "open") throw fout(409, "Deze betaling is al verwerkt"); return { ...m, r }; };
  /** `posten`: hier hoort hij bij. Leeg: hij hoort niet bij de contributie. */
  app.post<{ Body: { v: number; regel: string; posten: number[] } }>(`${P}/bank/bij`, { schema: { body: object({ v, regel: string(64), posten: list(integer(1), 50) }, ["v", "regel", "posten"]) } }, async (req) => {
    const b = req.body, { ik, er, r } = eenRij(req, b.v, b.regel), l = [...new Set(b.posten)].map((x) => post(x)).filter((p): p is Post => p?.groep_id === er.id && openVan(p) > 0); if (b.posten.length && !l.length) throw fout(409, "Dit is al betaald"); if (l.some((p) => p.incasso_id)) throw fout(409, "Dit staat in een incasso die klaarstaat. Haal die eerst weg.");
    db.transaction(() => { if (l.length) verdeel(ik, r, l); else nietVanOns(r); })(); return rijen(er);
  });

  // ───────── Incasso ─────────
  const kortIncasso = (i: Incasso) => ({ id: i.id, kenmerk: i.kenmerk, dag: i.dag, aantal: i.aantal, bedrag: i.bedrag, gedaan: i.gedaan });
  app.get<{ Querystring: { v: number; dag: string } }>(`${P}/incasso`, { schema: { querystring: object({ v, dag }, ["v", "dag"]) } }, async (req) => { const { er } = mag(req, req.query.v), d = werkdag(req.query.dag), k = kandidaten(er, d), n = namen(er); return { dag: d, mist: mistVoorIncasso(er), aantal: k.mee.length, bedrag: k.bedrag, niet: k.niet.map((x) => ({ ...kort(x.post, n), waarom: x.waarom })), lijst: incassos(er.id).map(kortIncasso) }; });
  app.post<{ Body: { v: number; dag: string } }>(`${P}/incasso`, { schema: { body: object({ v, dag }, ["v", "dag"]) } }, async (req) => { const { ik, er } = mag(req, req.body.v, "geld"), n = namen(er); return { id: maakIncasso(ik, er, req.body.dag, (p) => `${er.naam} ${n.get(p.ronde_id) ?? ""}`.trim()) }; });
  app.get<Id>(`${P}/incasso/:id.xml`, { schema: { params: id } }, async (req, reply) => { const { ik, er, x } = eenIncasso(req, "geld"); noteer(er.id, ik, "incasso-opgehaald", { dag: x.dag }); return reply.type("application/xml; charset=utf-8").header("Content-Disposition", `attachment; filename="incasso-${x.dag}.xml"`).header("Cache-Control", "no-store").send(pain008(er, x)); });
  app.post<Id>(`${P}/incasso/:id/gedaan`, { schema: { params: id } }, async (req) => { const { ik, x } = eenIncasso(req, "geld"); incassoGedaan(ik, x); return { ok: true }; });
  app.delete<Id>(`${P}/incasso/:id`, { schema: { params: id } }, async (req) => { const { ik, x } = eenIncasso(req, "geld"); gooiIncassoWeg(ik, x); return { ok: true }; });

  // ───────── Op papier en als bestand ─────────
  /** Per lid één blad met alles wat het nog moet betalen. `merk`: zet erbij dat iedereen een herinnering kreeg. */
  app.get<{ Querystring: Vraag & { merk?: "1" } }>(`${P}/brieven.pdf`, { schema: { querystring: object({ ...VRAAG, merk: { enum: ["1"] } }, ["v"]) } }, async (req, reply) => {
    const { ik, er } = mag(req, req.query.v, "geld"), n = namen(er), { items } = await zoekPosten(er, { ...req.query, toon: req.query.toon === "laat" ? "laat" : "open", aantal: 3000, vanaf: 0 }), zelf = items.filter((p) => !p.incasso_id), per = new Map<number, Post[]>(); for (const p of zelf) per.set(p.lid_id, [...(per.get(p.lid_id) ?? []), p]);
    if (!per.size) throw fout(409, "Er staat niets open"); if (req.query.merk) herinnerd(zelf.map((p) => p.id));
    return reply.type("application/pdf").header("Content-Disposition", `attachment; filename="betaalverzoeken-${dagHier()}.pdf"`).header("Cache-Control", "no-store").send(brieven(er, [...per.values()].slice(0, 1000).map((l) => verzoekVan(l, n)), { taal: taalVoor(ik), nu: dagHier() }));
  });
  /** Voor de kascommissie of de boekhouder: elke post met wat erop betaald is. */
  app.get<{ Querystring: { v: number; ronde?: number } }>(`${P}/contributie.csv`, { schema: { querystring: object({ v, ronde: integer(1) }, ["v"]) } }, async (req, reply) => {
    const { ik, er } = mag(req, req.query.v), z = vertaler(taalVoor(ik)), n = namen(er), { items } = await zoekPosten(er, { ronde: req.query.ronde, toon: "alle", aantal: 50_000, vanaf: 0 }), g = (c: number) => (c / 100).toFixed(2).replace(".", ","), HOE_: Record<Hoe, string> = { bank: z("Bank"), contant: z("Contant"), incasso: z("Incasso"), storno: z("Teruggeboekt"), anders: z("Anders") };
    const per = new Map<number, string[]>(); for (const b of db.prepare("SELECT post_id, dag, bedrag, hoe FROM vereniging_betalingen WHERE groep_id = ? ORDER BY dag, id").all(er.id) as { post_id: number; dag: string; bedrag: number; hoe: Hoe }[]) per.set(b.post_id, [...(per.get(b.post_id) ?? []), `${b.dag} ${g(b.bedrag)} ${HOE_[b.hoe]}`]);
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="contributie-${dagHier()}.csv"`).header("Cache-Control", "no-store").send(csv([[z("Waarvoor"), z("Naam"), z("Soort lid"), z("Kenmerk"), z("Betalen voor"), z("Bedrag"), z("Kwijtgescholden"), z("Betaald"), z("Open"), z("Betalingen")], ...items.map((p) => [n.get(p.ronde_id) ?? "", p.naam, p.soort, p.kenmerk, p.verval, g(p.bedrag), g(p.kwijt), g(p.betaald), g(openVan(p)), (per.get(p.id) ?? []).join(" | ")])]));
  });
}
export type { Ronde };
