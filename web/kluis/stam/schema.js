/**
 * Stamgegevens: welke soorten er zijn, welke velden ze hebben en wat daar mag staan. Dezelfde namen als in René Tools
 * (MasterSchema.java), zodat alles bij het overzetten zijn plek houdt. In de kluis is een gegeven een item met
 * { soort: "stam", type, naam, velden, gewijzigd }; `naam` is alleen gevuld als je er zelf een gaf.
 */
import { geldigeDatum, isBsn } from "../lezen/mrz.js";

export const RELATIES = { partner: "Partner", kind: "Kind", zoon: "Zoon", dochter: "Dochter", ouder: "Ouder", vader: "Vader", moeder: "Moeder", broerzus: "Broer of zus", broer: "Broer", zus: "Zus", grootouder: "Grootouder", opa: "Opa", oma: "Oma",
  kleinkind: "Kleinkind", kleinzoon: "Kleinzoon", kleindochter: "Kleindochter", oomtante: "Oom of tante", neefnicht: "Neef of nicht", schoonouder: "Schoonouder", schoonkind: "Schoonkind", zwagerschoonzus: "Zwager of schoonzus", expartner: "Ex-partner", familie: "Familie",
  vriend: "Vriend of vriendin", collega: "Collega", buur: "Buur", huisgenoot: "Huisgenoot", noodcontact: "Noodcontact", voogd: "Voogd", pupil: "Pupil", pleegouder: "Pleegouder", pleegkind: "Pleegkind", stiefouder: "Stiefouder", stiefkind: "Stiefkind", anders: "Anders" };
const OMGEKEERD = { kind: "ouder", zoon: "ouder", dochter: "ouder", ouder: "kind", vader: "kind", moeder: "kind", broer: "broerzus", zus: "broerzus", grootouder: "kleinkind", opa: "kleinkind", oma: "kleinkind", kleinkind: "grootouder", kleinzoon: "grootouder", kleindochter: "grootouder",
  oomtante: "neefnicht", schoonouder: "schoonkind", schoonkind: "schoonouder", voogd: "pupil", pupil: "voogd", pleegouder: "pleegkind", pleegkind: "pleegouder", stiefouder: "stiefkind", stiefkind: "stiefouder" };
const ZELFDE = ["partner", "expartner", "broerzus", "zwagerschoonzus", "familie", "vriend", "collega", "buur", "huisgenoot"];
/** Andersom gezien: ben ik ouder van Anna, dan is Anna kind van mij. "" = dat volgt er niet uit. */
export const omgekeerd = (r) => OMGEKEERD[r] ?? (ZELFDE.includes(r) ? r : "");
const OUDERKIND = ["kind", "zoon", "dochter", "ouder", "vader", "moeder", "stiefouder", "stiefkind", "pleegouder", "pleegkind"];
export const STATUS = { gehuwd: "Getrouwd", geregistreerd: "Geregistreerd partnerschap", samenwonend: "Samenwonend", latrelatie: "Niet samenwonend", gezag: "Met ouderlijk gezag", geengezag: "Zonder ouderlijk gezag" };
export const statussen = (r) => (r === "partner" ? ["gehuwd", "geregistreerd", "samenwonend", "latrelatie"] : OUDERKIND.includes(r) ? ["gezag", "geengezag"] : []);

export const DOCUMENTEN = { paspoort: "Paspoort", identiteitskaart: "Identiteitskaart", rijbewijs: "Rijbewijs", verblijfsdocument: "Verblijfsdocument", anders: "Ander document" };
export const GESLACHT = { M: "Man", V: "Vrouw", X: "X" };
const JANEE = { ja: "Ja", nee: "Nee" };

