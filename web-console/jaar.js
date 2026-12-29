// Per maand of een jaar vast, als de aanbieder dat aanbiedt (src/broker/prijs/jaar.ts).
import { day, eurStr } from "./basis.js";

/** De keuze bij het bestellen. Leeg als dit pakket alleen per maand kan. */
export function jaarKeuze(p, vast) {
  if (!p?.jaar) return "";
  const maand = eurStr(p.monthly);
  return `<fieldset class="radios onder" aria-label="Hoe lang">
    <label class="check pakket"><input type="radio" name="termijn" value="maand"${vast ? "" : " checked"}><span><b>Per maand</b> · ${maand} per maand<small>Elke maand opzegbaar.</small></span></label>
    <label class="check pakket"><input type="radio" name="termijn" value="jaar"${vast ? " checked" : ""}><span><b>Een jaar vast</b> · ${eurStr(p.jaar)} per maand<small>Je betaalt nu ${eurStr({ value: p.jaar.totaal })} voor twaalf maanden. Tussentijds stoppen kan niet en je krijgt geen geld terug. Na het jaar betaal je ${maand} per maand en kun je elke maand opzeggen.</small></span></label></fieldset>`;
}

/** In het abonnement: tot wanneer het jaar loopt en wat er daarna gebeurt. */
export const jaarRegel = (b) => (b.jaar ? `<p class="note" style="margin:0">Je hebt een jaar vast tot ${day(b.jaar.tot)} en betaalde daarvoor ${eurStr({ value: b.jaar.totaal })}. ${b.status === "cancelled" ? "Je hebt opgezegd, dus daarna stopt het." : `Daarna betaal je ${eurStr(b.bundle.monthly)} per maand en kun je elke maand opzeggen. Heb je eerder meer nodig, vraag het dan bij Hulp vragen.`}</p>` : "");

/** Wat er in de vraag staat als iemand tijdens het jaar opzegt. */
export const jaarOpzeggen = (b) => `Je abonnement opzeggen?\n\nJe jaar loopt door tot ${day(b.jaar.tot)}. Tot die dag blijft alles werken, en je krijgt geen geld terug. Daarna blijft je cloud nog 30 dagen staan. In die tijd kun je je bedenken, of alles downloaden wat je wilt houden. Daarna wissen we hem.`;
