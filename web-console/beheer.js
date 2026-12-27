/** Wie de cloud beheert: de aanbieder of de klant zelf. De keuze bij het bestellen en op de wachtlijst, en later bij Abonnement (src/broker/beheerd). */
export const beheerKeuze = (aan) => `<div><label class="check"><input type="checkbox" name="beheerd"${aan ? " checked" : ""}> <span>Beheer mijn cloud voor mij</span></label>
  <p class="muted" style="margin:4px 0 0"><small>Je aanbieder houdt hem dan draaiende. Dat zit in de prijs. De herstelsleutel heb jij alleen.</small></p></div>`;

/** `b`: wat de aanbieder over het abonnement vertelt. */
export const beheerRegel = (b) => (b.beheer?.aan ? "Je aanbieder beheert je cloud" : "");

/** `g`: api, busy, fail, en `klaar` met een zin voor als het gelukt is. */
export function beheerPaneel(box, { aan, kan }, g) {
  const wat = `<ul style="margin:0;padding-left:20px"><li>Is er iets mis, dan krijgt je aanbieder bericht en zoekt uit wat er is.</li><li>Kan het niet zonder jou, dan hoor je wat je moet doen.</li><li>Het zit in de prijs van je pakket.</li></ul>`;
  box.innerHTML = `<p style="margin:0"><b>${aan ? "Je aanbieder beheert je cloud" : "Je beheert je cloud zelf"}</b></p>${aan ? wat : `<p style="margin:0">Laat je het over, dan gaat het zo:</p>${wat}`}
    <p class="muted" style="margin:0"><small>De herstelsleutel heb jij alleen. Raak je die kwijt, dan kan niemand je gegevens terughalen. Meekijken in je cloud kan alleen als jij dat toestaat.</small></p>
    ${aan || kan ? `<div><button class="btn${aan ? "" : " primary"}" id="bwissel">${aan ? "Ik beheer hem liever zelf" : "Laat mijn aanbieder beheren"}</button></div>` : ""}`;
  const knop = box.querySelector("#bwissel");
  if (knop) knop.onclick = async () => {
    try { await g.busy(knop, () => g.api("/api/dienst/beheer", { method: "POST", body: { aan: !aan } })); g.klaar(aan ? "Je beheert je cloud nu zelf." : "Je aanbieder beheert nu je cloud."); }
    catch (err) { g.fail(err); }
  };
}