/** Per veld: naam, en eventueel soort (datum, mail, tel, lijst, lang) en keuzes. */
export const VELDEN = {
  naam: { naam: "Achternaam" }, voornamen: { naam: "Voornamen" }, roepnaam: { naam: "Roepnaam" }, initialen: { naam: "Voorletters" }, geboortedatum: { naam: "Geboortedatum", soort: "datum" }, geboorteplaats: { naam: "Geboorteplaats" },
  geslacht: { naam: "Geslacht", keuzes: GESLACHT }, nationaliteit: { naam: "Nationaliteit" }, bsn: { naam: "BSN", cijfers: true, gevoelig: true }, adres: { naam: "Straat en huisnummer" }, postcode: { naam: "Postcode" }, plaats: { naam: "Plaats" }, land: { naam: "Land" },
  telefoon: { naam: "Telefoon", soort: "tel" }, email: { naam: "E-mail", soort: "email" }, iban: { naam: "IBAN", gevoelig: true }, context: { naam: "Notitie", lang: true }, registratienummer: { naam: "KVK- of registratienummer" },
  documentsoort: { naam: "Soort document", keuzes: DOCUMENTEN }, document: { naam: "Documentnummer", gevoelig: true }, geldig: { naam: "Geldig tot", soort: "datum" }, afgifte: { naam: "Afgegeven op", soort: "datum" }, afgifteplaats: { naam: "Plaats van afgifte" }, uitgifteland: { naam: "Land van afgifte" },
  afgegevenDoor: { naam: "Afgegeven door" }, categorieen: { naam: "Categorieën" }, van: { naam: "Eerste dag", soort: "datum" }, tot: { naam: "Laatste dag", soort: "datum" }, alleen: { naam: "Reist alleen", keuzes: JANEE }, tweedeBegeleider: { naam: "Tweede begeleider", keuzes: JANEE },
  tweedeGever: { naam: "Tweede toestemmer", keuzes: JANEE }, accommodatie: { naam: "Verblijf" }, reisgegevens: { naam: "Vervoer en andere gegevens", lang: true },
};
/** Per soort: naam, pictogram en de velden, verdeeld over korte bladen. */
export const SOORTEN = {
  persoon: { naam: "Persoon", icoon: "persoon", bladen: [["Naam", ["roepnaam", "voornamen", "naam", "initialen", "geslacht"]], ["Geboorte", ["geboortedatum", "geboorteplaats", "nationaliteit", "bsn"]], ["Adres", ["adres", "postcode", "plaats", "land"]], ["Contact", ["telefoon", "email", "iban", "context"]]] },
  identiteit: { naam: "Document", icoon: "kaartje", bladen: [["Document", ["documentsoort", "document", "geldig", "afgifte"]], ["Afgifte", ["afgifteplaats", "uitgifteland", "afgegevenDoor", "categorieen"]]] },
  adres: { naam: "Adres", icoon: "plek", bladen: [["Adres", ["adres", "postcode", "plaats", "land"]]] },
  organisatie: { naam: "Organisatie", icoon: "bedrijf", velden: { naam: "Naam" }, bladen: [["Gegevens", ["naam", "registratienummer", "telefoon", "email"]], ["Adres", ["adres", "postcode", "plaats", "land"]]] },
  reis: { naam: "Reis", icoon: "wereld", bladen: [["Reis", ["van", "tot", "accommodatie", "telefoon"]], ["Bestemming", ["adres", "postcode", "plaats", "land"]], ["Meer", ["alleen", "reisgegevens"]]] },
  relatie: { naam: "Relatie", icoon: "personen", bladen: [] }, formulier: { naam: "Vaste gegevens", icoon: "tekst", bladen: [] },
};
/** Verwijzingen en keuzes die geen invulveld zijn. */
const VERBORGEN = ["persoon", "vanPersoon", "naarPersoon", "relatie", "status", "toelichting", "ik", "woonadres", "contact", "delen"];
export const veldNaam = (type, k) => SOORTEN[type]?.velden?.[k] ?? VELDEN[k]?.naam ?? k;
export const veldenVan = (type) => SOORTEN[type].bladen.flatMap(([, v]) => v);

/** Netjes maken en nakijken. Lege velden vallen weg. Gooit een fout met uitleg. */
export function schoonmaken(type, velden) {
  const uit = {}, mag = [...veldenVan(type), ...VERBORGEN];
  for (const [k, ruw] of Object.entries(velden)) {
    let v = String(ruw ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").replace(VELDEN[k]?.lang ? /\r/g : /\s+/g, VELDEN[k]?.lang ? "" : " ").trim(); if (!v) continue;
    if (type !== "formulier" && !mag.includes(k)) continue;
    if (v.length > (VELDEN[k]?.lang ? 2000 : 240)) throw new Error(`${veldNaam(type, k)} is te lang`);
    if (VELDEN[k]?.soort === "datum" && !geldigeDatum(v)) throw new Error(`${veldNaam(type, k)}: vul een bestaande datum in`);
    if (VELDEN[k]?.keuzes && !Object.hasOwn(VELDEN[k].keuzes, v)) throw new Error(`${veldNaam(type, k)}: kies uit de lijst`);
    if (k === "bsn") { v = v.replace(/[ .]/g, "").padStart(9, "0"); if (!isBsn(v)) throw new Error("Dit BSN klopt niet. Kijk de cijfers na."); }
    if (k === "iban") { v = v.replace(/\s/g, "").toUpperCase(); if (!isIban(v)) throw new Error("Deze IBAN klopt niet. Kijk de tekens na."); }
    if (k === "postcode") v = v.replace(/^(\d{4}) ?([a-z]{2})$/i, (_, a, b) => `${a} ${b.toUpperCase()}`);
    uit[k] = v;
  }
  if (uit.afgifte && uit.geldig && uit.afgifte > uit.geldig) throw new Error("De datum van afgifte ligt na de einddatum");
  if (type === "reis" && uit.van && uit.tot && uit.van > uit.tot) throw new Error("De laatste dag ligt voor de eerste dag");
  return uit;
}
export function isIban(s) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false; let rest = 0;
  for (const c of s.slice(4) + s.slice(0, 4)) for (const d of String(parseInt(c, 36))) rest = (rest * 10 + +d) % 97; return rest === 1;
}

