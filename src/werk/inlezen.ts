/**
 * Klanten overnemen uit een lijst van een ander programma, zoals Excel, Exact Online of Moneybird: een csv met een kop erboven. We herkennen
 * de kolommen aan hun naam, laten eerst zien wat eruit komt en bewaren pas daarna. Wie er al is, blijft; daar vullen we alleen aan wat leeg is.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { object } from "../apiContract.js";
import { db } from "../db.js";
import { klantKeuzes } from "../facturen/index.js";
import { btwGoed, btwSchoon, type KlantKeuzes } from "../facturen/rekenen.js";
import { leesCsv } from "../inkoop/overzetten.js";
import { plat } from "../zoeken.js";
import { blocked, fail, werkSetup } from "./basis.js";
import { moetZaak, zetZaak } from "../omgevingen/zaken.js";
import { adressenVan, alleKlanten, MAX_KLANTEN, schoneAdressen, type KlantRij } from "./klanten.js";

const KOLOMMEN = {
  naam: /^(?:bedrijfsnaam|bedrijf|naam|klantnaam|klant|relatienaam|relatie|organisatie|companyname|company|name|customername|customer|accountname)$/,
  voor: /^(?:voornaam|firstname)$/, tussen: /^(?:tussenvoegsel|tussenvoegsels)$/, achter: /^(?:achternaam|lastname|surname)$/, tav: /^(?:contactpersoon|contact|tav|contactperson|contactname|attention)$/,
  mail: /^(?:email|emailadres|emailaddress|mail|mailadres|factuuremail|emailfactuur|emailfacturen|sendinvoicestoemail)$/, telefoon: /^(?:telefoon|telefoonnummer|tel|mobiel|phone|phonenumber|mobile)$/,
  straat: /^(?:straat|adres|adresregel1|adres1|straatnaam|factuuradres|address|address1|addressline1|street|streetaddress)$/, huisnummer: /^(?:huisnummer|huisnr|nr|housenumber)$/, toevoeging: /^(?:toevoeging|huisnummertoevoeging)$/, postcode: /^(?:postcode|zipcode|zip|postalcode)$/, plaats: /^(?:plaats|woonplaats|stad|plaatsnaam|city|town)$/, land: /^(?:land|landcode|country|countrycode)$/,
  kvk: /^(?:kvk|kvknummer|kvknr|kamervankoophandel|chamberofcommerce|cocnumber)$/, btw: /^(?:btwnummer|btwnr|btwid|btwidentificatienummer|vatnumber|taxnumber|vatid)$/, nummer: /^(?:klantnummer|klantnr|relatienummer|relatiecode|debiteurnummer|debiteurennummer|code|customernumber|customerid|accountcode)$/,
};
type Kolom = keyof typeof KOLOMMEN;
const LANDEN: [RegExp, string][] = [[/^(?:nederland|netherlands|the netherlands|holland)$/, "NL"], [/^belgi/, "BE"], [/^(?:duitsland|germany|deutschland)$/, "DE"], [/^(?:frankrijk|france)$/, "FR"], [/^(?:luxemburg|luxembourg)$/, "LU"], [/^(?:verenigd koninkrijk|united kingdom|engeland|great britain|uk)$/, "GB"], [/^(?:spanje|spain)$/, "ES"], [/^(?:itali|italy)/, "IT"], [/^(?:oostenrijk|austria)$/, "AT"], [/^(?:verenigde staten|united states|usa)$/, "US"]];
const landVan = (s: string) => (s === "UK" ? "GB" : /^[a-z]{2}$/i.test(s) ? s.toUpperCase() : LANDEN.find(([re]) => re.test(s.toLowerCase()))?.[1] ?? "");

export interface Nieuw { naam: string; persoon: boolean; adressen: string[]; telefoon: string; kvk: string; btw: string; nummer: string; factuur: Partial<KlantKeuzes> }
/** Een programma scheidt met puntkomma's, komma's of tabs: wat het vaakst in de kop staat. */
export function leesKlanten(tekst: string): { klanten: Nieuw[]; zonderNaam: number; kolommen: string[]; over: string[] } {
  const kopregel = tekst.replace(/^\ufeff/, "").split("\n", 1)[0], tel = (c: string) => kopregel.split(c).length, scheiding = [";", ",", "\t"].sort((a, b) => tel(b) - tel(a))[0];
  const [kop = [], ...rijen] = leesCsv(tekst, scheiding), plek = new Map<Kolom, number>(), over: string[] = [];
  kop.forEach((k, i) => { const n = plat(k).replace(/[^a-z0-9]/g, ""), soort = (Object.keys(KOLOMMEN) as Kolom[]).find((s) => KOLOMMEN[s].test(n)); if (soort && !plek.has(soort)) plek.set(soort, i); else if (k.trim()) over.push(k.trim().slice(0, 60)); });
  if (!plek.has("naam") && !plek.has("achter")) throw fail(400, "We zien geen kolom met namen. Zet boven de lijst een kop, zoals Naam, E-mail, Adres, Postcode en Plaats, en bewaar hem als csv.");
  let zonderNaam = 0; const klanten: Nieuw[] = [];
  for (const r of rijen) {
    const v = (k: Kolom, max = 200) => (r[plek.get(k) ?? -1] ?? "").replace(/^'(?=[=+\-@])/, "").replace(/[\0-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max), mens = [v("voor"), v("tussen"), v("achter")].filter(Boolean).join(" ").slice(0, 200), naam = v("naam") || mens;
    if (!naam) { if (r.some((x) => x.trim())) zonderNaam++; continue; }
    const adressen = v("mail", 1000).split(/[\s,;]+/).flatMap((a) => { try { return a.startsWith("@") ? [] : schoneAdressen([a]); } catch { return []; } }).slice(0, 10), btw = btwSchoon(v("btw", 40)), land = landVan(v("land"));
    klanten.push({ naam: naam.normalize("NFC"), persoon: !v("naam"), adressen, telefoon: v("telefoon", 60), kvk: v("kvk", 40).replace(/[\s.]/g, ""), btw: /\d/.test(btw) && btwGoed(btw) ? btw : "", nummer: v("nummer", 60),
      factuur: { straat: [v("straat"), v("huisnummer", 20), v("toevoeging", 20)].filter(Boolean).join(" ").slice(0, 200), postcode: v("postcode", 20), plaats: v("plaats", 100), ...(land ? { land } : {}), ...(adressen[0] ? { mail: adressen[0] } : {}), tav: v("tav") || (v("naam") ? mens : "") } });
  }
  return { klanten, zonderNaam, kolommen: [...plek.keys()], over };
}

type Bekend = Pick<KlantRij, "id" | "naam" | "kvk" | "btw"> & { adressen: string[] };
const zelfde = (l: Bekend[], n: Nieuw) => l.find((k) => (n.btw && btwSchoon(k.btw) === n.btw) || (n.kvk && k.kvk.replace(/[\s.]/g, "") === n.kvk) || n.adressen.some((a) => k.adressen.includes(a))) ?? l.find((k) => plat(k.naam) === plat(n.naam));
function vulAan(me: number, id: string, n: Nieuw, nu: number) {
  const k = db.prepare("SELECT * FROM klanten WHERE id = ? AND user_id = ?").get(id, me) as KlantRij, oud = klantKeuzes(k), f = n.factuur;
  // Een adres hoort bij elkaar: of helemaal uit de lijst, of zoals het was.
  const adres = !oud.straat && !oud.postcode && f.straat ? { straat: f.straat, postcode: f.postcode ?? "", plaats: f.plaats ?? "", ...(f.land ? { land: f.land } : {}) } : {}, nieuw = { ...oud, ...adres, tav: oud.tav || (f.tav ?? ""), mail: oud.mail || (f.mail ?? "") };
  const p = nieuw.straat ? `${nieuw.straat}, ${nieuw.postcode} ${nieuw.plaats}`.trim() : f.plaats ?? "";
  if (JSON.stringify(nieuw) !== JSON.stringify(oud)) db.prepare("INSERT INTO klant_factuur (klant_id, user_id, gegevens) VALUES (?,?,?) ON CONFLICT(klant_id) DO UPDATE SET gegevens = excluded.gegevens").run(id, me, JSON.stringify(nieuw));
  db.prepare("UPDATE klanten SET telefoon = CASE telefoon WHEN '' THEN ? ELSE telefoon END, plaats = CASE plaats WHEN '' THEN ? ELSE plaats END, kvk = CASE kvk WHEN '' THEN ? ELSE kvk END, btw = CASE btw WHEN '' THEN ? ELSE btw END, nummer = CASE nummer WHEN '' THEN ? ELSE nummer END, gewijzigd = ? WHERE id = ?").run(n.telefoon, p, n.kvk, n.btw, n.nummer, nu, id);
}

export function inleesRoutes(app: FastifyInstance) {
  werkSetup(app);
  /** Zonder `bewaar` alleen kijken: er verandert dan niets. */
  app.post<{ Body: { tekst: string; bewaar?: boolean } }>("/api/klanten-inlezen", { bodyLimit: 6 * 1024 ** 2, schema: { body: object({ tekst: { type: "string", minLength: 1, maxLength: 4_000_000 }, bewaar: { type: "boolean" } }, ["tekst"]) } }, async (req) => {
    moetZaak(uid(req)); const me = uid(req), l = leesKlanten(req.body.tekst), nu = Date.now(); if (!l.klanten.length) throw fail(400, "In deze lijst staan geen klanten.");
    const why = blocked(); if (req.body.bewaar && why) throw fail(503, why);
    return db.transaction(() => {
      const bekend: Bekend[] = alleKlanten(me).map((k) => ({ id: k.id, naam: k.naam, kvk: k.kvk, btw: k.btw, adressen: adressenVan(k) })), vooraf = new Set(bekend.map((k) => k.id)), nieuw: Nieuw[] = [], er = new Set<string>(); let dubbel = 0;
      for (const n of l.klanten) {
        const k = zelfde(bekend, n); if (k) { if (vooraf.has(k.id)) er.add(k.id); else dubbel++; if (req.body.bewaar) vulAan(me, k.id, n, nu); continue; }
        const id = crypto.randomUUID(); bekend.push({ id, naam: n.naam, kvk: n.kvk, btw: n.btw, adressen: n.adressen }); nieuw.push(n);
        if (bekend.length > MAX_KLANTEN) throw fail(400, `Je kunt hooguit ${MAX_KLANTEN} klanten bewaren`);
        if (!req.body.bewaar) continue;
        db.prepare("INSERT INTO klanten (id,user_id,naam,soort,adressen,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?)").run(id, me, n.naam, n.persoon ? "persoon" : "bedrijf", JSON.stringify(n.adressen), nu, nu); zetZaak(me, "klant", id); vulAan(me, id, n, nu);
      }
      return { nieuw: nieuw.length, bekend: er.size, dubbel, zonderNaam: l.zonderNaam, over: l.over.slice(0, 20), voorbeeld: nieuw.slice(0, 4).map((n) => ({ naam: n.naam, sub: [n.adressen[0], n.factuur.plaats].filter(Boolean).join(" · ") })) };
    })();
  });
}
