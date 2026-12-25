/**
 * De officiële reistoestemming voor een minderjarig kind (rijksoverheid.nl), uit René Tools. Het blanco formulier staat in
 * ../formulieren; het heeft geen eigen invulvelden, dus de plekken staan hier, in punten vanaf linksboven.
 */
import { RELATIES, relatieTussen } from "../stam/schema.js";
import { datumVoor, waarden } from "./velden.js";

export const REIS_PDF = "/kluis/formulieren/reistoestemming.pdf", BLAD = { b: 595.276, h: 841.89 };
export const ROLLEN = { kind: "Kind", begeleider1: "Begeleider", begeleider2: "Tweede begeleider", gever1: "Geeft toestemming en blijft thuis", gever2: "Tweede persoon die toestemming geeft" };
const NAMEN = { naam: "Achternaam", voornamen: "Voornamen", initialen: "Voorletters", geboortedatum: "Geboortedatum", geboorteplaats: "Geboorteplaats", bsn: "BSN", nationaliteit: "Nationaliteit", document: "Documentnummer", geldig: "Document geldig tot", relatie: "Relatie tot het kind", adres: "Adres", postcode: "Postcode", plaats: "Woonplaats", instelling: "Naam instelling", telefoon: "Telefoon" };
const H = 11.339;
/** Alle velden: { id, label, blad, x, y, b, h, rol, wat }. Een veld kan uit meer vakken bestaan (postcode). */
export function reisVelden() {
  const uit = [], erbij = (id, label, blad, x, y, b, h = H, meer = {}) => uit.push({ id, label, blad, x, y, b, h, soort: "tekst", waarde: "", ...meer });
  erbij("van", "Eerste reisdag", 0, 187.1, 135, 56.7, 12.5); erbij("tot", "Laatste reisdag", 0, 304, 135, 56.7, 12.5);
  const rol = (r, x, b, rijen, naam) => rijen.forEach(([wat, y, br = b, dx = 0]) => erbij(`${r}-${wat}`, `${NAMEN[wat]} (${naam})`, 0, x + dx, y, br, H, { rol: r, wat }));
  rol("kind", 206.9, 328.8, [["naam", 178.1], ["voornamen", 192.1], ["geboortedatum", 206, 56.7], ["geboorteplaats", 206, 264.2, 64.6], ["bsn", 220.1], ["nationaliteit", 234.1], ["document", 253.1], ["geldig", 272, 56.7]], "kind");
  erbij("alleen-ja", "Kind reist alleen: ja", 0, 207, 290, 8, 9, { soort: "vink", groep: "alleen" }); erbij("alleen-nee", "Kind reist alleen: nee", 0, 239.5, 290, 8, 9, { soort: "vink", groep: "alleen" });
  for (const [n, x] of [[1, 206.9], [2, 377]]) {
    rol(`begeleider${n}`, x, 158.7, [["naam", 356], ["initialen", 370], ["geboortedatum", 383.9, 56.7], ["geboorteplaats", 398], ["bsn", 412], ["nationaliteit", 426], ["document", 440], ["geldig", 464, 56.7], ["relatie", 478]], `begeleider ${n}`);
    rol(`gever${n}`, x, 158.7, [["naam", 537.1], ["initialen", 551.1], ["geboortedatum", 565, 56.7], ["geboorteplaats", 579.1], ["bsn", 593.1], ["nationaliteit", 607.1], ["document", 621.1], ["geldig", 645, 56.7], ["adres", 659.1], ["postcode", 673.1, 44], ["plaats", 687.1], ["instelling", 701.1], ["telefoon", 715.1]], `toestemming ${n}`);
    uit.find((v) => v.id === `gever${n}-postcode`).delen = [[0, 25.5, 0, 4], [29.8, 14.2, 4, 6]]; // twee vakjes: cijfers en letters
    erbij(`gever${n}-teken1`, `Handtekening op blad 1 (toestemming ${n})`, 0, x, 728, 141, 26, { soort: "teken", rol: `gever${n}` });
  }
  erbij("accommodatie", "Naam familie of verblijf", 1, 206.9, 90.2, 328.8); erbij("bestemming-postcode", "Postcode bestemming", 1, 206.9, 104.1, 60.9); erbij("bestemming-plaats", "Plaats bestemming", 1, 270.9, 104.2, 264.8); erbij("land", "Land", 1, 206.9, 118.2, 328.8); erbij("bestemming-telefoon", "Telefoon bestemming", 1, 206.9, 132.2, 328.8); erbij("reisgegevens", "Reisgegevens, zoals vluchtnummer", 1, 206.9, 146.2, 328.8);
  for (const [r, y] of [["gever", 374.1], ["begeleider", 556.1]]) for (const [n, x] of [[1, 59.5], [2, 306.5]]) {
    const wie = `${r === "gever" ? "toestemming" : "begeleider"} ${n}`; erbij(`${r}${n}-teken`, `Handtekening (${wie})`, 1, x, y - 94, 141, 44, { soort: "teken", rol: `${r}${n}` }); erbij(`${r}${n}-datum`, `Datum (${wie})`, 1, x, y, 56.7, H, { rol: `${r}${n}` }); erbij(`${r}${n}-tekenplaats`, `Plaats (${wie})`, 1, x, y + 14.1, 158.7, H, { rol: `${r}${n}` });
  }
  return uit.map((v) => ({ ...v, max: v.wat === "postcode" ? 7 : 0 }));
}

