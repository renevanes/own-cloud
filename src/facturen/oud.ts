/**
 * Facturen die je in een ander programma maakte: uit een lijst (csv), uit de pdf's zelf, of allebei. Zo klopt je jaar, weet je wie er nog
 * moet betalen en tellen de nummers gewoon door. Wat je hier inleest, gaat nooit naar je boekhouding (daar staat het al), en we maken er
 * geen eigen pdf van: alleen het stuk dat je toen verstuurde is de echte factuur.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { dagHier } from "../dag.js";
import { uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { bewaar, bewaarTot, INKOOP_FEATURE, laatVrij } from "../bestanden/bewaard.js";
import { uploadDir } from "../bestanden/store.js";
import { splits } from "../boekhouden/index.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { documentTekst } from "../documenttekst.js";
import { EU } from "../geld/btw.js";
import { herken, leesBedrag, leesDatum } from "../inkoop/herkennen.js";
import { hier, maakt, moetZaak, zaakVanMaker, zetZaak } from "../omgevingen/zaken.js";
import { bestandsnaam, kaal, kwartaalMap, legNeer } from "../inkoop/index.js";
import { leesCsv } from "../inkoop/overzetten.js";
import { registreerVertrek } from "../vertrek/index.js";
import { fail, werkSetup } from "../werk/basis.js";
import { adressenVan, alleKlanten, klantVan, MAX_KLANTEN, type KlantRij } from "../werk/klanten.js";
import { plat } from "../zoeken.js";
import { aanVan, bedrijfVan, klantKeuzes, volgende, zetBedrijf } from "./index.js";
import { WERK } from "./opmaak.js";
import { btwSchoon, dagErbij, HEEL, ibanSchoon, leesNummer, type Btw, type Regel } from "./rekenen.js";

export const OUD_FEATURE = "facturen-oud-v1";
registreerVertrek({ id: "facturen-oud", naam: "Facturen uit een ander programma", tabellen: ["factuur_oud"] });

// ───────── De lijst ─────────

const KOLOMMEN = {
  nummer: /^(?:factuurnummer|factuurnr|factuur|nummer|invoicenumber|invoiceno|invoicenr|invoiceid|invoice|number|reference|referentie)$/, datum: /^(?:factuurdatum|datum|invoicedate|date|issuedate)$/, vervalt: /^(?:vervaldatum|vervalt|uiterstebetaaldatum|duedate)$/,
  klant: /^(?:klant|klantnaam|naam|bedrijfsnaam|bedrijf|relatie|relatienaam|contact|contactnaam|debiteur|debiteurnaam|customer|customername|client|clientname|company|companyname|accountname|name)$/, klantnummer: /^(?:klantnummer|klantnr|relatienummer|relatiecode|debiteurnummer|debiteurennummer|customernumber|customerid)$/,
  excl: /^(?:excl|exclbtw|bedragexcl|bedragexclbtw|bedragexclusiefbtw|bedragzonderbtw|zonderbtw|totaalexcl|totaalexclbtw|totaalexclusiefbtw|totaalprijsexclusiefbtw|totaalprijsexclbtw|subtotaal|netto|nettobedrag|subtotal|net|netamount|totalexcl|totalexcltax|totalpriceexcltax|amountexclvat)$/,
  btw: /^(?:btw|btwbedrag|bedragbtw|totaalbtw|omzetbelasting|vat|vatamount|tax|taxamount|totaltax)$/,
  incl: /^(?:incl|inclbtw|bedrag|bedragincl|bedraginclbtw|bedraginclusiefbtw|metbtw|totaal|totaalbedrag|totaalincl|totaalinclbtw|totaalinclusiefbtw|totaalprijsinclusiefbtw|totaalprijsinclbtw|factuurbedrag|bruto|brutobedrag|total|totalamount|amount|gross|grossamount|totalincl|totalincltax|totalpriceincltax|amountinclvat)$/,
  op: /^(?:betaaldop|betaaldatum|datumbetaald|datumbetaling|betalingsdatum|paidat|paidon|paymentdate|datepaid)$/, open: /^(?:open|openbedrag|openstaand|openstaandbedrag|nogteontvangen|nogtebetalen|saldo|outstanding|outstandingamount|amountdue|balance)$/,
  status: /^(?:status|betaalstatus|betaald|voldaan|state|paid|paymentstatus)$/, tekst: /^(?:omschrijving|beschrijving|onderwerp|kenmerk|description|subject)$/,
};
type Kolom = keyof typeof KOLOMMEN;
export interface Oud { nummer: string; datum: string; vervalt: string | null; klant: string; klantnummer: string; incl: number; btw: number; tekst: string; /** Wat er al betaald is, met de dag; null als de lijst er niets over zegt. */ betaald: { dag: string | null; bedrag: number } | null }
export interface Gelezen { goed: Oud[]; fout: { nummer: string; reden: string }[] }