const samen = (...x) => x.filter(Boolean).join(" ");
export const volledig = (p) => samen(p?.velden.voornamen || p?.velden.roepnaam, p?.velden.naam) || p?.naam || "";
export const voorletters = (v) => v.initialen || (v.voornamen ?? "").split(/[\s-]+/).filter(Boolean).map((x) => `${x[0].toUpperCase()}.`).join("");
/** Hoe een gegeven in een lijst heet; `vind` geeft een ander gegeven bij zijn nummer. */
export function naamVan(i, vind = () => null) {
  if (i.naam) return i.naam; const v = i.velden, p = (id) => { const x = vind(id); return x ? x.velden.roepnaam || (x.velden.voornamen ?? "").split(" ")[0] || naamVan(x) : ""; };
  if (i.type === "persoon") return samen(v.roepnaam || (v.voornamen ?? "").split(" ")[0], v.naam) || "Persoon zonder naam";
  if (i.type === "identiteit") return samen(DOCUMENTEN[v.documentsoort] ?? "Document", p(v.persoon));
  if (i.type === "adres") return [v.adres, v.plaats].filter(Boolean).join(", ") || "Adres";
  if (i.type === "reis") return v.plaats || v.accommodatie || v.land || "Reis";
  if (i.type === "relatie") return samen(p(v.naarPersoon), RELATIES[v.relatie]?.toLowerCase(), p(v.vanPersoon));
  return v.naam || SOORTEN[i.type]?.naam || "";
}
/** Wat `ander` van `van` is ("kind"), of "". De tweede persoon van een relatie heeft de relatie met de eerste. */
export function relatieTussen(relaties, van, ander) {
  for (const { velden: v } of relaties) { if (v.vanPersoon === van && v.naarPersoon === ander) return v.relatie; if (v.vanPersoon === ander && v.naarPersoon === van) { const o = omgekeerd(v.relatie); if (o) return o; } }
  return "";
}

export const LANG_VOORAF = 180; // dagen
export const dagenTot = (datum, nu = Date.now()) => { const d = new Date(nu); return Math.round((Date.parse(`${datum}T00:00:00Z`) - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5); };
/** Documenten die verlopen zijn of binnen een half jaar verlopen, het eerste bovenaan. */
export const verlopend = (items, nu) => items.filter((i) => i.type === "identiteit" && i.velden.geldig && dagenTot(i.velden.geldig, nu) <= LANG_VOORAF).sort((a, b) => a.velden.geldig.localeCompare(b.velden.geldig));
export function verloopTekst(datum, nu) {
  const n = dagenTot(datum, nu); if (n < 0) return "Verlopen"; if (n === 0) return "Verloopt vandaag"; if (n === 1) return "Verloopt morgen"; if (n < 60) return `Verloopt over ${n} dagen`;
  return `Verloopt over ${Math.floor(n / 30.4)} maanden`;
}
/** Wanneer de telefoon een seintje geeft: een half jaar en een maand vooraf, 's ochtends. Alleen tijdstippen, geen gegevens. */
export function wekkers(items, nu = Date.now()) {
  const uit = new Set();
  for (const i of items) if (i.type === "identiteit" && i.velden.geldig) for (const d of [LANG_VOORAF, 30]) { const [j, m, dag] = i.velden.geldig.split("-").map(Number), t = new Date(j, m - 1, dag - d, 9).getTime(); if (t > nu) uit.add(t); }
  return [...uit].sort((a, b) => a - b).slice(0, 40);
}
