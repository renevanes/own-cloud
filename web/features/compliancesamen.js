import { dag, nf } from "./backupdoelen.js";

/**
 * Twee vensters van Compliance die over andere mensen gaan: Veilig werken voor iedereen (src/compliance/samen.ts) en nalopen wie erbij kan (nalopen.ts).
 */
export function maakSamen({ api, esc, toon, mis, dialog, knoppen, ververs, stuk }) {
  const $ = (s) => dialog.querySelector(s);

  // ───────── Veilig werken voor iedereen ─────────
  async function samen(melding = "") {
    let s; try { s = await api("/api/compliance/samen"); } catch (err) { return mis(err); }
    const vast = s.beheer ? "" : "disabled", open = s.leden.filter((l) => !l.afspraken || (s.lessen && l.lessen < s.aantal));
    const hoe = (l) => [l.afspraken ? `Akkoord op ${dag(l.afspraken)}` : "Nog niet akkoord", s.lessen && (l.lessen === s.aantal ? "Alle lessen gedaan" : `${nf(l.lessen)} van ${nf(s.aantal)} lessen gedaan`)].filter(Boolean).join(". ");
    toon(`<h3>Veilig werken voor iedereen</h3><p>Iedereen leest de afspraken en zegt of hij akkoord gaat. Met een knop meldt iemand meteen iets verdachts, en dat komt dan bij Voorvallen.</p>
      ${s.afspraken ? `<p class="muted">De afspraken zijn van ${esc(dag(s.afspraken.at))}. Verander je de tekst, dan vraagt je cloud iedereen opnieuw.</p>` : `<p class="muted">Leg eerst de afspraken vast. Er staat een tekst klaar.</p>`}<div><button type="button" class="ghost" data-tekst>De afspraken lezen</button></div>
      <label class="switch"><input type="checkbox" name="aan" ${s.aan ? "checked" : ""} ${s.afspraken ? vast : "disabled"}><span><b>Aan voor iedereen</b><small>Iedereen ziet Veilig werken bij het eigen account, en op Vandaag wat er nog open staat.</small></span></label>
      <label class="switch"><input type="checkbox" name="lessen" ${s.lessen ? "checked" : ""} ${vast}><span><b>Met korte lessen</b><small>${nf(s.aantal)} lessen van een minuut, elk jaar opnieuw.</small></span></label><p class="form-msg ok" role="status">${esc(melding)}</p><p class="error" role="alert"></p>
      ${s.aan ? `<h4>Wie wat deed</h4><ul class="feature-list">${s.leden.map((l) => `<li><span class="grow">${esc(l.naam)}<small>${esc(hoe(l))}</small></span>${open.includes(l) ? `<span class="sv-merk matig">Nog open</span>` : `<span class="sv-merk goed">Klaar</span>`}</li>`).join("")}</ul>${s.herinnerd ? `<p class="muted">Laatste herinnering op ${esc(dag(s.herinnerd))}.</p>` : ""}` : ""}
      ${knoppen(s.aan && open.length && s.beheer ? `<button type="button" class="ghost" data-herinner>Herinneren</button>` : "")}`);
    const doe = async (vraag, klaar) => { try { const r = await vraag(); await ververs(); await samen(klaar(r)); } catch (err) { mis(err); } };
    $("[data-tekst]").onclick = () => void stuk("afspraken");
    for (const n of ["aan", "lessen"]) $(`[name=${n}]`).onchange = () => void doe(() => api("/api/compliance/samen", { method: "PUT", body: { aan: $("[name=aan]").checked, lessen: $("[name=lessen]").checked } }), () => "Opgeslagen.");
    $("[data-herinner]")?.addEventListener("click", () => void doe(() => api("/api/compliance/samen/herinner", { method: "POST" }), (r) => (r.verstuurd === 1 ? "Eén persoon kreeg een bericht in de lijst met meldingen." : `${nf(r.verstuurd)} mensen kregen een bericht in de lijst met meldingen.`)));
  }

  // ───────── Nalopen wie erbij kan ─────────
  async function toegang(melding = "") {
    let l; try { l = await api("/api/compliance/toegang"); } catch (err) { return mis(err); }
    const nog = new Set(l.nogWeg), alles = l.groepen.flatMap((g) => g.dingen), rij = (x) => `<li><label class="check"><input type="checkbox" data-vink="${esc(x.id)}" ${nog.has(x.id) ? "" : "checked"} ${l.beheer && !x.vast ? "" : "disabled"}><span class="grow"><b>${esc(x.naam)}</b><small>${esc(x.detail)}</small></span></label>${x.let ? `<span class="sv-merk matig">${esc(x.let)}</span>` : ""}</li>`;
    toon(`<h3>Nalopen wie erbij kan</h3><p>Klopt het nog? Haal het vinkje weg bij wat weg moet. Intrekken doe je daarna zelf, en tot die tijd staat het bij je taken.</p>${melding ? `<p class="form-msg ok" role="status">${esc(melding)}</p>` : ""}
      ${l.groepen.map((g, i) => `<details class="fold" ${i ? "" : "open"}><summary>${esc(g.naam)}<span class="fold-state">${nf(g.dingen.length)}</span></summary><ul class="feature-list cp-vinken cp-toegang">${g.dingen.map(rij).join("")}</ul></details>`).join("")}
      ${l.beheer ? `<label>Viel er iets op?<textarea name="notitie" rows="2" maxlength="2000"></textarea></label>` : ""}<p class="error" role="alert"></p>
      ${l.eerder.length ? `<details class="fold"><summary>Eerdere keren<span class="fold-state">${nf(l.eerder.length)}</span></summary><ul class="feature-list">${l.eerder.map((r) => `<li><span class="grow">${esc(dag(r.at))}, ${esc(r.naam)}<small>${r.weg.length ? `Moest weg: ${esc(r.weg.join(", "))}` : "Alles klopte nog"}${r.notitie ? `. ${esc(r.notitie)}` : ""}</small></span>${r.klopt ? "" : `<span class="sv-merk slecht">Achteraf gewijzigd</span>`}</li>`).join("")}</ul></details>` : ""}
      ${l.beheer ? `<div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button><button type="button" class="primary" data-klaar>Zo klopt het</button></div>` : knoppen()}`);
    $("[data-klaar]")?.addEventListener("click", async (e) => {
      const b = e.currentTarget, goed = [...dialog.querySelectorAll("[data-vink]:checked")].map((x) => x.dataset.vink), weg = alles.map((x) => x.id).filter((id) => !goed.includes(id)); b.disabled = true;
      try { const r = await api("/api/compliance/toegang", { method: "POST", body: { goed, weg, notitie: $("[name=notitie]").value } }); await ververs(); klaar(r.weg); } catch (err) { b.disabled = false; mis(err); }
    });
  }
  function klaar(weg) {
    toon(`<h3>Nagelopen</h3><p>Het is vastgelegd, met wat er vandaag was. Je cloud vraagt het over een half jaar opnieuw, of wanneer jij dat bij Wie mag wat kiest.</p>
      ${weg.length ? `<h4>Trek dit nog in</h4><ul class="feature-list">${weg.map((x) => `<li><span class="grow">${esc(x.naam)}<small>${esc(x.detail)}</small></span><a href="#instellingen/${esc(x.naar)}">Bekijken</a></li>`).join("")}</ul>` : ""}${knoppen()}`);
  }
  return { samen, toegang };
}
