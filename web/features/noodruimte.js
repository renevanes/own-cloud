import { onderdeelLink } from "/shared/onderdeellink.js";
import { bytes } from "/shared/weergave.js";

/**
 * Bij Opslag en kosten: wat je cloud doet als een server bijna helemaal vol is, en wat er op welke server gebeurde. De regel zelf staat in
 * src/cluster/noodruimte.ts (de cloud draait) en noodherstel.ts (vóór het terughalen); wat er op dit scherm komt in noodoverzicht.ts.
 */
const VAST = {
  plek: "Al je opslag staat op één plek, dus er kan niets meer veilig af.",
  stil: "Een van je opslagplaatsen gaf geen antwoord. Je cloud probeert het vanzelf opnieuw.",
  betaald: "Er staan kopieën in een goedkope klasse waar lezen geld kost, en die zijn nog niet nagekeken. Je cloud maakt die kosten niet vanzelf.",
  later: "De kopieën die vandaag zijn nagekeken klopten niet allemaal. Lezen kan geld kosten, dus je cloud gaat morgen verder met de rest.",
  kopie: "Van de rest is geen goede kopie op twee plekken gevonden, dus die blijft staan.",
  vers: "De rest was net nog open, of is te klein om in de opslag te zetten.",
};
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
const aantal = (n) => (n === 1 ? "1 groot bestand" : `${n} grote bestanden`);

function werk(s) {
  const w = s.werk; if (!w || (!s.vast && !w.aantal)) return "";
  const af = w.aantal ? `Bijna helemaal vol op ${dag(w.at)}. Eraf gehaald: ${aantal(w.aantal)}, samen ${bytes(w.bytes)}.` : `Bijna helemaal vol op ${dag(w.at)}. Er ging niets af.`;
  return s.vast ? `<p>${af} ${VAST[w.waarom] ?? VAST.kopie} Blijft dit zo, neem dan een grotere server.</p>` : `<p>${af}</p>`;
}
function herstel(s) {
  const h = s.herstel; if (!h?.aantal) return "";
  const af = `Op ${dag(h.at)} pasten je gegevens niet terug op de schijf. Eraf gehaald: ${aantal(h.aantal)}, samen ${bytes(h.bytes)}. Je cloud haalde de kopieën eerst op en vergeleek de inhoud.`;
  const plek = !h.een ? "Er bleven kopieën op twee plekken." : `Bij ${h.een} daarvan staan de kopieën in twee losse opslagplaatsen, maar op één plek. Dat mag alleen als al je opslag op één plek staat.`;
  return `<p>${af} ${plek}</p>${s.een ? `<p class="note">Bestanden die nu nog van die ene plek afhangen: ${s.een}. Valt die weg, dan ben je ze kwijt. Koppel opslag op een andere plek.</p>` : ""}`;
}

/** Leeg als deze cloud het nog niet doorgeeft. */
export function noodBlok(servers, esc) {
  if (!servers) return "";
  const lijst = servers.map((s) => [s, werk(s) + herstel(s)]).filter(([, t]) => t), aandacht = servers.filter((s) => s.vast || s.een).length;
  return `<h3 data-teken="let-op" data-state="${aandacht ? "Vraagt aandacht" : lijst.length ? "Is gebeurd" : "Niet nodig geweest"}">Als een server bijna helemaal vol is</h3>
    <p>Is er minder dan 5% vrij, of past er geen volledige back-up meer op? Dan gaan er grote bestanden af die een dag niet open waren, anders kan je cloud niet verder werken. Dat geldt voor elke server, ook als hij niet meedoet, of als vanzelf ruimte maken uit staat of op eerst vragen.</p>
    <p class="muted">Een bestand gaat er pas af als er op twee plekken een goede kopie staat. Kan er niets af, dan blijft alles staan en meldt Gezondheid het.</p>
    ${lijst.map(([s, t]) => `<h4><a href="${onderdeelLink(s.id)}">${esc(s.naam)}</a></h4>${t}`).join("")}`;
}
