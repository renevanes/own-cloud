/**
 * Facturen maken: van open uren en ritten naar een pdf en een e-factuur.
 *
 * Een concept kun je vrij wijzigen. Maak je hem definitief, dan krijgt hij het volgende nummer en ligt alles vast: jouw gegevens, die van
 * de klant, de regels en de bedragen. Daarna verandert hij nooit meer; een fout herstel je met een creditfactuur. Uren en ritten staan in
 * factuur_bron hooguit op één factuur.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { dagHier } from "../dag.js";
import { uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { ensureLocal } from "../blobs.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { hier, maakt, makerVoor, meerZaken, moetZaak, naVerhuizen, zaakVan } from "../omgevingen/zaken.js";
import { plekVan } from "../omgevingen/index.js";
import { mijnPostvakken, postvak } from "../postvakken/toegang.js";
import { parseDay } from "../taken/store.js";
import { registreerVertrek } from "../vertrek/index.js";
import { getUser } from "../users.js";
import { plat, zoekbron } from "../zoeken.js";
import { fail, werkSetup, OPEN_UREN } from "../werk/basis.js";
import { adressenVan, klantVan, type KlantRij } from "../werk/klanten.js";
import { betaalAdres } from "./betaaladres.js";
import { herinneringVan, LEEG, maakPdf, mailVan, PROEF, WERK } from "./opmaak.js";
import { btwGoed, btwSchoon, BTW_SOORTEN, dagErbij, EENHEDEN, HEEL, ibanGoed, ibanSchoon, leesNummer, metPrijs, nummerVan, reeksVan, regelBedragen, telOp, type Aan, type Bedrijf, type KlantKeuzes, type Regel, type Stuk } from "./rekenen.js";
import { maakUbl } from "./ubl.js";
import { getFile } from "../bestanden/basis.js";
import { vanzelfErop } from "../klantpagina/opslag.js";

export const FACTUREN_FEATURE = "facturen-v1";
const MET_FEATURE = "prijs-met-btw-v1";
FEATURES.push(MET_FEATURE);
/** Een server met een oudere versie rekent alleen zonder btw; die mag zo'n regel niet krijgen. */
export function regelsKlaar(regels: Regel[]): Regel[] {
  if (regels.some((r) => r.met !== undefined) && runtime.featureMissing(MET_FEATURE)) throw fail(503, "Je servers worden nog bijgewerkt. Een prijs met btw kan zodra alle dataservers de nieuwste versie draaien.");
  return regels.map(metPrijs);
}
registreerVertrek({ id: "facturen", naam: "Facturen", tabellen: ["facturen", "factuur_bron", "factuur_betalingen", "factuur_logos", "klant_factuur"] });
registreerVertrek({ id: "facturen-eigen", naam: "Bedrijfsgegevens voor facturen", eigen: true, tabellen: ["factuur_bedrijf"] });

interface Rij {
  id: string; user_id: number; klant_id: string; maker: number; soort: "factuur" | "credit"; nummer: string | null; reeks: string | null; volg: number | null; datum: string | null; dagen: number; vervalt: string | null; van: string | null; tot: string | null;
  kenmerk: string; tekst: string; taal: "nl" | "en"; regels: string; kop: string | null; excl: number; btw: number; incl: number; credit_van: string | null; heropen: number; verstuurd: number | null; definitief: number | null; gemaakt: number; gewijzigd: number;
}

// ───────── Jouw gegevens en die van je klant ─────────

/** Van het bedrijf dat open staat, of van het bedrijf dat iets maakte. */
export function bedrijfVan(me: number, maker = maakt(me)): Bedrijf {
  const z = maker < 0 ? meerZaken(me).find((x) => x.maker === maker) : undefined;
  if (z) {
    const g = db.prepare("SELECT gegevens FROM factuur_zaken WHERE maker = ?").pluck().get(maker) as string | undefined, vak = mijnPostvakken(me).find((id) => plekVan(me, "postvak", id, id)?.id === z.id);
    return { ...LEEG, naam: z.naam, mail: (vak && (vak === me ? getUser(me) : postvak(vak))?.address) || getUser(me)?.address || "", ...(g ? JSON.parse(g) : {}) };
  }
  const r = db.prepare("SELECT gegevens FROM factuur_bedrijf WHERE user_id = ?").pluck().get(me) as string | undefined, u = getUser(me);
  return { ...LEEG, naam: u?.name ?? "", mail: u?.address ?? "", ...(r ? JSON.parse(r) : {}) };
}
export const zetBedrijf = (me: number, b: Bedrijf, maker = maakt(me)) => maker < 0 ? db.prepare("INSERT INTO factuur_zaken (maker, user_id, gegevens) VALUES (?,?,?) ON CONFLICT(maker) DO UPDATE SET gegevens = excluded.gegevens").run(maker, me, JSON.stringify(b)) : db.prepare("INSERT INTO factuur_bedrijf (user_id, gegevens) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET gegevens = excluded.gegevens").run(me, JSON.stringify(b));

/** Staat het hele adres al bij de klant, zoals "Dorpsstraat 1, 1234 AB Utrecht", dan hoef je het niet nog eens in te vullen. */
export function leesAdres(s: string) {
  const m = /\b(\d{4}) ?([A-Za-z]{2})\b/.exec(s), schoon = (x: string) => x.replace(/\s+/g, " ").replace(/^[ ,]/, "").replace(/[ ,]$/, "").trim();
  return m && m.index ? { straat: schoon(s.slice(0, m.index)).replace(/,$/, ""), postcode: `${m[1]} ${m[2].toUpperCase()}`, plaats: schoon(s.slice(m.index + m[0].length)) } : { straat: "", postcode: "", plaats: /\d/.test(s) ? "" : s.trim() };
}
export function klantKeuzes(k: KlantRij): KlantKeuzes {
  const r = db.prepare("SELECT gegevens FROM klant_factuur WHERE klant_id = ?").pluck().get(k.id) as string | undefined;
  return { tav: "", ...leesAdres(k.plaats), land: "NL", mail: adressenVan(k).find((a) => !a.startsWith("@")) ?? "", dagen: null, btwSoort: null, taal: "nl", ritten: false, kenmerk: "", ...(r ? JSON.parse(r) : {}) };
}
export const aanVan = (k: KlantRij): Aan => { const x = klantKeuzes(k); return { naam: k.naam, tav: x.tav, straat: x.straat, postcode: x.postcode, plaats: x.plaats, land: x.land, mail: x.mail, kvk: k.kvk.replace(/\s/g, ""), btw: btwSchoon(k.btw), nummer: k.nummer }; };

