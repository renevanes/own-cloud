import { eur } from "./profielschuiven.js";
import { toonWas, wasRegel } from "./profielterug.js";

const HARD = 3;
/** Hoe zwaar alles telt, naar wat de server bewaart: een harde eis aan de eigenaar is dezelfde knop als "Wie de baas is over je servers". */
export const naarKeuze = (waarden) => { const { soevereiniteit: s, ...rest } = waarden; return { eigendom: s >= HARD ? s - 2 : 0, eisen: { ...rest, ...(s < HARD ? { soevereiniteit: s } : {}) } }; };

/**
 * Jouw eisen aan aanbieders: per criterium of het een harde eis is, hoe zwaar het telt, of dat je het alleen wilt zien (src/cluster/toets/eisen.ts).
 * Een profiel vult ze in. Dit staat bij Profiel en bij Beoordeling; het rekenen doet de server.
 */
export function createEisen({ api, esc, venster }) {
  const kleur = (n) => (n >= HARD ? "goed" : "onbekend");
  /** Wat er nu geldt, per criterium. De prijs staat erbij, maar die stel je bij met de schuiven. */
  const html = ({ criteria, wegingen, eisen }) => `<ul class="sv-lijst">${criteria.filter((c) => c.id in eisen).map((c) => `<li><div><span class="sv-naam"><b>${esc(c.naam)}</b></span><span class="sv-merk ${kleur(eisen[c.id])}">${esc(wegingen[eisen[c.id]])}</span></div></li>`).join("")}</ul>
    <p class="muted">De prijs telt altijd mee, met het echte bedrag. Hoe zwaar kies je met de schuif Kosten bij Profiel.</p>`;

  /**
   * Het venster. `profielen` alleen als je hier ook het profiel kiest (een cloud van een aanbieder). `voorkeur` is het hele profiel; daarmee
   * laat het venster ook zien wat het advies zou worden.
   */
  function open({ criteria, wegingen, eisen, profielen, profiel, voorkeur, bewaar }) {
    let bij = profiel, waarden = { ...eisen }, beurt = 0, wacht = 0;
    const d = venster(`<form class="form"><h3>Eisen aanpassen</h3><p class="muted">“${esc(wegingen[3])}” en “${esc(wegingen[4])}” zijn harde eisen. Bij wie die mist komt vanzelf niets nieuws bij. Wat er staat blijft staan. Onbekend telt als gemist.</p>
      ${profielen ? `<label>Profiel<select name="profiel">${profielen.map((p) => `<option value="${esc(p.id)}" ${p.id === bij.id ? "selected" : ""}>${esc(p.naam)}</option>`).join("")}</select></label>` : ""}
      <div class="pa-lijst eis-lijst">${criteria.filter((c) => c.id in eisen).map((c) => `<label><span><b>${esc(c.naam)}</b><small>${esc(c.waarom)}</small></span><select name="${esc(c.id)}">${wegingen.map((w, i) => `<option value="${i}">${esc(w)}</option>`).join("")}</select></label>${wasRegel({ esc, id: c.id, naam: c.naam })}`).join("")}</div>
      <button type="button" class="ghost" data-standaard hidden>Alle eisen terugzetten</button><div data-uitkomst aria-live="polite"></div><p class="error" role="alert"></p>
      <div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button class="primary">Opslaan</button></div></form>`);
    const form = d.querySelector("form"), uit = d.querySelector("[data-uitkomst]"), err = d.querySelector(".error"), terug = d.querySelector("[data-standaard]"), velden = [...d.querySelectorAll(".eis-lijst select")];
    const teken = () => { for (const s of velden) { s.value = String(waarden[s.name]); toonWas(d, s.name, waarden[s.name] !== bij.eisen[s.name], `${bij.naam}: ${wegingen[bij.eisen[s.name]]}`); } terug.hidden = velden.every((s) => waarden[s.name] === bij.eisen[s.name]); };
    /** Bij wie je dan nog terechtkunt, en wat het advies wordt. Een antwoord op een oudere stand telt niet meer. */
    function reken() {
      const mijn = ++beurt, keuze = naarKeuze(waarden);
      clearTimeout(wacht); err.textContent = ""; uit.setAttribute("aria-busy", "true");
      wacht = setTimeout(async () => {
        try {
          const [r, v] = await Promise.all([api("/api/cluster/toets/voorbeeld", { method: "POST", body: { profiel: bij.id, ...keuze } }), voorkeur ? api("/api/cluster/profiel/voorbeeld", { method: "POST", body: { ...voorkeur, ...keuze } }) : null]);
          if (mijn !== beurt) return;
          uit.innerHTML = `<p><b>${r.voldoet} van de ${r.totaal} aanbieders voldoen.</b></p>${r.niet.length ? `<p class="note">Van wat je nu gebruikt voldoet dan niet: ${esc(r.niet.join(", "))}. Dat blijft gewoon werken.</p>` : ""}
            ${!v ? "" : v.plan ? `<p class="muted">Advies: ongeveer ${eur(v.plan.bedrag)} per maand, nu ${eur(v.plan.nu)}. Er verhuist pas iets als je het advies doorvoert.</p>` : `<p class="note">Bij de aanbieders waar je een sleutel van hebt past er dan geen enkele server bij je profiel.</p>`}`;
        } catch (e) { if (mijn === beurt) { uit.innerHTML = ""; err.textContent = e.message; } }
        finally { if (mijn === beurt) uit.removeAttribute("aria-busy"); }
      }, 150);
    }
    for (const s of velden) s.onchange = () => { waarden[s.name] = Number(s.value); teken(); reken(); };
    d.querySelectorAll("[data-terugnaar]").forEach((b) => { b.onclick = () => { const { terugnaar: id } = b.dataset; waarden[id] = bij.eisen[id]; teken(); reken(); velden.find((s) => s.name === id).focus(); }; });
    terug.onclick = () => { waarden = { ...bij.eisen }; teken(); reken(); };
    if (profielen) form.elements.profiel.onchange = (e) => {
      const vorige = bij; bij = profielen.find((p) => p.id === e.target.value);
      const houden = new Set(criteria.filter((c) => c.id in waarden && waarden[c.id] !== vorige.eisen[c.id]).map((c) => c.id));
      waarden = { ...bij.eisen, ...Object.fromEntries([...houden].map((id) => [id, waarden[id]])) };
      teken(); reken();
    };
    form.onsubmit = async (e) => {
      e.preventDefault(); const knop = form.querySelector(".primary"); knop.disabled = true;
      try { await bewaar({ profiel: bij.id, ...naarKeuze(waarden) }); d.close(); } catch (x) { err.textContent = x.message; knop.disabled = false; }
    };
    teken(); reken();
  }
  return { html, open };
}