/** "€ 1.234,56", "1,234.56", "1234.5", "1.234" en "-12" naar centen; anders null. */
export function leesGeld(s: string): number | null {
  let t = s.replace(/€|eur|\s|\u00a0/gi, ""); const min = /^-|-$|^\(.*\)$/.test(t); t = t.replace(/[-()+]/g, ""); if (!/^\d[\d.,]*$/.test(t)) return null;
  const punt = t.lastIndexOf("."), komma = t.lastIndexOf(","), laatste = Math.max(punt, komma), teken = t[laatste];
  // Eén soort teken met precies drie cijfers erachter scheidt duizendtallen; anders is het laatste teken de komma.
  const duizend = laatste >= 0 && (punt < 0 || komma < 0) && (t.split(teken).length > 2 || t.length - laatste === 4), heel = laatste < 0 || duizend ? t.replace(/[.,]/g, "") : t.slice(0, laatste).replace(/[.,]/g, ""), rest = laatste < 0 || duizend ? "" : t.slice(laatste + 1);
  if (!/^\d{1,9}$/.test(heel || "0") || !/^\d{0,6}$/.test(rest)) return null;
  const n = Math.round(Number(`${heel || "0"}.${rest || "0"}`) * 100); return min ? -n : n;
}
const dagUit = (s: string) => leesDatum(s.trim().split(/[T ](?=\d{1,2}:)/)[0]);
const JA = /^(?:ja|yes|true|1|x|betaald|voldaan|paid|closed|afgehandeld|volledig betaald)$/, NEE = /^(?:nee|no|false|0|open|openstaand|onbetaald|niet betaald|unpaid|late|te laat|verlopen|overdue|verzonden|verstuurd|sent|herinnerd|reminded|deels betaald|partially paid)$/, WEG = /^(?:concept|draft|geannuleerd|cancelled|canceled|vervallen|void)$/;