/** Het nummer dat de volgende factuur in dit jaar krijgt. */
export function volgende(me: number, jaar: string, b = bedrijfVan(me), maker = maakt(me)) {
  const reeks = reeksVan(b, jaar), hoogste = db.prepare("SELECT COALESCE(MAX(volg),0) FROM facturen WHERE maker = ? AND reeks = ?").pluck().get(maker, reeks) as number;
  let volg = Math.max(hoogste + 1, reeks === b.beginReeks ? b.begin : 1);
  // Een andere reeks kan toevallig hetzelfde nummer opleveren; dan schuift hij door.
  while (db.prepare("SELECT 1 FROM facturen WHERE maker = ? AND nummer = ?").get(maker, nummerVan(reeks, volg, b.cijfers))) volg++;
  return { reeks, volg, nummer: nummerVan(reeks, volg, b.cijfers) };
}

// ───────── Een factuur ─────────

const factuurVan = (me: number, id: string): Rij => { const r = db.prepare("SELECT * FROM facturen WHERE id = ? AND user_id = ?").get(id, me) as Rij | undefined; if (!r) throw fail(404, "Deze factuur bestaat niet meer"); return r; };
const conceptVan = (me: number, id: string) => { const r = factuurVan(me, id); if (r.definitief) throw fail(409, "Deze factuur is definitief en verandert niet meer. Maak een creditfactuur om iets te herstellen."); return r; };
const regelsVan = (r: Rij) => JSON.parse(r.regels) as Regel[];
const vandaag = () => dagHier();

/** Alles voor de pdf en de e-factuur. Definitief: zoals het toen was. Concept: zoals het nu zou worden. */
export function stukVan(r: Rij): Stuk {
  const kop = r.kop ? JSON.parse(r.kop) as { bedrijf: Bedrijf; aan: Aan } : { bedrijf: bedrijfVan(r.user_id, r.maker), aan: aanVan(klantVan(r.user_id, r.klant_id)) }, datum = r.datum ?? vandaag();
  const oud = r.credit_van ? db.prepare("SELECT nummer, datum FROM facturen WHERE id = ?").get(r.credit_van) as { nummer: string; datum: string } | undefined : undefined;
  return { soort: r.soort, nummer: r.nummer, datum, vervalt: r.vervalt ?? dagErbij(datum, r.dagen), van: r.van, tot: r.tot, kenmerk: r.kenmerk, tekst: r.tekst, taal: r.taal, regels: regelsVan(r), ...kop, creditVan: oud ?? null, definitief: r.definitief };
}
/** Een definitieve factuur, voor onderdelen eromheen (src/geld/betaallink.ts). */
export const stukBij = (me: number, id: string) => { const r = factuurVan(me, id); if (!r.definitief) throw fail(409, "Deze factuur is nog niet definitief"); return stukVan(r); };
const pdfVan = (r: Rij) => pdfMet(stukVan(r), r.maker);
/** Uit een ander programma (oud.ts): daar is alleen de oorspronkelijke pdf van, als je die meebracht. */
const oudVan = (id: string) => db.prepare("SELECT file_id FROM factuur_oud WHERE factuur_id = ?").get(id) as { file_id: number | null } | undefined;
async function oudePdf(file: number | null) { const f = file ? getFile(file) : undefined, local = f && !f.deleted_at && f.path ? await ensureLocal(f.path) : null; if (!local) throw fail(404, "Van deze factuur is hier geen pdf. Lees hem in bij Facturen instellen."); return fs.readFileSync(local); }
const pdfOfOud = async (r: Rij) => { const oud = oudVan(r.id); return oud ? oudePdf(oud.file_id) : pdfVan(r); };
/** Wat je klant opent (src/klantpagina): alleen definitief, ook als de factuur uit een ander programma komt. */
export async function klantPdf(me: number, klant: string, id: string) { const r = factuurVan(me, id); if (!r.definitief || r.klant_id !== klant) throw fail(404, "Deze factuur bestaat niet meer"); return { naam: r.nummer!, pdf: await pdfOfOud(r) }; }
/** Met het logo van wie hem maakte. */
export function pdfMet(s: Stuk, maker: number) {
  const l = s.bedrijf.logo ? db.prepare("SELECT jpeg, breed, hoog FROM factuur_logos WHERE maker = ? AND sha = ?").get(maker, s.bedrijf.logo) as { jpeg: string; breed: number; hoog: number } | undefined : undefined;
  return maakPdf(s, l && { jpeg: Buffer.from(l.jpeg, "base64"), breed: l.breed, hoog: l.hoog });
}

/** Voor de bewaarmap (src/inkoop). */
export const pdfVoor = (me: number, id: string) => pdfVan(factuurVan(me, id));
export const xmlVoor = (me: number, id: string) => { const r = factuurVan(me, id); return Buffer.from(maakUbl(stukVan(r), pdfVan(r))); };

/** Wat er nog ontbreekt volgens de factuureisen van de Belastingdienst (`fouten`), en waar je nog even naar wilt kijken (`let`). */
export function controle(s: Stuk) {
  const fouten: { waar: "bedrijf" | "klant" | "factuur"; tekst: string }[] = [], letOp: string[] = [], { bedrijf: b, aan: a } = s, t = telOp(s.regels, b.kor);
  const mis = (waar: "bedrijf" | "klant" | "factuur", tekst: string) => fouten.push({ waar, tekst });
  if (!b.naam || !b.straat || !b.postcode || !b.plaats) mis("bedrijf", "Vul de naam en het adres van je bedrijf in.");
  if (!b.kvk && b.land === "NL") mis("bedrijf", "Vul je KVK-nummer in.");
  if (!b.btw && !b.kor) mis("bedrijf", "Vul je btw-nummer in, of zet de kleineondernemersregeling aan.");
  if (!b.iban) mis("bedrijf", "Vul je IBAN in, zodat je klant kan betalen.");
  if (!a.straat || !a.postcode || !a.plaats) mis("klant", "Vul het adres van je klant in.");
  if (!b.kor && !a.btw && s.regels.some((r) => r.btw === "verlegd" || r.btw === "eu")) mis("klant", "Bij btw verlegd en bij levering naar een ander EU-land hoort het btw-nummer van je klant.");
  if (!s.regels.length) mis("factuur", "Zet minstens één regel op de factuur.");
  if (s.regels.some((r) => !r.tekst.trim())) mis("factuur", "Een regel heeft nog geen omschrijving.");
  if (t.incl < 0) mis("factuur", "Het totaal is minder dan nul. Maak daarvoor een creditfactuur.");
  if (s.regels.some((r) => !r.prijs)) letOp.push("Een regel heeft geen prijs.");
  // Uiterlijk de 15e van de maand na de levering.
  const [j, m] = (s.tot ?? s.datum).split("-").map(Number), uiterlijk = new Date(Date.UTC(j, m, 15)).toISOString().slice(0, 10);
  if (s.soort === "factuur" && s.datum > uiterlijk) letOp.push("Deze factuur is later dan de 15e van de maand na de levering. Stuur hem zo snel mogelijk.");
  return { fouten, let: letOp };
}

