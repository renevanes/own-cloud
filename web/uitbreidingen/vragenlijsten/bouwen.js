import { icoon } from "/shared/iconen.js";

/** De soorten vragen, zoals ze heten op het scherm (src/vragenlijsten/vragen.ts). */
const SOORT = { keuze: "Eén antwoord kiezen", meer: "Meer antwoorden kiezen", cijfer: "Een cijfer geven", tekst: "Kort antwoord", lang: "Lang antwoord", getal: "Een getal", datum: "Een datum" };
const v = (soort, tekst, verplicht = true, meer = {}) => ({ soort, tekst, verplicht, ...meer });
/** Waar je mee begint. Alles is daarna te wijzigen. */
const BEGIN = {
  peiling: { naam: "Peiling", uitleg: "Eén vraag met een paar keuzes.", icoon: "vink", samen: true },
  aanmelden: { naam: "Aanmelden", uitleg: "Wie komt er, en met hoeveel?", icoon: "persoon-erbij", vragen: () => [v("keuze", "Kom je?", true, { opties: ["Ja", "Nee", "Misschien"] }), v("getal", "Met hoeveel personen?", false), v("tekst", "Moeten we rekening houden met eten?", false)] },
  mening: { naam: "Wat vond je ervan?", uitleg: "Een cijfer en ruimte voor een toelichting.", icoon: "ster", anoniem: true, vragen: () => [v("cijfer", "Welk cijfer geef je?", true, { tot: 10 }), v("lang", "Wat ging er goed?", false), v("lang", "Wat kan er beter?", false)] },
  leeg: { naam: "Leeg formulier", uitleg: "Zelf alle vragen maken.", icoon: "tekst", vragen: () => [v("tekst", "Wat is je vraag?")] },
};