export function leesLijst(tekst: string, kor = false): Gelezen {
  const kopregel = tekst.replace(/^\ufeff/, "").split("\n", 1)[0], tel = (c: string) => kopregel.split(c).length, scheiding = [";", ",", "\t"].sort((a, b) => tel(b) - tel(a))[0];
  const [kop = [], ...rijen] = leesCsv(tekst, scheiding), plek = new Map<Kolom, number>();
  kop.forEach((k, i) => { const n = plat(k).replace(/[^a-z0-9]/g, ""), soort = (Object.keys(KOLOMMEN) as Kolom[]).find((s) => KOLOMMEN[s].test(n)); if (soort && !plek.has(soort)) plek.set(soort, i); });
  if (!plek.has("nummer") || !plek.has("datum") || !plek.has("klant")) throw fail(400, "We zien geen kolommen met het factuurnummer, de datum en de klant. Zet die koppen boven de lijst en bewaar hem als csv.");
  if (Number(plek.has("excl")) + Number(plek.has("btw")) + Number(plek.has("incl")) < (kor ? 1 : 2)) throw fail(400, "We zien niet hoeveel btw er op de facturen staat. Neem een kolom mee met het bedrag zonder btw en een met het bedrag met btw.");
  const uit: Gelezen = { goed: [], fout: [] }, aantal = new Map<string, number>(), lees = (r: string[]) => (k: Kolom, max = 200) => (r[plek.get(k) ?? -1] ?? "").replace(/^'(?=[=+\-@])/, "").replace(/[\0-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
  for (const r of rijen) { const n = lees(r)("nummer", 60); if (n) aantal.set(n, (aantal.get(n) ?? 0) + 1); }
  for (const r of rijen) {
    const v = lees(r), nummer = v("nummer", 60), klant = v("klant"), datum = dagUit(v("datum")), status = plat(v("status", 40)), mis = (reden: string) => { if (!uit.fout.some((f) => f.nummer && f.nummer === nummer)) uit.fout.push({ nummer, reden }); };
    if (!nummer) { if (r.some((x) => x.trim())) mis("Zonder factuurnummer"); continue; }
    if (WEG.test(status)) continue;
    if (aantal.get(nummer)! > 1) { mis("Staat er meer dan één keer in"); continue; }
    if (!datum) { mis("De datum is niet te lezen"); continue; }
    if (!klant) { mis("De klant ontbreekt"); continue; }
    let excl = leesGeld(v("excl")), btw = leesGeld(v("btw")), incl = leesGeld(v("incl")); if (kor && btw === null) btw = 0;
    if (incl === null && excl !== null && btw !== null) incl = excl + btw; if (excl === null && incl !== null && btw !== null) excl = incl - btw; if (btw === null && incl !== null && excl !== null) btw = incl - excl;
    if (incl === null || excl === null || btw === null) { mis("De bedragen zijn niet te lezen"); continue; }
    if (Math.abs(excl + btw - incl) > 1) { mis("De bedragen tellen niet op"); continue; }
    try { splits(Math.abs(incl), Math.abs(btw)); } catch { mis("De btw past niet bij het totaal"); continue; }
    const op = dagUit(v("op")), open = leesGeld(v("open")), vol = Math.abs(incl);
    const betaald = op ? { dag: op, bedrag: vol } : open !== null ? { dag: null, bedrag: Math.max(0, vol - Math.abs(open)) } : JA.test(status) ? { dag: null, bedrag: vol } : NEE.test(status) || plek.has("op") ? { dag: null, bedrag: 0 } : null;
    uit.goed.push({ nummer, datum, vervalt: dagUit(v("vervalt")), klant, klantnummer: v("klantnummer", 60), incl, btw, tekst: v("tekst", 500), betaald });
  }
  return uit;
}

// ───────── Bewaren ─────────

const vandaag = () => dagHier();
const bekend = (me: number, nummer: string) => db.prepare("SELECT f.id, o.factuur_id AS oud, o.file_id FROM facturen f LEFT JOIN factuur_oud o ON o.factuur_id = f.id WHERE f.maker = ? AND f.nummer = ?").get(maakt(me), nummer) as { id: string; oud: string | null; file_id: number | null } | undefined;
/** Een factuur die langer dan dertig dagen over zijn datum is en waar niets over bekend is, telt als betaald. Zo begin je niet met een lijst oude schulden. */
function leg(me: number, k: KlantRij, o: Oud): string {
  const id = crypto.randomUUID(), nu = Date.now(), x = klantKeuzes(k), b = bedrijfVan(me), jaar = o.datum.slice(0, 4), n = leesNummer(o.nummer, jaar), credit = o.incl < 0, incl = Math.abs(o.incl), btw = Math.abs(o.btw), aan = aanVan(k);
  const nul: Btw = x.btwSoort && x.btwSoort !== "hoog" && x.btwSoort !== "laag" ? x.btwSoort : aan.land === "NL" ? "nul" : EU.test(aan.land) ? "eu" : "export", vervalt = o.vervalt && o.vervalt >= o.datum ? o.vervalt : dagErbij(o.datum, x.dagen ?? b.dagen), dagen = Math.min(365, Math.round((Date.parse(vervalt) - Date.parse(o.datum)) / 864e5));
  const regels: Regel[] = splits(incl, btw).map((s) => ({ tekst: o.tekst || WERK.oud[x.taal].replace("#", o.nummer), aantal: HEEL, eenheid: "stuk", prijs: s.excl, btw: s.btw === "hoog" || s.btw === "laag" ? s.btw : nul }));
  db.prepare("INSERT INTO facturen (id,user_id,maker,klant_id,soort,nummer,reeks,volg,datum,dagen,vervalt,tot,taal,regels,kop,excl,btw,incl,verstuurd,definitief,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(id, me, maakt(me), k.id, credit ? "credit" : "factuur", o.nummer, n?.beginReeks ?? null, n?.begin ?? null, o.datum, dagen, vervalt, o.datum, x.taal, JSON.stringify(regels), JSON.stringify({ bedrijf: { ...b, kor: b.kor && !btw }, aan }), incl - btw, btw, incl, Date.parse(`${o.datum}T12:00:00Z`), nu, nu, nu);
  db.prepare("INSERT INTO factuur_oud (factuur_id, user_id, gemaakt) VALUES (?,?,?)").run(id, me, nu);
  const betaald = o.betaald ? o.betaald.bedrag : vervalt < dagErbij(vandaag(), -30) ? incl : 0;
  if (betaald && !credit) db.prepare("INSERT INTO factuur_betalingen (id,user_id,factuur_id,dag,bedrag,gemaakt) VALUES (?,?,?,?,?,?)").run(crypto.randomUUID(), me, id, o.betaald?.dag ?? (vervalt < vandaag() ? vervalt : vandaag()), betaald, nu);
  return id;
}
/** Maakte je hier zelf nog geen facturen, dan gaan de nummers verder waar je oude programma ophield. */
function telDoor(me: number) {
  if (db.prepare("SELECT 1 FROM facturen f WHERE f.maker = ? AND f.definitief IS NOT NULL AND NOT EXISTS (SELECT 1 FROM factuur_oud o WHERE o.factuur_id = f.id) LIMIT 1").get(maakt(me))) return;
  const l = db.prepare("SELECT nummer, datum FROM facturen WHERE maker = ? AND soort = 'factuur' AND volg IS NOT NULL ORDER BY datum DESC, volg DESC LIMIT 1").get(maakt(me)) as { nummer: string; datum: string } | undefined, n = l && leesNummer(l.nummer, l.datum.slice(0, 4));
  if (n) zetBedrijf(me, { ...bedrijfVan(me), reeks: n.reeks, cijfers: n.cijfers, begin: n.begin + 1, beginReeks: n.beginReeks });
}

// ───────── De pdf's ─────────

type Pdf = { status: "erbij" | "nieuw" | "bekend" | "nee"; reden?: string; id?: string; nummer?: string; klant?: string; incl?: number };
const woord = (tekst: string, w: string) => { const i = w ? ` ${tekst} `.indexOf(` ${w} `) : -1; return i >= 0; };
/** Voor wie was deze factuur? We kennen je klanten al, dus we zoeken hun nummers, adressen en naam in de tekst. */
function klantIn(me: number, tekst: string): KlantRij | null {
  const los = plat(tekst).replace(/[^\p{L}\p{N}@.&+-]+/gu, " "), vast = kaal(tekst);
  const punten = alleKlanten(me).map((k) => ({ k, n: (k.btw && vast.includes(btwSchoon(k.btw)) ? 4 : 0) + (/^\d{8}$/.test(k.kvk.replace(/\s/g, "")) && vast.includes(k.kvk.replace(/\s/g, "")) ? 4 : 0) + (adressenVan(k).some((a) => !a.startsWith("@") && los.includes(a)) ? 3 : 0) + (k.naam.length > 2 && woord(los, plat(k.naam).replace(/[^\p{L}\p{N}@.&+-]+/gu, " ").trim()) ? 2 : 0) })).filter((x) => x.n).sort((a, b) => b.n - a.n);
  return punten[0] && punten[0].n !== punten[1]?.n ? punten[0].k : null;
}
const isVanMij = (me: number, tekst: string) => { const b = bedrijfVan(me), vast = kaal(tekst); return [btwSchoon(b.btw), b.kvk, ibanSchoon(b.iban)].some((x) => x.length > 7 && vast.includes(x)); };

/** Staan het totaal, de btw en het bedrag zonder btw alle drie op de factuur en kloppen ze samen, dan weten we het zeker, waar ze ook staan. */
function somIn(tekst: string): { incl: number; btw: number } | null {
  const er = [...new Set([...tekst.matchAll(/\d[\d.,]{0,14}[.,]\d{2}(?!\d)/g)].map((m) => leesBedrag(m[0]) ?? 0))].sort((a, b) => b - a).slice(0, 500), heeft = new Set(er);
  for (const incl of er) for (const pct of [21, 9]) for (const n of [0, 1, -1]) { const btw = Math.round((incl * pct) / (100 + pct)) + n; if (btw > 0 && heeft.has(btw) && heeft.has(incl - btw)) return { incl, btw }; }
  return null;
}
/** Legt de echte pdf in de bewaarmap, bij de rest van je verkoopfacturen. */
async function bergPdf(me: number, id: string, pdf: Buffer) {
  const r = db.prepare("SELECT nummer, datum, kop, maker FROM facturen WHERE id = ?").get(id) as { maker: number; nummer: string; datum: string; kop: string };
  const f = await legNeer(me, pdf, kwartaalMap(me, r.datum, "Verkoop", zaakVanMaker(me, r.maker)), bestandsnaam([r.datum, (JSON.parse(r.kop) as { aan: { naam: string } }).aan.naam, r.nummer], ".pdf"));
  db.transaction(() => { db.prepare("UPDATE factuur_oud SET file_id = ? WHERE factuur_id = ?").run(f.id, id); bewaar(f.id, me, `factuur:${id}`, bewaarTot(r.datum)); })();
}
async function leesPdf(me: number, pdf: Buffer, naam: string): Promise<Pdf> {
  const dir = uploadDir(), tmp = path.join(dir, "0.pdf"); let tekst = "";
  try { fs.writeFileSync(tmp, pdf); tekst = await documentTekst(tmp, "0.pdf"); } catch { /* geen leesbare tekst: dan alleen op naam */ } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const g = herken(tekst), som = somIn(tekst), nummer = g.nummer ?? "", inNaam = kaal(naam.replace(/\.pdf$/i, ""));
  const zonder = db.prepare(`SELECT f.id, f.nummer, k.naam, f.incl FROM factuur_oud o JOIN facturen f ON f.id = o.factuur_id JOIN klanten k ON k.id = f.klant_id WHERE o.user_id = ? AND o.file_id IS NULL${hier(me, "maker", "f.maker")} ORDER BY length(f.nummer) DESC`).all(me) as { id: string; nummer: string; naam: string; incl: number }[];
  const er = zonder.find((f) => nummer && kaal(f.nummer) === kaal(nummer)) ?? zonder.find((f) => kaal(f.nummer).length > 3 && inNaam.includes(kaal(f.nummer))) ?? zonder.find((f) => kaal(f.nummer).length > 5 && woord(tekst.replace(/\s+/g, " "), f.nummer));
  if (er) { await bergPdf(me, er.id, pdf); return { status: "erbij", id: er.id, nummer: er.nummer, klant: er.naam, incl: er.incl }; }
  const nee = (reden: string): Pdf => ({ status: "nee", reden, nummer });
  if (tekst.replace(/\s/g, "").length < 40) return nee("In deze pdf staat geen leesbare tekst");
  if (nummer && bekend(me, nummer)) return { status: "bekend", nummer };
  if (!isVanMij(me, tekst)) return nee("Je eigen KVK-nummer, btw-nummer of IBAN staat er niet op");
  if (som) { const min = (g.incl ?? 0) < 0 || /creditfactuur|creditnota|credit note/i.test(tekst) ? -1 : 1; g.incl = min * som.incl; g.btw = min * som.btw; }
  if (!nummer) return nee("Het factuurnummer is niet te lezen"); if (!g.datum) return nee("De datum is niet te lezen"); if (g.incl === undefined) return nee("Het bedrag is niet te lezen");
  const btw = g.btw ?? (bedrijfVan(me).kor || /\bverlegd|\bvrijgesteld|reverse.charge|\b0 ?% ?(?:btw|vat)|(?:btw|vat) ?0 ?%/i.test(tekst) ? 0 : null); if (btw === null) return nee("De btw is niet te lezen");
  try { splits(Math.abs(g.incl), Math.abs(btw)); } catch { return nee("De btw past niet bij het totaal"); }
  const k = klantIn(me, tekst); if (!k) return nee("We herkennen de klant niet. Maak die eerst, en kies de pdf daarna opnieuw");
  const id = db.transaction(() => { const i = leg(me, k, { nummer, datum: g.datum!, vervalt: g.vervalt ?? null, klant: k.naam, klantnummer: "", incl: g.incl!, btw, tekst: "", betaald: null }); telDoor(me); return i; })();
  await bergPdf(me, id, pdf); return { status: "nieuw", id, nummer, klant: k.naam, incl: g.incl };
}

export function oudRoutes(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (_req, reply) => { if (runtime.featureMissing(OUD_FEATURE) || runtime.featureMissing(INKOOP_FEATURE)) return reply.code(503).header("Retry-After", "30").send({ error: "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." }); });
  /** Zonder `bewaar` alleen kijken: er verandert dan niets. */
  app.post<{ Body: { tekst: string; bewaar?: boolean } }>("/api/facturen-inlezen", { bodyLimit: 6 * 1024 ** 2, schema: { body: object({ tekst: { type: "string", minLength: 1, maxLength: 4_000_000 }, bewaar: { type: "boolean" } }, ["tekst"]) } }, async (req) => {
    moetZaak(uid(req)); const me = uid(req), l = leesLijst(req.body.tekst, bedrijfVan(me).kor), nu = Date.now();
    return db.transaction(() => {
      const alle = alleKlanten(me).map((k) => ({ id: k.id, naam: plat(k.naam), nummer: k.nummer })), nieuw = l.goed.filter((o) => !bekend(me, o.nummer)), erbij = new Set<string>();
      if (nieuw.length > 5000) throw fail(400, "Lees hooguit 5000 facturen tegelijk in");
      for (const o of nieuw) {
        let k = (o.klantnummer && alle.find((x) => x.nummer === o.klantnummer)) || alle.find((x) => x.naam === plat(o.klant));
        if (!k) {
          k = { id: crypto.randomUUID(), naam: plat(o.klant), nummer: o.klantnummer }; alle.push(k); erbij.add(o.klant); if (alle.length > MAX_KLANTEN) throw fail(400, `Je kunt hooguit ${MAX_KLANTEN} klanten bewaren`);
          if (req.body.bewaar) db.prepare("INSERT INTO klanten (id,user_id,naam,nummer,adressen,gemaakt,gewijzigd) VALUES (?,?,?,?,'[]',?,?)").run(k.id, me, o.klant.normalize("NFC"), o.klantnummer, nu, nu), zetZaak(me, "klant", k.id);
        }
        if (req.body.bewaar) leg(me, klantVan(me, k.id), o);
      }
      if (req.body.bewaar && nieuw.length) telDoor(me);
      const dagen = nieuw.map((o) => o.datum).sort();
      return { nieuw: nieuw.length, bekend: l.goed.length - nieuw.length, klanten: erbij.size, bedrag: nieuw.reduce((n, o) => n + o.incl, 0), van: dagen[0] ?? null, tot: dagen.at(-1) ?? null, fouten: l.fout.length, fout: l.fout.slice(0, 5), volgende: volgende(me, vandaag().slice(0, 4)).nummer };
    })();
  });
  app.post<{ Body: Buffer; Querystring: { naam: string } }>("/api/facturen-inlezen/pdf", { bodyLimit: 20 * 1024 ** 2, schema: { querystring: object({ naam: string(300) }, ["naam"]) } }, async (req) => {
    if (!Buffer.isBuffer(req.body) || req.body.subarray(0, 1024).indexOf("%PDF-") < 0) throw fail(400, "Dit is geen pdf");
    moetZaak(uid(req)); return leesPdf(uid(req), req.body, req.query.naam);
  });
  /** Verkeerd ingelezen: alleen onze gegevens gaan weg. De pdf blijft in Bestanden staan, en ligt niet meer vast. */
  app.delete<{ Params: { id: string } }>("/api/facturen-inlezen/:id", async (req) => {
    const me = uid(req), id = req.params.id; if (!db.prepare("SELECT 1 FROM factuur_oud WHERE factuur_id = ? AND user_id = ?").get(id, me)) throw fail(404, "Deze factuur bestaat niet meer");
    if (db.prepare("SELECT 1 FROM facturen WHERE credit_van = ?").get(id)) throw fail(409, "Bij deze factuur hoort een creditfactuur. Daarom kan hij niet weg.");
    db.transaction(() => { laatVrij(`factuur:${id}`); for (const t of ["factuur_betalingen", "factuur_herinneringen", "factuur_oud"]) db.prepare(`DELETE FROM ${t} WHERE factuur_id = ?`).run(id); db.prepare("DELETE FROM facturen WHERE id = ?").run(id); })();
    return { ok: true };
  });
}
