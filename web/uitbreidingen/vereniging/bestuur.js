import { icoon } from "/shared/iconen.js";
import { keus } from "/shared/deelscherm.js";
import { dag, GEBEURD, MAG, moment } from "./woorden.js";

/** Wie er in het bestuur zit, wat elke functie mag, en wie het eerder deed. */
export function maakBestuur(ctx) {
  const { st, esc, lees, zet, ds, dlg, teken, weg, regel, knop, melding } = ctx; let b = null;
  const wie = (t) => t.wissel ? `${esc(t.naam)}, wordt overgedragen` : `${esc(t.naam)}${t.tot ? `, tot ${dag(t.tot)}` : t.van > st.v.vandaag ? `, vanaf ${dag(t.van)}` : ""}`;
  async function html() {
    b = await lees("/bestuur"); const rij = (f) => regel("functie", f.wie.length ? "persoon" : "persoon-erbij", esc(f.naam), f.wie.length ? f.wie.map(wie).join("<br>") : "Nog niemand", `data-id="${f.id}"`);
    return `<div class="vg-smal"><ul class="files-acts vg-functies">${b.functies.map(rij).join("")}</ul>${b.regelt ? knop("functieErbij", "plus", "Functie erbij") : ""}
      ${b.zonder.length ? `<p class="muted">${b.zonder.length === 1 ? `${esc(b.zonder[0].naam)} zit in de groep van het bestuur, maar heeft geen functie.` : `${esc(b.zonder.map((z) => z.naam).join(", "))} zitten in de groep van het bestuur, maar hebben geen functie.`}</p>` : ""}
      ${b.eerder.length ? `<details class="fold" data-nofold><summary data-teken="verloop">Eerder in het bestuur</summary><ul class="vg-lijst">${b.eerder.map((t) => `<li><b>${esc(t.naam)}</b><small>${esc(t.functienaam)}, ${dag(t.van)} tot ${dag(t.einde)}</small></li>`).join("")}</ul></details>` : ""}
      ${b.logboek.length ? `<details class="fold" data-nofold><summary data-teken="logboek">Wat er gebeurde</summary><ul class="vg-lijst">${b.logboek.map((r) => `<li><b>${esc(GEBEURD[r.wat]?.(r.gegevens) ?? r.wat)}</b><small>${moment(r.tijd)}${r.wie ? `, door ${esc(r.wie)}` : ""}</small></li>`).join("")}</ul></details>` : ""}</div>`;
  }
  const vakjes = (mag) => `<fieldset class="vg-mag"><legend data-teken="recht">Wat mag je met deze functie?</legend>${Object.entries(MAG).map(([id, naam]) => `<label class="check"><input type="checkbox" name="mag" value="${id}" ${mag.includes(id) ? "checked" : ""}> ${naam}</label>`).join("")}</fieldset>`, gekozen = (form) => [...form.querySelectorAll("[name=mag]:checked")].map((x) => x.value);
  /** Wie leden bijhoudt of int, ziet ze ook: dat vakje staat dan vast. */
  function hoortBij(form) {
    const vak = (id) => form.querySelector(`[name=mag][value=${id}]`), doe = () => { for (const [zelf, ook] of [["leden", "leden-zien"], ["geld", "geld-zien"]]) { const o = vak(ook); if (vak(zelf).checked) o.checked = true; o.disabled = vak(zelf).checked; } };
    for (const id of ["leden", "geld"]) vak(id)?.addEventListener("change", doe); if (vak("leden")) doe(); return form;
  }
  const doe = {
    functie: ({ id }) => {
      const f = b.functies.find((x) => String(x.id) === id), mensen = b.mensen.filter((m) => !f.wie.some((t) => t.wie === m.id)), nu = f.wie.map((t) => `<li><span class="grow"><b>${esc(t.naam)}</b><small>Sinds ${dag(t.van)}${t.tot ? `, treedt af op ${dag(t.tot)}` : ""}</small></span>${b.regelt || t.ik ? `<button type="button" class="ghost" data-termijn="${t.id}">${t.ik && !b.regelt ? "Stoppen" : "Wijzigen"}</button>` : ""}</li>`).join("");
      const wissel = f.wie.find((t) => t.wissel)?.wissel, zelf = f.wie.some((t) => t.ik), vorige = b.eerder.find((t) => t.functie === f.id);
      const form = hoortBij(ds.venster(`<h3>${esc(f.naam)}</h3>${nu ? `<ul class="vg-lijst vg-nu">${nu}</ul>` : `<p class="muted">Niemand heeft deze functie nu.</p>`}
        <ul class="files-acts">${wissel ? regel(`#deel/vereniging/overdracht/${wissel}`, "verhuis", "Naar de overdracht") : ""}${zelf || st.v.mag.includes("bestuur") ? regel(`#deel/vereniging/zo/${f.id}`, "lamp", "Zo doe je het") : ""}
        ${b.regelt && f.wie.length === 1 && !wissel ? regel("over", "verhuis", "Overdragen aan iemand anders") : ""}${b.regelt ? regel("geef", "persoon-erbij", f.wie.length ? "Nog iemand deze functie geven" : "Iemand deze functie geven") : ""}</ul>${b.regelt ? `<details class="fold" data-nofold><summary data-teken="recht">Naam en rechten</summary><label>Naam<input name="naam" maxlength="60" required value="${esc(f.naam)}"></label>${vakjes(f.mag)}</details>` : `<p>${f.mag.map((m) => MAG[m]).join(", ")}</p>`}`,
      b.regelt ? (g) => zet(`/functies/${f.id}`, "PUT", { v: st.v.id, naam: g.naam.value, mag: gekozen(form) }) : undefined, { daarna: teken }));
      form.querySelector("[data-doe=geef]")?.addEventListener("click", () => (!f.wie.length && vorige ? ctx.draagOver(f, vorige, mensen) : geef(f, mensen))); for (const a of form.querySelectorAll("a[href^='#']")) a.addEventListener("click", () => dlg.close()); form.querySelector("[data-doe=over]")?.addEventListener("click", () => ctx.draagOver(f, f.wie[0], b.mensen)); for (const k of form.querySelectorAll("[data-termijn]")) k.onclick = () => termijn(f, f.wie.find((t) => String(t.id) === k.dataset.termijn));
      if (b.regelt && !f.wie.length) weg("Weghalen", "Weet je het zeker?", () => zet(`/functies/${f.id}`, "DELETE", { v: st.v.id }));
    },
    functieErbij: () => { const form = hoortBij(ds.venster(`<h3>Functie erbij</h3><label>Naam<input name="naam" maxlength="60" required autocomplete="off" placeholder="Bijvoorbeeld wedstrijdsecretaris"></label>${vakjes(["leden-zien"])}`, (g) => zet("/functies", "POST", { v: st.v.id, naam: g.naam.value, mag: gekozen(form) }), { daarna: teken, knop: "Toevoegen" })); },
  };
  /** Iemand een functie geven. Wie nog geen account heeft, nodig je eerst uit. */
  function geef(f, mensen) {
    ds.venster(`<h3>${`Wie wordt ${esc(f.naam)}?`}</h3>${keus("wie", "Persoon", [["", "Kies iemand"], ...mensen.map((m) => [m.id, esc(m.naam)])], "")}<div class="vg-twee"><label>Vanaf<input type="date" name="van" required value="${st.v.vandaag}"></label><label>Treedt af op<input type="date" name="tot"></label></div>
      <p class="muted">Vanaf die dag kan diegene bij wat bij de functie hoort, en bij de mappen en agenda's van het bestuur. ${st.alles.eigenaar ? `Staat iemand er niet bij, <a href="#instellingen/gebruikers">nodig die dan eerst uit</a>.` : "Staat iemand er niet bij, vraag dan de eigenaar van de cloud om een account."}</p>`,
    async (g) => { if (!g.wie.value) throw new Error("Kies iemand"); await zet("/bestuur", "POST", { v: st.v.id, functie: f.id, wie: Number(g.wie.value), van: g.van.value, ...(g.tot.value ? { tot: g.tot.value } : {}) }); melding("Opgeslagen."); }, { daarna: teken });
  }
  function termijn(f, t) {
    ds.venster(`<h3>${esc(t.naam)}, ${esc(f.naam)}</h3>${b.regelt ? `<div class="vg-twee"><label>Vanaf<input type="date" name="van" required value="${t.van}"></label><label>Treedt af op<input type="date" name="tot" value="${t.tot ?? ""}"></label></div>` : ""}
      <label class="check"><input type="checkbox" name="uit" checked> Bij stoppen ook uit de groep van het bestuur</label>${t.deelt ? `<label class="check"><input type="checkbox" name="bewaar" checked> Bewaar een kopie van wat ${esc(t.naam)} met het bestuur deelt</label>` : ""}<p class="muted">Wie stopt, kan er meteen niet meer bij. Wat diegene deed blijft staan.</p>${b.regelt && !t.wissel ? `<button type="button" class="ghost" data-over>${icoon("verhuis")}Overdragen aan iemand anders</button>` : ""}`,
    b.regelt ? (g) => zet(`/bestuur/${t.id}`, "PATCH", { van: g.van.value, tot: g.tot.value || null }) : undefined, { daarna: teken });
    dlg.querySelector("[data-over]")?.addEventListener("click", () => ctx.draagOver(f, t, b.mensen)); weg("Nu stoppen", "Weet je het zeker?", async () => { await zet(`/bestuur/${t.id}/stop`, "POST", { uit: dlg.querySelector("[name=uit]").checked, bewaar: dlg.querySelector("[name=bewaar]")?.checked ?? true }); melding("Gestopt."); });
  }
  return { html, doe };
}
