/**
 * Regels (src/beleid): wat er voor iedereen in de cloud of in een groep geldt. Per regel kiest de eigenaar of iedereen het zelf mag
 * weten, of het vooraf ingevuld is, of dat het vaststaat. Een ander ziet hier wat er voor hem geldt en past aan wat vrij is.
 */
import { icoon } from "/shared/iconen.js";

const LAAG = { dienst: "je aanbieder", cloud: "de eigenaar van de cloud", groep: "een groep waar je in zit" };
/** Een onderdeel (Uitbreidingen) staat aan of uit; iets anders mag of mag niet, of is ja of nee. */
const WOORD = [["Mag", "Mag niet"], ["Aan", "Uit"], ["Ja", "Nee"]], JA_NEE = ["tweede-stap", "vrij-bezet"];
const heet = (i, w) => (i.keuzes ? i.keuzes.find(([k]) => k === w)?.[1] ?? String(w) : i.soort === "aan" ? WOORD[i.elders ? 1 : JA_NEE.includes(i.id) ? 2 : 0][w ? 0 : 1] : String(w));
/** Het veld waarin je kiest wat het wordt. */
function veld(esc, i, w) {
  if (i.soort === "getal" && !i.keuzes) return `<input name="waarde" type="number" required value="${esc(w)}">`;
  const keuzes = i.keuzes ?? [[true, heet(i, true)], [false, heet(i, false)]];
  return `<select name="waarde">${keuzes.map(([k, n]) => `<option value="${esc(JSON.stringify(k))}" ${k === w ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>`;
}
const lees = (el) => (el.type === "number" ? Number(el.value) : JSON.parse(el.value));

/** Waar er veel van zijn, staan ze samen onder één kopje. */
const VAKKEN = [["bewaren", "Hoe lang iets blijft"], ["server", "Drukte en grenzen"], ["elders", "Onderdelen"]];

/** Alle regels van één laag ("cloud" of "groep") in `plek`, met per regel een uitklapblok om hem te wijzigen. */
export function regelLijst(plek, { api, esc }, pad, laag, gegevens) {
  const teken = (d, open) => {
    const rij = (i) => {
      const nu = i[laag], vast = i.dienst?.stand === "verplicht" ? "je aanbieder" : laag === "groep" && i.cloud?.stand === "verplicht" ? "de eigenaar van de cloud" : null;
      const hoger = (laag === "groep" && i.cloud) || i.dienst, basis = hoger?.waarde ?? i.standaard;
      const zin = vast ? `Vastgezet door ${vast}: ${heet(i, hoger.waarde)}` : !nu ? `Geen regel: ${heet(i, basis)}` : nu.stand === "verplicht" ? `Verplicht: ${heet(i, nu.waarde)}` : `Vooraf ingevuld: ${heet(i, nu.waarde)}`;
      return `<details class="fold regel" data-id="${esc(i.id)}" ${open === i.id ? "open" : ""}><summary><span>${esc(i.naam)}<small>${esc(zin)}</small></span></summary><p class="muted">${esc(i.uitleg)}</p>${vast ? "" : `<form>
        <label>Regel<select name="stand"><option value="vrij">Geen regel</option><option value="voor" ${nu?.stand === "voor" ? "selected" : ""}>Vooraf ingevuld, afwijken mag</option><option value="verplicht" ${nu?.stand === "verplicht" ? "selected" : ""}>Verplicht voor iedereen</option></select></label>
        <label data-waarde>Wat geldt er?${veld(esc, i, nu?.waarde ?? basis)}</label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Opslaan</button></div></form>`}</details>`;
    };
    plek.innerHTML = d.instellingen.filter((i) => !i.vak && !i.elders).map(rij).join("") + VAKKEN.map(([vak, titel]) => {
      const l = d.instellingen.filter((i) => (i.elders ? "elders" : i.vak) === vak);
      return l.length ? `<details class="fold regel-vak" ${l.some((i) => i.id === open) ? "open" : ""}><summary>${esc(titel)}</summary>${l.map(rij).join("")}</details>` : "";
    }).join("");
    for (const form of plek.querySelectorAll("form")) {
      const f = form.elements, id = form.closest("[data-id]").dataset.id, pas = () => { form.querySelector("[data-waarde]").hidden = f.stand.value === "vrij"; };
      form.onchange = pas; pas();
      form.onsubmit = async (e) => {
        e.preventDefault(); const knop = form.querySelector("button"); knop.disabled = true;
        try { teken(await api(pad, { method: "PUT", body: { id, stand: f.stand.value, ...(f.stand.value === "vrij" ? {} : { waarde: lees(f.waarde) }) } }), id); }
        catch (err) { knop.disabled = false; form.querySelector(".error").textContent = err.message; }
      };
    }
  };
  teken(gegevens);
}

function maak({ api, esc, me, section }) {
  const root = section("afspraken", "Regels"), kop = (uitleg) => `<h2>Regels</h2><p class="muted">${uitleg}</p>`;
  /** Wat er voor jou geldt; `waarde` null is weer zoals het ingevuld was. */
  function mijn(plek, d) {
    plek.innerHTML = (d.instellingen.map((i) => {
      const vast = i.stand === "verplicht" || i.alleenBeheer, door = LAAG[i.laag];
      return `<div class="regel" data-id="${esc(i.id)}"><b>${esc(i.naam)}</b><p class="muted">${esc(i.uitleg)}</p>${vast ? `<p>${icoon("slot")} ${esc(heet(i, i.waarde))}${door ? `, gekozen door ${door}` : ""}</p>` : `<label>Jouw keuze${veld(esc, i, i.waarde)}</label>`}<p class="error" role="alert"></p></div>`;
    }).join("") || "<p>Er gelden geen regels voor je.</p>");
    for (const el of plek.querySelectorAll("[name=waarde]")) el.onchange = async () => {
      const vak = el.closest("[data-id]");
      try { mijn(plek, await api("/api/beleid/mij", { method: "PUT", body: { id: vak.dataset.id, waarde: lees(el) } })); } catch (err) { vak.querySelector(".error").textContent = err.message; }
    };
  }
  return { show: async () => {
    try {
      const d = await api(me().owner ? "/api/beleid" : "/api/beleid/mij"), eigen = me().owner && d.instellingen.some((i) => !i.alleenBeheer && !i.elders) ? await api("/api/beleid/mij") : null;
      if (!me().owner) { root.innerHTML = `${kop("Wat je cloud of je groep voor je regelt. Wat vrij is, kies je zelf.")}<div data-mij></div>`; return mijn(root.querySelector("[data-mij]"), d); }
      root.innerHTML = `${kop("Voor iedereen in je cloud, ook voor jou. Voor één gezin of team maak je regels bij Groepen.")}<div data-lijst></div>${eigen ? "<h3>Voor jezelf</h3><div data-mij></div>" : ""}`;
      if (eigen) mijn(root.querySelector("[data-mij]"), eigen);
      regelLijst(root.querySelector("[data-lijst]"), { api, esc }, "/api/beleid", "cloud", d);
    } catch (err) { root.innerHTML = `<h2>Regels</h2><p class="error">${esc(err.message)}</p>`; }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "afspraken") d.show(); } };
