import { icoon } from "/shared/iconen.js";
import { KEUZES } from "../features/voorstel.js";

/** Boven je inbox: de eerste mail waar iemand een antwoord op wil, met de vraag zelf groot en een knop om ja te zeggen. Er gaat nooit vanzelf iets weg. */
export const stuk = {
  scherm: ["boven"], dekt: [],
  maak(el, { esc, doe }) {
    let vorige = "", w = null;
    el.onclick = (e) => { const b = e.target.closest("button"); if (!b || !w) return; if ("ja" in b.dataset) doe.mail.antwoord(w.id, "ja"); else if ("weg" in b.dataset) doe.mail.hoeftNiet(w); else doe.mail.open(w.id); };
    return {
      teken(d) {
        w = d.wacht[0] ?? null; el.hidden = !w; if (!w) return; const n = d.wacht.length;
        const html = `<div class="ee-kop"><span>${esc(w.wie)}${n > 1 ? ` <i class="num">1 van ${n}</i>` : ""}</span><button type="button" class="ghost icoonknop" data-weg data-geen-icoon title="Hoeft niet" aria-label="Hoeft niet">${icoon("sluit")}</button></div><button type="button" class="ee-vraag" data-geen-icoon>${esc(w.vraag)}</button><div class="ee-doen"><button type="button" class="primary" data-geen-icoon data-ja>${KEUZES.ja}</button><button type="button" data-geen-icoon>Lees de mail</button></div>`;
        if (html !== vorige) { vorige = html; el.innerHTML = html; }
      },
    };
  },
};
