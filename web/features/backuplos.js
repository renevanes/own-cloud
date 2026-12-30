import { vlag } from "/shared/soevereiniteit.js";
import { bytes } from "/shared/weergave.js";
import { begin, dag, geld, moment } from "./backupdoelen.js";
import { LAAG, geldPer } from "./backupschema.js";
import { melding } from "./melding.js";

/** Losse back-ups (src/cluster/lossebackups.ts) maken, vasthouden en bekijken, en één back-up uit de lijst. */
const JAAR = 365.25 * 864e5, DUUR = { 1: "Een jaar", 2: "Twee jaar", 5: "Vijf jaar", 7: "Zeven jaar", 10: "Tien jaar" };
const REDEN = { recent: "Hoort bij de laatste dagen, waarvan alles blijft.", begin: "Het begin van de laatste dagen. Hij gaat weg zodra een nieuwere dat overneemt.", dag: "Blijft als de back-up van die dag.", week: "Blijft als de back-up van die week.", maand: "Blijft als de back-up van die maand.", kwartaal: "Blijft als de back-up van dat kwartaal.", jaar: "Blijft als de back-up van dat jaar." };
export const TAG = { dag: "Dag", week: "Week", maand: "Maand", kwartaal: "Kwartaal", jaar: "Jaar" };
const invoerDatum = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const einde = (datum) => new Date(`${datum}T23:59:59`).getTime();
const venster = (id) => { const dlg = document.createElement("dialog"); dlg.className = "dlg files-dlg clouds-dlg"; dlg.id = id; document.body.append(dlg); dlg.onclose = () => dlg.remove(); return dlg; };

/** De back-up die je cloud zelf elke maand vastzet (backuplangslot.js) heeft geen eigen naam. */
export const losNaam = (l) => (l.maand ? "Elke maand op slot" : l.naam);

/** Hoe het met een losse back-up staat, in één regel. */
export function losStand(r) {
  const klaar = r.plekken.filter((p) => p.stand === "klaar").length;
  if (r.gaatWeg) return r.plekken.some((p) => p.stand === "dicht") ? "Mag weg, maar je cloud mag dat hier niet zelf" : "Wordt weggehaald";
  if (!klaar) return r.plekken.some((p) => p.fout) ? "Lukt nog niet, je cloud probeert het opnieuw" : "Wordt gemaakt";
  return `${r.tot ? `Blijft tot ${dag(r.tot)}` : "Blijft altijd"}${klaar < r.plekken.length ? `, staat op ${klaar} van ${r.plekken.length} plekken` : ""}`;
}
const FOUT = { archief: "Deze back-up staat in het archief. Haal hem daar eerst uit.", weg: "De back-up die je wilde vasthouden is er niet meer.", stil: "Dit lukte nog niet. Je cloud probeert het later opnieuw." };
function plekZin(r, p) {
  if (p.stand === "klaar") return `Staat hier, in opslag: ${LAAG[p.laag].toLowerCase()}.${r.slot ? (p.slotTot ? ` Op slot tot ${dag(p.slotTot)}.` : " Niet op slot: deze opslagplaats kan dat niet of bevestigt het niet.") : ""}`;
  if (p.stand === "dicht") return p.slotTot > Date.now() ? `Staat hier nog op slot tot ${dag(p.slotTot)}.` : "Hier mag je cloud niets weghalen. Dat doe jij in Beheer, bij Back-ups opruimen.";
  return p.fout ? FOUT[p.fout] : "Wordt gemaakt.";
}

