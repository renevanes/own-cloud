/** Mail aan een groep (src/groepen/post.ts): het adres, bij wie de mail komt en wie erheen mag mailen. Wordt geopend vanuit Groepen. */
/** Per keuze: hoe hij heet, wat hij betekent, en de zin bij de groep zelf. */
export const HOE = {
  samen: ["In één gedeeld postvak", "Iedereen in de groep leest en beantwoordt dezelfde mail, in Mail bij de naam van de groep.", "Mail komt in één gedeeld postvak."],
  ieder: ["Bij iedereen in het eigen postvak", "Iedereen krijgt een eigen kopie en antwoordt vanaf zijn eigen adres. Wat al in het gedeelde postvak staat, blijft daar.", "Iedereen krijgt een eigen kopie van de mail."],
};
export const VAN = {
  binnen: ["Iedereen in deze cloud", "Mail van buiten wordt geweigerd. De groep krijgt dus geen reclame.", "Alleen mensen in deze cloud kunnen erheen mailen."],
  leden: ["Alleen de groep zelf", "Wie de groep beheert mag het ook. Mail van een ander wordt geweigerd.", "Alleen de groep zelf kan erheen mailen."],
  iedereen: ["Iedereen, ook van buiten", "Ook vreemden en reclame kunnen op dit adres binnenkomen.", "Ook mensen van buiten kunnen erheen mailen."],
};
const kies = (esc, naam, label, keuzes, nu) => `<label>${label}<select name="${naam}">${Object.entries(keuzes).map(([k, [n]]) => `<option value="${k}" ${k === nu ? "selected" : ""}>${esc(n)}</option>`).join("")}</select><small data-uitleg="${naam}"></small></label>`;

/** Het formulier. `domein` alleen als er nog geen adres is; `eigenaar` mag de groep openzetten voor buiten. */
export function postFormulier({ esc, groep: g, domein, eigenaar }) {
  const p = g.post ?? { hoe: "samen", van: "binnen" }, van = Object.fromEntries(Object.entries(VAN).filter(([k]) => k !== "iedereen" || eigenaar || p.van === k));
  return `${g.adres ? `<p>${esc(g.adres)}</p>` : `<label>Mailadres<span class="postvak-adres"><input name="adres" required maxlength="64" autocomplete="off" autocapitalize="none" spellcheck="false"><span>@${esc(domein)}</span></span></label>`}
    ${kies(esc, "hoe", "Waar komt de mail?", HOE, p.hoe)}${kies(esc, "van", "Wie mag erheen mailen?", van, p.van)}`;
}
/** Onder elke keuze staat wat hij betekent. */
export function postUitleg(form) {
  const zet = () => { for (const [naam, keuzes] of [["hoe", HOE], ["van", VAN]]) form.querySelector(`[data-uitleg="${naam}"]`).textContent = keuzes[form.elements[naam].value][1]; };
  form.addEventListener("change", zet); zet();
}
export const postGegevens = (form) => ({ ...(form.elements.adres ? { adres: form.elements.adres.value.trim() } : {}), post: { hoe: form.elements.hoe.value, van: form.elements.van.value } });
