// Drie keuzes bij de prijs: de prijs die bij gelijke vergoeding hoort (src/broker/prijs/vast.ts), een jaar vast (jaar.ts) en de domeinnaam apart (domeinnaam.ts).
const komma = (v) => String(v ?? "").replace(".", ",");

export function prijskeuzes(g) {
  const { $, $$, esc, confirmDlg, euro } = g;

  /** De prijs waarbij de vergoeding gelijk blijft, als die anders is dan de prijs van nu. */
  function gelijk(r) {
    const l = r.bundels.filter((b) => b.passend && b.passend !== b.prijs);
    if (!l.length) return `<p class="note">De prijzen passen bij de kosten van nu. Koop je goedkoper in, vul dat dan in bij <a class="link" href="#/kosten">Kosten</a>. Hier zie je dan welke prijs daarbij hoort.</p>`;
    return `<ul class="list">${l.map((b) => `<li><div class="item"><span class="title">${esc(b.titel)}: ${euro(b.prijs)} wordt ${euro(b.passend)}</span><span class="sub">Je houdt net als nu ${euro(b.vergoeding)} per maand over, zonder btw.</span>
      <span class="end">${r.eigenaar ? `<button class="btn small" data-over="${esc(b.id)}">Overnemen</button>` : ""}</span></div></li>`).join("")}</ul>`;
  }

  /** Een jaar vast: de laagste prijs volgt uit wat wij besparen. */
  function jaar(r) {
    const j = r.jaar, uit = r.eigenaar ? "" : "disabled", kan = j.pakketten.filter((p) => p.laagste), niet = j.pakketten.filter((p) => !p.laagste);
    const veld = (p) => `<label>${esc(p.titel)}: prijs per maand bij een jaar vast (€)<input data-pakket="${esc(p.id)}" inputmode="decimal" value="${esc(komma(p.eigen))}" placeholder="Bijv. ${esc(komma(p.laagste))}" ${uit} style="max-width:9em">
        <small class="muted">${p.perMaand ? `Nu ${euro(p.perMaand)}, dus ${euro(p.totaal)} in één keer. Los is het ${euro(p.maand)} per maand.` : `Dit is niet lager dan de gewone prijs van ${euro(p.maand)}, dus klanten zien het niet.`} Lager dan ${euro(p.laagste)} kan niet.</small></label>`;
    return `<p>Een klant betaalt twaalf maanden in één keer, kan niet tussentijds stoppen en krijgt geen geld terug. De korting is hooguit wat wij zelf besparen: servers die per jaar goedkoper zijn, en elf betalingen minder.</p>
      <form class="panel fields" id="jaar"><label class="check"><input type="checkbox" name="aan" ${j.aan ? "checked" : ""} ${uit}> Klanten kunnen een jaar vastleggen</label>
      ${kan.map(veld).join("")}
      ${kan.length ? `<p class="hint">Laat je een prijs leeg, dan geldt de laagste die kan. Wat een server per jaar kost, vul je in bij <a class="link" href="#/kosten">Kosten</a>.</p>` : ""}
      ${niet.length ? `<p class="hint">Niet mogelijk bij ${niet.map((p) => esc(p.titel)).join(", ")}: daar scheelt een jaar ons niets, of we kennen de kosten niet.</p>` : ""}
      ${j.aan && j.voorwaarden === "mist" ? `<p class="note warn">Klanten zien de keuze nog niet. Publiceer eerst de nieuwe voorbeeldtekst bij <a class="link" href="#/voorwaarden">Voorwaarden en privacy</a>, en laat een jurist hem nakijken.</p>` : ""}
      ${r.eigenaar ? `<div class="row"><button class="btn primary">Opslaan</button></div>` : `<p class="hint">Alleen een eigenaar kan dit wijzigen.</p>`}</form>`;
  }

  /** De domeinnaam apart: alleen wie er een via ons heeft, betaalt hem. */
  function domein(r) {
    const d = r.domein, uit = r.eigenaar ? "" : "disabled";
    return `<p>${d.aan ? "Een domeinnaam zit niet in de prijs van je pakketten. Alleen wie er een via jou registreert of naar jou verhuist, betaalt hem." : "In de prijs van elk pakket zit nu een domeinnaam. Wie een gratis adres of een eigen domeinnaam gebruikt, betaalt daar dus ook aan mee. Reken je hem apart, dan kan de prijs van je pakketten omlaag."}</p>
      <form class="panel fields" id="domeinnaam"><label class="check"><input type="checkbox" name="aan" ${d.aan ? "checked" : ""} ${uit}> Domeinnaam apart rekenen</label>
      <label>Prijs per maand, met btw (€)<input name="prijs" inputmode="decimal" value="${esc(komma(d.prijs))}" placeholder="Bijv. ${esc(komma(d.kostprijs))}" ${uit} style="max-width:9em">
        <small class="muted">Laat je dit leeg, dan betaalt een klant wat hij jou kost: ${euro(d.kostprijs)}. Dat bedrag pas je aan bij <a class="link" href="#/kosten">Kosten</a>.</small></label>
      ${r.eigenaar ? `<div class="row"><button class="btn primary">Opslaan</button></div>` : `<p class="hint">Alleen een eigenaar kan dit wijzigen.</p>`}</form>`;
  }

  return {
    html: (r) => `<h2>Prijs bij gelijke vergoeding</h2>${gelijk(r)}<h2>Een jaar vast</h2>${jaar(r)}<h2>Domeinnaam apart</h2>${domein(r)}`,
    koppel(r, doe) {
      $$("[data-over]").forEach((b) => b.onclick = async () => {
        const p = r.bundels.find((x) => x.id === b.dataset.over);
        if (await confirmDlg("Nieuwe prijs overnemen?", `Nieuwe klanten betalen voor ${p.titel} dan ${euro(p.passend)} per maand. Wie al klant is, gaat mee als je de prijs herziet.`, "Overnemen"))
          await doe(b, `/v1/admin/prijs/pakket/${encodeURIComponent(p.id)}/overnemen`, "POST", { prijs: p.passend }, "Overgenomen");
      });
      const f = $("#jaar");
      f.onsubmit = (e) => {
        e.preventDefault();
        const prijzen = Object.fromEntries($$("[data-pakket]", f).map((x) => [x.dataset.pakket, x.value.trim()]));
        return doe($("button.primary", f), "/v1/admin/prijs/jaar", "PUT", { aan: f.aan.checked, prijzen }, "Opgeslagen");
      };
      const d = $("#domeinnaam");
      d.onsubmit = (e) => {
        e.preventDefault();
        return doe($("button.primary", d), "/v1/admin/prijs/domein", "PUT", { aan: d.aan.checked, prijs: d.prijs.value.trim() }, d.aan.checked && !r.domein.aan ? "Opgeslagen. Bovenaan zie je welke prijzen nu passen." : "Opgeslagen");
      };
    },
  };
}