const betaaldSql = "(SELECT COALESCE(SUM(b.bedrag),0) FROM factuur_betalingen b WHERE b.factuur_id = f.id)", creditSql = "(SELECT COALESCE(SUM(c.incl),0) FROM facturen c WHERE c.credit_van = f.id AND c.definitief IS NOT NULL)";
/** Wat je klant nog moet betalen; een creditfactuur gaat van de factuur af waar hij bij hoort. */
const LIJST = `SELECT f.*, ${betaaldSql} AS betaald, ${creditSql} AS gecrediteerd, CASE WHEN f.definitief IS NULL OR f.soort = 'credit' THEN 0 ELSE f.incl - ${betaaldSql} - ${creditSql} END AS open FROM facturen f`;
type LijstRij = Rij & { betaald: number; gecrediteerd: number; open: number };
/** Wat klanten nog moeten betalen, het oudste eerst (src/geld). */
export const openFacturen = (me: number, alle = false) => db.prepare(`SELECT x.id, x.nummer, x.datum, x.vervalt, x.open, k.naam FROM (${LIJST} WHERE f.user_id = ? AND f.definitief IS NOT NULL${alle ? "" : hier(me, "maker", "f.maker")}) x JOIN klanten k ON k.id = x.klant_id WHERE x.open > 0 ORDER BY x.vervalt, x.volg`).all(me) as { id: string; nummer: string; datum: string; vervalt: string; open: number; naam: string }[];
/** De definitieve facturen van één klant, het nieuwste eerst (src/klantpagina). `pdf`: is er iets te openen? */
export const facturenVan = (me: number, klant: string) => (db.prepare(`${LIJST} WHERE f.user_id = ? AND f.klant_id = ? AND f.definitief IS NOT NULL ORDER BY f.datum DESC, f.volg DESC, f.id LIMIT 1000`).all(me, klant) as LijstRij[]).map((r) => ({ id: r.id, soort: r.soort, nummer: r.nummer!, datum: r.datum!, vervalt: r.vervalt, incl: r.incl, betaald: r.betaald, gecrediteerd: r.gecrediteerd, open: r.open, pdf: oudVan(r.id)?.file_id !== null }));
const kort = (r: LijstRij) => ({ ...bedrijfBij(r), id: r.id, klant: r.klant_id, soort: r.soort, nummer: r.nummer, datum: r.datum, vervalt: r.vervalt, excl: r.excl, btw: r.btw, incl: r.incl, betaald: r.betaald, gecrediteerd: r.gecrediteerd, open: r.open, definitief: r.definitief, verstuurd: r.verstuurd, gewijzigd: r.gewijzigd });
/** Welk bedrijf hem maakte, als er meer zijn. */
const bedrijfBij = (r: Pick<Rij, "user_id" | "maker">) => { const l = meerZaken(r.user_id); return l.length ? { bedrijf: (l.find((z) => z.maker === r.maker) ?? l[0]).id } : {}; };
function lang(me: number, id: string) {
  factuurVan(me, id); const r = db.prepare(`${LIJST} WHERE f.id = ?`).get(id) as LijstRij, s = stukVan(r);
  const herinnerd = db.prepare("SELECT dag FROM factuur_herinneringen WHERE factuur_id = ? ORDER BY dag, gemaakt").pluck().all(id) as string[];
  const oud = oudVan(id);
  return { ...kort(r), oud: oud ? { pdf: !!oud.file_id } : null, herinnerd, dagen: r.dagen, van: r.van, tot: r.tot, kenmerk: r.kenmerk, tekst: r.tekst, taal: r.taal, regels: s.regels, bedragen: regelBedragen(s.regels, s.bedrijf.kor), aan: s.aan, kor: s.bedrijf.kor, per: telOp(s.regels, s.bedrijf.kor).per, creditVan: r.credit_van && s.creditVan ? { id: r.credit_van, ...s.creditVan } : null, heropen: !!r.heropen,
    ...(r.definitief ? { controle: null, wordt: null, mail: mailVan(s, betaalAdres(id, r.open)), herinnering: r.open > 0 ? herinneringVan(s, r.open, herinnerd.length, betaalAdres(id, r.open)) : null } : { controle: controle(s), wordt: volgende(me, s.datum.slice(0, 4), s.bedrijf, makerVoor(me, r.maker)).nummer }), naam: `${r.nummer ?? "concept"}.pdf`, betaallink: betaalAdres(id, r.open) || null,
    betalingen: db.prepare("SELECT id, dag, bedrag FROM factuur_betalingen WHERE factuur_id = ? ORDER BY dag, gemaakt").all(id), credits: db.prepare("SELECT id, nummer, incl FROM facturen WHERE credit_van = ? ORDER BY gemaakt").all(id) };
}

// ───────── Uren en ritten erop zetten ─────────

