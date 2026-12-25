// Regels per klantgroep en welke onderdelen bij een bundel horen (src/broker/regels), en het blokje op de pagina van een klant.
const STAND = { vrij: "Vrij", voor: "Vooraf ingevuld", verplicht: "Vastgezet" };
const clouds = (n) => (n === 1 ? "1 cloud" : `${n} clouds`);
const waardeNaam = (i, w) => i.keuzes?.find(([k]) => k === w)?.[1] ?? (w === true ? "Aan" : w === false ? "Uit" : String(w));

/** De gekozen groep, zodat hij blijft staan als de pagina opnieuw tekent. */
let wie = "";

export async function regels(g) {
  const { $, $$, esc, root, api, busy, toast, formDlg, rerender } = g;
  const r = await api("/v1/admin/regels");
  const van = (id) => r.groepen.find((x) => x.id === id) ?? r.groepen[0];
  const zin = (i, x) => (x ? `${STAND[x.stand]}: ${esc(waardeNaam(i, x.waarde))}` : STAND.vrij);

  function rij(i, nu, alle) {
    const eigen = nu.regels[i.id], boven = nu.id && !eigen && alle[i.id], x = eigen || boven;
    return `<li><div class="item"><span class="title">${esc(i.naam)}</span><span class="sub">${esc(i.uitleg)}${boven ? "<br>Zoals voor alle klanten." : ""}</span>
      <span class="end"><span class="chip ${x?.stand === "verplicht" ? "warn" : x ? "ok" : ""}">${zin(i, x)}</span><button class="btn small" data-regel="${esc(i.id)}">Wijzigen</button></span></div></li>`;
  }
  const bundelRij = (b) => `<li><div class="item"><span class="title">${esc(b.titel)}</span><span class="sub">${b.zonder.length ? `Zonder ${b.zonder.map((id) => esc(r.onderdelen.find((o) => o.id === id)?.naam ?? id)).join(", ")}` : "Met alle onderdelen"}</span>
      <span class="end"><small class="muted">${clouds(b.clouds)}</small>${r.onderdelen.length ? `<button class="btn small" data-bundel="${esc(b.id)}">Onderdelen kiezen</button>` : ""}</span></div></li>`;

  function teken() {
    const nu = van(wie), alle = van("").regels;
    root.innerHTML = `<h1>Regels en pakketten</h1><p class="lead">Wat je hier kiest, krijgen de clouds van je klanten binnen een kwartier.</p>
      <h2>Regels</h2>${r.groepen.length > 1 ? `<label>Voor wie<select id="wie">${r.groepen.map((x) => `<option value="${esc(x.id)}"${x.id === nu.id ? " selected" : ""}>${x.id ? `${esc(x.naam)} (${clouds(x.clouds)})` : `Alle klanten (${clouds(r.alle)})`}</option>`).join("")}</select></label>` : ""}
      <ul class="list" style="margin-top:12px">${r.instellingen.map((i) => rij(i, nu, alle)).join("") || `<li class="empty">Nog niets te kiezen. Zodra een cloud zich meldt, zie je hier welke instellingen hij kent.</li>`}</ul>
      <h2>Pakketten</h2><p class="hint">Een onderdeel dat niet bij een bundel hoort, kan de klant niet aanzetten. Wat hij er al in bewaarde, blijft staan.</p>
      <ul class="list">${r.bundels.map(bundelRij).join("")}</ul>
      ${r.onderdelen.length ? "" : `<p class="hint">Je kunt onderdelen kiezen zodra een cloud zich meldt die ze kent.</p>`}`;
    const kies = $("#wie");
    if (kies) kies.onchange = () => { wie = kies.value; rerender(); };
    $$("[data-regel]").forEach((b) => b.onclick = () => regel(b));
    $$("[data-bundel]").forEach((b) => b.onclick = () => bundel(b));
  }

  async function regel(b) {
    const i = r.instellingen.find((x) => x.id === b.dataset.regel), nu = van(wie), x = nu.regels[i.id], w = x?.waarde ?? i.standaard;
    const opties = i.keuzes ?? (i.soort === "aan" ? [[true, "Aan"], [false, "Uit"]] : null);
    const standen = [["vrij", nu.id ? "Zoals voor alle klanten" : "Zelf kiezen"], ["voor", "Vooraf ingevuld, en te wijzigen"], ["verplicht", "Vastgezet, niet te wijzigen"]];
    const veld = opties ? `<select name="waarde">${opties.map(([k, l], n) => `<option value="${n}"${k === w ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>` : `<input name="waarde" type="number" step="any" required value="${esc(String(w))}">`;
    const v = await formDlg(i.naam, nu.id ? `Alleen voor ${nu.naam}. Dit gaat voor wat je voor alle klanten koos.` : "Voor alle klanten, behalve de groepen waar je iets anders koos.",
      `<label>Wat mag de klant<select name="stand">${standen.map(([k, l]) => `<option value="${k}"${k === (x?.stand ?? "vrij") ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label><label>Waarde${veld}</label>`, "Opslaan");
    if (!v) return;
    await busy(b, async () => {
      await api("/v1/admin/regels", { method: "PUT", body: { groep: nu.id, id: i.id, stand: v.stand, waarde: opties ? opties[Number(v.waarde)][0] : Number(v.waarde) } });
      toast("Opgeslagen"); rerender();
    });
  }

  async function bundel(b) {
    const x = r.bundels.find((y) => y.id === b.dataset.bundel);
    const v = await formDlg(x.titel, x.clouds ? `Dit geldt ook voor wie deze bundel al heeft (${clouds(x.clouds)}). Haal je iets weg, vertel het ze dan eerst.` : "Vink aan wat bij deze bundel hoort.",
      `<div class="picklist">${r.onderdelen.map((o) => `<label class="check"><input type="checkbox" name="o:${esc(o.id)}"${x.zonder.includes(o.id) ? "" : " checked"}> ${esc(o.naam)} <small>${esc(o.uitleg)}</small></label>`).join("")}</div>`, "Opslaan");
    if (!v) return;
    await busy(b, async () => {
      await api(`/v1/admin/regels/bundels/${encodeURIComponent(x.id)}`, { method: "PUT", body: { zonder: r.onderdelen.filter((o) => !(`o:${o.id}` in v)).map((o) => o.id) } });
      toast("Opgeslagen"); rerender();
    });
  }
  teken();
}

/** Op de pagina van een klant: wat er voor zijn cloud geldt. */
export async function klantRegels(g, o, el) {
  const { esc, api } = g, r = await api(`/v1/admin/clouds/${encodeURIComponent(o.id)}/regels`);
  if (!r.instellingen.length && !r.zonder.length) { el.innerHTML = `<p class="hint">Voor deze cloud gelden geen eigen regels.</p>`; return; }
  el.innerHTML = `<dl class="facts">${r.instellingen.map((i) => `<dt>${esc(i.naam)}</dt><dd>${esc(waardeNaam({}, i.waarde))}, ${i.stand === "verplicht" ? "vastgezet" : "vooraf ingevuld"}${i.bekend ? "" : ` <small class="muted">(kent deze cloud nog niet)</small>`}</dd>`).join("")}
    ${r.zonder.length ? `<dt>Niet in de bundel</dt><dd>${r.zonder.map(esc).join(", ")}</dd>` : ""}</dl>${r.doorgevoerd ? "" : `<p class="hint">Nog niet doorgevoerd. Dat gebeurt bij de volgende melding van de cloud.</p>`}`;
}
