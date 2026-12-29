import { reikwijdte } from "/shared/nu.js";

/** Je dag als één liggende balk: elke afspraak een vlak in zijn eigen kleur, met een streep waar je nu bent. Een tik op een vlak opent de afspraak, ernaast je agenda. */
export const stuk = {
  scherm: ["vandaag", "mail"], dekt: ["agenda"],
  maak(el, { esc, doe }) {
    let vorige = null, r = null;
    el.innerHTML = `<button type="button" class="db-balk" data-geen-icoon></button><div class="db-uren num" aria-hidden="true"></div>`; const [balk, uren] = el.children;
    balk.onclick = (e) => { const vak = balk.getBoundingClientRect(), uur = r.van + ((e.clientX - vak.left) / vak.width) * (r.tot - r.van), raak = e.detail ? r.delen.find((x) => uur >= x.van && uur <= x.tot) : null; if (raak) doe.afspraak(raak.e); else doe.naar("agenda"); };
    return {
      teken(d) {
        el.hidden = !d.mag("agenda"); if (el.hidden) return; r = reikwijdte(d);
        const plek = (u) => ((Math.min(r.tot, Math.max(r.van, u)) - r.van) / (r.tot - r.van)) * 100, nu = (d.nu - d.begin) / 36e5, zo = r.delen.filter((x) => x.tot > nu).sort((a, b) => a.van - b.van)[0], stap = r.tot - r.van > 12 ? 4 : 2, n = r.delen.length;
        const html = `${r.delen.map((x) => `<i class="${x.tot <= nu ? "klaar" : x === zo ? "zo" : ""}" style="--k:${esc(d.kleur(x.e))};left:${plek(x.van).toFixed(2)}%;width:${Math.max(1.2, plek(x.tot) - plek(x.van)).toFixed(2)}%"></i>`).join("")}${nu >= r.van && nu <= r.tot ? `<u style="left:${plek(nu).toFixed(2)}%"></u>` : ""}`;
        if (html === vorige) return; vorige = html; balk.innerHTML = html; balk.setAttribute("aria-label", n === 1 ? "Je dag in beeld: 1 afspraak. Open Agenda." : `Je dag in beeld: ${n} afspraken. Open Agenda.`);
        uren.innerHTML = Array.from({ length: Math.floor((r.tot - r.van) / stap) + 1 }, (_, i) => r.van + i * stap).map((u) => `<span style="left:${plek(u).toFixed(2)}%">${u}</span>`).join("");
      },
    };
  },
};