/** Vragen opstellen. Er is geen knop Opslaan: elk venster bewaart meteen. */
export function maakBouwen({ api, esc, venster, probeer, dialog, ga, opnieuw, deel }) {
  const keuzes = (o = []) => `<label>Keuzes <small class="muted">Elke keuze op een eigen regel</small><textarea name="opties" rows="4" maxlength="6000" required>${esc(o.join("\n"))}</textarea></label>`;
  const regels = (veld) => veld.value.split("\n").map((s) => s.trim()).filter(Boolean);
  /** Alleen wat je wijzigt; de rest gaat mee zoals het was. */
  const bewaar = (l, nieuw) => { const { titel, uitleg, vragen, anoniem, samen, tot } = { ...l, ...nieuw }; return api(`/api/vragenlijsten/${l.id}`, { method: "PUT", body: { titel, uitleg, vragen, anoniem, samen, tot } }); };

  function nieuw() {
    const form = venster("Wat wil je vragen?", `<ul class="vl-lijst">${Object.entries(BEGIN).map(([id, b]) => `<li><button type="button" class="meer-row" data-begin="${id}">${icoon(b.icoon)}<span class="grow"><b>${b.naam}</b><small>${b.uitleg}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>`);
    form.onclick = (e) => { const id = e.target.closest("[data-begin]")?.dataset.begin; if (id) begin(id); };
  }
  function begin(id) {
    const b = BEGIN[id], peiling = id === "peiling";
    venster(b.naam, `<label>${peiling ? "Je vraag" : "Naam"} <input name="titel" maxlength="200" required></label>${peiling ? `${keuzes()}<label class="check"><input type="checkbox" name="meer"><span>Meer dan één keuze mag</span></label>` : ""}`, "Verder", async (form) => {
      const f = form.elements, titel = f.titel.value;
      const l = await api("/api/vragenlijsten", { method: "POST", body: { titel, anoniem: !!b.anoniem, samen: !!b.samen, vragen: peiling ? [v(f.meer.checked ? "meer" : "keuze", titel, true, { opties: regels(f.opties) })] : b.vragen() } });
      ga(`${l.id}/vragen`);
      if (peiling) { await deel(l.id); return true; } // een peiling is meteen klaar om te delen
    }).elements.titel.focus();
  }

  function teken(vak, l) {
    vak.innerHTML = `${l.vast ? `<p class="note">Er zijn al antwoorden, dus de vragen liggen vast. Maak een kopie als je iets anders wilt vragen.</p>` : ""}
      <ol class="vl-lijst">${l.vragen.map((q, i) => { const binnen = `<span class="vl-nr">${i + 1}</span><span class="grow"><b>${esc(q.tekst)}</b><small>${SOORT[q.soort]}${q.verplicht ? "" : " · mag leeg blijven"}</small></span>`; return `<li>${l.vast ? `<div class="meer-row">${binnen}</div>` : `<button type="button" class="meer-row" data-vraag="${i}">${binnen}${icoon("rechts", "chev")}</button>`}</li>`; }).join("")}</ol>
      <div class="knoppenrij">${l.vast ? `<button type="button" class="ghost" data-kopie>${icoon("kopieer")}Kopie maken</button>` : `<button type="button" class="ghost" data-vraag="${l.vragen.length}">${icoon("plus")}Vraag toevoegen</button>`}<button type="button" class="ghost" data-instel>${icoon("instellingen")}Instellingen</button></div>`;
    vak.onclick = async (e) => {
      const q = e.target.closest("[data-vraag]");
      if (q) return vraag(l, Number(q.dataset.vraag));
      if (e.target.closest("[data-instel]")) return instellen(l);
      if (e.target.closest("[data-kopie]")) kopie(l);
    };
  }

  function vraag(l, i) {
    const oud = l.vragen[i], q = oud ?? v("keuze", ""), laatste = l.vragen.length - 1;
    const form = venster(oud ? `Vraag ${i + 1}` : "Nieuwe vraag", `<label>Vraag <input name="tekst" maxlength="500" required value="${esc(q.tekst)}"></label>
      <label>Soort antwoord <select name="soort">${Object.entries(SOORT).map(([id, naam]) => `<option value="${id}" ${id === q.soort ? "selected" : ""}>${naam}</option>`).join("")}</select></label>
      <div data-bij="keuzes">${keuzes(q.opties)}</div>
      <label data-bij="cijfer">Van 1 tot en met <select name="tot"><option ${q.tot === 10 ? "" : "selected"}>5</option><option ${q.tot === 10 ? "selected" : ""}>10</option></select></label>
      <label class="check"><input type="checkbox" name="verplicht" ${q.verplicht ? "checked" : ""}><span>Moet ingevuld worden</span></label>
      ${oud ? `<div class="row vl-schuif"><button type="button" class="ghost" data-schuif="-1" ${i ? "" : "hidden"}>Omhoog</button><button type="button" class="ghost" data-schuif="1" ${i < laatste ? "" : "hidden"}>Omlaag</button><span class="grow"></span><button type="button" class="ghost danger" data-weg ${laatste ? "" : "hidden"}>Verwijderen</button></div>` : ""}`, "Bewaren", async () => { await zet(lees()); });
    const f = form.elements;
    const pas = () => { const s = f.soort.value, k = s === "keuze" || s === "meer"; form.querySelector('[data-bij="keuzes"]').hidden = f.opties.disabled = !k; form.querySelector('[data-bij="cijfer"]').hidden = s !== "cijfer"; };
    const lees = () => { const s = f.soort.value; return v(s, f.tekst.value, f.verplicht.checked, s === "keuze" || s === "meer" ? { opties: regels(f.opties) } : s === "cijfer" ? { tot: Number(f.tot.value) } : {}); };
    const zet = async (nu, plek = i) => { const vragen = l.vragen.filter((_, n) => n !== i); if (nu) vragen.splice(plek, 0, nu); await bewaar(l, { vragen }); await opnieuw(); };
    f.soort.onchange = pas; pas(); if (!oud) f.tekst.focus();
    form.onclick = (e) => {
      const s = e.target.closest("[data-schuif]");
      if (s) { if (form.reportValidity()) void probeer(form, () => zet(lees(), i + Number(s.dataset.schuif))); }
      else if (e.target.closest("[data-weg]")) void probeer(form, () => zet(null));
    };
  }

  function instellen(l) {
    const d = l.tot && new Date(l.tot), dagWaarde = d ? [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-") : "";
    venster("Instellingen", `<label>Naam <input name="titel" maxlength="200" required value="${esc(l.titel)}"></label>
      <label>Uitleg <small class="muted">Staat boven de vragen, mag leeg blijven</small><textarea name="uitleg" rows="2" maxlength="2000">${esc(l.uitleg)}</textarea></label>
      <label>Laatste dag om te antwoorden <input type="date" name="tot" value="${dagWaarde}"></label>
      <label class="check"><input type="checkbox" name="anoniem" ${l.anoniem ? "checked" : ""} ${l.vast ? "disabled" : ""}><span>Anoniem<small class="muted">Je ziet niet wie wat antwoordde. De uitslag komt vanaf 3 antwoorden.</small></span></label>
      <label class="check"><input type="checkbox" name="samen" ${l.samen ? "checked" : ""} ${l.vast ? "disabled" : ""}><span>Iedereen ziet de uitslag<small class="muted">Na het antwoorden, zonder namen en zonder eigen teksten.</small></span></label>`, "Bewaren",
    async (form) => { const f = form.elements; await bewaar(l, { titel: f.titel.value, uitleg: f.uitleg.value, anoniem: f.anoniem.checked, samen: f.samen.checked, tot: f.tot.value ? new Date(`${f.tot.value}T23:59:59`).getTime() : null }); await opnieuw(); });
  }

  async function kopie(l) { const k = await api(`/api/vragenlijsten/${l.id}/kopie`, { method: "POST", body: {} }); ga(`${k.id}/vragen`); }
  function meer(l) {
    const knop = (wat, ic, tekst, klas = "") => `<li><button type="button" class="meer-row ${klas}" data-doe="${wat}">${icoon(ic)}<span class="grow">${tekst}</span></button></li>`;
    const form = venster(esc(l.titel), `<ul class="vl-lijst">${l.status === "open" ? knop("dicht", "stop", "Sluiten, er kan niemand meer antwoorden") : l.status === "dicht" ? knop("open", "speel", "Weer openzetten") : ""}
      ${l.status === "open" && l.klaar < l.wie.length ? knop("herinner", "bel", "Herinner wie nog niet antwoordde") : ""}${l.aantal ? knop("csv", "download", "Antwoorden opslaan voor Excel") : ""}${knop("kopie", "kopieer", "Kopie maken")}${knop("weg", "prullenbak", "Verwijderen, met alle antwoorden", "danger")}</ul>`);
    form.onclick = (e) => {
      const wat = e.target.closest("[data-doe]")?.dataset.doe; if (!wat) return;
      void probeer(form, async () => {
        if (wat === "csv") { location.href = `/api/vragenlijsten/${l.id}/antwoorden.csv`; return; }
        if (wat === "kopie") return kopie(l);
        if (wat === "weg") { if (!confirm("Deze vragenlijst en alle antwoorden verwijderen? Dit kun je niet ongedaan maken.")) return true; await api(`/api/vragenlijsten/${l.id}`, { method: "DELETE" }); return ga(""); }
        if (wat === "herinner") { await api(`/api/vragenlijsten/${l.id}/herinner`, { method: "POST", body: {} }); form.querySelector(".error").textContent = ""; form.querySelector("[data-doe=herinner] .grow").textContent = "Herinnering verstuurd"; return true; }
        await api(`/api/vragenlijsten/${l.id}/status`, { method: "POST", body: { open: wat === "open" } }); await opnieuw();
      });
    };
  }
  return { nieuw, teken, meer, dialog };
}
