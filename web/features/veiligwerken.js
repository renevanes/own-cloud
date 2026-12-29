import { dag, nf } from "./backupdoelen.js";
import { knopRij } from "./compliancelijsten.js";
import { foldSections } from "./fold.js";
import { icoonVan } from "/shared/keuzeiconen.js";

/**
 * Veilig werken (src/compliance/samen.ts), voor iedereen in de cloud: de afspraken lezen en ja zeggen, korte lessen doen, en iets verdachts melden. De eigenaar
 * zet het aan bij Compliance en ziet daar wie wat deed (compliancesamen.js).
 */
const merk = (klaar) => (klaar ? `<span class="sv-merk goed">Klaar</span>` : `<span class="sv-merk matig">Nog doen</span>`);

function maak({ api, esc, section }) {
  const root = section("veiligwerken", "Veilig werken"), fold = { open: null };
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "veiligDlg"; document.body.append(dialog);
  let d = null;
  const knoppen = (rechts = "") => `<div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button>${rechts}</div>`;
  const toon = (html) => { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); dialog.scrollTop = 0; };
  const mis = (err) => { const p = dialog.querySelector("[role=alert]"); if (p) p.textContent = err.message; else toon(`<p class="error" role="alert">${esc(err.message)}</p>${knoppen()}`); };

  function teken(melding = "") {
    const klaar = d.lessen.filter((l) => l.klaar).length, ja = d.afspraken?.akkoord;
    if (fold.open === null) fold.open = d.lessen.length && klaar < d.lessen.length ? "Korte lessen" : "";
    root.innerHTML = `<h2>Veilig werken</h2><p class="muted">Zo houden we samen onze gegevens veilig. Het kost een paar minuten per jaar.</p><p class="form-msg ok" role="status">${esc(melding)}</p>
      ${d.dicht ? `<p class="muted">${esc(d.dicht)}</p>` : ""}${d.aan ? "" : `<p class="muted">Dit staat nog niet aan voor de anderen. Dat doe je bij <a href="#instellingen/compliance">Compliance</a>.</p>`}
      <ul class="meer-group">${d.afspraken ? knopRij("data-afspraken", "Onze afspraken", ja ? `Je ging akkoord op ${esc(dag(ja))}` : "Lees ze en zeg of je akkoord gaat", merk(ja), "taken") : ""}${knopRij("data-melden", "Iets melden", "Een verdachte mail, iets kwijt of iets verkeerd verstuurd", "", "let-op")}</ul>
      ${d.lessen.length ? `<h3 data-state="${nf(klaar)} van ${nf(d.lessen.length)}">Korte lessen</h3><ul class="meer-group">${d.lessen.map((l) => knopRij(`data-les="${l.id}"`, esc(l.naam), "", merk(l.klaar), icoonVan(l.naam) ?? "boek")).join("")}</ul>` : ""}
      ${d.gemeld.length ? `<h3 data-state="${nf(d.gemeld.length)}">Wat je meldde</h3><ul class="feature-list">${d.gemeld.map((g) => `<li><span class="grow">${esc(g.naam)}<small>${esc(dag(g.at))}${g.geleerd ? `. ${esc(g.geleerd)}` : ""}</small></span>${g.klaar ? `<span class="sv-merk goed">Afgerond</span>` : `<span class="sv-merk matig">In behandeling</span>`}</li>`).join("")}</ul>` : ""}`;
    foldSections(root, fold);
  }

  function afspraken() {
    const a = d.afspraken;
    toon(`<h3>Onze afspraken</h3><div class="cp-lees">${a.tekst.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean).slice(/^.{3,70}[^.!?:]$/.test(a.tekst.split("\n")[0]) ? 1 : 0).map((s) => (s.length <= 70 && !s.includes("\n") && !/[.!?:,]$/.test(s) ? `<h4>${esc(s)}</h4>` : `<p class="cp-tekst">${esc(s)}</p>`)).join("")}</div>
      ${a.akkoord ? `<p class="muted">Je ging akkoord op ${esc(dag(a.akkoord))}.</p>` : `<p class="muted">Begrijp je iets niet, vraag het dan eerst. Je cloud onthoudt dat je akkoord ging, en wanneer.</p>`}<p class="error" role="alert"></p>${knoppen(a.akkoord ? "" : `<button type="button" class="primary" data-ja ${d.dicht ? "disabled" : ""}>Gelezen en akkoord</button>`)}`);
    dialog.querySelector("[data-ja]")?.addEventListener("click", async (e) => { e.currentTarget.disabled = true; try { d = await api("/api/veiligwerken/akkoord", { method: "POST", body: { som: a.som } }); dialog.close(); teken("Bedankt. Je bent akkoord."); } catch (err) { mis(err); } });
  }

  async function les(id) {
    let l; try { l = await api(`/api/veiligwerken/les/${id}`); } catch (err) { return mis(err); }
    toon(`<h3>${esc(l.naam)}</h3><ul>${l.tekst.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
      <form class="form">${l.vragen.map((v, i) => `<fieldset class="cp-vraag" data-geen-icoon><legend>${esc(v.vraag)}</legend>${v.antwoorden.map((a, n) => `<label class="check"><input type="radio" name="v${i}" value="${n}" required><span class="grow">${esc(a)}</span></label>`).join("")}<p data-uitslag="${i}" role="status"></p></fieldset>`).join("")}
      <p class="error" role="alert"></p>${knoppen(`<button class="primary">Nakijken</button>`)}</form>`);
    const form = dialog.querySelector("form");
    form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const u = await api(`/api/veiligwerken/les/${id}`, { method: "POST", body: { antwoorden: l.vragen.map((_v, i) => Number(form.elements[`v${i}`].value)) } });
        u.uitslag.forEach((x, i) => { const p = form.querySelector(`[data-uitslag="${i}"]`); p.className = x.goed ? "ok" : "error"; p.innerHTML = `<b>${x.goed ? "Goed." : "Niet goed."}</b> ${esc(x.waarom)}`; });
        if (!u.klaar) return;
        await haal(); teken(); const volgende = d.lessen.find((x) => !x.klaar), knop = form.querySelector(".primary"); knop.type = "button"; knop.textContent = volgende ? "Volgende les" : "Klaar"; knop.onclick = () => (volgende ? void les(volgende.id) : dialog.close());
      } catch (err) { mis(err); }
    };
  }

  function melden() {
    toon(`<h3>Iets melden</h3><p>Meld alles wat je niet vertrouwt, ook als je twijfelt. Je krijgt er geen verwijt over. Verwijder niets, dan blijft te zien wat er gebeurde.</p>
      <form class="form"><label>Waar gaat het om?<select name="soort">${d.soorten.map((s) => `<option value="${s.id}">${esc(s.naam)}</option>`).join("")}</select></label>
      <label>Wat is er gebeurd? *<input name="naam" required minlength="3" maxlength="200" placeholder="Bijvoorbeeld een kwijte telefoon"></label>
      <label>Vertel er iets meer over<textarea name="wat" rows="4" maxlength="4000"></textarea><small class="muted">Wanneer was het, om wie gaat het, en wat deed je zelf al?</small></label>
      <p class="error" role="alert"></p>${knoppen(`<button class="primary" ${d.dicht ? "disabled" : ""}>Melden</button>`)}</form>`);
    const form = dialog.querySelector("form");
    form.onsubmit = async (e) => { e.preventDefault(); const knop = form.querySelector(".primary"); knop.disabled = true; try { d = await api("/api/veiligwerken/melden", { method: "POST", body: { soort: form.soort.value, naam: form.naam.value, wat: form.wat.value } }); dialog.close(); fold.open = "Wat je meldde"; teken("Bedankt voor het melden. Wie de cloud beheert, ziet het nu."); } catch (err) { knop.disabled = false; mis(err); } };
  }

  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); });
  root.addEventListener("click", (e) => { const b = e.target.closest("[data-afspraken], [data-les], [data-melden]"); if (!b) return; if (b.dataset.les) void les(b.dataset.les); else if ("melden" in b.dataset) melden(); else afspraken(); });
  async function haal() { d = await api("/api/veiligwerken"); }
  async function laad() {
    if (!d) root.innerHTML = `<h2>Veilig werken</h2><p class="muted">Bezig met laden…</p>`;
    try { await haal(); teken(); } catch (err) { root.innerHTML = `<h2>Veilig werken</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  return { show: laad };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "veiligwerken") return d.show(); } };