/** Een nieuwe maken, een bestaande vasthouden (`bron`), of een losse back-up bekijken en aanpassen (`r`). */
export function losVenster({ api, esc, d, r, bron, klaar, bekijk }) {
  const dlg = venster("backupLosDlg"), nu = Date.now(), plekken = d.plekken.filter((p) => p.doel !== "werk"), datum = r?.tot ? invoerDatum(r.tot) : invoerDatum(nu + JAAR), kan = (l) => plekken.some((p) => p.soorten[l]);
  const thuis = d.plekken.filter((p) => p.doel === "eigen" && r?.plekken.some((x) => x.id === p.id)), slot = r ? Math.max(0, ...r.plekken.map((p) => p.slotTot ?? 0)) : 0;
  dlg.innerHTML = `<form><h3>${r ? "Losse back-up" : bron ? "Deze back-up vasthouden" : "Losse back-up maken"}</h3>
    <p class="muted">${r ? `${r.moment ? `Alles zoals het was op ${dag(r.moment)}.` : "Wordt gemaakt."} ${r.door ? `Gevraagd door ${esc(r.door)} op ${dag(r.gevraagd)}.` : ""}` : bron ? `Alles zoals het was: ${esc(moment(bron.at))}. Er komt een eigen exemplaar, los van je schema.` : "Alles zoals het nu is, los van je schema. Bijvoorbeeld voor je administratie, of voordat je iets groots verandert."}</p>
    <label>Naam<input name="naam" maxlength="80" required value="${esc(r?.naam ?? (bron ? `Back-up van ${dag(bron.at)}` : `Back-up van ${dag(nu)}`))}"></label>
    <label>Waarom<input name="reden" maxlength="500" placeholder="Bijvoorbeeld de jaarafsluiting" value="${esc(r?.reden ?? "")}"></label>
    <label>Bewaren${`<select name="hoelang">${Object.entries(DUUR).filter(() => !r).map(([n, t]) => `<option value="${n}" ${n === "1" ? "selected" : ""}>${t}</option>`).join("")}<option value="datum" ${r?.tot ? "selected" : ""}>Tot een datum</option><option value="altijd" ${r && !r.tot ? "selected" : ""}>Altijd</option></select>`}</label>
    <label data-datum>Tot en met<input type="date" name="datum" value="${datum}" min="${invoerDatum(Math.max(slot, nu + 2 * 864e5))}" max="${invoerDatum(nu + 15.9 * JAAR)}"></label>
    ${r ? `<ul class="feature-list">${r.plekken.map((p) => `<li><span class="grow"><b>${vlag(p.land)} ${esc(p.naam)}</b><small>${plekZin(r, p)}</small></span></li>`).join("")}</ul>${r.grootte ? `<p class="muted">Elk exemplaar is ${bytes(r.grootte)}. Je foto's, mail en bestanden van toen staan al in je back-up.</p>` : ""}`
      : `<label>Soort opslag<select name="laag">${Object.keys(LAAG).filter((l) => l === "gewoon" || kan(l)).map((l) => `<option value="${l}">${LAAG[l]}</option>`).join("")}</select></label>
    <fieldset class="bs-plekken"><legend>Waar</legend>${plekken.map((p) => `<label class="check"><input type="checkbox" name="plek" value="${p.id}" checked><span>${vlag(p.land)} ${esc(p.naam)}</span></label>`).join("")}</fieldset>
    <label class="check" data-slot><input type="checkbox" name="slot"><span>Op slot tot die datum<small>Niemand kan hem dan eerder weghalen in je cloud, ook jij niet. Kan een opslagplaats dat niet, dan zie je dat hier.</small></span></label>
    <p class="muted" data-kost></p>`}
    <p class="error" role="alert"></p><div class="row wrap">${r && !r.gaatWeg ? `<button type="button" class="ghost danger" data-weg ${slot > nu ? "disabled" : ""}>Weghalen</button>` : ""}${r?.moment ? `<button type="button" class="ghost" data-bekijk>Bekijken</button>` : ""}<span class="grow"></span><button type="button" class="ghost" data-dicht>${r?.gaatWeg ? "Sluiten" : "Annuleren"}</button>${r?.gaatWeg ? "" : `<button class="primary">${r ? "Opslaan" : bron ? "Vasthouden" : "Maken"}</button>`}</div></form>`;
  const f = dlg.querySelector("form"), el = f.elements, vak = (s) => dlg.querySelector(`[data-${s}]`), fout = (e) => { dlg.querySelector(".error").textContent = e.message; };
  const gekozen = () => [...f.querySelectorAll('[name="plek"]:checked')].map((x) => x.value);
  function toon() {
    const h = el.hoelang.value; vak("datum").hidden = h !== "datum"; if (r) return;
    vak("slot").hidden = h === "altijd";
    const id = gekozen(), groot = Math.max(0, bron?.grootte ?? 0, ...d.plekken.map((p) => p.grootte ?? 0)), laag = el.laag.value, prijs = plekken.filter((p) => id.includes(p.id)).map((p) => (p.soorten[laag] ?? p.soorten.gewoon).prijs);
    vak("kost").textContent = `${groot && id.length ? `Samen ${bytes(groot * id.length)}, ${geldPer(prijs.includes(null) ? null : prijs.reduce((a, b) => a + (b * groot) / 1e9, 0))}. ` : ""}${laag === "archief" ? "Uit het archief halen duurt een paar minuten tot een dag. " : ""}Je foto's, mail en bestanden van nu staan al in je back-up en tellen hier niet mee.`;
  }
  const tot = () => (el.hoelang.value === "altijd" ? 0 : el.hoelang.value === "datum" ? einde(el.datum.value) : einde(invoerDatum(nu + Number(el.hoelang.value) * JAAR)));
  f.addEventListener("change", toon); toon(); vak("dicht").onclick = () => dlg.close();
  if (vak("bekijk")) vak("bekijk").onclick = () => { dlg.close(); bekijk(r.moment); };
  if (vak("weg")) vak("weg").onclick = async () => {
    if (!confirm(`${r.naam}\n\nDeze losse back-up voorgoed weghalen?${thuis.length ? " Op je eigen machine blijft hij staan: daar mag je cloud niets weghalen." : ""}`)) return;
    try { await api(`/api/backups/los/${r.id}`, { method: "DELETE" }); dlg.close(); await klaar(); melding("Je cloud haalt hem weg."); } catch (e) { fout(e); }
  };
  f.onsubmit = async (e) => {
    e.preventDefault(); const knop = f.querySelector(".primary"); if (!knop) return dlg.close();
    if (!r && !gekozen().length) return fout(new Error("Kies minstens één plek"));
    const wat = { naam: el.naam.value.trim(), reden: el.reden.value.trim(), tot: tot() }; if (r && wat.tot && r.tot && invoerDatum(wat.tot) === invoerDatum(r.tot)) wat.tot = r.tot;
    knop.disabled = true;
    try {
      if (r) await api(`/api/backups/los/${r.id}`, { method: "PATCH", body: wat });
      else await api("/api/backups/los", { method: "POST", body: { ...wat, laag: el.laag.value, slot: !!wat.tot && el.slot.checked, plekken: gekozen(), ...(bron ? { bron: bron.naam } : {}) } });
      dlg.close(); await klaar(); melding(r ? "Opgeslagen." : "Je cloud maakt hem nu. Je kunt dit scherm gewoon sluiten.");
    } catch (err) { fout(err); knop.disabled = false; }
  };
  dlg.showModal();
}

