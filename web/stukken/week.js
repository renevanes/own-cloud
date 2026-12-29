const DAG = 864e5, UUR = 36e5;
/** Zoveel uur afspraken is een volle dag. */
const VOL = 7;

/** Vandaag en de zes dagen erna, met een streepje voor hoe vol elke dag is. Een tik laat die dag zien in de tijdlijn eronder. */
export const stuk = {
  scherm: ["vandaag", "mail"], dekt: [],
  maak(el, { doe }) {
    el.setAttribute("role", "group"); el.setAttribute("aria-label", "Welke dag"); let vorige = "";
    el.onclick = (e) => { const b = e.target.closest("[data-dag]"); if (b) doe.kies(Number(b.dataset.dag)); };
    return {
      teken(d) {
        el.hidden = !d.mag("agenda");
        const dagen = Array.from({ length: 7 }, (_, i) => { const x = new Date(d.begin); x.setDate(x.getDate() + i); return x; });
        const html = dagen.map((x, i) => {
          const van = x.getTime(), tot = dagen[i + 1]?.getTime() ?? van + DAG, hier = d.week.filter((e) => { const [a, b] = d.grens(e); return a < tot && b > van; }), vol = Math.min(1, hier.filter((e) => !e.all_day).reduce((s, e) => { const [a, b] = d.grens(e); return s + Math.min(b, tot) - Math.max(a, van); }, 0) / (VOL * UUR));
          const naam = `${x.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" })}, ${hier.length === 1 ? "1 afspraak" : `${hier.length} afspraken`}`;
          return `<button type="button" data-geen-icoon data-dag="${van}" aria-pressed="${van === d.gekozen}" aria-label="${naam}"><small>${x.toLocaleDateString("nl-NL", { weekday: "short" })}</small><b class="num">${x.getDate()}</b><i style="--vol:${hier.length ? Math.max(0.12, vol).toFixed(2) : 0}"></i></button>`;
        }).join("");
        if (html === vorige) return; vorige = html; const had = el.contains(document.activeElement); el.innerHTML = html; if (had) el.querySelector("[aria-pressed=true]")?.focus({ preventScroll: true });
      },
    };
  },
};
