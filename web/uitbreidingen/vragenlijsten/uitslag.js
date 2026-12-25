import { icoon } from "/shared/iconen.js";

const PER = 6;
/** Staven met het aantal erbij: de langste is niet per se vol, maar het deel van wie deze vraag beantwoordde. */
export function staven(u, esc) {
  const deel = (n) => (u.aantal ? Math.round((n / u.aantal) * 100) : 0), meest = Math.max(...u.opties.map((o) => o.aantal));
  return `<ul class="vl-staven">${u.opties.map((o) => `<li ${o.aantal && o.aantal === meest ? 'class="meest"' : ""}><span>${esc(o.naam)}</span><b>${o.aantal} <small>${deel(o.aantal)}%</small></b><i style="--deel:${deel(o.aantal)}%" aria-hidden="true"></i></li>`).join("")}</ul>`;
}
const getal = (n) => n.toLocaleString("nl-NL");

export function maakUitslag({ api, esc, HIER, opnieuw }) {
  const nietGenoeg = (vak, l) => { vak.innerHTML = `<p class="muted">${l.anoniem && l.aantal ? `Dit is anoniem. Vanaf ${l.vanaf} antwoorden zie je de uitslag, zodat niemand te herkennen is.` : "Er zijn nog geen antwoorden."}</p>`; };

  /** Eén vraag tegelijk, zodat het scherm kort blijft. */
  function perVraag(vak, l, nr) {
    if (!l.uitslag || !l.aantal) return nietGenoeg(vak, l);
    const n = Math.min(Math.max(1, nr), l.uitslag.length), u = l.uitslag[n - 1], datum = (s) => (u.soort === "datum" ? new Date(`${s}T12:00:00`).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" }) : s);
    let meer = false;
    const teken = () => {
      const toon = meer ? u.teksten : u.teksten?.slice(0, PER);
      vak.innerHTML = `<h3 class="vl-vraag">${esc(u.tekst)}</h3><p class="muted">${u.aantal === 1 ? "1 antwoord" : `${u.aantal} antwoorden`}${u.gemiddelde !== undefined ? ` · gemiddeld ${getal(u.gemiddelde)}` : ""}${u.som !== undefined ? ` · samen ${getal(u.som)}` : ""}</p>
        ${u.opties ? staven(u, esc) : ""}
        ${toon ? `<ul class="vl-lijst vl-teksten">${toon.map((t) => `<li>${t.naam ? `<small>${esc(t.naam)}</small>` : ""}<span>${esc(datum(t.tekst))}</span></li>`).join("")}</ul>${toon.length < u.teksten.length ? `<button type="button" class="ghost" data-meer-tekst>${`Nog ${u.teksten.length - toon.length} tonen`}</button>` : ""}` : ""}
        ${l.uitslag.length > 1 ? `<nav class="vl-blader" aria-label="Vragen">${n > 1 ? `<a class="btn" href="${HIER}/${l.id}/uitslag/${n - 1}">Vorige</a>` : "<span></span>"}<span class="muted">${`Vraag ${n} van ${l.uitslag.length}`}</span>${n < l.uitslag.length ? `<a class="btn" href="${HIER}/${l.id}/uitslag/${n + 1}">Volgende</a>` : "<span></span>"}</nav>` : ""}`;
      vak.querySelector("[data-meer-tekst]")?.addEventListener("click", () => { meer = true; teken(); });
    };
    teken();
  }

  async function perPersoon(vak, l, nog) {
    let vanaf = 0;
    const teken = async () => {
      const r = await api(`/api/vragenlijsten/${l.id}/antwoorden?vanaf=${vanaf}`); if (!nog()) return;
      if (!r.totaal) return nietGenoeg(vak, l);
      const wanneer = (ms) => new Date(ms).toLocaleString("nl-NL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
      vak.innerHTML = `${r.items.map((a, i) => `<details class="vl-antwoord"><summary><b>${a.naam ? esc(a.naam) : `Antwoord ${vanaf + i + 1}`}</b><small>${a.gemaakt ? wanneer(a.gemaakt) : ""}${a.buiten ? " · via de link" : ""}</small></summary>
        <dl>${l.vragen.map((q, n) => (a.antwoorden[n] === "" ? "" : `<dt>${esc(q.tekst)}</dt><dd>${esc(String(a.antwoorden[n]))}</dd>`)).join("")}</dl><button type="button" class="ghost danger" data-weg="${a.id}">${icoon("prullenbak")}Antwoord verwijderen</button></details>`).join("")}
        ${r.totaal > r.items.length ? `<nav class="vl-blader" aria-label="Antwoorden">${vanaf ? `<button type="button" class="btn" data-naar="${Math.max(0, vanaf - 50)}">Vorige</button>` : "<span></span>"}<span class="muted">${`${vanaf + 1} tot ${vanaf + r.items.length} van ${r.totaal}`}</span>${vanaf + r.items.length < r.totaal ? `<button type="button" class="btn" data-naar="${vanaf + 50}">Volgende</button>` : "<span></span>"}</nav>` : ""}`;
    };
    vak.onclick = async (e) => {
      const naar = e.target.closest("[data-naar]"), weg = e.target.closest("[data-weg]");
      if (naar) { vanaf = Number(naar.dataset.naar); await teken(); }
      if (weg && confirm("Dit antwoord verwijderen? Dit kun je niet ongedaan maken.")) { await api(`/api/vragenlijsten/${l.id}/antwoorden/${weg.dataset.weg}`, { method: "DELETE" }); await opnieuw(); }
    };
    await teken();
  }
  return { perVraag, perPersoon };
}
