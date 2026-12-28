/**
 * Van een bestelling naar een klant, een offerte of een factuur. Van buiten komt er nooit vanzelf een klant bij: dat gebeurt pas als jij iets
 * met de bestelling doet. Het mailadres is door niemand nagekeken. Lijkt het van een klant te zijn die je al hebt, dan kies jij of dat klopt.
 */
import crypto from "node:crypto";
import { db } from "../db.js";
import { klantKeuzes, maakConcept, makerBij } from "../facturen/index.js";
import { streek } from "../taal/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { maakOfferte } from "../offertes/index.js";
import { makerVoor, meerZaken, zaakVanMaker, zetZaak } from "../omgevingen/zaken.js";
import { fail } from "../werk/basis.js";
import { adressenVan, alleKlanten, klantBij, klantVan, MAX_KLANTEN, schoneAdressen, type KlantRij } from "../werk/klanten.js";
import { antwoordTekst, kaal } from "./formulier.js";
import { vastVan, type Rij } from "./opslag.js";

/** Klanten van het bedrijf waar het formulier bij hoort. */
const klantenBij = (r: Rij) => { const l = alleKlanten(r.user_id, true); return meerZaken(r.user_id).length ? l.filter((k) => makerBij(r.user_id, k.id) === makerVoor(r.user_id, r.maker)) : l; };
export const gekoppeld = (r: Rij) => (r.klant_id ? db.prepare("SELECT * FROM klanten WHERE id = ? AND user_id = ?").get(r.klant_id, r.user_id) as KlantRij | undefined : undefined);
/** Een klant die dit misschien is, omdat het mailadres klopt. */
export const lijktOp = (r: Rij) => (gekoppeld(r) ? undefined : klantBij(klantenBij(r), r.mail));

/** Een nieuwe klant met alles wat iemand invulde. */
function maakKlant(r: Rij): string {
  const me = r.user_id, v = vastVan(r), id = crypto.randomUUID(), nu = Date.now();
  if ((db.prepare("SELECT COUNT(*) FROM klanten WHERE user_id = ?").pluck().get(me) as number) >= MAX_KLANTEN) throw fail(400, `Je kunt hooguit ${MAX_KLANTEN} klanten bewaren`);
  // Hoort het adres al bij een ander, dan blijft het daar: anders komt zijn mail bij twee klanten.
  let adressen: string[] = []; try { adressen = schoneAdressen([r.mail]).filter((a) => !klantenBij(r).some((k) => adressenVan(k).includes(a))); } catch { /* geen adres waar we mail aan herkennen */ }
  db.prepare("INSERT INTO klanten (id,user_id,naam,soort,adressen,telefoon,plaats,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?,?,?)").run(id, me, v.bedrijf || r.naam, v.bedrijf ? "bedrijf" : "persoon", JSON.stringify(adressen), v.telefoon, v.straat ? `${v.straat}, ${v.postcode} ${v.plaats}` : "", nu, nu);
  zetZaak(me, "klant", id, zaakVanMaker(me, makerVoor(me, r.maker))?.id);
  db.prepare("INSERT INTO klant_factuur (klant_id, user_id, gegevens) VALUES (?,?,?)").run(id, me, JSON.stringify({ ...klantKeuzes(klantVan(me, id)), tav: v.bedrijf ? r.naam : "", mail: r.mail, taal: v.taal, ...(v.straat ? { straat: v.straat, postcode: v.postcode, plaats: v.plaats } : {}) }));
  return id;
}
/** Wat iemand koos en schreef, voor in het dossier van de klant en onder een offerte. */
export function inWoorden(r: Rij): string {
  const v = vastVan(r), taal = streek(v.taal);
  return [...v.regels.map((x) => `${(x.aantal / 1e4).toLocaleString(taal)} × ${x.tekst}`), ...v.vragen.map((q, n) => { const a = antwoordTekst(q, v.antwoorden[n], taal); return a && `${q.tekst}: ${a}`; }), v.opmerking].filter(Boolean).join("\n");
}
/**
 * Bij welke klant hoort dit? `klant` is er een die je koos, null is een nieuwe. Niets: de klant die er al bij hoort, en anders een nieuwe, maar
 * niet als het mailadres van een bestaande klant is: dan moet jij kiezen (409). Bij een bestaande klant staan de offerte en factuur niet vanzelf
 * op de pagina van de bestelling. Zo krijgt iemand die zich als jouw klant voordoet nooit diens adres te zien.
 */
export function koppelKlant(r: Rij, klant?: string | null): string {
  const al = gekoppeld(r); if (al && (klant === undefined || klant === al.id)) return al.id;
  if (r.offerte_id || r.factuur_id) throw fail(409, "Bij deze bestelling staat al een offerte of factuur. De klant kan niet meer anders.");
  const op = lijktOp(r); if (klant === undefined && op) throw fail(409, `Dit mailadres is van ${op.naam}. Kies eerst of het om deze klant gaat.`);
  const id = klant ? klantVan(r.user_id, klant).id : maakKlant(r), nu = Date.now(), t = taalVoor(r.user_id);
  if (klant && meerZaken(r.user_id).length && makerBij(r.user_id, id) !== makerVoor(r.user_id, r.maker)) throw fail(400, "Deze klant hoort bij een ander bedrijf dan het formulier");
  db.prepare("UPDATE bestellingen SET klant_id = ?, toon = ?, gewijzigd = ? WHERE id = ?").run(id, klant ? 0 : 1, nu, r.id);
  db.prepare("INSERT INTO klant_contact (id,user_id,klant_id,moment,soort,tekst,gemaakt) VALUES (?,?,?,?,'bericht',?,?)").run(crypto.randomUUID(), r.user_id, id, r.gemaakt, `${vertaalBericht(t, r.soort === "aanvraag" ? "Aanvraag via je formulier" : "Bestelling via je formulier", { los: true })}: ${r.nummer}\n${inWoorden(r)}`.slice(0, 5000), nu);
  return id;
}
const bestaat = (tabel: "offertes" | "facturen", id: string | null, me: number) => (id && db.prepare(`SELECT 1 FROM ${tabel} WHERE id = ? AND user_id = ?`).get(id, me) ? id : null);
export const offerteVan = (r: Rij) => bestaat("offertes", r.offerte_id, r.user_id);
export const factuurVan = (r: Rij) => bestaat("facturen", r.factuur_id, r.user_id);
const verder = (r: Rij) => db.prepare("UPDATE bestellingen SET status = CASE WHEN status IN ('nieuw','verdacht') THEN 'bezig' ELSE status END, gewijzigd = ? WHERE id = ?").run(Date.now(), r.id);

/** Een concept met precies wat er besteld is. Is het er al, dan die. */
export function naarFactuur(r: Rij, klant?: string | null): string {
  const al = factuurVan(r); if (al) return al;
  return db.transaction(() => {
    const id = maakConcept(r.user_id, koppelKlant(r, klant), { regels: kaal(vastVan(r).regels), kenmerk: vastVan(r).kenmerk || r.nummer }); db.prepare("UPDATE bestellingen SET factuur_id = ? WHERE id = ?").run(id, r.id); verder(r); return id;
  })();
}
export function naarOfferte(r: Rij, klant?: string | null): string {
  const al = offerteVan(r); if (al) return al;
  return db.transaction(() => {
    const id = maakOfferte(r.user_id, koppelKlant(r, klant), { regels: kaal(vastVan(r).regels), kenmerk: vastVan(r).kenmerk || r.nummer }); db.prepare("UPDATE bestellingen SET offerte_id = ? WHERE id = ?").run(id, r.id); verder(r); return id;
  })();
}
