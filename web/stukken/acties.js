import { icoon } from "/shared/iconen.js";
import { snelRij, tikSnel } from "./antwoord.js";

/** Onder een geopende mail: wat je ermee kunt doen onder je duim, met Antwoord groot. Erboven een paar korte antwoorden. */
export const stuk = {
  scherm: ["bericht"], dekt: [],
  maak(el, { delen, doe }) {
    let m = null; el.addEventListener("click", (e) => { if (tikSnel(e, m, delen)) return; if (e.target.closest("[data-plan]")) { e.stopPropagation(); doe.nieuw(new Date().setHours(new Date().getHours() + 1, 0, 0, 0), { title: m.subject ?? "" }); } });
    const knop = (soort, teken, naam) => `<button type="button" class="ac-knop" data-geen-icoon ${soort}>${icoon(teken)}<span>${naam}</span></button>`;
    return {
      teken(d) {
        m = d.bericht; el.hidden = !["inbox", "archive"].includes(m.folder); if (el.hidden) return;
        el.innerHTML = `${snelRij(m, delen)}<div class="ac-rij">${m.folder === "inbox" ? knop(`data-act="archive"`, "vink", "Klaar") : ""}${m.snoozed_until ? "" : knop(`data-act="later"`, "klok", "Later")}${d.mag("agenda") ? knop("data-plan", "agenda", "Inplannen") : ""}<button type="button" class="primary ac-groot" data-geen-icoon data-act="reply">${icoon("antwoord")}<span>Antwoord</span></button></div>`;
      },
    };
  },
};
