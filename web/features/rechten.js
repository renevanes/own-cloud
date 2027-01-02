import { icoon } from "/shared/iconen.js";
import { magNiet } from "/shared/mag.js";
import { plat } from "/shared/plat.js";
import { knopRij } from "./compliancelijsten.js";
import { foldSections, oneOpen, phoneScreen } from "./fold.js";
import { melding } from "./melding.js";

/**
 * Rechten (src/rechten): wat iemand wel en niet mag. De eigenaar kiest het voor iedereen, per groep, per persoon of met een rol; een controleur kijkt mee.
 * Bij Jouw account ziet iedereen wat hij zelf mag. Een app die voor jou uit staat, halen menu.js, indeling.js en tabs.js uit beeld (shared/mag.js).
 */
const DAG = 864e5, PER_BLAD = 6, ZOEK_VANAF = 9;
const VAKKEN = [["app", "Apps"], ["doen", "Delen, mailen en koppelen"], ["beheer", "Meekijken en meebeheren"]];

function maak({ api, esc, me, section }, delen) {
  const root = section("rechten", "Rechten"), mij = section("watmag", "Wat jij mag"), fold = { open: "Mensen" }, dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "rechtenDlg"; document.body.append(dialog);
  const datum = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" }), invoer = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const kop = (t) => `<div class="row"><h3 class="grow">${esc(t)}</h3><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  let d = null, vraag = "", blad = 0, klaar = null, open = null;

  // ───────── Het scherm ─────────

  const apart = (n) => (n === 1 ? "1 ding apart gekozen" : `${n} dingen apart gekozen`);
  const stand = (x) => [x.eigenaar ? "Eigenaar, beheert de cloud" : x.tot ? `${x.rolNaam} tot en met ${datum(x.tot)}` : x.rolNaam, x.apart && apart(x.apart), x.uit && "uitgeschakeld"].filter(Boolean).join(" · ");
  function mensen() {
    const woorden = plat(vraag).split(/\s+/).filter(Boolean), lijst = d.mensen.filter((m) => { const t = plat(`${m.naam} ${m.adres} ${m.rolNaam}`); return woorden.every((w) => t.includes(w)); });
    const per = phoneScreen() ? PER_BLAD : 25, bladen = Math.max(1, Math.ceil(lijst.length / per)); blad = Math.max(0, Math.min(blad, bladen - 1));
    return `${lijst.length ? `<ul class="meer-group">${lijst.slice(blad * per, (blad + 1) * per).map((m) => knopRij(`data-wie="${m.id}"`, esc(m.naam), esc(stand(m)))).join("")}</ul>` : `<p class="muted">Niemand gevonden.</p>`}
      ${bladen > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${blad ? "" : "disabled"}>Vorige</button><span class="muted">${blad + 1} van ${bladen}</span><button type="button" class="ghost" data-blad="1" ${blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}`;
  }
  function teken() {
    root.innerHTML = `<h2>Rechten</h2><p class="muted">Wat iemand wel en niet mag. Niemand kan met een recht bij de mail, foto's of bestanden van een ander.</p>
      ${d.dicht ? `<p class="note">${esc(d.dicht)}</p>` : ""}
      <ul class="meer-group">${knopRij('data-wie="iedereen"', "Iedereen", d.iedereen ? esc(apart(d.iedereen)) : "Geldt voor wie niets anders heeft")}</ul>
      <h3 data-state="${d.mensen.length}">Mensen</h3>${d.mensen.length >= ZOEK_VANAF ? `<input type="search" class="rechten-zoek" data-zoek value="${esc(vraag)}" placeholder="Zoek iemand" aria-label="Zoek iemand">` : ""}<div data-mensen>${mensen()}</div>
      <h3 data-state="${d.groepen.length || "Geen"}">Groepen</h3>${d.groepen.length ? `<ul class="meer-group">${d.groepen.map((g) => knopRij(`data-wie="${g.id}"`, esc(g.naam), esc([g.leden === 1 ? "1 persoon" : `${g.leden} mensen`, g.rol !== "lid" && g.rolNaam, g.apart && apart(g.apart)].filter(Boolean).join(" · ")))).join("")}</ul>` : `<p class="muted">Er zijn nog geen groepen.</p>${d.beheer ? '<p class="muted">Je maakt ze bij <a href="#instellingen/groepen">Groepen</a>.</p>' : ""}`}
      <h3 data-state="${d.rollen.length}">Rollen</h3><ul class="meer-group">${d.rollen.map((r) => knopRij(`data-rol="${esc(r.id)}"`, esc(r.naam), esc([r.eigen && "Zelf gemaakt", r.bij && (r.bij === 1 ? "1 keer gegeven" : `${r.bij} keer gegeven`)].filter(Boolean).join(" · ") || r.uitleg))).join("")}</ul>
        ${d.beheer ? `<div class="row-actions"><button type="button" class="primary" data-nieuw ${d.dicht ? "disabled" : ""}>Nieuwe rol</button></div>` : ""}`;
    foldSections(root, fold);
  }
  async function toon() { try { d = await api("/api/rechten"); teken(); } catch (err) { root.innerHTML = `<h2>Rechten</h2><p class="error" role="alert">${esc(err.message)}</p>`; } }
  root.addEventListener("input", (e) => { if ("zoek" in e.target.dataset) { vraag = e.target.value; blad = 0; root.querySelector("[data-mensen]").innerHTML = mensen(); } });
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return; const { wie, rol, blad: stap } = b.dataset;
    if (wie) void toonWie(wie); else if (rol) void toonRol(rol); else if ("nieuw" in b.dataset) nieuweRol();
    else if (stap) { blad += Number(stap); root.querySelector("[data-mensen]").innerHTML = mensen(); (root.querySelector(`[data-blad="${stap}"]:enabled`) ?? root.querySelector("[data-blad]:enabled"))?.focus({ preventScroll: true }); }
  });

  // ───────── Wat iemand mag, met een schakelaar per regel ─────────

  /** Waardoor het zo staat. */
  function door(p) {
    switch (p.door) {
      case "eigenaar": return "De eigenaar mag altijd alles";
      case "aanbieder": return "Vastgezet door je aanbieder";
      case "ouder": return "Zo afgesproken bij Gezin";
      case "nodig": return `Werkt alleen met ${p.wie}`;
      case "persoon": return "Apart gekozen";
      case "rol": return p.wie ? `Door de rol ${p.wie}` : p.eigen ? "Zo gekozen in deze rol" : "Zoals alle andere apps in deze rol";
      case "groep": return `Door de groep ${p.wie}`;
      case "groepsregel": return "Door een regel van een groep";
      case "iedereen": return "Zo gekozen voor iedereen";
      default: return "";
    }
  }
  /** Kort wat het is; wat er verder gebeurt als het uit staat, lees je zodra het uit staat. */
  const uitleg = (p) => (p.soort === "app" && !p.id.startsWith("app") ? "" : p.mag ? p.uitleg.split(/(?<=[.?!])\s/)[0] : p.uitleg);
  const regel = (p, kan) => `<li class="recht"><label class="switch" data-teken="${esc(p.icoon)}"><input type="checkbox" role="switch" data-punt="${esc(p.id)}" ${p.mag ? "checked" : ""} ${kan && !p.vast ? "" : "disabled"}><span>${esc(p.naam)}${door(p) ? `<small class="door">${esc(door(p))}</small>` : ""}${uitleg(p) ? `<small>${esc(uitleg(p))}</small>` : ""}</span></label></li>`;
  /** Per soort een blok, met rechts hoeveel er mag. */
  const vakken = (punten, kan) => VAKKEN.map(([soort, naam]) => { const l = punten.filter((p) => p.soort === soort), tel = l.filter((p) => p.id !== "apps-overig"); return l.length ? `<details class="fold" data-fold="${soort}"><summary>${naam}<span class="fold-state">${tel.filter((p) => p.mag).length} van ${tel.length}</span></summary><ul class="meer-group">${l.map((p) => regel(p, kan)).join("")}</ul></details>` : ""; }).join("");

  const vak = { open: null };
  /** Opnieuw tekenen na een keuze: het open blok, de plek en waar je was met het toetsenbord blijven. */
  function zet(html) {
    const plek = dialog.scrollTop, had = dialog.contains(document.activeElement) ? document.activeElement : null, stond = dialog.open;
    dialog.innerHTML = html; oneOpen([...dialog.querySelectorAll("details.fold")], vak);
    if (!stond) { dialog.showModal(); dialog.scrollTop = 0; } else { dialog.scrollTop = plek; if (had) [...dialog.querySelectorAll("input, select, button")].find((el) => (had.dataset.punt ? el.dataset.punt === had.dataset.punt : had.name ? el.name === had.name : el.textContent === had.textContent))?.focus({ preventScroll: true }); }
  }
  const meld = (tekst, fout = false) => { const p = dialog.querySelector("[role=status]"); if (p) { p.textContent = tekst; p.className = `form-msg ${fout ? "error" : "ok"}`; } };
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-dicht], a[href^='#']")) dialog.close(); });
  dialog.addEventListener("close", () => { open = null; const na = klaar; klaar = null; na?.(); if (!root.hidden) void toon(); });

  /** Eén wijziging bewaren. Lukt het niet, dan komt terug wat er stond. */
  async function bewaar(pad, body, daarna, tekst = "Opgeslagen.") {
    try { daarna(await api(pad, { method: "PUT", body })); meld(tekst); } catch (err) { open?.(); meld(err.message, true); }
  }

  /** Iedereen, een persoon of een groep. `na` draait als het venster dicht gaat. */
  async function toonWie(id, na) {
    if (!dialog.open) vak.open = null; if (na) klaar = na;
    let x; try { x = await api(`/api/rechten/van/${encodeURIComponent(id)}`); } catch (err) { return melding(err.message); }
    tekenWie(x);
  }
  function tekenWie(x) {
    const { wie } = x, kan = x.beheer && !x.dicht && !wie.eigenaar, iedereen = wie.soort === "iedereen", pad = `/api/rechten/van/${iedereen ? "iedereen" : wie.id}`, zo = (r) => tekenWie(r); open = () => tekenWie(x);
    const eigen = x.punten.some((p) => p.eigen), wat = iedereen ? "Dit geldt voor wie niets anders heeft. Jij beheert als eigenaar de cloud. Wat een ander bewaart, blijft dicht." : wie.eigenaar ? "De eigenaar beheert de cloud. Wat een ander bewaart, blijft dicht." : wie.soort === "groep" ? "Dit geldt voor iedereen in deze groep, tenzij je voor iemand iets anders kiest." : x.groepen.length ? `Zit in ${x.groepen.map((g) => g.naam).join(", ")}. Wat je hier kiest, gaat voor op de groep.` : "";
    zet(`${kop(iedereen ? "Iedereen" : wie.naam)}${wat ? `<p class="muted">${esc(wat)}</p>` : ""}${x.dicht ? `<p class="note">${esc(x.dicht)}</p>` : ""}
      ${iedereen || wie.eigenaar ? "" : `<form><label>Rol<select name="rol" ${kan ? "" : "disabled"}>${x.rollen.map((r) => `<option value="${esc(r.id)}" ${r.id === x.rol.id ? "selected" : ""}>${esc(r.naam)}</option>`).join("")}</select></label>
        ${x.rol.uitleg ? `<p class="muted">${esc(x.rol.uitleg)}</p>` : ""}${x.rol.kanTot ? `<label>Tot en met (leeg is zonder einde)<input name="tot" type="date" min="${invoer(Date.now())}" value="${x.rol.tot ? invoer(x.rol.tot) : ""}" ${kan ? "" : "disabled"}></label>` : ""}</form>`}
      <p class="form-msg" role="status"></p>${vakken(x.punten, kan)}
      ${wie.soort === "groep" && (eigen || x.rol.id !== "lid") ? `<p class="muted">Zolang je hier iets kiest, bepaal alleen jij wie er in deze groep zit.</p>` : ""}
      <div class="row">${kan && eigen && !iedereen ? `<button type="button" class="ghost" data-wis>Alles weer volgens de rol</button>` : ""}<span class="grow"></span><button type="button" class="ghost" data-dicht>Klaar</button></div>`);
    dialog.onchange = (e) => {
      const el = e.target;
      if (el.dataset.punt) return bewaar(pad, { punt: el.dataset.punt, mag: el.checked }, zo);
      if (el.name === "rol") return bewaar(pad, { rol: el.value }, zo);
      // Tot en met: de hele dag telt nog mee.
      if (el.name === "tot") return bewaar(pad, { rol: x.rol.id, tot: el.value ? new Date(`${el.value}T00:00`).getTime() + DAG - 1 : null }, zo);
    };
    const wis = dialog.querySelector("[data-wis]"); if (wis) wis.onclick = () => bewaar(pad, { wis: true }, zo, "Alles staat weer zoals bij de rol.");
  }

  // ───────── Rollen ─────────

  async function toonRol(id, tekst = "") {
    if (!dialog.open) vak.open = null;
    let x; try { x = await api(`/api/rechten/rollen/${encodeURIComponent(id)}`); } catch (err) { return melding(err.message); }
    tekenRol(x); if (tekst) meld(tekst);
  }
  function tekenRol(x) {
    const { rol } = x, kan = x.beheer && !x.dicht && rol.eigen, pad = `/api/rechten/rollen/${encodeURIComponent(rol.id)}`; open = () => tekenRol(x);
    zet(`${kop(rol.naam)}${rol.uitleg ? `<p class="muted">${esc(rol.uitleg)}</p>` : ""}${x.dicht ? `<p class="note">${esc(x.dicht)}</p>` : ""}
      ${rol.eigen || !x.beheer ? "" : `<p class="muted">Deze rol staat vast. Wil je iets anders, begin dan met een kopie.</p>`}
      <p class="form-msg" role="status"></p>${vakken(x.punten.map((p) => (p.door === "rol" ? p : { ...p, door: "gewoon" })), kan)}
      ${x.wie.length ? `<p>${esc(x.wie.length > 8 ? `Deze rol is van ${x.wie.slice(0, 8).map((w) => w.naam).join(", ")} en ${x.wie.length - 8} anderen.` : `Deze rol is van ${x.wie.map((w) => w.naam).join(", ")}.`)}</p>` : ""}
      ${kan ? `<details class="fold" data-fold="naam"><summary>Naam en uitleg</summary><form class="form"><label>Naam<input name="naam" required maxlength="40" value="${esc(rol.naam)}" autocomplete="off"></label><label>Uitleg<input name="uitleg" maxlength="200" value="${esc(rol.uitleg)}" autocomplete="off"></label><div class="row"><span class="grow"></span><button class="primary">Opslaan</button></div></form></details>` : ""}
      <div class="row wrap">${x.beheer && !x.dicht ? `<button type="button" class="ghost" data-kopie>Kopie maken</button>` : ""}${kan ? `<button type="button" class="ghost danger" data-weg>Verwijderen</button>` : ""}<span class="grow"></span><button type="button" class="ghost" data-dicht>Klaar</button></div>`);
    dialog.onchange = (e) => { if (e.target.dataset.punt) void bewaar(pad, { punt: e.target.dataset.punt, mag: e.target.checked }, tekenRol); };
    const form = dialog.querySelector("form"); if (form) form.onsubmit = (e) => { e.preventDefault(); void bewaar(pad, { naam: form.naam.value, uitleg: form.uitleg.value }, tekenRol); };
    const kopie = dialog.querySelector("[data-kopie]"), weg = dialog.querySelector("[data-weg]");
    if (kopie) kopie.onclick = () => nieuweRol(rol.id, x);
    if (weg) weg.onclick = async () => {
      if (!confirm(`De rol ${rol.naam} verwijderen?`)) return;
      try { await api(pad, { method: "DELETE" }); dialog.close(); melding(`De rol ${rol.naam} is verwijderd.`); } catch (err) { meld(err.message, true); }
    };
  }
  /** Eerst een naam en waar je mee begint; daarna zet je per regel aan of uit wat mag. */
  function nieuweRol(van = "lid") {
    const rollen = d?.rollen ?? []; open = null; vak.open = null; dialog.onchange = null;
    zet(`${kop("Nieuwe rol")}<form class="form"><label>Naam<input name="naam" required maxlength="40" placeholder="Bijvoorbeeld Stagiair" autocomplete="off"></label>
      <label>Begin met<select name="van">${rollen.map((r) => `<option value="${esc(r.id)}" ${r.id === van ? "selected" : ""}>${esc(r.naam)}</option>`).join("")}</select></label><p class="muted" data-uitleg></p>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Maken</button></div></form>`);
    const form = dialog.querySelector("form"), pas = () => { form.querySelector("[data-uitleg]").textContent = rollen.find((r) => r.id === form.van.value)?.uitleg ?? ""; };
    form.van.onchange = pas; pas(); form.naam.focus();
    form.onsubmit = async (e) => {
      e.preventDefault(); const knop = form.querySelector(".primary"); knop.disabled = true;
      try { const x = await api("/api/rechten/rollen", { method: "POST", body: { naam: form.naam.value, van: form.van.value } }); vak.open = "app"; tekenRol(x); meld("De rol is gemaakt. Kies nu wat er mag."); if (!root.hidden) void toon(); }
      catch (err) { knop.disabled = false; form.querySelector(".error").textContent = err.message; }
    };
  }

  // ───────── Wat jij mag ─────────

  async function mijn() {
    try {
      const x = await api("/api/rechten/mij"), wel = x.punten.filter((p) => p.mag), niet = x.punten.filter((p) => !p.mag), perReden = (l) => { const m = new Map(); for (const p of l) { const r = p.door === "persoon" ? "Gekozen door de eigenaar" : ["gewoon", "iedereen"].includes(p.door) ? "Zoals bij iedereen" : door(p); m.set(r, [...(m.get(r) ?? []), p.naam]); } return `<ul class="feature-list">${[...m].map(([r, namen]) => `<li><span class="grow">${esc(r)}<small>${esc(namen.join(", "))}</small></span></li>`).join("")}</ul>`; };
      mij.innerHTML = `<h2>Wat jij mag</h2><p class="muted">Je doet zelf wat over jou gaat. Alleen jij kunt bij wat je zelf bewaart.</p>
        ${x.rol.id === "lid" ? "" : `<p><b>${esc(x.rol.tot ? `Je rol is ${x.rol.naam}, tot en met ${datum(x.rol.tot)}.` : `Je rol is ${x.rol.naam}.`)}</b> ${esc(x.rol.uitleg)}</p>`}
        <h3>Dit doe je zelf</h3>
        <p>Je mail, agenda, foto's, bestanden en je account. Je eigen oude mail ophalen, delen, een groep maken voor mensen die je kiest, je gegevens meenemen, en overstappen.</p>
        <h3>Dit vraag je de eigenaar</h3>
        <p>Mensen toevoegen, de maandgrens bevestigen en de volle kluis horen bij de eigenaar. Ook de servers, het domein, extra postvakken, het mailadres van een groep, en de regels van de hele cloud.</p>
        <p>Iets vragen doe je bij <a href="#instellingen/hulp">Hulp</a>, met Vraag de eigenaar.</p>
        <p class="muted">De eigenaar van de cloud kiest welke apps en rechten je hebt.</p>
        <h3 data-state="${wel.length}">Dit mag je</h3>${perReden(wel)}
        <h3 data-state="${niet.length || "Niets"}">Dit staat voor jou uit</h3>${niet.length ? perReden(niet) : "<p>Er staat niets uit.</p>"}`;
      foldSections(mij, mijnFold);
    } catch (err) { mij.innerHTML = `<h2>Wat jij mag</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  const mijnFold = { open: null };

  // ───────── Er veranderde iets terwijl de app open stond ─────────

  const zonder = () => document.body.classList.toggle("zonder-assistent", magNiet(me(), "app-assistent"));
  /** Haalt op wat je nu mag en past de app aan: knoppen erbij of eraf, en van een app die net uit ging blijft niets op dit toestel staan. */
  async function opnieuw() {
    const { user } = await api("/api/me"), ik = me(), had = ik.magNiet ?? [], uit = (user.magNiet ?? []).filter((r) => r.startsWith("app-") && !had.includes(r)).map((r) => r.slice(4));
    for (const k of Object.keys(ik)) if (!(k in user)) delete ik[k];
    Object.assign(ik, user); zonder(); delen.indeling.opnieuw(); delen.menu.bij();
    if (uit.length) await delen.offline.appDicht(uit);
    const hier = location.hash.slice(1).split("/")[0]; if (magNiet(ik, `app-${hier}`)) location.hash = "meer"; else if (hier === "vandaag") delen.vandaag.refresh();
  }

  return { open: toonWie, opnieuw, begin: zonder, show: (naam) => { if (naam === "rechten" && me()?.logboek) return toon(); if (naam === "watmag") return mijn(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => d.show(naam) };
