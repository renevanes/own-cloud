/**
 * Onkosten: wat een medewerker voor de zaak betaalde. Een foto van het bonnetje of een rit indienen, laten goedkeuren door dezelfde persoon
 * die over verlof beslist (src/team/mensen.ts), en bijhouden wat er nog terug moet. Het scherm is web/uitbreidingen/onkosten.js.
 *
 * - Het bonnetje blijft in de bestanden van de medewerker. Wie beslist ziet alleen dit ene bestand, en pas na het indienen.
 * - Goedgekeurd komt er een kopie in de administratie van de eigenaar (administratie.ts).
 * - Er wordt nooit iets betaald: wie uitbetaalt, doet dat zelf bij de bank en zet het hier op betaald. Geen salarisadministratie.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import qrcode from "qrcode";
import { integer, list, object, string } from "../apiContract.js";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { blocked as bestandenDicht, getFile, type FileRow } from "../bestanden/basis.js";
import { bewaar, bewaarTot, laatVrij } from "../bestanden/bewaard.js";
import { viewType } from "../bestanden/store.js";
import { sendContent } from "../bestanden/stuur.js";
import { FEATURES } from "../cluster/updates.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { ibanGoed, ibanSchoon } from "../facturen/rekenen.js";
import { registreerOnderdeel, requireOnderdeel, onderdeelAan } from "../gebruik/index.js";
import { mapVoor } from "../inkoop/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { zaken } from "../omgevingen/zaken.js";
import { plat } from "../plat.js";
import { heeftRecht, metRecht } from "../rollen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { parseDay } from "../taken/store.js";
import { beslissers, fout, magBeslissen, mensen, naam } from "../team/mensen.js";
import { OWNER_ID } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { csv } from "../werk/basis.js";
import { zoekbron } from "../zoeken.js";
import { haalUit, keurGoed } from "./administratie.js";
import { leesBon, vulAan } from "./lezen.js";
import { besloten, bonVan, compleet, dubbel, eerdereRitten, eigen, maak, metInvoer, opslaan, rekeningVan, rij, SOORTEN, TERUG, teBeslissen, uitTeBetalen, vanMij, zie, type Invoer, type Rij } from "./opslag.js";
import { DEEL, ONKOSTEN_FEATURE, onkostenDicht, regels, zetRegels, type Regels } from "./regels.js";

FEATURES.push(ONKOSTEN_FEATURE);
registreerOnderdeel({ id: DEEL, naam: "Onkosten", uitleg: "Bonnetjes en kilometers indienen, laten goedkeuren en bijhouden wat iemand nog terugkrijgt.", voor: ["bedrijf"], icoon: "bon", scherm: true,
  kan: ["Een foto van een bon indienen", "Goedkeuren of uitleggen waarom niet", "Zien wat iedereen nog terugkrijgt"],
  gegevens: "Alles blijft in je eigen cloud.",
});
registreerSoort({ id: "team.onkostenvraag", onderdeel: "team", deel: DEEL, naam: "Iemand dient onkosten in", uitleg: "Als jij daarover beslist.", direct: true });
registreerSoort({ id: "team.onkosten", onderdeel: "team", deel: DEEL, naam: "Antwoord op je onkosten", uitleg: "Goedgekeurd, afgewezen of uitbetaald.", direct: true });
registreerSoort({ id: "team.uitbetalen", onderdeel: "team", deel: DEEL, naam: "Er zijn onkosten om uit te betalen", uitleg: "Hooguit één keer per dag, als jij de onkosten overmaakt.", standaard: { belang: "stil" }, direct: true });
registreerVertrek({ id: DEEL, naam: "Onkosten", eigen: true, tabellen: ["onkosten", "onkosten_rekening"], wissen: (wie) => {
  const open = onderdeelAan(DEEL) ? db.prepare(`SELECT COALESCE(SUM(bedrag),0) FROM onkosten WHERE user_id = ? AND ${TERUG}`).pluck().get(wie) as number : 0;
  if (open) throw fout(409, `${naam(wie)} krijgt nog ${geld(open)} aan onkosten terug. Zet dat eerst op betaald bij Onkosten.`);
} });
zoekbron({ soort: DEEL, zakelijk: true, titel: "Onkosten", icoon: "bon", zoek(me, woorden, aantal, vanaf) {
  if (!onderdeelAan(DEEL, me) || onkostenDicht()) return { totaal: 0, items: [] };
  const raak = vanMij(me).filter((r) => { const t = plat(`${r.winkel} ${r.omschrijving} ${r.project} ${r.van} ${r.naar} ${r.bedrag === null ? "" : (r.bedrag / 100).toFixed(2).replace(".", ",")}`); return woorden.every((w) => t.includes(w)); });
  return { totaal: raak.length, items: raak.slice(vanaf, vanaf + aantal).map((r) => ({ id: r.id, titel: r.winkel || r.omschrijving || r.naar || r.naam, sub: r.bedrag === null ? "" : geld(r.bedrag), datum: r.datum ? Date.parse(`${r.datum}T12:00:00Z`) : undefined, naar: `#deel/${DEEL}/${r.id}` })) };
} });

const geld = (c: number, taal = "nl") => (c / 100).toLocaleString(taal === "en" ? "en-GB" : "nl-NL", { style: "currency", currency: "EUR" });
const MAX_BON = 25 * 1024 ** 2, BON = /\.(pdf|jpe?g|png|webp|heic|heif|docx|odt|txt)$/i;
const wat = (r: Rij) => r.winkel || r.omschrijving || r.naar || r.naam;
const bericht = (wie: number, soort: string, titel: string, r: Rij, link: string, sleutel: string) => { const taal = taalVoor(wie); meld(wie, soort, { titel: vertaalBericht(taal, titel, { los: true }), tekst: [wat(r), r.bedrag === null ? "" : geld(r.bedrag, taal)].filter(Boolean).join(", "), vertaald: true, link, sleutel }); };
/** Wie uitbetaalt, hoort het één keer per dag, ook als er tien bonnen tegelijk worden goedgekeurd. */
function meldUitbetalen(r: Rij, door: number) { if (r.met === "eigen") for (const wie of metRecht("onkosten")) if (wie !== r.user_id && wie !== door) bericht(wie, "team.uitbetalen", `${naam(r.user_id)} krijgt onkosten terug`, r, `deel/${DEEL}/uitbetalen`, `onkosten:uit:${dagHier()}:${r.user_id}`); }

