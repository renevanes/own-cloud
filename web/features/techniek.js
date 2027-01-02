import { cloudAdres } from "/shared/cloudadres.js";
import { icoon } from "/shared/iconen.js";
import { bijHerstart, rolZin } from "/shared/serverindeling.js";
import { datumTijd } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";

/**
 * Technisch beheer (src/techniek): iemand houdt de cloud draaiend zonder bij de gegevens te kunnen. De eigenaar kiest hier wie dat doet, tot wanneer en
 * hoeveel het extra mag kosten. Wie het doet ziet hier wat aandacht vraagt, en regelt er de versie, de servers en de back-ups.
 */
const DAG = 864e5;
const eur = (n) => `€\u00a0${Number(n).toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const grensZin = (n) => (n ? `Hooguit € ${n} per maand` : "Niets extra");

/** De regels in het logboek; `a` deed het, `x` is de server, de plek of de versie. */
const LOG = {
  bijwerken: (a, x) => `${a} werkte de cloud bij naar versie ${x}`, terug: (a, x) => `${a} zette versie ${x} terug`,
  "proef-door": (a) => `${a} zette de nieuwe versie op alle servers`, "proef-terug": (a) => `${a} stopte het proefdraaien van een nieuwe versie`,
  "vraag-ja": (a) => `${a} zei ja op een vraag van je cloud`, "vraag-nee": (a) => `${a} zei nee op een vraag van je cloud`,
  backup: (a) => `${a} maakte een back-up`, test: (a) => `${a} testte een back-up`,
  "herstart-cloud": (a) => `${a} startte de cloud opnieuw`, herstart: (a, x) => `${a} startte ${x} opnieuw`, hoofd: (a, x) => `${a} maakte ${x} de hoofdserver`,
  vernieuw: (a, x) => `${a} verving ${x} door een nieuwe server`, groter: (a, x) => `${a} maakte ${x} groter`, weg: (a, x) => `${a} haalde ${x} weg`, erbij: (a, x) => `${a} zette er een server bij in ${x}`,
  "update:run": (a) => `${a} werkte de cloud bij`, "snapshot:run": (a) => `${a} maakte een back-up`, "drill:run": (a) => `${a} testte een back-up`,
  "dns:publish": (a) => `${a} herstelde de adressen van de cloud`, "dkim:generate": (a) => `${a} herstelde de handtekening op de mail`, "ptr:set": (a) => `${a} herstelde de namen van de servers`,
};
export function techniekZin(a, detail) { const [wat, x = ""] = String(detail).split("|"); return LOG[wat]?.(a, x) ?? `${a} deed iets in het technisch beheer`; }

/** Wat er met een server kan: naam, wat het doet, icoon en wat je eerst bevestigt. */
const SERVER = {
  herstart: ["Opnieuw starten", "Er wordt niets gewist.", "herhaal"],
  hoofd: ["Hoofdserver maken", "Deze server neemt het werk over.", "wissel", "Deze server de hoofdserver maken? De cloud is dan een paar tellen weg."],
  groter: ["Groter maken", "Sneller, of met een grotere schijf.", "vergroot"],
  vernieuw: ["Vervangen", "Er komt een nieuwe op dezelfde plek. De oude gaat pas daarna weg.", "ververs", "Deze server vervangen door een nieuwe? Zolang ze er allebei zijn, kosten ze allebei geld."],
  weg: ["Weghalen", "Er blijft genoeg over.", "prullenbak", "Deze server weghalen? Je cloud wacht tot alles ook ergens anders staat."],
};
const TAAK = { update: "De cloud wordt bijgewerkt", spawn: "Er komt een server bij", move: "Een server wordt vervangen", remove: "Een server gaat weg", sleep: "De cloud gaat slapen", drill: "Een back-up wordt getest", snapshot: "Er wordt een back-up gemaakt", herstart: "Een server start opnieuw" };
const TEST = { goed: "De laatste test was goed.", leeg: "Bij de laatste test was de cloud nog leeg.", mis: "De laatste test lukte niet." };

function maak({ api, esc, me, section, houdBij }) {
  const root = section("techniek", "Technisch beheer"), fold = {};
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "techniekDlg"; document.body.append(dialog);
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close], a[href^='#']")) dialog.close(); });
  const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
  const invoer = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  let d = null, b = null;

  const grenzen = `<h3 data-teken="slot">Wat kan een technisch beheerder wel en niet?</h3><p>Wel: bijwerken en terug naar een eerdere versie, back-ups maken en testen, servers opnieuw starten, vervangen, groter maken, erbij zetten of weghalen, en de kosten bekijken.</p>
    <p>Nooit: iemands mail, foto's, bestanden of wachtwoorden openen, een sleutel van een aanbieder zien, mensen toevoegen, je adres wijzigen of back-ups weggooien.</p>
    <p>Een nieuwe server komt altijd waar jouw profiel dat zegt. Iets doen kan alleen met een tweede inlogstap. Bij alles wat je servers of kosten verandert, krijg jij bericht.</p>
    <p>Standaard heeft technisch beheer geen kluis. De volle kluis, het herstelblad en Beheer in de app blijven van jou.</p>`;

  // ───────── De eigenaar ─────────

  const wieRij = (w) => `<li><span class="grow"><b>${esc(w.naam)}</b><small>${w.tot ? `Tot en met ${dag(w.tot)}.` : w.via === "groep" ? "Door een groep." : "Tot je het stopt."}${w.stap ? "" : " Heeft nog geen tweede inlogstap en kan daarom alleen kijken."}</small></span><button type="button" class="ghost danger" data-stop="${w.id}" aria-label="${esc(w.naam)}: stoppen">Stoppen</button></li>`;
  function tekenEigenaar(tekst = "") {
    const g = d.grens;
    root.innerHTML = d.eigenaar ? `<h2>Technisch beheer</h2><p>Laat iemand anders je cloud draaiend houden, zonder dat diegene bij je mail, bestanden of sleutels kan.</p>
      ${d.dicht ? `<p class="note">${esc(d.dicht)}</p>` : ""}<p class="form-msg ok" role="status">${esc(tekst)}</p>
      ${d.wie.length ? `<ul class="feature-list">${d.wie.map(wieRij).join("")}</ul>` : ""}
      ${d.kan.length ? `<button type="button" class="${d.wie.length ? "ghost" : "primary"}" data-kies ${d.dicht ? "disabled" : ""}>${d.wie.length ? "Nog iemand kiezen" : "Iemand kiezen"}</button>` : d.wie.length ? "" : '<p class="muted">Er is nog niemand anders in je cloud. Voeg eerst iemand toe bij <a href="#instellingen/gebruikers">Gebruikers</a>.</p>'}
      <p class="error" role="alert"></p>
      <h3 data-teken="euro" data-state="€ ${g.bedrag}">Wat het extra mag kosten</h3><p>Zoveel mogen technische beheerders er in ${g.dagen} dagen samen bij zetten. Is het meer, dan moet jij het doen.</p>
      <label>Extra per maand<select data-grens ${d.dicht ? "disabled" : ""}>${g.keuzes.map((n) => `<option value="${n}" ${n === g.bedrag ? "selected" : ""}>${grensZin(n)}</option>`).join("")}</select></label>${g.gebruikt ? `<p class="muted">Nu gebruikt: ${eur(g.gebruikt)}.</p>` : ""}
      <h3 data-teken="sleutel" data-state="${d.kluis?.aan ? "Aan" : "Uit"}">Eigen kluis</h3>
      <p>Zet dit apart aan als wie het technisch beheer doet de cloud weer moet kunnen laten draaien, ook als de app niet bereikbaar is. Die kluis kan minder: geen hoofdsleutel, geen herstelblad, geen mail en geen bestanden. De volle kluis blijft van jou.</p>
      ${d.kluis?.dicht ? `<p class="note">${esc(d.kluis.dicht)}</p>` : ""}
      <label class="check"><input type="checkbox" data-kluis ${d.kluis?.aan ? "checked" : ""} ${d.dicht || d.kluis?.dicht ? "disabled" : ""}> Eigen kluis voor technisch beheer</label>
      ${d.laatst.length ? `<h3 data-teken="logboek">Wat er gebeurde</h3><ul class="feature-list">${d.laatst.map((r) => `<li><span class="grow">${esc(techniekZin(r.naam, r.wat))}<small>${datumTijd(r.at)}</small></span></li>`).join("")}</ul><p><a href="#instellingen/logboek">Alles staat in het logboek</a></p>` : ""}
      ${grenzen}` : "";
    foldSections(root, fold);
  }
  function kies() {
    dialog.innerHTML = `<form><h3>Wie doet het technisch beheer?</h3><label>Persoon<select name="wie">${d.kan.map((p) => `<option value="${p.id}">${esc(p.naam)}</option>`).join("")}</select></label>
      <label>Tot en met (leeg is tot je het stopt)<input name="tot" type="date" min="${invoer(Date.now())}"></label><p class="muted" data-let></p>
      <p class="muted">Je krijgt hiervan ook een bericht in je postvak. Zo weet je het ook als een ander het deed.</p><p class="error" role="alert"></p>
      <div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Opslaan</button></div></form>`;
    const form = dialog.querySelector("form"), f = form.elements, knop = form.querySelector("button.primary");
    const let_ = () => { const p = d.kan.find((x) => x.id === Number(f.wie.value)), vak = form.querySelector("[data-let]"); knop.disabled = f.tot.disabled = !!p.rol; vak.innerHTML = p.rol ? `${esc(p.naam)} heeft al een rol: ${esc(p.rol)}. Zet Technisch beheer er dan <a href="#instellingen/rechten/${p.id}">bij Rechten</a> apart bij.` : ""; };
    f.wie.onchange = let_; let_();
    form.onsubmit = async (e) => {
      e.preventDefault(); knop.disabled = true;
      // Tot en met: de hele dag telt nog mee.
      try { const naam = f.wie.selectedOptions[0].textContent; d = await api("/api/techniek", { method: "PUT", body: { wie: Number(f.wie.value), tot: f.tot.value ? new Date(`${f.tot.value}T00:00`).getTime() + DAG - 1 : null } }); dialog.close(); tekenEigenaar(`${naam} doet nu het technisch beheer.`); }
      catch (err) { knop.disabled = false; form.querySelector(".error").textContent = err.message; }
    };
    dialog.showModal();
  }

  // ───────── Wie het doet ─────────

  const punt = (c) => `<li><span class="grow"><b>${esc(c.titel)}</b><small>${esc(c.uitleg)}</small></span>${c.doe ? `<button type="button" class="ghost" data-doe="${esc(c.doe)}">${esc(c.knop)}</button>` : ""}</li>`;
  const vraag = (v) => `<div class="noodhulp-vak"><h3>${esc(v.titel)}</h3><p>${esc(v.tekst)}${v.vanzelf ? ` Zonder antwoord gebeurt het op ${datumTijd(v.vanzelf)}.` : ""}</p><div class="row"><button type="button" data-doe="vraag-nee" data-vraag="${esc(v.id)}">Nee</button><button type="button" class="primary" data-doe="vraag-ja" data-vraag="${esc(v.id)}">Ja</button></div></div>`;
  const uit = () => (d.stap ? "" : "disabled");

  function versie() {
    const v = b.versie, l = v.loopt;
    const zin = l?.proef ? `Versie ${esc(l.versie)} draait proef op ${esc(l.proef.op)}, tot ${datumTijd(l.proef.tot)}.` : l ? (l.terug ? `De cloud gaat terug naar versie ${esc(l.versie)}.` : `De cloud wordt bijgewerkt naar versie ${esc(l.versie)}.`)
      : v.klaar ? `Versie ${esc(v.klaar)} staat klaar.${v.komt ? ` Die komt vanzelf op ${datumTijd(v.komt.om)}.` : ""}` : v.mislukt ? `Bijwerken naar versie ${esc(v.mislukt)} lukte niet. De cloud draait gewoon door.` : b.soort === "eigen" ? "Er staat geen nieuwere versie klaar." : "";
    return `<h3 data-teken="download" data-state="${esc(v.nu)}">Versie</h3><p>De cloud draait versie ${esc(v.nu)}. ${zin}</p>
      ${b.soort !== "eigen" ? "" : l?.proef ? `<div class="row wrap"><button type="button" class="ghost" data-doe="proef-door" ${uit()}>Nu op alle servers</button><button type="button" class="ghost" data-doe="proef-terug" ${uit()}>Vorige versie terug</button></div>`
        : l ? "" : `<div class="row wrap">${v.klaar ? `<button type="button" data-doe="bijwerken" ${uit()}>Nu bijwerken</button>` : `<button type="button" class="ghost" data-doe="kijken" ${uit()}>Kijken of er iets nieuws is</button>`}</div>
          ${v.terug.length ? `<label>Terug naar een eerdere versie<select data-terug ${uit()}><option value="">Kies een versie</option>${v.terug.map((t) => `<option value="${esc(t.versie)}">Versie ${esc(t.versie)}</option>`).join("")}</select></label>` : ""}`}${b.herstart ? `<button type="button" class="ghost" data-doe="herstart-cloud" ${uit()}>De cloud opnieuw starten</button>` : ""}`;
  }
  const tel = (soort) => b.servers.filter((n) => n.soort === soort && n.stand !== "komt").length + (soort === "witness" && b.stem ? 1 : 0);
  const rol = (n) => (n.soort === "witness" ? "Scheidsrechter" : n.hoofd ? "Hoofdserver" : "Reserve");
  const serverSub = (n) => [n.stand === "komt" ? "Wordt klaargemaakt" : n.stand === "stil" ? "Geeft nu geen antwoord" : rol(n), n.bedrag ? `${eur(n.bedrag)} per maand` : ""].filter(Boolean).join(" · ");
  const servers = () => `<h3 data-teken="server" data-state="${b.servers.length}">Servers</h3><ul class="meer-group">${b.servers.map((n) => `<li><button type="button" class="meer-row" data-server="${esc(n.id)}"><span class="tegel">${icoon(n.stand === "stil" ? "let-op" : "server")}</span><span class="grow">${esc(n.naam)}<small>${esc(serverSub(n))}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>
    ${b.soort === "eigen" ? `<button type="button" class="ghost" data-erbij ${uit()}>Een server erbij</button>` : '<p class="muted">De aanbieder regelt de servers van deze cloud.</p>'}`;
  function backups() {
    const k = b.backup; if (!k) return "";
    return `<h3 data-teken="bewaar">Back-ups</h3><p>${k.bezig ? "Er wordt nu een back-up gemaakt." : k.laatste ? `De laatste back-up is van ${datumTijd(k.laatste)}.` : "Er is nog geen back-up."} ${k.test_loopt ? "Er wordt nu een back-up getest." : k.test ? TEST[k.test.uit] ?? "" : ""}</p>
      <div class="row wrap"><button type="button" class="ghost" data-doe="backup" ${k.bezig ? "disabled" : uit()}>Nu een back-up</button><button type="button" class="ghost" data-doe="test" ${k.test_loopt ? "disabled" : uit()}>Nu testen</button></div>`;
  }
  const gebeurd = () => (b.gebeurd.length ? `<h3 data-teken="logboek">Wat er gebeurde</h3><ul class="feature-list">${b.gebeurd.slice(0, 6).map((g) => `<li><span class="grow">${esc(g.tekst)}<small>${datumTijd(g.at)}</small></span></li>`).join("")}</ul>` : "");

  function tekenBeheer(tekst = "") {
    const eerst = b.mis.slice(0, b.vragen.length ? 1 : 2), rest = b.mis.slice(eerst.length), meer = b.vragen.length - 1;
    // Zo weet de zoekbalk dat dit alleen voor de beheerder is (src/wegwijzer/lezen.ts).
    const beheerder = !d.eigenaar;
    root.innerHTML = beheerder ? `<h2>Technisch beheer</h2><p>Je houdt de cloud van ${esc(d.van)} draaiend.${d.tot ? ` Dat duurt tot en met ${dag(d.tot)}.` : ""} Bij wat iemand bewaart kun je niet.</p>
      ${d.stap ? "" : '<div class="noodhulp-vak" role="alert"><h3>Eerst een tweede inlogstap</h3><p>Tot die tijd kun je alleen kijken. Zo kan niemand met alleen jouw wachtwoord de servers weghalen.</p><a class="btn primary" href="#instellingen/beveiliging">Tweede stap instellen</a></div>'}
      <p class="form-msg ok" role="status">${esc(tekst)}</p><p class="error" role="alert"></p>
      ${b.slaapt ? '<p class="note">De cloud slaapt. De eigenaar maakt hem wakker.</p>' : ""}${b.taken.map((t) => `<p class="note">${TAAK[t.wat] ?? "Er loopt iets"}, sinds ${datumTijd(t.sinds)}.</p>`).join("")}${b.vragen.slice(0, 1).map(vraag).join("")}${meer > 0 ? `<p class="muted">${meer === 1 ? "Hierna komt nog 1 vraag." : `Hierna komen nog ${meer} vragen.`}</p>` : ""}
      ${eerst.length ? `<ul class="feature-list">${eerst.map(punt).join("")}</ul>` : "<p><b>Alles werkt goed.</b></p>"}
      ${rest.length ? `<h3 data-teken="let-op" data-state="${rest.length}">Wat er nog meer aandacht vraagt</h3><ul class="feature-list">${rest.map(punt).join("")}</ul>` : ""}
      ${versie()}${b.servers.length ? servers() : ""}${backups()}${gebeurd()}
      ${d.kluis?.aan ? `<h3 data-teken="sleutel">Eigen kluis</h3><p>De eigenaar zette een eigen kluis aan. Daarmee kun je de cloud weer laten draaien. De volle kluis blijft van de eigenaar.</p>
        ${d.stap ? `<form class="form narrow-form" data-kluiscode><label>Je wachtwoord<input name="password" type="password" maxlength="1024" autocomplete="current-password" required></label>
          <label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label>
          <button class="primary">Maak een code voor je kluis</button></form><p class="muted" data-kluisuit hidden></p>` : ""}` : ""}
      ${me()?.costs ? `<ul class="meer-group" data-nofold><li><a class="meer-row" href="#instellingen/kosten"><span class="tegel">${icoon("kosten")}</span><span class="grow">Kosten<small>${d.grens.vrij ? `Jij mag er nog ${eur(d.grens.vrij)} per maand bij zetten` : "Iets erbij zetten doet nu de eigenaar"}</small></span>${icoon("rechts", "chev")}</a></li></ul>` : ""}` : "";
    if (!d.stap) for (const k of root.querySelectorAll("[data-doe]")) k.disabled = true;
    foldSections(root, fold);
  }

  const zeg = (tekst) => { const el = dialog.open ? dialog.querySelector(".error") : root.querySelector(".error"); if (el) el.textContent = tekst; else melding(tekst); };
  async function doe(body, knop) {
    if (knop) knop.disabled = true;
    try {
      const r = await api("/api/techniek/doe", { method: "POST", body });
      dialog.close(); if (body.wat === "herstart-cloud") return tekenBeheer(r.bericht);
      await haal(r.bericht); kijkMee();
    } catch (err) { if (knop?.isConnected) knop.disabled = false; zeg(err.message); }
  }

  function serverVenster(n) {
    const rijen = Object.entries(SERVER).filter(([wat]) => wat in n.kan);
    dialog.innerHTML = `<h3>${esc(n.naam)}</h3><p class="muted">${esc([n.naam === n.plek ? "" : n.plek, n.stand === "goed" ? rolZin(n.soort, n.hoofd, tel("data"), tel("witness")) : "", n.versie ? `versie ${n.versie}` : ""].filter(Boolean).join(" · "))}</p>
      ${rijen.length ? `<ul class="meer-group">${rijen.map(([wat, [naam, sub, icon]]) => `<li><button type="button" class="meer-row" data-kan="${wat}" ${n.kan[wat] === true ? uit() : "disabled"}><span class="tegel">${icoon(icon)}</span><span class="grow">${naam}<small>${n.kan[wat] === true ? sub : esc(n.kan[wat])}</small></span></button></li>`).join("")}</ul>` : `<p>${n.eigen ? "Dit is een eigen server. Daar kan alleen de eigenaar iets aan doen." : "Aan deze server kun je nu niets doen."}</p>`}
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button></div>`;
    dialog.onclick = (e) => {
      const k = e.target.closest("[data-kan]"); if (!k) return;
      const wat = k.dataset.kan, zeker = wat === "herstart" ? `${bijHerstart(n.hoofd ? "hoofd" : n.soort === "witness" ? "getuige" : "reserve", tel("data"), tel("witness"))} Doorgaan?` : SERVER[wat][3];
      if (wat === "groter") return void groterVenster(n, k);
      if (confirm(zeker)) void doe({ wat, server: n.id }, k);
    };
    if (!dialog.open) dialog.showModal();
  }
  const ruimte = (g, bedrag) => (bedrag === null ? "Wat dit kost is nu niet bekend. Vraag het de eigenaar." : g.vrij !== null && bedrag > g.vrij ? `Dit is meer dan jij er nu bij mag zetten (${eur(g.vrij)} per maand). De eigenaar kan het wel.` : "");
  async function groterVenster(n, knop) {
    knop.disabled = true;
    let g; try { g = await api(`/api/techniek/groter/${encodeURIComponent(n.id)}`); } catch (err) { knop.disabled = false; return zeg(err.message); }
    const zin = (k) => `${k.cpus === 1 ? "1 processor" : `${k.cpus} processors`}, ${k.ram} GB geheugen${k.schijf ? `, schijf van ${k.schijf} GB` : ""}`;
    dialog.onclick = null;
    dialog.innerHTML = `<form><h3>${esc(g.naam)} groter maken</h3><p class="muted">Er komt eerst een nieuwe server op dezelfde plek. De oude gaat pas weg als alles daar goed staat.</p>
      ${g.keuzes.length ? `<fieldset class="ond-maten"><legend>Wat wil je hebben?</legend>${g.keuzes.map((k, i) => { const niet = ruimte(g, k.erbij); return `<label class="check" data-geen-icoon><input type="radio" name="keus" value="${i}" ${niet ? "disabled" : ""} required><span>${zin(k)}<small>${niet ? esc(niet) : `${eur(k.bedrag)} per maand, dat is ${eur(k.erbij)} meer dan nu`}</small></span></label>`; }).join("")}</fieldset>` : "<p>Groter kan niet op deze plek.</p>"}
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button>${g.keuzes.length ? '<button class="primary">Groter maken</button>' : ""}</div></form>`;
    dialog.querySelector("form").onsubmit = (e) => { e.preventDefault(); const k = g.keuzes[Number(e.target.elements.keus.value)]; void doe({ wat: "groter", server: n.id, size: k.size, schijf: k.schijf, bedrag: k.bedrag }, e.target.querySelector("button.primary")); };
  }
  function erbijVenster() {
    dialog.onclick = null; let g = null, beurt = 0;
    dialog.innerHTML = `<form><h3>Een server erbij</h3><label>Wat voor server?<select name="soort"><option value="data">Met een kopie van alles</option><option value="witness">Scheidsrechter, zonder gegevens</option></select></label>
      <p data-plek role="status"></p><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary" disabled>Erbij zetten</button></div></form>`;
    const form = dialog.querySelector("form"), knop = form.querySelector("button.primary"), plek = form.querySelector("[data-plek]");
    const kijk = async () => {
      const mijn = ++beurt; knop.disabled = true; plek.textContent = "Even kijken waar hij komt en wat hij kost…"; form.querySelector(".error").textContent = "";
      try { g = await api(`/api/techniek/erbij/${form.elements.soort.value}`); if (mijn !== beurt) return; const niet = ruimte(g, g.bedrag); plek.textContent = `Hij komt in ${g.plek}.${g.bedrag === null ? "" : ` Dat kost ${eur(g.bedrag)} per maand.`} ${niet}`; knop.disabled = !!niet; }
      catch (err) { if (mijn === beurt) { plek.textContent = ""; form.querySelector(".error").textContent = err.message; } }
    };
    form.elements.soort.onchange = kijk; void kijk();
    form.onsubmit = (e) => { e.preventDefault(); void doe({ wat: "erbij", soort: form.elements.soort.value, bedrag: g.bedrag ?? 0 }, knop); };
    dialog.showModal();
  }

  // ───────── Samen ─────────

  /** `stil`: het scherm kijkt vanzelf mee. Dan alleen opnieuw tekenen als er iets veranderde, en niet terwijl er een keuzelijst open staat. */
  async function haal(tekst = "", stil = false) {
    const oud = JSON.stringify([d, b]); d = await api("/api/techniek");
    if (d.eigenaar) { tekenEigenaar(tekst); return false; }
    if (!d.mag) { root.innerHTML = "<h2>Technisch beheer</h2><p>De eigenaar van deze cloud kan iemand kiezen die de cloud draaiend houdt. Dat ben jij nu niet.</p>"; return false; }
    b = await api("/api/techniek/beheer");
    if (!stil || (JSON.stringify([d, b]) !== oud && !(document.activeElement?.tagName === "SELECT" && root.contains(document.activeElement)))) tekenBeheer(tekst);
    return !!b.versie.loopt || b.taken.length > 0 || !!b.backup?.bezig;
  }
  const kijkMee = houdBij("techniek", async () => (d?.eigenaar ? false : haal(root.querySelector("[role=status]")?.textContent ?? "", true)));
  const ZEKER = { "herstart-cloud": "De cloud is dan een paar minuten weg, voor iedereen. Doorgaan?", "proef-terug": "De vorige versie terugzetten?" };
  root.addEventListener("submit", async (e) => {
    const form = e.target.closest("[data-kluiscode]"); if (!form) return;
    e.preventDefault(); const f = form.elements, knop = form.querySelector("button"); knop.disabled = true;
    try {
      const r = await api("/api/techniek/kluis-code", { method: "POST", body: { password: f.password.value, code: f.code.value } });
      form.reset(); const uit = root.querySelector("[data-kluisuit]"); uit.hidden = false;
      const adres = cloudAdres().replace(/^https?:\/\//, "");
      uit.innerHTML = `Vul dit in bij Beheer: adres <b>${esc(adres)}</b>, code <b>${esc(r.code)}</b>. Kies daar Ik doe het technisch beheer. De code werkt één keer.`;
      window.EigenPhone?.openConsoleAt?.(`#techniek/${adres}/${r.code.replace("-", "")}`);
    } catch (err) { zeg(err.message); } finally { knop.disabled = false; }
  });
  root.addEventListener("click", async (e) => {
    const k = e.target.closest("[data-kies], [data-stop], [data-doe], [data-server], [data-erbij]"); if (!k) return; const w = k.dataset;
    if ("kies" in w) return kies();
    if ("erbij" in w) return erbijVenster();
    if (w.server) return serverVenster(b.servers.find((n) => n.id === w.server));
    if (w.doe) return ZEKER[w.doe] && !confirm(ZEKER[w.doe]) ? undefined : doe({ wat: w.doe, ...(w.vraag ? { vraag: w.vraag } : {}) }, k);
    const p = d.wie.find((x) => x.id === Number(w.stop));
    if (!confirm(`${p.naam} kan dan meteen niets meer aan je servers en back-ups doen. Doorgaan?`)) return;
    k.disabled = true;
    try { d = await api(`/api/techniek/${p.id}`, { method: "DELETE" }); tekenEigenaar(`${p.naam} doet het technisch beheer niet meer.`); } catch (err) { k.disabled = false; zeg(err.message); }
  });
  root.addEventListener("change", async (e) => {
    const el = e.target;
    if ("grens" in el.dataset) { try { d = await api("/api/techniek/grens", { method: "PUT", body: { bedrag: Number(el.value) } }); tekenEigenaar("Opgeslagen."); } catch (err) { zeg(err.message); } }
    if ("kluis" in el.dataset) { try { d = await api("/api/techniek/kluis", { method: "PUT", body: { aan: el.checked } }); tekenEigenaar(el.checked ? "Technisch beheer kan nu een eigen kluis krijgen." : "De eigen kluis werkt niet meer."); } catch (err) { el.checked = !el.checked; zeg(err.message); } }
    if ("terug" in el.dataset && el.value) { const v = el.value; if (confirm(`De cloud gaat terug naar versie ${v}. Er wordt eerst een back-up gemaakt. Doorgaan?`)) await doe({ wat: "terug", versie: v }, el); else el.value = ""; }
  });
  return { async show() { root.innerHTML = "<h2>Technisch beheer</h2><p>Bezig met laden…</p>"; try { if (await haal()) kijkMee(); } catch (err) { root.innerHTML = `<h2>Technisch beheer</h2><p class="error" role="alert">${esc(err.message)}</p>`; } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (t, naam) => { if (naam === "techniek") t.show(); } };
