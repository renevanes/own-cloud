/** Eén vraag opstellen, voor vragenlijsten (web/uitbreidingen/vragenlijsten) en bestelformulieren (web/features/bestelformulier.js). De soorten zijn die van src/vragenlijsten/vragen.ts. */
export const SOORT = { keuze: "Eén antwoord kiezen", meer: "Meer antwoorden kiezen", cijfer: "Een cijfer geven", tekst: "Kort antwoord", lang: "Lang antwoord", getal: "Een getal", datum: "Een datum" };
export const eenVraag = (soort, tekst, verplicht = true, meer = {}) => ({ soort, tekst, verplicht, ...meer });
export const keuzeVeld = (esc, o = []) => `<label>Keuzes <small class="muted">Elke keuze op een eigen regel</small><textarea name="opties" rows="4" maxlength="6000" required>${esc(o.join("\n"))}</textarea></label>`;
export const keuzeRegels = (veld) => veld.value.split("\n").map((s) => s.trim()).filter(Boolean);
/** De velden voor in een venster. Roep daarna `vraagBij` aan met het formulier. */
export const vraagVelden = (esc, q) => `<label>Vraag <input name="tekst" maxlength="500" required value="${esc(q.tekst)}"></label>
      <label>Soort antwoord <select name="soort">${Object.entries(SOORT).map(([id, naam]) => `<option value="${id}" ${id === q.soort ? "selected" : ""}>${naam}</option>`).join("")}</select></label>
      <div data-bij="keuzes">${keuzeVeld(esc, q.opties)}</div>
      <label data-bij="cijfer">Van 1 tot en met <select name="tot"><option ${q.tot === 10 ? "" : "selected"}>5</option><option ${q.tot === 10 ? "selected" : ""}>10</option></select></label>
      <label class="check"><input type="checkbox" name="verplicht" ${q.verplicht ? "checked" : ""}><span>Moet ingevuld worden</span></label>`;
/** Laat alleen zien wat bij de gekozen soort hoort. Geeft terug wat er nu staat. */
export function vraagBij(form) {
  const f = form.elements, metKeuzes = (s) => s === "keuze" || s === "meer";
  const pas = () => { const s = f.soort.value; form.querySelector('[data-bij="keuzes"]').hidden = f.opties.disabled = !metKeuzes(s); form.querySelector('[data-bij="cijfer"]').hidden = s !== "cijfer"; };
  f.soort.onchange = pas; pas();
  return () => { const s = f.soort.value; return eenVraag(s, f.tekst.value, f.verplicht.checked, metKeuzes(s) ? { opties: keuzeRegels(f.opties) } : s === "cijfer" ? { tot: Number(f.tot.value) } : {}); };
}
/** Omhoog, omlaag en weghalen, onder iets dat in een lijst staat. */
export const schuifKnoppen = (i, laatste, weg = true) => `<div class="row vl-schuif"><button type="button" class="ghost" data-schuif="-1" ${i ? "" : "hidden"}>Omhoog</button><button type="button" class="ghost" data-schuif="1" ${i < laatste ? "" : "hidden"}>Omlaag</button><span class="grow"></span><button type="button" class="ghost danger" data-weg ${weg ? "" : "hidden"}>Verwijderen</button></div>`;