/** Kloppen de gekozen mensen? Geeft een fout in gewone taal, of "". */
export function reisFout({ kind, begeleider1, begeleider2, gever1, gever2, alleen, van, tot, land }) {
  if (!kind) return "Kies het kind"; if (!alleen && !begeleider1) return "Kies wie er meegaat, of zet aan dat het kind alleen reist"; if (!gever1) return "Kies wie toestemming geeft";
  const l = [kind, ...(alleen ? [] : [begeleider1, begeleider2]), gever1, gever2].filter(Boolean); if (new Set(l).size !== l.length) return "Dezelfde persoon staat er twee keer in. Wie toestemming geeft, reist niet mee.";
  if (!van || !tot || !land) return "Vul de reisdagen en het land in"; if (van > tot) return "De laatste reisdag ligt voor de eerste"; return "";
}
/** Wie erbij hoort te staan, uit de vastgelegde relaties: ouders met gezag. Reist er één mee, dan geeft de ander toestemming. */
export function reisVoorstel(kindId, mij, mensen, relaties) {
  const ouders = mensen.filter((m) => m.id !== kindId && ["ouder", "vader", "moeder"].includes(relatieTussen(relaties, kindId, m.id)) && !relaties.some((r) => [r.velden.vanPersoon, r.velden.naarPersoon].sort().join() === [kindId, m.id].sort().join() && r.velden.status === "geengezag"));
  const mee = ouders.find((o) => o.id === mij) ?? ouders[0]; return { begeleider1: mee?.id ?? "", gever1: ouders.find((o) => o !== mee)?.id ?? "" };
}
/** De ingevulde waarden per veld. keuze = de rollen (id's), reis en `gevoelig` (document) en `bsn`. */
export function vulReis(keuze, { vind, documentVan, relaties, vandaag, mij, handtekening }) {
  const uit = new Map(), zet = (id, w) => { if (w) uit.set(id, w); };
  zet("van", datumVoor(keuze.van)); zet("tot", datumVoor(keuze.tot)); zet("land", keuze.land); zet("bestemming-plaats", keuze.plaats); zet("accommodatie", keuze.accommodatie); zet("bestemming-postcode", keuze.postcode); zet("bestemming-telefoon", keuze.telefoon); zet("reisgegevens", keuze.reisgegevens); zet(keuze.alleen ? "alleen-ja" : "alleen-nee", true);
  for (const rol of Object.keys(ROLLEN)) {
    const p = vind(keuze[rol]); if (!p || (keuze.alleen && rol.startsWith("begeleider"))) continue; const w = waarden(p, keuze.document ? documentVan(p.id) : null, vandaag);
    for (const v of reisVelden()) if (v.rol === rol && v.wat && (v.wat !== "bsn" || keuze.bsn)) {
      let x = w[v.wat]; if (v.wat === "relatie") { const r = relatieTussen(relaties, keuze.kind, p.id); x = r ? RELATIES[r] ?? "" : ""; }
      if (["geboortedatum", "geldig"].includes(v.wat) && x) x = datumVoor(x); zet(v.id, x);
    }
    // Alleen je eigen handtekening: een ander tekent zelf, op papier.
    if (p.id === mij && !rol.startsWith("kind")) { zet(`${rol}-datum`, datumVoor(vandaag)); zet(`${rol}-tekenplaats`, w.plaats); if (handtekening) { zet(`${rol}-teken`, handtekening); if (rol.startsWith("gever")) zet(`${rol}-teken1`, handtekening); } }
  }
  return uit;
}
