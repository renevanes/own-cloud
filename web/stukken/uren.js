const UUR = 36e5;
/** Zo hoog is een volle dag. Een drukkere dag past dan ook nog. */
const VOL = 8;

/** Hoe vol de komende zeven dagen zijn: het aantal uren met afspraken groot, en een staaf per dag. Een tik op een dag laat die dag zien. */
export const stuk = {
  scherm: ["vandaag"], dekt: [],
  maak(el, { doe }) {
    let vorige = ""; el.onclick = (e) => { const b = e.target.closest("[data-dag]"); if (b) doe.dag(Number(b.dataset.dag)); };
    return {
      teken(d) {
        el.hidden = !d.mag("agenda"); if (el.hidden) return; const los = d.week.filter((e) => !e.all_day), dagen = Array.from({ length: 7 }, (_, i) => { const x = new Date(d.begin); x.setDate(x.getDate() + i); return x; });
        const uren = dagen.map((x) => { const van = x.getTime(), tot = new Date(van).setHours(24, 0, 0, 0); return los.reduce((s, e) => { const [a, b] = d.grens(e); return s + Math.max(0, Math.min(b, tot) - Math.max(a, van)); }, 0) / UUR; }), top = Math.max(VOL, ...uren), rond = (n) => (Math.round(n * 2) / 2).toLocaleString("nl-NL");
        const html = `<div class="ur-tekst"><span class="tg-label">Volle uren</span><b class="tg-getal num">${rond(uren.reduce((a, b) => a + b, 0))}</b><small>komende 7 dagen</small></div><div class="ur-rij">${dagen.map((x, i) => `<button type="button" data-geen-icoon data-dag="${x.getTime()}" aria-pressed="${x.getTime() === d.gekozen}" aria-label="${x.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" })}: ${rond(uren[i])} uur"><i style="--hoog:${(uren[i] / top).toFixed(3)}"></i><small>${x.toLocaleDateString("nl-NL", { weekday: "short" })}</small></button>`).join("")}</div>`;
        if (html === vorige) return; vorige = html; const had = document.activeElement?.closest?.("[data-dag]")?.dataset.dag, hier = el.contains(document.activeElement); el.innerHTML = html; if (hier) el.querySelector(`[data-dag="${had}"]`)?.focus({ preventScroll: true });
      },
    };
  },
};
