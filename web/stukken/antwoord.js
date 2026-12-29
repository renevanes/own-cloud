import { icoon } from "/shared/iconen.js";
import { KEUZES } from "../features/voorstel.js";

const SNEL = ["ja", "nee", "vraag", "later", "dank"];

/** Onder een geopende mail, en blijft staan terwijl je leest: een paar antwoorden om aan te tikken, en een veld dat het opstelvenster opent. Er gaat nooit vanzelf iets weg. */
export const stuk = {
  scherm: ["bericht"], dekt: [],
  maak(el, { esc, delen }) {
    let m = null;
    el.addEventListener("click", (e) => { const b = e.target.closest("[data-snel]"); if (b) { e.stopPropagation(); delen.voorstel.open(m, b.dataset.snel); } });
    return {
      teken(d) {
        m = d.bericht; el.hidden = !m.from_addr || !["inbox", "archive"].includes(m.folder); if (el.hidden) return;
        const naam = (m.from_name || m.from_addr).split(/[\s,@]/)[0], kan = delen.voorstel.mag(m);
        el.innerHTML = `${kan ? `<div class="antw-snel" role="group" aria-label="Snel antwoorden">${SNEL.map((k) => `<button type="button" data-geen-icoon data-snel="${k}">${KEUZES[k]}</button>`).join("")}</div>` : ""}
          <div class="antw-rij"><button type="button" class="antw-veld" data-geen-icoon data-act="reply"><span>Antwoord aan ${esc(naam)}</span><i>${icoon("antwoord")}</i></button>${m.has_others ? `<button type="button" class="ghost icoonknop" data-act="replyAll" title="Allen beantwoorden" aria-label="Allen beantwoorden">${icoon("allen")}</button>` : ""}<button type="button" class="ghost icoonknop" data-act="forward" title="Doorsturen" aria-label="Doorsturen">${icoon("doorsturen")}</button></div>`;
      },
    };
  },
};