function toon(ik: number, r: Rij) {
  const bon = bonVan(r), ookAnderen = r.user_id !== ik, beslist = ookAnderen && magBeslissen(ik, r.user_id), betaalt = heeftRecht(ik, "onkosten"), d = r.stand === "goed" || r.stand === "betaald" ? undefined : dubbel(r, beslist);
  return { ...kort(r), btw: r.btw, van: r.van, naar: r.naar, retour: !!r.retour, tarief: r.soort === "km" ? r.tarief ?? regels().km : null, omschrijving: r.omschrijving, project: r.project, reden: r.reden, wie: { id: r.user_id, naam: naam(r.user_id) }, vanMij: !ookAnderen, gevraagd: r.gevraagd, besluit: r.besluit, door: r.door ? naam(r.door) : null, betaaldDoor: r.betaald_door ? naam(r.betaald_door) : null,
    bon: bon ? { naam: r.naam || bon.name, soort: viewType(bon.name), grootte: bon.size, adres: `/api/onkosten/${r.id}/bon/${encodeURIComponent(r.naam || bon.name)}` } : null, bestand: !ookAnderen && r.file_id && getFile(r.file_id)?.deleted_at === null ? r.file_id : null,
    dubbel: d ? { id: d.id, wie: naam(d.user_id), datum: d.datum, vanMij: d.user_id === ik } : null, beslissers: ookAnderen ? [] : beslissers(ik).map(naam),
    mag: { wijzigen: !ookAnderen && (r.stand === "concept" || r.stand === "nee"), beslissen: r.stand === "gevraagd" && beslist, terug: r.stand === "betaald" ? betaalt : (r.stand === "goed" || (r.stand === "nee" && ookAnderen)) && (beslist || (ik === OWNER_ID && !ookAnderen)) } };
}
const kort = (r: Rij) => ({ id: r.id, soort: r.soort, stand: r.stand, titel: wat(r), winkel: r.winkel, datum: r.datum, bedrag: r.bedrag, meters: r.meters, categorie: r.categorie, met: r.met, betaald: r.betaald, gemaakt: r.gemaakt });
const metWie = (r: Rij) => ({ ...kort(r), wie: { id: r.user_id, naam: naam(r.user_id) } });

