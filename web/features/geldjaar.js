// Je jaar binnen Geld (src/geld/jaar.ts): omzet, kosten, wat elke klant opleverde en wat je nog moet nakijken.
import { icoon } from "/shared/iconen.js";
import { euro, uurTekst } from "/shared/werkgetallen.js";

const heel = (c) => (c / 100).toLocaleString("nl-NL", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
export function createGeldJaar({ api, esc, rij, venster, dlg, ga, teken, probeer, titel, vandaag }) {
  let jaar = null, j = null;
  const veel = (n, een, meer) => (n === 1 ? een : meer);
  function klanten(vanaf = 0) {
    const n = 6, deel = j.klanten.slice(vanaf, vanaf + n);
    venster(`<h3>Per klant in ${j.jaar}</h3><ul class="file-list" id="jaarKlanten">${deel.map((k) => rij(`data-klant="${k.id}"`, esc(k.naam), [k.minuten ? `${uurTekst(k.minuten)} uur` : "", k.uurtarief ? `${euro(k.uurtarief)} per uur` : "", k.dagen === null ? "" : k.dagen === 1 ? "betaalt in één dag" : `betaalt in ${k.dagen} dagen`].filter(Boolean).join(", "), heel(k.omzet), "bedrijf")).join("")}</ul>
      ${j.klanten.length > n ? `<div class="files-pager"><button type="button" class="ghost" data-vanaf="${vanaf - n}" ${vanaf ? "" : "disabled"}>Vorige</button><button type="button" class="ghost" data-vanaf="${vanaf + n}" ${vanaf + n < j.klanten.length ? "" : "disabled"}>Volgende</button></div>` : ""}`);
    for (const b of dlg.querySelectorAll("[data-klant]")) b.onclick = () => { dlg.close(); ga(`klant/${b.dataset.klant}`); };
    for (const b of dlg.querySelectorAll("[data-vanaf]")) b.onclick = () => klanten(Number(b.dataset.vanaf));
  }
  return {
    begin: () => { jaar = null; },
    async scherm() {
      titel.textContent = "Je jaar"; j = await api(`/api/geld/jaar?vandaag=${vandaag()}${jaar ? `&jaar=${jaar}` : ""}`); jaar = j.jaar; const l = j.let;
      const let_ = [
        l.gaten ? rij("data-jdoe=\"gaten\"", veel(l.gaten, "Eén factuurnummer ontbreekt", `${l.gaten} factuurnummers ontbreken`), "Nummers moeten op elkaar volgen", "", "let-op") : "",
        l.concepten ? rij('data-jnaar="facturen/concept"', veel(l.concepten, "Eén factuur is nog niet definitief", `${l.concepten} facturen zijn nog niet definitief`), "", "", "tekst") : "",
        l.uren ? rij('data-jnaar="facturen"', "Uren zonder factuur", "", uurTekst(l.uren), "klok") : "", l.nakijken ? rij('data-jnaar="inkoop"', veel(l.nakijken, "Eén factuur nog nakijken", `${l.nakijken} facturen nog nakijken`), "", "", "bon") : "",
        l.btw.length ? rij('data-jnaar="btw"', "Btw-aangifte nog niet afgevinkt", l.btw.length === 1 ? `Kwartaal ${l.btw[0]}` : `Kwartalen ${l.btw.join(", ")}`, "", "kosten") : ""].join("");
      return `<div class="werk-week"><button type="button" class="ghost icoonknop" data-jgaat="-1" aria-label="Vorig jaar">${icoon("links")}</button><span class="grow"><b>${j.jaar}</b><small>${j.klaar ? "Voorbij" : "Loopt nog"}</small></span><button type="button" class="ghost icoonknop" data-jgaat="1" aria-label="Volgend jaar">${icoon("rechts")}</button></div>
        <ul class="werk-velden" id="jaarCijfers"><li class="werk-veld"><small>Omzet</small><span>${heel(j.omzet)}</span></li><li class="werk-veld"><small>Kosten</small><span>${heel(j.kosten)}</span></li><li class="werk-veld"><small>${j.winst < 0 ? "Verlies" : "Winst"}</small><span><b>${heel(Math.abs(j.winst))}</b></span></li></ul>
        <ul class="file-list" id="jaarLijst">${j.klanten.length ? rij('data-jdoe="klanten"', "Per klant", "Omzet, uren en hoe snel ze betalen", "", "personen") : ""}${let_}</ul>${let_ || !j.klaar || !(j.omzet || j.kosten) ? "" : `<p class="note">${icoon("vink")} Dit jaar is compleet.</p>`}
        <p class="muted werk-kort">Zonder btw en zonder afschrijven of aftrekposten.${l.munt ? " Facturen in vreemd geld tellen niet mee." : ""}</p>`;
    },
    tik(d) {
      if (d.jgaat) { jaar = j.jaar + Number(d.jgaat); teken(); } else if (d.jnaar) ga(d.jnaar); else if (d.jdoe === "klanten") klanten();
      else if (d.jdoe) venster("<h3>Een nummer ontbreekt</h3><p>Factuurnummers moeten zonder gaten op elkaar volgen. Maakte je een factuur in een ander programma? Bewaar die dan bij je administratie, zodat je kunt laten zien waar het nummer bleef.</p>"); else return false;
      return true;
    },
  };
}