interface Bron { sleutel: string; soort: "uur" | "rit" | "bon"; ding: string; dag: string; tekst: string; aantal: number; eenheid: "uur" | "km" | "stuk"; prijs: number }
/** Hoeveel van `aantal` er in één eenheid gaan: minuten in een uur, meters in een kilometer. */
const PER = { uur: 60, rit: 1000, bon: 1 };
/** Alles van deze klant dat nog op geen factuur staat, tot en met die dag. */
function openBron(me: number, klant: string, tot: string, ritten: boolean, taal: "nl" | "en", samen: Bedrijf["samen"]): Bron[] {
  const uren = db.prepare(`SELECT uren.id, uren.dag, uren.minuten, uren.tekst, uren.tarief, p.naam AS project, s.soort FROM uren LEFT JOIN klant_projecten p ON p.id = uren.project_id LEFT JOIN uren_soort s ON s.uren_id = uren.id WHERE uren.user_id = ? AND uren.klant_id = ? AND ${OPEN_UREN} AND uren.dag <= ? ORDER BY uren.dag, uren.gemaakt`).all(me, klant, tot) as { id: string; dag: string; minuten: number; tekst: string; tarief: number | null; project: string | null; soort: string | null }[];
  const uit: Bron[] = uren.map((u) => {
    const wat = [u.project, u.soort === "reis" ? WERK.reistijd[taal] : "", samen === "totaal" ? "" : u.tekst].filter(Boolean).join(": ") || WERK[taal];
    return { sleutel: samen === "regel" ? u.id : `${wat}|${u.tarief ?? 0}`, soort: "uur", ding: u.id, dag: u.dag, tekst: samen === "regel" ? `${Number(u.dag.slice(8))}-${Number(u.dag.slice(5, 7))} ${wat}` : wat, aantal: u.minuten, eenheid: "uur", prijs: u.tarief ?? 0 };
  });
  if (ritten) for (const r of db.prepare("SELECT * FROM ritten r WHERE user_id = ? AND klant_id = ? AND dag <= ? AND NOT EXISTS (SELECT 1 FROM factuur_bron b WHERE b.soort = 'rit' AND b.ding = r.id) ORDER BY dag, gemaakt").all(me, klant, tot) as { id: string; dag: string; meters: number; retour: number; tarief: number }[])
    uit.push({ sleutel: `km|${r.tarief}`, soort: "rit", ding: r.id, dag: r.dag, tekst: WERK.reis[taal], aantal: r.meters * (r.retour ? 2 : 1), eenheid: "km", prijs: r.tarief });
  // Bonnen en facturen van leveranciers die je aan deze klant doorberekent (src/inkoop).
  for (const b of db.prepare("SELECT d.inkoop_id, d.bedrag, d.tekst, i.datum FROM inkoop_door d JOIN inkoop i ON i.id = d.inkoop_id WHERE d.user_id = ? AND d.klant_id = ? AND i.datum <= ? AND i.status = 'goed' AND NOT EXISTS (SELECT 1 FROM factuur_bron b WHERE b.soort = 'bon' AND b.ding = d.inkoop_id) ORDER BY i.datum, i.gemaakt").all(me, klant, tot) as { inkoop_id: string; bedrag: number; tekst: string; datum: string }[])
    uit.push({ sleutel: b.inkoop_id, soort: "bon", ding: b.inkoop_id, dag: b.datum, tekst: b.tekst, aantal: 1, eenheid: "stuk", prijs: b.bedrag });
  return uit;
}
/** Een nieuw moment: uren met hetzelfde moment horen bij elkaar (src/werk/uren.ts). */
const nieuwMoment = (me: number) => Math.max(Date.now(), (db.prepare("SELECT COALESCE(MAX(gefactureerd),0) FROM uren WHERE user_id = ?").pluck().get(me) as number) + 1);
function neemOver(me: number, r: Rij, tot: string, ritten: boolean) {
  const b = bedrijfVan(me, r.maker), btw = klantKeuzes(klantVan(me, r.klant_id)).btwSoort ?? b.standaardBtw, bron = openBron(me, r.klant_id, tot, ritten, r.taal, b.samen), regels = regelsVan(r), nieuw = new Map<string, Regel>();
  if (!bron.length) return false;
  const bij = db.prepare("INSERT INTO factuur_bron (soort, ding, factuur_id, user_id) VALUES (?,?,?,?)"), zet = db.prepare("UPDATE uren SET gefactureerd = ? WHERE id = ?"), moment = nieuwMoment(me);
  for (const x of bron) {
    let g = nieuw.get(x.sleutel); if (!g) nieuw.set(x.sleutel, (g = { tekst: x.tekst, aantal: 0, eenheid: x.eenheid, prijs: x.prijs, btw, bron: [] }));
    g.aantal += x.aantal; g.bron!.push(`${x.soort}:${x.ding}`); bij.run(x.soort, x.ding, r.id, me); if (x.soort === "uur") zet.run(moment, x.ding);
  }
  for (const g of nieuw.values()) g.aantal = Math.round((g.aantal / (g.eenheid === "uur" ? PER.uur : g.eenheid === "km" ? PER.rit : 1)) * HEEL);
  const dagen = bron.map((x) => x.dag).sort();
  bewaarRegels(r, [...regels, ...nieuw.values()], b.kor);
  db.prepare("UPDATE facturen SET van = MIN(COALESCE(van, ?), ?), tot = MAX(COALESCE(tot, ?), ?) WHERE id = ?").run(dagen[0], dagen[0], dagen.at(-1), dagen.at(-1), r.id);
  return true;
}
/** Uren en ritten die niet meer op deze factuur staan, komen weer open te staan. */
function laatLos(r: Pick<Rij, "id">, houd = new Set<string>()) {
  for (const x of db.prepare("SELECT soort, ding FROM factuur_bron WHERE factuur_id = ?").all(r.id) as { soort: string; ding: string }[]) if (!houd.has(`${x.soort}:${x.ding}`)) {
    db.prepare("DELETE FROM factuur_bron WHERE soort = ? AND ding = ?").run(x.soort, x.ding); if (x.soort === "uur") db.prepare("UPDATE uren SET gefactureerd = NULL WHERE id = ?").run(x.ding);
  }
}
function bewaarRegels(r: Pick<Rij, "id">, regels: Regel[], kor: boolean) {
  const t = telOp(regels, kor); if (Math.abs(t.incl) > 1e11) throw fail(400, "Dit bedrag is te hoog voor één factuur");
  db.prepare("UPDATE facturen SET regels = ?, excl = ?, btw = ?, incl = ?, gewijzigd = ? WHERE id = ?").run(JSON.stringify(regels), t.excl, t.btw, t.incl, Date.now(), r.id);
}

/** Een klant hoort bij één bedrijf, en dat maakt zijn facturen. */
export const makerBij = (me: number, klant: string) => zaakVan(me, "klant", klant)?.maker ?? me;
const herreken = (rijen: Rij[], kor: boolean) => { for (const r of rijen) bewaarRegels(r, regelsVan(r), kor); };
naVerhuizen.push((me, maker) => herreken(db.prepare("SELECT * FROM facturen WHERE user_id = ? AND maker = ? AND definitief IS NULL").all(me, maker) as Rij[], bedrijfVan(me, maker).kor));

