/**
 * Regels (src/beleid): wat er voor iedereen in de cloud of in een groep geldt. Per regel kiest de eigenaar of iedereen het zelf mag
 * weten, of het vooraf ingevuld is, of dat het vaststaat. Een ander ziet hier wat er voor hem geldt en past aan wat vrij is.
 */
import { icoon } from "/shared/iconen.js";
import { oneOpen, phoneScreen } from "./fold.js";

const LAAG = { dienst: "je aanbieder", cloud: "de eigenaar van de cloud", groep: "een groep waar je in zit", recht: "de eigenaar van de cloud" };
/** Een app (bij Meer) staat aan of uit; iets anders mag of mag niet, of is ja of nee. */
const WOORD = [["Mag", "Mag niet"], ["Aan", "Uit"], ["Ja", "Nee"]], JA_NEE = ["tweede-stap", "vrij-bezet"];
const heet = (i, w) => (i.keuzes ? i.keuzes.find(([k]) => k === w)?.[1] ?? String(w) : i.soort === "aan" ? WOORD[i.elders ? 1 : JA_NEE.includes(i.id) ? 2 : 0][w ? 0 : 1] : String(w));
/** Het veld waarin je kiest wat het wordt. */
function veld(esc, i, w) {
  if (i.soort === "getal" && !i.keuzes) return `<input name="waarde" type="number" required value="${esc(w)}">`;
  const keuzes = i.keuzes ?? [[true, heet(i, true)], [false, heet(i, false)]];
  return `<select name="waarde">${keuzes.map(([k, n]) => `<option value="${esc(JSON.stringify(k))}" ${k === w ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>`;
}
const lees = (el) => (el.type === "number" ? Number(el.value) : JSON.parse(el.value));

/** De onderwerpen, in deze volgorde. Waar een regel bij hoort staat bij de regel zelf (`vak` in src/beleid/lijst.ts). */
const VAKKEN = [["delen", "Delen en links"], ["mail", "Mail"], ["lekken", "Datalekken voorkomen"], ["toegang", "Inloggen en toegang"], ["bewaren", "Hoe lang iets blijft"], ["server", "Drukte en grenzen"], ["elders", "Onderdelen"]];

/** Zet de regel met deze id open, met de blokken waar hij in zit. Op de telefoon staat er per laag hooguit één open. */
function klap(plek, id) {
  for (let d = id && plek.querySelector(`details[data-id="${id}"]`); d && plek.contains(d); d = d.parentElement.closest("details")) d.open = true;
  if (phoneScreen()) oneOpen([...plek.querySelectorAll("details.fold")]);
}

/** Alle regels van één laag ("cloud" of "groep") in `plek`: per onderwerp een blok, met daarin per regel een blok om hem te wijzigen. `na` draait na het opslaan. */
export function regelLijst(plek, { api, esc }, pad, laag, gegevens, na) {
  const vastDoor = (i) => (i.dienst?.stand === "verplicht" ? "je aanbieder" : laag === "groep" && i.cloud?.stand === "verplicht" ? "de eigenaar van de cloud" : null);
  const rij = (i) => {
    const nu = i[laag], vast = vastDoor(i) || i.id === "tweede-stap", hoger = (laag === "groep" && i.cloud) || i.dienst, basis = hoger?.waarde ?? i.standaard;
    const zin = i.id === "tweede-stap" ? "Altijd aan" : vast ? `Vastgezet door ${vast}: ${heet(i, hoger.waarde)}` : !nu ? `Geen regel: ${heet(i, basis)}` : nu.stand === "verplicht" ? `Verplicht: ${heet(i, nu.waarde)}` : `Vooraf ingevuld: ${heet(i, nu.waarde)}`;
    return `<details class="fold regel" data-id="${esc(i.id)}"><summary data-teken="${esc(i.icoon ?? "")}"><span>${esc(i.naam)}<small>${esc(zin)}</small></span></summary><p class="muted">${esc(i.uitleg)}</p>${vast ? "" : `<form>
        <label>Regel<select name="stand"><option value="vrij">Geen regel</option><option value="voor" ${nu?.stand === "voor" ? "selected" : ""}>Vooraf ingevuld, afwijken mag</option><option value="verplicht" ${nu?.stand === "verplicht" ? "selected" : ""}>Verplicht voor iedereen</option></select></label>
        <label data-waarde>Wat geldt er?${veld(esc, i, nu?.waarde ?? basis)}</label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Opslaan</button></div></form>`}</details>`;
  };
  /** Een onderwerp, met rechts hoeveel regels er gelden. Apps staan daarbinnen nog eens per soort. */
  const vak = (titel, l) => {
    const n = l.filter((i) => i[laag] || vastDoor(i)).length, los = l.filter((i) => !i.pakket), pakketten = [...new Set(l.flatMap((i) => i.pakket ?? []))].sort();
    const binnen = los.map(rij).join("") + pakketten.map((p) => vak(p, l.filter((i) => i.pakket === p).map((i) => ({ ...i, pakket: null })))).join("");
    return l.length ? `<details class="fold regel-vak"><summary>${esc(titel)}${n ? `<span class="fold-state">${n === 1 ? "1 regel" : `${n} regels`}</span>` : ""}</summary>${binnen}</details>` : "";
  };
  const teken = (d, open) => {
    plek.innerHTML = d.instellingen.filter((i) => !i.vak && !i.elders).map(rij).join("") + VAKKEN.map(([id, titel]) => vak(titel, d.instellingen.filter((i) => (i.elders ? "elders" : i.vak) === id))).join("");
    klap(plek, open);
    for (const form of plek.querySelectorAll("form")) {
      const f = form.elements, id = form.closest("[data-id]").dataset.id, pas = () => { form.querySelector("[data-waarde]").hidden = f.stand.value === "vrij"; };
      form.onchange = pas; pas();
      form.onsubmit = async (e) => {
        e.preventDefault(); const knop = form.querySelector("button"); knop.disabled = true;
        try { teken(await api(pad, { method: "PUT", body: { id, stand: f.stand.value, ...(f.stand.value === "vrij" ? {} : { waarde: lees(f.waarde) }) } }), id); await na?.(); }
        catch (err) { knop.disabled = false; form.querySelector(".error").textContent = err.message; }
      };
    }
  };
  teken(gegevens);
}

function maak({ api, esc, me, section }) {
  const root = section("afspraken", "Regels"), kop = (uitleg) => `<h2>Regels</h2><p class="muted">${uitleg}</p>`;
  /** Wat er voor jou geldt. Op de telefoon één regel per keuze, met wat het nu is; tik erop voor de uitleg en om te wijzigen. */
  function mijn(plek, d, open) {
    plek.innerHTML = (d.instellingen.map((i) => {
      const vast = i.stand === "verplicht" || i.alleenBeheer, door = vast && LAAG[i.laag], nu = `${esc(heet(i, i.waarde))}${door ? `, gekozen door ${door}` : ""}`;
      const uitleg = `<p class="muted">${esc(i.uitleg)}</p>${vast ? `<p>${icoon("slot")} ${nu}</p>` : `<label>Jouw keuze${veld(esc, i, i.waarde)}</label>`}<p class="error" role="alert"></p>`;
      return phoneScreen() ? `<details class="fold regel" data-id="${esc(i.id)}"><summary data-teken="${esc(i.icoon ?? "")}"><span>${esc(i.naam)}<small>${nu}</small></span></summary>${uitleg}</details>` : `<div class="regel" data-id="${esc(i.id)}"><b>${esc(i.naam)}</b>${uitleg}</div>`;
    }).join("") || "<p>Er gelden geen regels voor je.</p>");
    klap(plek, open);
    for (const el of plek.querySelectorAll("[name=waarde]")) el.onchange = async () => {
      const rij = el.closest("[data-id]"), { id } = rij.dataset;
      try { mijn(plek, await api("/api/beleid/mij", { method: "PUT", body: { id, waarde: lees(el) } }), id); plek.querySelector(`[data-id="${id}"] [name=waarde]`)?.focus(); } catch (err) { rij.querySelector(".error").textContent = err.message; }
    };
  }
  return { show: async () => {
    try {
      const d = await api(me().owner ? "/api/beleid" : "/api/beleid/mij"), eigen = me().owner && d.instellingen.some((i) => !i.alleenBeheer && !i.elders) ? await api("/api/beleid/mij") : null;
      if (!me().owner) { root.innerHTML = `${kop("Wat je cloud of je groep voor je regelt. Wat vrij is, kies je zelf.")}<div data-mij></div>`; return mijn(root.querySelector("[data-mij]"), d); }
      root.innerHTML = `${kop("Voor iedereen in je cloud, ook voor jou. Voor één gezin of team maak je regels bij Groepen.")}<div data-lijst></div>${!eigen ? "" : phoneScreen() ? `<details class="fold regel-vak"><summary>Voor jezelf</summary><div data-mij></div></details>` : "<h3>Voor jezelf</h3><div data-mij></div>"}`;
      if (eigen) { mijn(root.querySelector("[data-mij]"), eigen); oneOpen([...root.querySelectorAll(":scope > details")]); }
      // Een regel voor iedereen kan ook jouw eigen keuze veranderen.
      regelLijst(root.querySelector("[data-lijst]"), { api, esc }, "/api/beleid", "cloud", d, eigen && (async () => mijn(root.querySelector("[data-mij]"), await api("/api/beleid/mij"))));
    } catch (err) { root.innerHTML = `<h2>Regels</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "afspraken") d.show(); } };
