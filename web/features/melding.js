import { bijZin, maakKnop } from "/shared/probleem.js";

/**
 * Eén korte melding onderin beeld, met als het kan een knop: om het terug te draaien, of een andere (`naam`). Een nieuwe melding vervangt de vorige.
 * Ging er net iets mis waar je zelf niets aan kunt doen, dan staat "Probleem kopiëren" erbij en blijft hij langer staan.
 */
let timer;
export function melding(tekst, terug, duur = 8000, naam = "Ongedaan maken") {
  let el = document.querySelector("#melding");
  if (!el) { el = document.createElement("div"); el.id = "melding"; el.setAttribute("role", "status"); document.body.append(el); }
  clearTimeout(timer); el.hidden = false;
  const t = document.createElement("span"); t.className = "grow"; t.textContent = tekst; el.replaceChildren(t);
  const probleem = !terug && bijZin(tekst);
  if (terug) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = naam; el.append(b);
    b.onclick = async () => { clearTimeout(timer); el.hidden = true; try { await terug(); } catch (err) { melding(err.message); } };
  } else if (probleem) { const b = maakKnop(probleem); b.className = ""; el.append(b); duur = Math.max(duur, 20_000); }
  timer = setTimeout(() => { el.hidden = true; }, duur);
}