/** Een concept met deze regels, uit een offerte of een factuur die zich herhaalt. Met `uren` ook wat er tot en met die dag openstaat. */
export function maakConcept(me: number, klant: string, o: { regels: Regel[]; kenmerk?: string; tekst?: string; uren?: string; van?: string; tot?: string }): string {
  const k = klantVan(me, klant), x = klantKeuzes(k), id = crypto.randomUUID(), nu = Date.now(), maker = makerBij(me, k.id), b = bedrijfVan(me, maker);
  db.transaction(() => {
    db.prepare("INSERT INTO facturen (id,user_id,maker,klant_id,dagen,kenmerk,tekst,taal,van,tot,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(id, me, maker, k.id, x.dagen ?? b.dagen, o.kenmerk || x.kenmerk, o.tekst ?? "", x.taal, o.van ?? null, o.tot ?? null, nu, nu);
    bewaarRegels({ id }, regelsKlaar(o.regels).map(({ bron: _, ...r }) => r), b.kor); if (o.uren) neemOver(me, factuurVan(me, id), o.uren, x.ritten);
  })();
  return id;
}

const dag = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, dagLeeg = { ...dag, type: ["string", "null"] }, uuid = { type: "string", pattern: "^[0-9a-f-]{36}$" }, ja = { type: "boolean" }, land = { type: "string", pattern: "^[A-Z]{2}$" };
export const regelSchema = object({ tekst: string(2000), aantal: integer(-1e10, 1e10), eenheid: { enum: Object.keys(EENHEDEN) }, prijs: integer(0, 1e9), met: integer(0, 1e9), btw: { enum: BTW_SOORTEN }, bron: list({ type: "string", pattern: "^(uur|rit|bon):[0-9a-f-]{36}$" }, 5000) }, ["tekst", "aantal", "eenheid", "prijs", "btw"]);
type Wijzig = { datum?: string | null; dagen?: number; van?: string | null; tot?: string | null; kenmerk?: string; tekst?: string; taal?: "nl" | "en"; regels?: Regel[]; heropen?: boolean };
const netjes = <T extends Record<string, unknown>>(b: T): T => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v])) as T;

