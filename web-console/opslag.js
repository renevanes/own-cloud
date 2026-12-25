// Opslag bijkopen of minderen bij je aanbieder (src/broker/ruimte).

/** `o` komt uit het abonnement; `g`: api, busy, fail, eurStr en `klaar` als het gelukt is. */
export function opslagPaneel(box, o, g) {
  box.innerHTML = `<form class="fields" id="of"><label>Extra opslag bovenop de ${o.bundelGb} GB in je pakket, in GB<input type="number" name="gb" min="0" max="${o.stap ? 10000 : o.extraGb}" step="${o.stapGb}" value="${o.extraGb}" required></label>
    <p class="muted" style="margin:0"><small>${o.stap ? `${g.eurStr(o.stap)} per ${o.stapGb} GB per maand. ` : ""}${o.nu ? `Voor je ${o.extraGb} GB extra betaal je nu ${g.eurStr({ value: o.nu })} per maand; die prijs houd je. ` : ""}Het nieuwe bedrag geldt vanaf de volgende betaling.</small></p>
    <div><button class="btn primary">Opslaan</button></div></form>`;
  const f = box.querySelector("form");
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { g.klaar(await g.busy(f.querySelector("button"), () => g.api("/api/dienst/opslag", { method: "POST", body: { gb: Number(f.gb.value) } }))); }
    catch (err) { g.fail(err); }
  };
}
