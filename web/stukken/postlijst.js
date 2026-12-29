import { tijd } from "/shared/weergave.js";
import { veegbaar } from "../features/vegen.js";

/** Zoveel berichten hooguit; de rest staat in Mail. */
const MEEST = 20;
/** Je post op Vandaag: wat nieuw is bovenaan, daaronder wat je al las. Een tik opent het bericht. */
export const stuk = {
  scherm: ["vandaag"], dekt: ["mail"], vult: true,
  maak(el, { esc, post }) {
    let vorige = "", rij = []; el.innerHTML = `<div class="stuk-kop"><h3>Mail</h3><b class="num wacht-aantal"></b><a href="#mail">Alles</a></div><ul class="pl-rij"></ul>`; const aantal = el.querySelector("b"), lijst = el.lastElementChild;
    const regel = (m, i, dag) => `<li class="${m.is_read ? "" : "nieuw"}"><button type="button" data-geen-icoon data-i="${i}">${post.rondje(m)}<span class="pl-tekst"><b>${m.is_read ? "" : `<span class="sr">Ongelezen, </span>`}${esc(m.from_name || m.from_addr)}</b><time class="num">${m.date >= dag ? tijd(m.date) : new Date(m.date).toLocaleDateString("nl-NL", { day: "numeric", month: "short" })}</time><span>${esc(m.subject || "(geen onderwerp)")}</span><small>${esc(m.snippet ?? "")}</small></span></button></li>`;
    lijst.onclick = (e) => { const b = e.target.closest("[data-i]"); if (b) post.open(rij[b.dataset.i]); }; veegbaar(lijst, "li:has([data-i])", (li) => post.vegen(rij[li.querySelector("[data-i]").dataset.i]));
    return {
      teken(d) {
        el.hidden = !d.mag("mail"); if (el.hidden || lijst.querySelector(".veegt")) return; const nieuw = d.post.filter((m) => !m.is_read), oud = d.post.filter((m) => m.is_read); rij = [...nieuw, ...oud].slice(0, MEEST); aantal.textContent = nieuw.length || "";
        const n = Math.min(nieuw.length, MEEST), html = rij.map((m, i) => `${i === n && n ? `<li class="pl-kop"><h4>Eerder</h4></li>` : ""}${regel(m, i, d.begin)}`).join("") || `<li class="lt-leeg">Geen nieuwe mail.</li>`; if (html !== vorige) { vorige = html; lijst.innerHTML = html; }
      },
    };
  },
};
