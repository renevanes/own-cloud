import { icoon } from "/shared/iconen.js";
import { maakBasis } from "/shared/persoonlijk.js";
import { controleer, leesbaar, zoekLinks } from "./veilig-openen/controle.js";

/** Een link nakijken voordat je hem opent. Het nakijken gebeurt op dit toestel; alleen "Waar gaat hij heen?" vraagt het de cloud. */
function maakVeilig({ root, api, esc, melding }) {
  const b = maakBasis({ root, esc }); let tekst = "", uit = null, bezig = false;
  const OORDEEL = { hoog: ["Niet openen", "Deze link heeft duidelijke kenmerken van oplichting."], midden: ["Let op", "Er is iets aan deze link dat je eerst moet nagaan."], laag: ["Geen duidelijke waarschuwing", "Kijk wel of je deze website verwacht."], geen: ["Niets verdachts gevonden", "Dat is geen garantie. Open hem alleen als je hem verwacht."] };
  const zin = (x) => {
    const m = esc(x.merk ?? ""), e = esc(x.echt ?? "");
    return { onzichtbaar: "Er staan onzichtbare tekens in de link.", apenstaart: `De link doet zich anders voor. Je komt uit op ${esc(x.host ?? "")}.`, procent: "De naam van de website is verstopt achter codes.", ipverstopt: `Het adres is een verstopt getal: ${esc(x.ip ?? "")}.`, ipintern: "Deze link gaat naar iets in je eigen netwerk.", ip: "De link gaat naar een getal in plaats van een naam.",
      http: "De verbinding is niet beveiligd.", poort: `De link gebruikt een ongewone poort: ${esc(x.poort ?? "")}.`, schuin: "Er staan verkeerde schuine strepen in de link.", alfabet: `De naam gebruikt letters uit een ander alfabet: ${esc(x.weergave ?? "")}.`, internationaal: `De naam heeft bijzondere letters: ${esc(x.weergave ?? "")}.`,
      merkvoor: `Vooraan staat het adres van ${m}, maar de website is van ${esc(x.domein ?? "")}.`, lijkt: `Dit lijkt op ${e} van ${m}, maar is het niet.`, merknaam: `De naam ${m} staat erin, maar dit is niet ${e}.`, merklijkt: `Dit lijkt op de naam ${m}, met andere tekens. Het echte adres is ${e}.`,
      verkorter: "Dit is een verkorte link. Je ziet niet waar hij heen gaat.", platform: `Iedereen kan zo'n website maken bij ${esc(x.platform ?? "")}.`, lang: `Het adres is erg lang. Het gaat om ${esc(x.domein ?? "")}.`, bestandsnaam: "Het adres ziet eruit als een bestand, maar is een website.", extensie: `Adressen op .${esc(x.tld ?? "")} worden vaak misbruikt.`, lokwoord: `Het woord "${esc(x.woord ?? "")}" komt vaak voor in valse links.`,
      app: "Deze link haalt een app op buiten de winkel om.", programma: "Deze link haalt een programma op.", archief: "Deze link haalt een ingepakt bestand op.", doorsturen: `De link stuurt je misschien door naar ${esc(x.host ?? "")}.` }[x.soort];
  };
  const kaartje = (r, i) => (!r.ok ? `<section class="ps-kaart ps-oordeel midden"><h3>${r.reden === "geen-web" ? "Dit is geen gewone weblink" : "Dit is geen geldige link"}</h3><p class="muted">${esc(r.invoer.slice(0, 200))}</p></section>`
    : `<section class="ps-kaart ps-oordeel ${r.oordeel}"><h3>${OORDEEL[r.oordeel][0]}</h3><p><b>${esc(r.domein)}</b>${r.officieel ? `<br>Dit is een adres van ${esc(r.officieel)}.` : ""}</p>${r.bevindingen.length ? `<ul class="ps-stappen">${r.bevindingen.map((x) => `<li>${zin(x)}</li>`).join("")}</ul>` : ""}<p class="muted">${OORDEEL[r.oordeel][1]}</p>
      ${r.spoor ? `<p><b>${r.spoor.stappen.length > 1 ? "Deze link gaat naar" : "Deze link stuurt niet door"}</b></p>${r.spoor.stappen.length > 1 ? `<ul class="ps-stappen">${r.spoor.stappen.slice(1).map((s) => `<li>${esc(leesbaar(new URL(s).hostname))}<small>${esc(s.slice(0, 200))}</small></li>`).join("")}</ul>` : ""}${r.spoor.titel ? `<p class="muted">${esc(r.spoor.titel)}</p>` : ""}${r.spoor.gestopt ? `<p class="note">${esc(r.spoor.gestopt)}</p>` : ""}` : ""}
      <div class="row-actions">${r.spoor ? "" : b.knop({ doe: "volg", id: String(i), icoon: "zoek", tekst: "Waar gaat hij heen?", uit: bezig })}${b.knop({ doe: "open", id: String(i), icoon: "extern", tekst: r.oordeel === "hoog" ? "Toch openen" : "Openen" })}</div></section>`);

  function teken() {
    b.teken(`${b.kop("Veilig openen")}<form class="ps-kaart"><textarea rows="${uit ? 2 : 4}" maxlength="20000" aria-label="Link of bericht" placeholder="Plak hier een link of een heel bericht">${esc(tekst)}</textarea><div class="row-actions"><button class="primary">${icoon("beveiligd")}<span>Nakijken</span></button>${uit ? b.knop({ doe: "leeg", icoon: "sluit", tekst: "Leegmaken" }) : ""}</div></form>${uit ? (uit.length ? uit.map(kaartje).join("") : `<p class="note">Er staat geen link in deze tekst.</p>`) : ""}`,
      { leeg: () => { tekst = ""; uit = null; teken(); }, volg, open });
    b.vak.querySelector("form").onsubmit = (e) => { e.preventDefault(); tekst = b.vak.querySelector("textarea").value; uit = zoekLinks(tekst).map(controleer); teken(); };
  }
  async function volg(i) {
    const lijst = uit, r = lijst[i]; bezig = true; teken();
    try {
      const spoor = await api("/api/veilig-openen/volg", { method: "POST", body: { adres: r.url } }), eind = spoor.stappen.length > 1 ? controleer(spoor.stappen.at(-1)) : null, orde = ["geen", "laag", "midden", "hoog"];
      // Het eindpunt telt mee: een nette verkorte link naar een valse bank is een valse link.
      lijst[i] = { ...r, spoor, ...(eind?.ok ? { domein: eind.domein, officieel: eind.officieel, oordeel: orde.indexOf(eind.oordeel) > orde.indexOf(r.oordeel) || r.bevindingen.every((x) => x.soort === "verkorter") ? eind.oordeel : r.oordeel, bevindingen: [...r.bevindingen.filter((x) => x.soort !== "verkorter"), ...eind.bevindingen.filter((x) => !r.bevindingen.some((y) => y.soort === x.soort))] } : {}) };
    } catch (e) { melding(e.message); }
    bezig = false; if (uit === lijst) teken();
  }
  function open(i) {
    const r = uit[i], ga = () => Object.assign(document.createElement("a"), { href: r.url, target: "_blank", rel: "noopener noreferrer" }).click(); if (r.oordeel !== "hoog") return ga();
    b.venster({ titel: "Toch openen?", html: `<p>Deze link ziet eruit als oplichting. Vul er geen wachtwoord, code of bankgegevens in.</p>`, tekst: "Toch openen", bewaar: async () => { ga(); } });
  }
  return { show: teken };
}
export const onderdeel = { maak: maakVeilig };
