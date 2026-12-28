import { icoon } from "/shared/iconen.js";

const WAT = { fotos: "Foto's", bestanden: "Bestanden", contacten: "Contacten", agenda: "Agenda", notities: "Notities", mail: "Mail" };
const WACHT = { 7: "1 week", 14: "2 weken", 30: "1 maand", 90: "3 maanden" };

/** Nabestaanden: wie bij je gegevens mag als jij er niet meer bent, en stoppen als iemand dat te vroeg vraagt (src/nabestaanden). */
function maak({ api, esc, me, section, melding }, delen) {
  const root = section("nabestaanden", "Nabestaanden");
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "nabestaandeDlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s), dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
  let info = { mensen: [], max: 5 };
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); });
  const toon = (html) => { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); };
  const probeer = async (werk) => { try { await werk(); } catch (err) { $(".error").textContent = err.message; } };
  const watTekst = (d) => d.map((x) => WAT[x]).join(", ");

  const vraagt = (p) => `<div class="card nabestaande-vraag" role="alert"><h3>${esc(p.aanvrager)} vraagt toegang</h3><p>${p.stand === "wacht" ? `Zeg je niets, dan kan deze persoon vanaf ${dag(p.vanaf)} bij: ${watTekst(p.delen)}.` : `Deze persoon kan nu en tot ${dag(p.tot)} bij: ${watTekst(p.delen)}.`}</p><button type="button" class="primary" data-stop="${esc(p.id)}">Ik ben er nog</button></div>`;
  function teken() {
    const { mensen, max } = info;
    root.innerHTML = `<h2>Nabestaanden</h2>${mensen.filter((p) => p.stand !== "rust").map(vraagt).join("")}
      <p>Kies wie bij je gegevens kan als jij er niet meer bent. Die persoon heeft geen account nodig, alleen een blad met een code dat jij print en veilig weglegt.</p>
      ${mensen.length ? `<ul class="meer-group">${mensen.map((p) => `<li><button type="button" class="meer-row" data-wie="${esc(p.id)}"><span class="tegel">${icoon("persoon")}</span><span class="grow">${esc(p.naam)}<small>${watTekst(p.delen)}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>` : ""}
      <p class="error" role="alert"></p>${mensen.length < max ? '<button type="button" class="primary" data-nieuw>Iemand kiezen</button>' : ""}
      <details class="fold"><summary>Hoe werkt het?</summary><p>Vraagt iemand toegang met het blad, dan krijg jij meteen een melding en een bericht in je postvak, en daarna nog een paar keer. Log je in of tik je op Ik ben er nog, dan stopt het.</p><p>Hoor je niets, dan kan die persoon na de wachttijd 90 dagen lezen en downloaden wat jij hebt aangevinkt. Wijzigen, mailen of iets weggooien kan niet. Je kluis hoort er nooit bij.</p></details>`;
  }
  const laad = async () => { info = await api("/api/nabestaanden"); teken(); };

  function blad(naam, r) {
    toon(`<h3>Het blad voor ${esc(naam)}</h3><p>Print dit blad of schrijf de code over. Later is de code niet meer te zien.</p><p class="nabestaande-code">${esc(r.code)}</p><p class="muted">In te vullen op ${esc(r.adres)}</p><p>Geef het blad aan ${esc(naam)}, of leg het bij je papieren.</p>
      <div class="row"><button type="button" class="ghost" data-print>${icoon("print")}Afdrukken</button><span class="grow"></span><button type="button" class="primary" data-close>Klaar</button></div>`);
    $("[data-print]").onclick = () => delen.afdrukken.print("Blad voor nabestaanden", `<h1>Voor ${esc(naam)}</h1><p>Met dit blad kun je bij gegevens van ${esc(me().name)} als die er niet meer is.</p><p>1. Ga op een computer of telefoon naar:</p><p><b>${esc(r.adres)}</b></p><p>2. Vul deze code in:</p><p style="font:700 22px monospace">${esc(r.code)}</p><p>3. Vraag toegang. Er is een wachttijd, zodat niemand dit te vroeg kan doen. Daarna kun je 90 dagen alles bekijken en downloaden.</p><p>Bewaar dit blad op een veilige plek en laat het aan niemand anders zien.</p>`);
  }
  function bewerk(p) {
    const aan = p?.delen ?? ["fotos", "contacten", "agenda"], dagen = p?.dagen ?? 30;
    toon(`<form><h3>${p ? esc(p.naam) : "Iemand kiezen"}</h3><label>Naam<input name="naam" required maxlength="80" autocomplete="off" value="${esc(p?.naam ?? "")}"></label>
      <fieldset class="nabestaande-wat"><legend>Wat mag deze persoon zien?</legend>${Object.entries(WAT).map(([k, n]) => `<label class="check"><input type="checkbox" name="deel" value="${k}" ${aan.includes(k) ? "checked" : ""}> ${n}</label>`).join("")}</fieldset>
      <label>Hoe lang krijg jij de tijd om te reageren?<select name="dagen">${Object.entries(WACHT).map(([k, n]) => `<option value="${k}" ${Number(k) === dagen ? "selected" : ""}>${n}</option>`).join("")}</select></label><p class="error" role="alert"></p>
      ${p ? `<ul class="files-acts"><li><a class="meer-row" href="/d/nabestaanden/voorbeeld/${esc(p.id)}">${icoon("oog")}<span class="grow">Bekijk wat deze persoon straks ziet<small>Sla wijzigingen eerst op</small></span></a></li><li><button type="button" class="meer-row" data-code>${icoon("print")}<span class="grow">Een nieuw blad maken<small>Het oude blad werkt dan niet meer</small></span></button></li></ul>` : ""}
      <div class="row">${p ? '<button type="button" class="ghost danger" data-weg>Verwijderen</button>' : ""}<span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">${p ? "Opslaan" : "Verder"}</button></div></form>`);
    const form = $("form");
    form.onsubmit = (e) => { e.preventDefault(); probeer(async () => {
      const body = { naam: form.elements.naam.value, delen: [...form.querySelectorAll("[name=deel]:checked")].map((x) => x.value), dagen: Number(form.elements.dagen.value) };
      if (!body.delen.length) throw new Error("Vink minstens één ding aan.");
      const r = await api(p ? `/api/nabestaanden/${p.id}` : "/api/nabestaanden", { method: p ? "PATCH" : "POST", body });
      if (p) dialog.close(); else blad(body.naam, r); await laad();
    }); };
    if (!p) return form.elements.naam.focus();
    $("[data-code]").onclick = () => { if (confirm(`Een nieuw blad maken voor ${p.naam}? Het oude blad werkt dan niet meer.`)) probeer(async () => { blad(p.naam, await api(`/api/nabestaanden/${p.id}/code`, { method: "POST" })); await laad(); }); };
    $("[data-weg]").onclick = () => { if (confirm(`${p.naam} weghalen? Het blad met de code werkt dan niet meer.`)) probeer(async () => { await api(`/api/nabestaanden/${p.id}`, { method: "DELETE" }); dialog.close(); await laad(); }); };
  }
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-nieuw], [data-wie], [data-stop]"); if (!b) return;
    if ("nieuw" in b.dataset) return bewerk();
    if (b.dataset.wie) return bewerk(info.mensen.find((p) => p.id === b.dataset.wie));
    b.disabled = true;
    try { await api(`/api/nabestaanden/${b.dataset.stop}/stop`, { method: "POST" }); await laad(); melding("De aanvraag is gestopt."); void delen.doen.bij(); } catch (err) { b.disabled = false; root.querySelector(".error").textContent = err.message; }
  });
  return { async show() { root.innerHTML = "<h2>Nabestaanden</h2><p>Bezig met laden…</p>"; try { await laad(); } catch (e) { root.innerHTML = `<h2>Nabestaanden</h2><p class="error" role="alert">${esc(e.message)}</p>`; } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "nabestaanden") d.show(); } };