/** Eén back-up uit de lijst: waar hij staat, waarom hij blijft, en wat je ermee kunt. */
export function backupVenster({ api, esc, b, klaar, bekijk, vast }) {
  const dlg = venster("backupDlg"), weg = b.plekken.every((p) => p.weg), alleenArchief = b.plekken.every((p) => p.laag === "archief" && !p.dooi?.klaar);
  const plek = (p) => `<li><span class="grow"><b>${vlag(p.land)} ${esc(p.naam)}</b><small>${LAAG[p.laag]}${p.weg ? ", mag weg volgens je schema" : ""}${p.dooi ? (p.dooi.klaar ? `. Uit het archief, te lezen tot ${dag(p.dooi.at + 7 * 864e5)}` : `. Wordt sinds ${moment(p.dooi.at)} uit het archief gehaald`) : ""}</small></span>${p.laag === "archief" && !p.dooi ? `<button type="button" class="ghost" data-dooi="${p.id}">Uit archief halen</button>` : ""}</li>`;
  dlg.innerHTML = `<h3>${esc(begin(moment(b.at)))}</h3><p>${b.los ? `${b.los.maand ? "Deze staat op slot voor iedereen." : `Losse back-up: ${esc(b.los.naam)}.`} ${b.los.tot ? `Blijft tot ${dag(b.los.tot)}.` : "Blijft altijd."}` : weg ? "Past niet meer in je schema en gaat weg." : b.waarom.length ? b.waarom.map((w) => REDEN[w]).join(" ") : "Blijft staan: je bewaart alles."}</p>
    <ul class="feature-list">${b.plekken.map(plek).join("")}</ul><p class="muted">Een volledige kopie van ${bytes(b.grootte)}. Foto's, mail en bestanden staan apart in je back-up, elk één keer.</p>
    <p class="error" role="alert"></p><div class="row wrap"><button type="button" class="ghost" data-bekijk ${alleenArchief ? "disabled" : ""}>Bekijken</button>${b.los ? "" : `<button type="button" class="ghost" data-vast ${alleenArchief ? "disabled" : ""}>Vasthouden</button>`}<span class="grow"></span><button type="button" class="ghost" data-dicht>Sluiten</button></div>`;
  dlg.onclick = async (e) => {
    const k = e.target.closest("button"); if (!k) return;
    if ("dicht" in k.dataset) return dlg.close();
    if ("bekijk" in k.dataset) { dlg.close(); return bekijk(b.at); }
    if ("vast" in k.dataset) { dlg.close(); return vast(b); }
    if (!k.dataset.dooi) return;
    if (!confirm(`Deze back-up uit het archief halen?\n\nDat duurt een paar minuten tot een dag. Daarna is hij zeven dagen te lezen. Bij Scaleway kost het ongeveer ${geld(Math.max(0.01, (b.grootte / 1e9) * 0.009))}.`)) return;
    k.disabled = true;
    try { await api("/api/backups/ontdooi", { method: "POST", body: { plek: k.dataset.dooi, naam: b.naam } }); dlg.close(); await klaar(); melding("Gevraagd. Bij Alle back-ups zie je wanneer hij er is."); } catch (err) { dlg.querySelector(".error").textContent = err.message; k.disabled = false; }
  };
  dlg.showModal();
}
