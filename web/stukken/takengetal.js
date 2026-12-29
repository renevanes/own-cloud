import { icoon } from "/shared/iconen.js";

/** Zoveel streepjes passen er in de tegel. */
const MEEST = 8;
/** Een tegel met hoeveel taken er voor vandaag zijn: een streepje per taak, rood wat te laat is, en welke de eerste is. */
export const stuk = {
  scherm: ["vandaag"], dekt: ["taken"],
  maak(el, { esc }) {
    let vorige = "";
    return {
      teken(d) {
        el.hidden = !d.mag("taken"); if (el.hidden) return; const n = d.taken.totaal ?? d.taken.items.length, dag = new Date(d.nu).toLocaleDateString("sv"), laat = d.taken.items.filter((t) => t.datum && t.datum < dag).length;
        const html = `<a class="tegelknop" href="#taken" data-geen-icoon><span class="tg-label">${icoon("taken")}Taken</span><b class="tg-getal num">${n}</b>${n ? `<span class="tg-streepjes" aria-hidden="true">${Array.from({ length: Math.min(MEEST, n) }, (_, i) => `<i class="${i < laat ? "laat" : ""}"></i>`).join("")}</span>` : ""}<small>${laat ? (laat === 1 ? "1 is te laat" : `${laat} zijn te laat`) : n ? `Eerst: ${esc(d.taken.items[0]?.titel ?? "")}` : "Niets te doen."}</small></a>`; if (html !== vorige) { vorige = html; el.innerHTML = html; }
      },
    };
  },
};