export function factuurRoutes(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (req, reply) => {
    if (!["GET", "HEAD"].includes(req.method) && runtime.featureMissing(FACTUREN_FEATURE)) return reply.code(503).header("Retry-After", "30").send({ error: "Je servers worden nog bijgewerkt. Facturen maken kan zodra alle dataservers de nieuwste versie draaien." });
  });
  type Id = { Params: { id: string } };

  app.get<{ Querystring: { wat?: "open" | "concept" | "alles"; klant?: string; vanaf?: number; aantal?: number; vandaag?: string } }>("/api/facturen", { schema: { querystring: object({ wat: { enum: ["open", "concept", "alles"] }, klant: uuid, vanaf: integer(0), aantal: integer(1, 200), vandaag: dag }) } }, async (req) => {
    const me = uid(req), q = req.query, nu = q.vandaag ?? vandaag(), p = [me, ...(q.klant ? [q.klant] : [])], basis = `SELECT * FROM (${LIJST} WHERE f.user_id = ?${q.klant ? " AND f.klant_id = ?" : hier(me, "maker", "f.maker")})`;
    const waar = q.wat === "open" ? " WHERE open > 0" : q.wat === "concept" ? " WHERE definitief IS NULL" : "", rijen = db.prepare(`${basis}${waar} ORDER BY definitief IS NOT NULL, ${q.wat === "open" ? "vervalt" : "datum DESC, volg DESC"}, gemaakt DESC LIMIT ? OFFSET ?`).all(...p, q.aantal ?? 50, q.vanaf ?? 0) as LijstRij[];
    return { items: rijen.map(kort), totaal: db.prepare(`SELECT COUNT(*) FROM (${basis}${waar})`).pluck().get(...p),
      stand: db.prepare(`SELECT COUNT(*) AS alles, COALESCE(SUM(definitief IS NULL),0) AS concepten, COALESCE(SUM(MAX(open,0)),0) AS open, COALESCE(SUM(open > 0),0) AS aantalOpen, COALESCE(SUM(CASE WHEN open > 0 AND vervalt < ? THEN open ELSE 0 END),0) AS telaat, COALESCE(SUM(open > 0 AND vervalt < ?),0) AS aantalTelaat FROM (${basis})`).get(nu, nu, ...p) };
  });

  // ───────── Jouw bedrijf ─────────
  const bedrijfBody = { naam: string(200), straat: string(200), postcode: string(20), plaats: string(100), land, kvk: string(20), btw: string(30), iban: string(50), tenaamstelling: string(70), mail: string(320), telefoon: string(50), site: string(200), kor: ja, dagen: integer(0, 365), standaardBtw: { enum: BTW_SOORTEN }, samen: { enum: ["tekst", "regel", "totaal"] }, kleur: { type: "string", pattern: "^#[0-9a-fA-F]{6}$" }, voet: string(300), volgende: string(40), jaar: { type: "string", pattern: "^\\d{4}$" } };
  const bedrijfView = (me: number, jaar = vandaag().slice(0, 4)) => { moetZaak(me); const { reeks: _r, cijfers: _c, begin: _b, beginReeks: _x, ...b } = bedrijfVan(me); return { ...b, volgende: volgende(me, jaar).nummer, compleet: !controle({ ...PROEF, bedrijf: bedrijfVan(me) }).fouten.some((f) => f.waar === "bedrijf") }; };
  app.get<{ Querystring: { jaar?: string } }>("/api/facturen/bedrijf", { schema: { querystring: object({ jaar: bedrijfBody.jaar }) } }, async (req) => bedrijfView(uid(req), req.query.jaar));
  app.put<{ Body: Partial<Bedrijf> & { volgende?: string; jaar?: string } }>("/api/facturen/bedrijf", { schema: { body: object(bedrijfBody) } }, async (req) => {
    moetZaak(uid(req)); const me = uid(req), { volgende: nummer, jaar = vandaag().slice(0, 4), ...rest } = netjes(req.body), oud = bedrijfVan(me), b: Bedrijf = { ...oud, ...rest };
    b.iban = ibanSchoon(b.iban); b.btw = btwSchoon(b.btw); b.kvk = b.kvk.replace(/[\s.]/g, "");
    if (b.iban && !ibanGoed(b.iban)) throw fail(400, "Dit IBAN klopt niet. Kijk het nog eens na.");
    if (b.btw && !btwGoed(b.btw)) throw fail(400, "Dit btw-nummer klopt niet. Het ziet eruit als NL123456789B01.");
    if (b.kvk && b.land === "NL" && !/^\d{8}$/.test(b.kvk)) throw fail(400, "Een KVK-nummer heeft acht cijfers.");
    if (nummer && nummer !== volgende(me, jaar, oud).nummer) {
      const n = leesNummer(nummer, jaar); if (!n) throw fail(400, "Een factuurnummer eindigt op cijfers, zoals 2027-0001.");
      Object.assign(b, n);
      const wordt = volgende(me, jaar, b).nummer; if (wordt !== nummer) throw fail(409, `Dat nummer is al geweest. Het eerste vrije nummer is ${wordt}.`);
    }
    db.transaction(() => {
      zetBedrijf(me, b);
      // Andere btw-regels gelden ook voor concepten die er al staan.
      if (b.kor !== oud.kor) herreken(db.prepare(`SELECT * FROM facturen WHERE user_id = ? AND definitief IS NULL${hier(me, "maker", "maker")}`).all(me) as Rij[], b.kor);
    })();
    return bedrijfView(me, jaar);
  });
  app.get("/api/facturen/logo", async (req, reply) => {
    const me = uid(req), l = db.prepare("SELECT jpeg FROM factuur_logos WHERE maker = ? AND sha = ?").pluck().get(maakt(me), bedrijfVan(me).logo) as string | undefined;
    if (!l) throw fail(404, "Je hebt nog geen logo"); return reply.type("image/jpeg").header("Cache-Control", "private, no-cache").send(Buffer.from(l, "base64"));
  });
  app.put<{ Body: Buffer }>("/api/facturen/logo", { bodyLimit: 10 * 1024 * 1024 }, async (req) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw fail(400, "Kies een afbeelding"); moetZaak(uid(req));
    let uit; try { uit = await sharp(req.body, { limitInputPixels: 40_000_000 }).rotate().trim().resize(680, 240, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).toColourspace("srgb").jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true }); } catch { throw fail(400, "Deze afbeelding kan ik niet lezen. Kies een png of jpg."); }
    const me = uid(req), sha = crypto.createHash("sha256").update(uit.data).digest("hex");
    db.transaction(() => { db.prepare("INSERT OR IGNORE INTO factuur_logos (maker, sha, user_id, jpeg, breed, hoog) VALUES (?,?,?,?,?,?)").run(maakt(me), sha, me, uit.data.toString("base64"), uit.info.width, uit.info.height); zetBedrijf(me, { ...bedrijfVan(me), logo: sha }); })();
    return bedrijfView(me);
  });
  // Het oude logo blijft bestaan voor de facturen waar het op staat.
  app.delete("/api/facturen/logo", async (req) => { moetZaak(uid(req)); zetBedrijf(uid(req), { ...bedrijfVan(uid(req)), logo: null }); return bedrijfView(uid(req)); });
  app.get("/api/facturen/voorbeeld.pdf", { schema: { querystring: object({ download: string(1) }) } }, async (req, reply) => {
    const me = uid(req), b = bedrijfVan(me), l = b.logo ? db.prepare("SELECT jpeg, breed, hoog FROM factuur_logos WHERE maker = ? AND sha = ?").get(maakt(me), b.logo) as { jpeg: string; breed: number; hoog: number } | undefined : undefined, datum = vandaag();
    return reply.type("application/pdf").header("Content-Disposition", 'inline; filename="voorbeeld.pdf"').header("Cache-Control", "no-store").send(maakPdf({ ...PROEF, datum, tot: datum, vervalt: dagErbij(datum, b.dagen), regels: PROEF.regels.map((r) => ({ ...r, btw: b.standaardBtw })), bedrijf: b }, l && { ...l, jpeg: Buffer.from(l.jpeg, "base64") }));
  });

  // ───────── Per klant ─────────
  const klantBody = { tav: string(200), straat: string(200), postcode: string(20), plaats: string(100), land, mail: string(320), dagen: { ...integer(0, 365), type: ["integer", "null"] }, btwSoort: { type: ["string", "null"], enum: [...BTW_SOORTEN, null] }, taal: { enum: ["nl", "en"] }, ritten: ja, kenmerk: string(200) };
  const klantView = (k: KlantRij) => ({ ...klantKeuzes(k), kvk: k.kvk, btw: k.btw, nummer: k.nummer });
  app.get<Id>("/api/klanten/:id/factuur", async (req) => klantView(klantVan(uid(req), req.params.id)));
  app.put<Id & { Body: Partial<KlantKeuzes> & { kvk?: string; btw?: string } }>("/api/klanten/:id/factuur", { schema: { body: object({ ...klantBody, kvk: string(40), btw: string(40) }) } }, async (req) => {
    const me = uid(req), k = klantVan(me, req.params.id), { kvk = k.kvk, btw = k.btw, ...rest } = netjes(req.body), n = { ...klantKeuzes(k), ...rest };
    if (btw && !btwGoed(btw)) throw fail(400, "Dit btw-nummer klopt niet. Het ziet eruit als NL123456789B01.");
    db.transaction(() => {
      db.prepare("INSERT INTO klant_factuur (klant_id, user_id, gegevens) VALUES (?,?,?) ON CONFLICT(klant_id) DO UPDATE SET gegevens = excluded.gegevens").run(k.id, me, JSON.stringify(n));
      db.prepare("UPDATE klanten SET kvk = ?, btw = ?, plaats = CASE WHEN ? <> '' THEN ? ELSE plaats END, gewijzigd = ? WHERE id = ?").run(kvk, btw ? btwSchoon(btw) : "", n.straat, `${n.straat}, ${n.postcode} ${n.plaats}`.trim(), Date.now(), k.id);
    })();
    return klantView(klantVan(me, k.id));
  });
  /** Wat staat er nog open voor deze klant? Voor het venster waarin je een factuur begint. */
  app.get<{ Querystring: { klant: string } }>("/api/facturen/open", { schema: { querystring: object({ klant: uuid }, ["klant"]) } }, async (req) => {
    const me = uid(req), k = klantVan(me, req.query.klant), items = openBron(me, k.id, "9999-12-31", true, "nl", "regel").map((x) => ({ soort: x.soort, dag: x.dag, minuten: x.soort === "uur" ? x.aantal : 0, meters: x.soort === "rit" ? x.aantal : 0, bedrag: Math.round((x.aantal * x.prijs) / PER[x.soort]) }));
    return { items, ritten: klantKeuzes(k).ritten, concept: db.prepare("SELECT id FROM facturen WHERE user_id = ? AND klant_id = ? AND definitief IS NULL AND soort = 'factuur' ORDER BY gemaakt DESC LIMIT 1").pluck().get(me, k.id) ?? null };
  });

  // ───────── Concept ─────────
  app.post<{ Body: { klant: string; tot?: string; ritten?: boolean } }>("/api/facturen", { schema: { body: object({ klant: uuid, tot: dag, ritten: ja }, ["klant"]) } }, async (req) => {
    const me = uid(req), k = klantVan(me, req.body.klant), x = klantKeuzes(k), id = crypto.randomUUID(), nu = Date.now(), maker = makerBij(me, k.id); if (req.body.tot) parseDay(req.body.tot);
    return db.transaction(() => {
      db.prepare("INSERT INTO facturen (id,user_id,maker,klant_id,dagen,kenmerk,taal,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?,?,?)").run(id, me, maker, k.id, x.dagen ?? bedrijfVan(me, maker).dagen, x.kenmerk, x.taal, nu, nu);
      if (req.body.tot && !neemOver(me, factuurVan(me, id), req.body.tot, !!req.body.ritten)) throw fail(409, "Er staan geen open uren meer voor deze klant");
      // Wat je hier kiest, staat er de volgende keer vanzelf.
      if (req.body.ritten !== undefined && req.body.ritten !== x.ritten) db.prepare("INSERT INTO klant_factuur (klant_id, user_id, gegevens) VALUES (?,?,?) ON CONFLICT(klant_id) DO UPDATE SET gegevens = json_set(gegevens, '$.ritten', json(?))").run(k.id, me, JSON.stringify({ ritten: req.body.ritten }), JSON.stringify(req.body.ritten));
      return lang(me, id);
    })();
  });
  app.get<Id>("/api/facturen/:id", async (req) => lang(uid(req), req.params.id));
  app.post<Id & { Body: { tot: string; ritten?: boolean } }>("/api/facturen/:id/uren", { schema: { body: object({ tot: dag, ritten: ja }, ["tot"]) } }, async (req) => {
    const me = uid(req), r = conceptVan(me, req.params.id); if (r.soort === "credit") throw fail(400, "Op een creditfactuur komen geen nieuwe uren");
    return db.transaction(() => { if (!neemOver(me, r, req.body.tot, !!req.body.ritten)) throw fail(409, "Er staan geen open uren meer voor deze klant"); return lang(me, r.id); })();
  });
  app.patch<Id & { Body: Wijzig }>("/api/facturen/:id", { schema: { body: object({ datum: dagLeeg, dagen: integer(0, 365), van: dagLeeg, tot: dagLeeg, kenmerk: string(200), tekst: string(4000), taal: { enum: ["nl", "en"] }, regels: list(regelSchema, 500), heropen: ja }) } }, async (req) => {
    const me = uid(req), r = conceptVan(me, req.params.id), b = req.body; for (const d of [b.datum, b.van, b.tot]) if (d) parseDay(d);
    const van = b.van === undefined ? r.van : b.van, tot = b.tot === undefined ? r.tot : b.tot; if (van && tot && van > tot) throw fail(400, "De eerste dag ligt na de laatste dag");
    return db.transaction(() => {
      if (b.regels) {
        const heeft = new Set((db.prepare("SELECT soort || ':' || ding FROM factuur_bron WHERE factuur_id = ?").pluck().all(r.id)) as string[]), houd = new Set<string>();
        // Alleen uren die al op deze factuur stonden, en elk maar bij één regel.
        const regels = regelsKlaar(b.regels).map(({ bron, ...x }) => { const mijn = [...new Set(bron)].filter((s) => heeft.has(s) && !houd.has(s)); mijn.forEach((s) => houd.add(s)); return { ...x, tekst: x.tekst.trim(), ...(mijn.length ? { bron: mijn } : {}) }; });
        laatLos(r, houd); bewaarRegels(r, regels, bedrijfVan(me, r.maker).kor);
      }
      db.prepare("UPDATE facturen SET datum=?, dagen=?, van=?, tot=?, kenmerk=?, tekst=?, taal=?, heropen=?, gewijzigd=? WHERE id=?").run(b.datum === undefined ? r.datum : b.datum, b.dagen ?? r.dagen, van, tot, b.kenmerk?.trim() ?? r.kenmerk, b.tekst?.trim() ?? r.tekst, b.taal ?? r.taal, (b.heropen ?? !!r.heropen) ? 1 : 0, Date.now(), r.id);
      return lang(me, r.id);
    })();
  });
  app.delete<Id>("/api/facturen/:id", async (req) => { const me = uid(req), r = conceptVan(me, req.params.id); db.transaction(() => { laatLos(r); db.prepare("DELETE FROM facturen WHERE id = ?").run(r.id); })(); return { ok: true }; });

  // ───────── Definitief ─────────
  /** `vandaag` is de dag bij jou, voor een factuur zonder eigen datum. */
  app.post<Id & { Body: { vandaag: string } }>("/api/facturen/:id/definitief", { schema: { body: object({ vandaag: dag }, ["vandaag"]) } }, async (req) => {
    const me = uid(req); parseDay(req.body.vandaag);
    return db.transaction(() => {
      const r = conceptVan(me, req.params.id), datum = r.datum ?? req.body.vandaag, s = stukVan({ ...r, datum }), c = controle(s); if (c.fouten.length) throw fail(400, c.fouten[0].tekst);
      if (r.soort === "credit") { const o = db.prepare(`${LIJST} WHERE f.id = ?`).get(r.credit_van) as LijstRij; if (r.incl > o.incl - o.gecrediteerd) throw fail(400, "Je kunt niet meer crediteren dan er op de factuur stond"); }
      const maker = makerVoor(me, r.maker), n = volgende(me, datum.slice(0, 4), s.bedrijf, maker);
      db.prepare("UPDATE facturen SET maker=?, nummer=?, reeks=?, volg=?, datum=?, vervalt=?, tot=COALESCE(tot, ?), kop=?, definitief=?, gewijzigd=? WHERE id=?").run(maker, n.nummer, n.reeks, n.volg, datum, dagErbij(datum, r.dagen), datum, JSON.stringify({ bedrijf: s.bedrijf, aan: s.aan }), Date.now(), Date.now(), r.id);
      vanzelfErop(me, r.klant_id, "factuur", r.id);
      if (r.soort === "credit" && r.heropen) laatLos({ id: r.credit_van! });
      return lang(me, r.id);
    })();
  });
  app.post<Id>("/api/facturen/:id/credit", async (req) => {
    const me = uid(req), r = factuurVan(me, req.params.id); if (!r.definitief || r.soort === "credit") throw fail(400, "Alleen een definitieve factuur kun je crediteren");
    const al = db.prepare("SELECT id FROM facturen WHERE credit_van = ? AND definitief IS NULL").pluck().get(r.id) as string | undefined; if (al) return lang(me, al);
    if ((db.prepare(`${LIJST} WHERE f.id = ?`).get(r.id) as LijstRij).gecrediteerd >= r.incl) throw fail(409, "Deze factuur is al helemaal gecrediteerd");
    const id = crypto.randomUUID(), nu = Date.now(), regels = regelsVan(r).map(({ bron: _, ...x }) => x), heeft = !!db.prepare("SELECT 1 FROM factuur_bron WHERE factuur_id = ? LIMIT 1").get(r.id);
    return db.transaction(() => {
      db.prepare("INSERT INTO facturen (id,user_id,maker,klant_id,soort,dagen,van,tot,kenmerk,taal,credit_van,heropen,gemaakt,gewijzigd) VALUES (?,?,?,?,'credit',0,?,?,?,?,?,?,?,?)").run(id, me, makerVoor(me, r.maker), r.klant_id, r.van, r.tot, r.kenmerk, r.taal, r.id, heeft ? 1 : 0, nu, nu);
      bewaarRegels({ id }, regels, bedrijfVan(me, r.maker).kor); return lang(me, id);
    })();
  });
  app.post<Id & { Body: { dag: string; bedrag?: number } }>("/api/facturen/:id/betaald", { schema: { body: object({ dag, bedrag: integer(1, 1e11) }, ["dag"]) } }, async (req) => {
    const me = uid(req), r = factuurVan(me, req.params.id); parseDay(req.body.dag); if (!r.definitief || r.soort === "credit") throw fail(400, "Deze factuur is nog niet definitief");
    return db.transaction(() => {
      const open = (db.prepare(`${LIJST} WHERE f.id = ?`).get(r.id) as LijstRij).open, bedrag = req.body.bedrag ?? open; if (bedrag <= 0) throw fail(409, "Deze factuur is al betaald");
      db.prepare("INSERT INTO factuur_betalingen (id,user_id,factuur_id,dag,bedrag,gemaakt) VALUES (?,?,?,?,?,?)").run(crypto.randomUUID(), me, r.id, req.body.dag, bedrag, Date.now()); return lang(me, r.id);
    })();
  });
  /** Verstuurd met de mail, of als je hem zelf op een andere manier stuurde. Met `herinnering` telt hij als herinnering. */
  app.post<Id & { Body: { dag: string; herinnering?: boolean } }>("/api/facturen/:id/verstuurd", { schema: { body: object({ dag, herinnering: ja }, ["dag"]) } }, async (req) => {
    const me = uid(req), r = factuurVan(me, req.params.id); parseDay(req.body.dag); if (!r.definitief) throw fail(400, "Deze factuur is nog niet definitief");
    db.transaction(() => {
      if (req.body.herinnering) db.prepare("INSERT INTO factuur_herinneringen (id,user_id,factuur_id,dag,gemaakt) VALUES (?,?,?,?,?)").run(crypto.randomUUID(), me, r.id, req.body.dag, Date.now());
      db.prepare("UPDATE facturen SET verstuurd = COALESCE(verstuurd, ?), gewijzigd = ? WHERE id = ?").run(Date.now(), Date.now(), r.id);
    })();
    return lang(me, r.id);
  });
  app.delete<{ Params: { id: string } }>("/api/factuur-betalingen/:id", async (req) => {
    const f = db.prepare("SELECT factuur_id FROM factuur_betalingen WHERE id = ? AND user_id = ?").pluck().get(req.params.id, uid(req)) as string | undefined; if (!f) throw fail(404, "Deze betaling bestaat niet meer");
    db.prepare("DELETE FROM factuur_betalingen WHERE id = ?").run(req.params.id); return lang(uid(req), f);
  });

  const naam = (r: Rij, soort: string) => `${(r.nummer ?? "concept").replace(/[^\w.-]/g, "-")}.${soort}`;
  app.get<Id & { Querystring: { download?: string } }>("/api/facturen/:id/pdf", { schema: { querystring: object({ download: string(1) }) } }, async (req, reply) => {
    const r = factuurVan(uid(req), req.params.id), pdf = await pdfOfOud(r);
    return reply.type("application/pdf").header("Content-Disposition", `${req.query.download ? "attachment" : "inline"}; filename="${naam(r, "pdf")}"`).header("Cache-Control", "private, no-store").send(pdf);
  });
  app.get<Id>("/api/facturen/:id/efactuur", async (req, reply) => {
    const r = factuurVan(uid(req), req.params.id); if (!r.definitief) throw fail(409, "Een e-factuur is er zodra de factuur definitief is"); if (oudVan(r.id)) throw fail(409, "Van een factuur uit een ander programma maken we geen e-factuur");
    return reply.type("application/xml; charset=utf-8").header("Content-Disposition", `attachment; filename="${naam(r, "xml")}"`).header("Cache-Control", "private, no-store").send(maakUbl(stukVan(r), pdfVan(r)));
  });
}