const dag = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, bedrag = { ...integer(0, 1e9), type: ["integer", "null"] };
const INVOER = { winkel: string(100), datum: { ...dag, type: ["string", "null"] }, bedrag, btw: bedrag, meters: { ...integer(0, 5_000_000), type: ["integer", "null"] }, van: string(200), naar: string(200), retour: { type: "boolean" }, categorie: { enum: ["", ...SOORTEN] }, omschrijving: string(500), project: string(100), met: { enum: ["eigen", "zaak"] } };
type Id = { Params: { id: string } };

export async function onkostenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", requireOnderdeel(DEEL));
  app.addHook("preHandler", async (req, reply) => { const why = onkostenDicht() ?? (req.method === "GET" ? null : bestandenDicht()); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });
  const moetBetalen = (req: FastifyRequest) => { const ik = uid(req); if (!heeftRecht(ik, "onkosten")) throw fout(403, "Alleen de eigenaar en wie de rol Administratie heeft, houdt bij wat er is uitbetaald."); return ik; };

  /** Mijn onkosten, en hoeveel er op mij wacht. */
  app.get("/api/onkosten", async (req) => {
    const ik = uid(req), rijen = vanMij(ik), anderen = mensen().filter((m) => m.id !== ik), betaalt = heeftRecht(ik, "onkosten"), l = zaken(OWNER_ID), z = ik === OWNER_ID && l.length > 1;
    return { items: rijen.map(kort), krijgt: uitTeBetalen(ik).reduce((n, r) => n + r.bedrag!, 0), jaren: db.prepare("SELECT DISTINCT substr(COALESCE(datum, date(gemaakt / 1000, 'unixepoch')), 1, 4) FROM onkosten WHERE user_id = ? ORDER BY 1 DESC").pluck().all(ik),
      beslist: anderen.some((m) => magBeslissen(ik, m.id)), betaalt, eigenaar: ik === OWNER_ID, open: { beslissen: teBeslissen(ik).length, uitbetalen: betaalt ? new Set(uitTeBetalen().map((r) => r.user_id)).size : 0 },
      beslissers: beslissers(ik).map(naam), regels: regels(), rekening: rekeningVan(ik) ?? null, soorten: SOORTEN, zaken: z ? l.map((x) => ({ id: x.id, naam: x.naam })) : [] };
  });
  app.put<{ Body: Partial<Regels> }>("/api/onkosten/regels", { preHandler: requireOwner, schema: { body: object({ km: integer(0, 500), bonVanaf: { ...integer(0, 1e7), type: ["integer", "null"] }, vanzelf: integer(0, 1e7), zaak: { ...integer(1), type: ["integer", "null"] } }) } }, async (req) => {
    const z = req.body.zaak; if (z && !zaken(OWNER_ID).some((x) => x.id === z)) throw fout(404, "Dit bedrijf is er niet meer"); return zetRegels(req.body);
  });
  app.put<{ Body: { iban: string; naam: string } }>("/api/onkosten/rekening", { schema: { body: object({ iban: string(50), naam: string(70) }, ["iban", "naam"]) } }, async (req) => {
    const ik = uid(req), iban = ibanSchoon(req.body.iban); if (!iban) { db.prepare("DELETE FROM onkosten_rekening WHERE user_id = ?").run(ik); return { rekening: null }; }
    if (!ibanGoed(iban)) throw fout(400, "Dit IBAN klopt niet. Kijk het nog eens na.");
    db.prepare("INSERT INTO onkosten_rekening (user_id, iban, naam, gewijzigd) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET iban = excluded.iban, naam = excluded.naam, gewijzigd = excluded.gewijzigd").run(ik, iban, req.body.naam.trim(), Date.now()); return { rekening: rekeningVan(ik) };
  });
  /** De map waar foto's en bestanden van bonnetjes in komen. */
  app.post("/api/onkosten/map", async (req) => { const ik = uid(req); return { map: mapVoor(ik, ["Onkosten", dagHier().slice(0, 4)]) }; });

  /** Iets nieuws: een bonnetje uit je bestanden, een rit, of iets zonder bon. */
  app.post<{ Body: { bestand?: number; soort?: "km" | "zonder" } }>("/api/onkosten", { schema: { body: object({ bestand: integer(1), soort: { enum: ["km", "zonder"] } }) } }, async (req) => {
    const ik = uid(req), { bestand, soort } = req.body, nu = Date.now(); if (!bestand === !soort) throw fout(400, "Kies een bonnetje, een rit of geen bon");
    let f: FileRow | undefined;
    if (bestand) {
      f = getFile(bestand); if (!f || f.is_folder || f.deleted_at) throw fout(404, "Dit bestand bestaat niet meer"); if (f.user_id !== ik) throw fout(403, "Dit bestand is van iemand anders. Zet eerst een kopie bij je eigen bestanden.");
      if (!BON.test(f.name)) throw fout(400, "Kies een foto of een pdf van het bonnetje"); if (f.size > MAX_BON) throw fout(400, "Dit bestand is te groot voor een bonnetje. Het mag 25 MB zijn.");
      const er = db.prepare("SELECT id FROM onkosten WHERE user_id = ? AND file_id = ?").pluck().get(ik, f.id) as string | undefined; if (er) return { id: er };
    }
    const id = crypto.randomUUID(); maak({ id, user_id: ik, soort: f ? "bon" : soort!, stand: "concept", file_id: f?.id ?? null, naam: f?.name ?? "", winkel: "", datum: f ? null : dagHier(), bedrag: null, btw: null, meters: null, tarief: null, van: "", naar: "", retour: 0, categorie: soort === "km" ? "vervoer" : "", omschrijving: "", project: "", met: "eigen",
      gevraagd: null, door: null, besluit: null, reden: "", bon_id: null, inkoop_id: null, betaald: null, betaald_door: null, gemaakt: nu, gewijzigd: nu });
    return { id };
  });

  // ───────── Goedkeuren ─────────
  app.get("/api/onkosten/beslissen", async (req) => { const ik = uid(req); return { items: teBeslissen(ik).map(metWie), eerder: besloten(ik, 20).map(metWie) }; });

  // ───────── Uitbetalen ─────────
  app.get("/api/onkosten/uitbetalen", async (req) => {
    const ik = moetBetalen(req), per = new Map<number, Rij[]>(); for (const r of uitTeBetalen()) per.set(r.user_id, [...(per.get(r.user_id) ?? []), r]);
    const eerder = db.prepare("SELECT user_id, betaald, SUM(bedrag) AS bedrag, COUNT(*) AS aantal FROM onkosten WHERE stand = 'betaald' GROUP BY user_id, betaald ORDER BY betaald DESC, user_id LIMIT 24").all() as { user_id: number; betaald: string; bedrag: number; aantal: number }[];
    return { items: [...per].map(([wie, l]) => ({ wie: { id: wie, naam: naam(wie), ik: wie === ik }, bedrag: l.reduce((n, r) => n + r.bedrag!, 0), aantal: l.length, oudste: l[0].datum, rekening: !!rekeningVan(wie) })).sort((a, b) => a.wie.naam.localeCompare(b.wie.naam, "nl")), eerder: eerder.map(({ user_id, ...r }) => ({ ...r, wie: { id: user_id, naam: naam(user_id) } })) };
  });
  const wie = { type: "object", properties: { wie: integer(1) }, required: ["wie"] };
  app.get<{ Params: { wie: number } }>("/api/onkosten/uitbetalen/:wie", { schema: { params: wie } }, async (req) => {
    moetBetalen(req); const l = uitTeBetalen(req.params.wie), rek = rekeningVan(req.params.wie), som = l.reduce((n, r) => n + r.bedrag!, 0);
    return { wie: { id: req.params.wie, naam: naam(req.params.wie) }, items: l.map(kort), bedrag: som, rekening: rek ?? null, kenmerk: kenmerk(req.params.wie), qr: !!rek && som < 1e11, vandaag: dagHier() };
  });
  const kenmerk = (id: number) => vertaalBericht(taalVoor(id), `Onkosten ${dagHier()}`, { los: true });
  /** Een QR-code die elke Nederlandse bankapp leest (EPC). Hij vult de overboeking in; betalen doe je zelf. */
  app.get<{ Params: { wie: number } }>("/api/onkosten/uitbetalen/:wie/qr.svg", { schema: { params: wie } }, async (req, reply) => {
    moetBetalen(req); const id = req.params.wie, rek = rekeningVan(id), som = uitTeBetalen(id).reduce((n, r) => n + r.bedrag!, 0); if (!rek || !som) throw fout(404, "Hier is geen QR-code voor");
    const code = ["BCD", "002", "1", "SCT", "", (rek.naam || naam(id)).slice(0, 70), rek.iban, `EUR${(som / 100).toFixed(2)}`, "", "", kenmerk(id).slice(0, 140)].join("\n");
    return reply.type("image/svg+xml").header("Cache-Control", "private, no-store").send(await qrcode.toString(code, { type: "svg", errorCorrectionLevel: "M", margin: 2 }));
  });
  /** Overgemaakt. `ids` is precies wat er op het scherm stond: komt er intussen iets bij, dan blijft dat open staan. */
  app.post<{ Body: { wie: number; ids: string[]; dag: string } }>("/api/onkosten/uitbetaald", { schema: { body: object({ wie: integer(1), ids: list(string(40), 1000), dag }, ["wie", "ids", "dag"]) } }, async (req) => {
    const ik = moetBetalen(req), b = req.body, l = uitTeBetalen(b.wie).filter((r) => b.ids.includes(r.id)); parseDay(b.dag); if (b.dag > dagHier()) throw fout(400, "Deze dag moet nog komen");
    if (!l.length) throw fout(409, "Dit is al op betaald gezet"); db.transaction(() => { for (const r of l) opslaan({ ...r, stand: "betaald", betaald: b.dag, betaald_door: ik }); })();
    const som = l.reduce((n, r) => n + r.bedrag!, 0), taal = taalVoor(b.wie); if (b.wie !== ik) meld(b.wie, "team.onkosten", { titel: vertaalBericht(taal, "Je onkosten zijn overgemaakt", { los: true }), tekst: geld(som, taal), vertaald: true, link: `deel/${DEEL}`, sleutel: `onkosten:betaald:${l[0].id}` });
    return { bedrag: som, aantal: l.length };
  });
  app.post<{ Body: { wie: number; dag: string } }>("/api/onkosten/uitbetaald/terug", { schema: { body: object({ wie: integer(1), dag }, ["wie", "dag"]) } }, async (req) => {
    moetBetalen(req); const { changes } = db.prepare("UPDATE onkosten SET stand = 'goed', betaald = NULL, betaald_door = NULL, gewijzigd = ? WHERE user_id = ? AND stand = 'betaald' AND betaald = ?").run(Date.now(), req.body.wie, req.body.dag); return { aantal: changes };
  });
  /** Voor de boekhouding of het salariskantoor: alles van een jaar, of alleen dat van jezelf. */
  app.get<{ Querystring: { jaar: string; van?: "mij" | "alle" } }>("/api/onkosten/export.csv", { schema: { querystring: object({ jaar: { type: "string", pattern: "^\\d{4}$" }, van: { enum: ["mij", "alle"] } }, ["jaar"]) } }, async (req, reply) => {
    const { jaar, van = "mij" } = req.query, ik = van === "alle" ? moetBetalen(req) : uid(req), taal = taalVoor(uid(req)), z = (s: string) => vertaalBericht(taal, s, { los: true }), g = (n: number | null) => (n === null ? "" : n / 100);
    const l = db.prepare(`SELECT * FROM onkosten WHERE substr(datum, 1, 4) = ? AND stand ${van === "alle" ? "IN ('goed','betaald')" : "<> 'concept' AND user_id = ?"} ORDER BY datum, gemaakt`).all(jaar, ...(van === "alle" ? [] : [ik])) as Rij[], STAND = { concept: "", gevraagd: z("Ingediend"), goed: z("Goedgekeurd"), nee: z("Afgewezen"), betaald: z("Uitbetaald") };
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="onkosten-${jaar}.csv"`).header("Cache-Control", "no-store").send(csv([[z("Datum"), z("Wie"), z("Gekocht bij"), z("Waarvoor"), z("Klant of project"), z("Soort"), z("Kilometers"), z("Bedrag"), z("Btw"), z("Betaald met"), z("Stand"), z("Overgemaakt op")],
      ...l.map((r) => [r.datum!, naam(r.user_id), r.soort === "km" ? [r.van, r.naar].filter(Boolean).join(" - ") : r.winkel, r.omschrijving, r.project, r.categorie, r.meters === null ? "" : r.meters / 1000, g(r.bedrag), g(r.btw), r.met === "zaak" ? z("Pas van de zaak") : z("Eigen geld"), STAND[r.stand], r.betaald ?? ""])]));
  });

  // ───────── Eén onkost ─────────
  app.get<Id>("/api/onkosten/:id", async (req) => {
    const ik = uid(req); let r = zie(ik, req.params.id), leest = false, munt: string | null = null;
    // Lezen we de bon nog, dan zeggen we dat. Is hij gelezen, dan staat het er alvast; bewaren doe jij.
    if (r.user_id === ik && r.soort === "bon" && r.stand === "concept" && (r.bedrag === null || !r.datum || !r.winkel)) { const f = bonVan(r), g = f ? await leesBon(ik, f) : undefined; if (g === null) leest = true; else if (g) { r = vulAan(r, g); munt = g.munt; } }
    const volgende = r.stand === "gevraagd" && r.user_id !== ik ? teBeslissen(ik).find((x) => x.id !== r.id)?.id ?? null : null; return { ...toon(ik, r), leest, munt, volgende, ritten: r.soort === "km" && r.stand === "concept" && r.user_id === ik ? eerdereRitten(ik) : [] };
  });
  app.get<Id & { Querystring: { download?: string } }>("/api/onkosten/:id/bon/*", async (req, reply) => {
    const r = zie(uid(req), req.params.id), f = bonVan(r); if (!f) throw fout(404, "Het bonnetje is er niet meer"); return sendContent(req, reply, { ...f, name: r.naam || f.name }, !!req.query.download);
  });
  const open = (ik: number, id: string) => { const r = eigen(ik, id); if (r.stand !== "concept" && r.stand !== "nee") throw fout(409, "Dit is al ingediend. Trek het eerst terug als je iets wilt veranderen."); return r; };
  app.patch<Id & { Body: Invoer }>("/api/onkosten/:id", { schema: { body: object(INVOER) } }, async (req) => { const ik = uid(req), r = metInvoer(open(ik, req.params.id), req.body); opslaan(r); return toon(ik, r); });
  /** Bij iets zonder bon alsnog een bon, of een andere foto. */
  app.put<Id & { Body: { bestand: number } }>("/api/onkosten/:id/bon", { schema: { body: object({ bestand: integer(1) }, ["bestand"]) } }, async (req) => {
    const ik = uid(req), r = open(ik, req.params.id), f = getFile(req.body.bestand); if (r.soort === "km") throw fout(400, "Bij een rit hoort geen bon");
    if (!f || f.user_id !== ik || f.is_folder || f.deleted_at) throw fout(404, "Dit bestand bestaat niet meer"); if (!BON.test(f.name) || f.size > MAX_BON) throw fout(400, "Kies een foto of een pdf van het bonnetje");
    opslaan({ ...r, soort: "bon", file_id: f.id, naam: f.name }); return toon(ik, rij(r.id)!);
  });
  app.post<Id & { Body: Invoer }>("/api/onkosten/:id/indienen", { schema: { body: object(INVOER) } }, async (req) => {
    const ik = uid(req), r = metInvoer(open(ik, req.params.id), req.body); compleet(r); if (!r.categorie) r.categorie = "anders";
    Object.assign(r, { stand: "gevraagd", gevraagd: Date.now(), door: null, besluit: null, reden: "" });
    db.transaction(() => { opslaan(r); if (r.file_id && r.soort === "bon") bewaar(r.file_id, ik, `onkosten:${r.id}`, bewaarTot(r.datum!)); })();
    const k = regels(), vanzelf = r.soort !== "zonder" && r.bedrag! <= k.vanzelf && !dubbel(r, true);
    if (ik === OWNER_ID || vanzelf) { try { await keurGoed(r, ik === OWNER_ID ? ik : null); meldUitbetalen(r, ik); } catch (e) { if (ik === OWNER_ID) { db.transaction(() => { laatVrij(`onkosten:${r.id}`); opslaan({ ...r, stand: "concept" }); })(); throw e; } } } // lukt het vanzelf niet, dan kijkt er gewoon iemand naar
    const nu = rij(r.id)!; if (nu.stand === "gevraagd") for (const wie of beslissers(ik)) bericht(wie, "team.onkostenvraag", `${naam(ik)} dient onkosten in`, nu, `deel/${DEEL}/${nu.id}`, `onkosten:${nu.id}:${nu.gevraagd}`);
    return toon(ik, nu);
  });
  /** Zolang er nog niet over beslist is. */
  app.post<Id>("/api/onkosten/:id/intrekken", async (req) => {
    const ik = uid(req), r = eigen(ik, req.params.id); if (r.stand !== "gevraagd") throw fout(409, "Hier is al over beslist"); db.transaction(() => { laatVrij(`onkosten:${r.id}`); opslaan({ ...r, stand: "concept", gevraagd: null }); })(); return toon(ik, rij(r.id)!);
  });
  /** Het bonnetje zelf blijft in Bestanden. */
  app.delete<Id>("/api/onkosten/:id", async (req) => { const r = open(uid(req), req.params.id); db.prepare("DELETE FROM onkosten WHERE id = ?").run(r.id); return { ok: true, bestand: r.file_id }; });

  app.post<Id & { Body: { goed: boolean; reden?: string; categorie?: string } }>("/api/onkosten/:id/besluit", { schema: { body: object({ goed: { type: "boolean" }, reden: string(500), categorie: { enum: [...SOORTEN] } }, ["goed"]) } }, async (req) => {
    const ik = uid(req), r = zie(ik, req.params.id), b = req.body, reden = (b.reden ?? "").trim(); if (r.user_id === ik || !magBeslissen(ik, r.user_id)) throw fout(403, "Over deze onkosten beslist iemand anders"); if (r.stand !== "gevraagd") throw fout(409, "Hier is al over beslist");
    if (b.goed) { await keurGoed({ ...r, categorie: b.categorie ?? r.categorie }, ik); meldUitbetalen(r, ik); }
    else { if (!reden) throw fout(400, "Schrijf erbij waarom niet. Dan weet de ander wat er anders moet."); db.transaction(() => { laatVrij(`onkosten:${r.id}`); opslaan({ ...r, stand: "nee", door: ik, besluit: Date.now(), reden }); })(); }
    bericht(r.user_id, "team.onkosten", b.goed ? "Je onkosten zijn goedgekeurd" : "Je onkosten zijn niet goedgekeurd", r, `deel/${DEEL}/${r.id}`, `onkosten:${r.id}:${r.gevraagd}:besluit`);
    return { ...toon(ik, rij(r.id)!), volgende: teBeslissen(ik)[0]?.id ?? null };
  });
  /** Een besluit terugnemen zolang er niet is uitbetaald. Heeft de medewerker het al veranderd, dan niet meer. */
  app.post<Id>("/api/onkosten/:id/terug", async (req) => {
    const ik = uid(req), r = zie(ik, req.params.id), t = toon(ik, r); if (!t.mag.terug || r.stand === "betaald") throw fout(409, r.stand === "betaald" ? "Dit is al uitbetaald" : "Dit kun je niet terugnemen");
    db.transaction(() => { if (r.stand === "goed") haalUit(r); opslaan({ ...r, stand: r.user_id === ik ? "concept" : "gevraagd", door: null, besluit: null, reden: "", bon_id: null, inkoop_id: null }); if (r.file_id && r.user_id !== ik && r.soort === "bon") bewaar(r.file_id, r.user_id, `onkosten:${r.id}`, bewaarTot(r.datum!)); })();
    return toon(ik, rij(r.id)!);
  });
}
