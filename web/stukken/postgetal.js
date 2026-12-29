import { icoon } from "/shared/iconen.js";

/** Een tegel met hoeveel nieuwe mail er is, en van wie. */
export const stuk = {
  scherm: ["vandaag"], dekt: ["mail"],
  maak(el, { esc }) {
    let vorige = "";
    return {
      teken(d) {
        el.hidden = !d.mag("mail"); if (el.hidden) return; const nieuw = d.post.filter((m) => !m.is_read), van = [...new Set(nieuw.map((m) => (m.from_name || m.from_addr || "").split(/[\s,@]/)[0]).filter(Boolean))].slice(0, 3);
        const html = `<a class="tegelknop" href="#mail" data-geen-icoon><span class="tg-label">${icoon("mail")}Nieuwe mail</span><b class="tg-getal num">${nieuw.length}</b><small>${nieuw.length ? esc(van.join(", ")) : "Je bent bij."}</small></a>`; if (html !== vorige) { vorige = html; el.innerHTML = html; }
      },
    };
  },
};
