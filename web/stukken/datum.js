import { groot } from "/shared/wanneer.js";
import { weeknummer } from "../features/agendalijst.js";

/** De dag van vandaag als één heel groot getal, met de naam van de dag en de maand. Een tik opent je agenda. Staat bij een stijl met een foto los op die foto. */
export const stuk = {
  scherm: ["vandaag"],
  maak(el, { doe }) {
    let vorige = ""; el.innerHTML = `<div class="stuk-kopdag"></div><div></div>`; const vak = el.lastElementChild; vak.onclick = (x) => { if (x.target.closest("button")) doe.naar("agenda"); };
    return {
      kop: el.firstElementChild,
      teken(d) {
        const nu = new Date(d.nu), deel = (o) => nu.toLocaleDateString("nl-NL", o), html = `<b class="dt-getal num">${nu.getDate()}</b><span class="dt-dag">${groot(deel({ weekday: "long" }))}</span><span class="dt-maand">${groot(deel({ month: "long" }))}, week ${weeknummer(nu)}</span>`;
        if (html !== vorige) { vorige = html; vak.innerHTML = d.mag("agenda") ? `<button type="button" class="dt-open" data-geen-icoon>${html}</button>` : `<p class="dt-open">${html}</p>`; }
      },
    };
  },
};