zoekbron({ soort: "facturen", zakelijk: true, titel: "Facturen", icoon: "bon", zoek(me, woorden, aantal, vanaf) {
  if (!onderdeelAan("werk", me) || !getUser(me)) return { totaal: 0, items: [] };
  const raak = (db.prepare(`SELECT f.id, f.nummer, f.datum, f.kenmerk, f.incl, f.regels, k.naam FROM facturen f JOIN klanten k ON k.id = f.klant_id WHERE f.user_id = ? AND f.nummer IS NOT NULL${hier(me, "maker", "f.maker")} ORDER BY f.datum DESC, f.volg DESC`).all(me) as { id: string; nummer: string; datum: string; kenmerk: string; incl: number; regels: string; naam: string }[])
    .filter((f) => { const t = plat(`${f.nummer} ${f.naam} ${f.kenmerk} ${(f.incl / 100).toFixed(2).replace(".", ",")} ${(JSON.parse(f.regels) as Regel[]).map((r) => r.tekst).join(" ")}`); return woorden.every((w) => t.includes(w)); });
  return { totaal: raak.length, items: raak.slice(vanaf, vanaf + aantal).map((f) => ({ id: f.id, titel: f.nummer, sub: `${f.naam} · ${f.datum}`, naar: `#werk/factuur/${f.id}` })) };
} });
