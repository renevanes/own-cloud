import { icoon } from "/shared/iconen.js";
import { dagTekst } from "../features/taakdag.js";
import { veegbaar } from "../features/vegen.js";

/** Zoveel regels hooguit; de rest staat bij Taken en Mail. */
const MEEST = 12;

/** Wacht op jou: mail waar iemand antwoord op wil, wat je vandaag moet doen en wat er thuis openstaat, samen in één rij. Elke regel heeft de ene knop die hem afmaakt. */
export const stuk = {
  scherm: ["vandaag"], dekt: ["taken", "thuis"],
  maak(el, { esc, doe, post }) {
    let rij = [], vorige = "";
    el.innerHTML = `<div class="stuk-kop"><h3>Wacht op jou</h3><b class="num wacht-aantal"></b><a href="#taken">Alles</a></div><ul class="wacht-rij"></ul>`;
    const aantal = el.querySelector(".wacht-aantal"), lijst = el.querySelector("ul"), tegel = (naam) => `<span class="tegel">${icoon(naam)}</span>`;

    function regels(d) {
      const vandaag = new Date(d.nu).toLocaleDateString("sv"), taak = (t) => ({ id: `t${t.id}-${t.datum ?? ""}`, beeld: tegel("taken"), kop: t.titel, sub: t.datum && t.datum < vandaag ? `Te laat: ${dagTekst(t.datum).toLowerCase()}` : t.lijstnaam || "Vandaag", laat: t.datum && t.datum < vandaag, knop: "Klaar", open: () => doe.taak.open(t), af: () => doe.taak.klaar(t), veeg: () => doe.taak.vegen(t) });
      const taken = d.mag("taken") ? d.taken.items.map(taak) : [], mail = d.mag("mail") ? d.wacht.map((w) => ({ id: `m${w.id}`, beeld: post.rondje({ from_name: w.wie }), kop: w.wie, sub: w.vraag, knop: "Antwoord", open: () => doe.mail.open(w.id), af: () => doe.mail.antwoord(w.id), blijft: true, veeg: () => ({ rechts: { icoon: "vink", tekst: "Hoeft niet", kleur: "goed", doe: () => doe.mail.hoeftNiet(w) } }) })) : [];
      const thuis = d.mag("thuis") ? d.thuis.items.map((x) => (x.klus ? { id: `k${x.klus}`, beeld: tegel("huis"), kop: x.tekst, sub: "Klusje voor vandaag", knop: "Klaar", open: () => doe.naar("thuis/klusjes"), af: () => doe.klus(x) } : { id: `h${x.naar}`, beeld: tegel(x.icoon), kop: x.tekst, sub: x.sub ?? "Thuis", knop: "Bekijk", blijft: true, open: () => doe.naar(`thuis/${x.naar}`), af: () => doe.naar(`thuis/${x.naar}`) })) : [];
      return { rij: [...taken.filter((t) => t.laat), ...mail, ...taken.filter((t) => !t.laat), ...thuis], meer: Math.max(0, (d.mag("taken") ? d.taken.totaal ?? taken.length : 0) - taken.length) };
    }
    function teken(d) {
      if (lijst.querySelector(".veegt, .gaat")) return; // niet onder je vinger vandaan
      const r = regels(d), n = r.rij.length + r.meer; rij = r.rij.slice(0, MEEST); aantal.textContent = n || "";
      const html = rij.map((x, i) => `<li data-i="${i}" class="${x.laat ? "laat" : ""}">${x.beeld}<button type="button" class="wacht-open" data-geen-icoon data-open><b>${esc(x.kop)}</b><small>${esc(x.sub)}</small></button><button type="button" class="wacht-knop" data-geen-icoon data-af aria-label="${x.knop}: ${esc(x.kop)}">${x.knop}</button></li>`).join("") || `<li class="wacht-leeg">${icoon("vink")}<span><b>Je bent helemaal bij</b><small>${esc(d.taken.fout ?? "Er wacht niets op je.")}</small></span></li>`;
      if (html !== vorige) { vorige = html; lijst.innerHTML = html; }
    }
    lijst.onclick = async (e) => {
      const li = e.target.closest("li[data-i]"), x = li && rij[li.dataset.i]; if (!x) return;
      if (e.target.closest("[data-open]")) return x.open();
      const b = e.target.closest("[data-af]"); if (!b) return; if (x.blijft) return x.af();
      b.disabled = true; li.classList.add("gaat"); const volgende = li.nextElementSibling?.querySelector("[data-af]");
      try { await Promise.all([x.af(), new Promise((r) => setTimeout(r, 220))]); } finally { li.classList.remove("gaat"); b.disabled = false; vorige = ""; doe.opnieuw(); (volgende?.isConnected ? volgende : lijst.querySelector("[data-af]"))?.focus({ preventScroll: true }); }
    };
    veegbaar(lijst, "li[data-i]", (li) => { const x = rij[li.dataset.i]; return x && (x.veeg?.() ?? { rechts: { icoon: "vink", tekst: x.knop, kleur: "goed", doe: x.af } }); });
    return { teken };
  },
};
