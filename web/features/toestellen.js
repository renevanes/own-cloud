import { icoon } from "/shared/iconen.js";
import { plat } from "/shared/plat.js";
import { tijd } from "/shared/weergave.js";
import { foldSections, phoneScreen } from "./fold.js";
import { overalUit } from "./veiligheid.js";

/**
 * Toestellen (src/toestellen): op welke telefoons en computers je bent ingelogd, en er een afsluiten. De eigenaar ziet ook die van wie dat goed
 * vindt, een ouder die van de kinderen. Een afgesloten toestel wist zelf wat het bewaarde (web/shared/afgesloten.js, web/sw.js, Toestel.java).
 */
const PER_PAGINA = 10, WAT = { caldav: "agenda", carddav: "contacten", mail: "mail", bestanden: "bestanden", thuiskopie: "kopie thuis" };

function createToestellen({ api, esc, me, section, houdBij }) {
  const root = section("toestellen", "Toestellen"), fold = { open: "Jouw toestellen" };
  const venster = (id) => { const d = document.createElement("dialog"); d.className = "dlg"; d.id = id; document.body.append(d); d.addEventListener("click", (e) => { if (e.target.closest("[data-dicht]")) d.close(); }); return d; };
  const dlg = venster("toestelDlg"), mensDlg = venster("toestelMensDlg"), kop = (t) => `<div class="row"><h3 class="grow">${esc(t)}</h3><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const open = (d, html) => { d.innerHTML = html; if (!d.open) d.showModal(); };
  const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
  let d = null, mens = null, zoek = "", tonen = PER_PAGINA, tonenDicht = PER_PAGINA, tonenEigen = 0;
  /** Zoveel eigen toestellen tegelijk: op de telefoon blijft het scherm kort. */
  const eigenPer = () => (phoneScreen() ? 4 : PER_PAGINA);

  /** Vandaag en gisteren met de tijd, daarvoor de dag. */
  function sinds(ms) {
    const dagen = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 864e5);
    return dagen <= 0 ? `vandaag om ${tijd(ms)}` : dagen === 1 ? `gisteren om ${tijd(ms)}` : `op ${dag(ms)}`;
  }
  const icoonVan = (t) => icoon(t.wat ? "sleutel" : t.soort === "app" || /iPhone|iPad|Android/.test(t.model) ? "telefoon" : "computer");
  /** Van jezelf met de tijd erbij, van een ander alleen de dag. */
  function stand(t, eigen) {
    if (t.wat) return t.wat.map((w) => WAT[w] ?? w).join(", ");
    if (t.dicht) return `${t.dicht.door ? `Afgesloten door ${t.dicht.door} op ${dag(t.dicht.op)}` : `Afgesloten op ${dag(t.dicht.op)}`} · ${t.dicht.gewist ? "gewist" : "wordt gewist zodra het weer verbinding heeft"}`;
    return [t.dit && "Dit apparaat", t.soort === "app" && "met de app", !t.ingelogd && "nu niet ingelogd", !t.dit && t.laatst && (eigen ? `laatst gebruikt ${sinds(t.laatst)}` : `laatst gebruikt op ${dag(t.laatst)}`)].filter(Boolean).join(" · ");
  }
  const rij = (t, eigen) => (t.dicht ? `<li>${icoonVan(t)}<span class="grow">${esc(t.naam)}<small>${esc(stand(t, eigen))}</small></span></li>`
    : `<li><button type="button" class="meer-row" data-toestel="${esc(t.id)}">${icoonVan(t)}<span class="grow">${esc(t.naam)}<small>${esc(stand(t, eigen))}</small></span>${icoon("rechts", "chev")}</button></li>`);
  const lijst = (l, eigen) => `<ul class="feature-list toestellen">${l.map((t) => rij(t, eigen)).join("")}</ul>`;
  const actief = (x) => x.toestellen.filter((t) => !t.dicht), dicht = (x) => x.toestellen.filter((t) => t.dicht);
  const vind = (x, id) => x.toestellen.find((t) => t.id === id) ?? x.programmas.find((p) => p.id === id);

  // ───────── Eén toestel ─────────

  /** `van` = de persoon als het van een ander is. */
  function een(t, van) {
    const ander = !!van, app = t.soort === "app";
    const wist = t.wat ? "Dit programma kan er dan meteen niet meer bij. Wat er al op staat, blijft daar staan."
      : app ? "De app logt uit en wist wat hij van deze cloud bewaarde: mail, bestanden, en de agenda en contacten in de telefoon. Foto's in de galerij blijven staan."
        : "De browser logt uit en wist wat hij van deze cloud bewaarde. Wat al is gedownload, blijft staan.";
    open(dlg, `${kop(t.naam)}<p class="muted">${esc([stand(t, !ander), t.wat ? "app-wachtwoord" : t.naam !== t.model && t.model, `sinds ${dag(t.sinds)}`].filter(Boolean).join(" · "))}</p>
      ${!ander && !t.wat ? `<form class="form" id="toestelNaam"><label>Naam<input name="naam" maxlength="60" value="${esc(t.naam === t.model ? "" : t.naam)}" placeholder="Bijvoorbeeld Laptop thuis" autocomplete="off"></label><div class="row"><span class="grow"></span><button class="ghost">Naam bewaren</button></div></form>` : ""}
      ${t.dit ? '<p class="muted">Dit is het toestel waar je nu op werkt. Klaar ermee? Kies dan Uitloggen.</p>' : `<p>${wist}</p>
      ${t.wat ? "" : `<label class="check"><input type="checkbox" name="kwijt"> ${ander ? "Het is kwijt of gestolen: haal ook passkeys en app-wachtwoorden van deze persoon weg" : "Het is kwijt of gestolen: haal ook je passkeys en app-wachtwoorden weg"}</label><p class="muted" id="toestelKwijt" hidden>${ander ? "Geef daarna bij Gebruikers een nieuw wachtwoord, als een ander het kan weten." : "Kies daarna een nieuw wachtwoord bij Account, als een ander het kan weten."}</p>`}
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="primary danger" data-afsluiten>${t.wat ? "Intrekken" : "Afsluiten"}</button></div>`}`);
    const $ = (s) => dlg.querySelector(s), kwijt = $("[name=kwijt]"); if (kwijt) kwijt.onchange = () => { $("#toestelKwijt").hidden = !kwijt.checked; };
    const naam = $("#toestelNaam"); if (naam) naam.onsubmit = async (e) => { e.preventDefault(); try { await api(`/api/toestellen/${t.id}`, { method: "PATCH", body: { naam: naam.elements.naam.value } }); dlg.close(); await laad("Bewaard."); } catch (err) { ($(".error") ?? naam.appendChild(Object.assign(document.createElement("p"), { className: "error" }))).textContent = err.message; } };
    const weg = $("[data-afsluiten]"); if (weg) weg.onclick = async () => {
      weg.disabled = true;
      try {
        await api("/api/toestellen/dicht", { method: "POST", body: { ...(van ? { persoon: van.id } : {}), ...(t.wat ? { programma: t.id } : { id: t.id }), ...(kwijt?.checked ? { kwijt: true } : {}) } });
        dlg.close(); const tekst = t.wat ? "Ingetrokken." : `${t.naam} is afgesloten.`; if (van) await toonMens(van.id, tekst); await laad(van ? "" : tekst);
      } catch (err) { weg.disabled = false; $(".error").textContent = err.message; }
    };
  }

  // ───────── Iemand anders ─────────

  async function toonMens(id, tekst = "") {
    mens = await api(`/api/toestellen/${id}`); const l = [...actief(mens), ...mens.programmas], weg = dicht(mens).slice(0, 3);
    open(mensDlg, `${kop(mens.naam)}<p class="form-msg ok" role="status">${esc(tekst)}</p>${l.length ? lijst(l) : "<p>Nergens ingelogd.</p>"}${weg.length ? `<h4>Afgesloten</h4>${lijst(weg)}` : ""}<p class="error" role="alert"></p>
      ${l.length > 1 ? '<div class="row"><span class="grow"></span><button type="button" class="ghost danger" data-alles>Alles afsluiten</button></div>' : ""}`);
    const alles = mensDlg.querySelector("[data-alles]"); if (alles) alles.onclick = async () => {
      if (!confirm(`Alle toestellen en app-wachtwoorden van ${mens.naam} afsluiten?\n\nElk toestel logt uit en wist wat het van deze cloud bewaarde. In de cloud zelf blijft alles staan.`)) return;
      try { await api("/api/toestellen/dicht", { method: "POST", body: { persoon: mens.id } }); await toonMens(mens.id, "Alles is afgesloten."); await laad(); } catch (err) { mensDlg.querySelector(".error").textContent = err.message; }
    };
  }
  mensDlg.addEventListener("click", (e) => { const b = e.target.closest("[data-toestel]"); if (b) een(vind(mens, b.dataset.toestel), mens); });
  const mensRij = (m) => { const sub = !m.mag ? "Beheert de eigen toestellen zelf" : [m.aantal === 1 ? "1 toestel" : m.aantal ? `${m.aantal} toestellen` : "Nergens ingelogd", m.uit && "uitgeschakeld", m.laatst && `laatst gebruikt op ${dag(m.laatst)}`].filter(Boolean).join(" · ");
    return m.mag ? `<li><button type="button" class="meer-row" data-mens="${m.id}">${icoon("persoon")}<span class="grow">${esc(m.naam)}<small>${esc(sub)}</small></span>${icoon("rechts", "chev")}</button></li>` : `<li>${icoon("persoon")}<span class="grow">${esc(m.naam)}<small>${esc(sub)}</small></span></li>`; };
  function mensen() {
    const el = root.querySelector("#toestelMensen"); if (!el) return;
    const w = plat(zoek).split(/\s+/).filter(Boolean), l = d.mensen.filter((m) => { const t = plat(`${m.naam} ${m.adres}`); return w.every((x) => t.includes(x)); });
    el.innerHTML = l.length ? `<ul class="feature-list toestellen">${l.slice(0, tonen).map(mensRij).join("")}</ul>${l.length > tonen ? '<button type="button" class="ghost" data-meer>Meer laten zien</button>' : ""}` : "<p>Niemand gevonden.</p>";
  }

  // ───────── Het scherm ─────────

  function teken(tekst = "") {
    const l = actief(d), weg = dicht(d), baas = me()?.owner;
    const wie = d.keuze ? (d.keuze.vast ? "<p>De eigenaar van je cloud ziet op welke toestellen je bent ingelogd en op welke dag je ze het laatst gebruikte, en kan er een afsluiten. Dat is in deze cloud vastgelegd.</p>"
      : `<label class="check"><input type="checkbox" id="toestelKeuze" ${d.keuze.aan ? "checked" : ""}> De eigenaar van je cloud mag mijn toestellen zien en afsluiten</label><p class="muted">Handig als je een toestel kwijt bent en zelf nergens bij kunt.</p>`)
      : !baas && d.beheerders.length ? `<p>${esc(d.beheerders.length === 1 ? `${d.beheerders[0]} ziet op welke toestellen je bent ingelogd, en kan er een afsluiten.` : `${d.beheerders.join(" en ")} zien op welke toestellen je bent ingelogd, en kunnen er een afsluiten.`)}</p>` : "";
    root.innerHTML = `<h2>Toestellen</h2><p>Hier ben je ingelogd. Sluit je een toestel af, dan wist het wat het bewaarde.</p>${d.blocked ? `<p class="muted">${esc(d.blocked)}</p>` : ""}<p class="form-msg ok" role="status">${esc(tekst)}</p>
      <h3 data-state="${l.length}">Jouw toestellen</h3>${lijst(l.slice(0, tonenEigen), true)}${l.length > tonenEigen ? `<button type="button" class="ghost" data-meer-eigen>${esc(`Alle ${l.length} laten zien`)}</button>` : ""}${l.length > 1 ? '<button type="button" class="ghost" id="toestelRest">Overal uitloggen, behalve hier</button>' : ""}
      ${d.programmas.length ? `<h3 data-state="${d.programmas.length}">Met een app-wachtwoord</h3><p class="muted">Een programma dat je agenda, contacten, mail of bestanden ophaalt, bijvoorbeeld op een iPhone.</p>${lijst(d.programmas, true)}` : ""}
      ${d.mensen.length ? `<h3 data-state="${d.mensen.length}">Andere mensen</h3>${d.mensen.length > PER_PAGINA ? `<input type="search" id="toestelZoek" value="${esc(zoek)}" placeholder="Zoek een naam" aria-label="Zoek een naam">` : ""}<div id="toestelMensen"></div>${baas ? '<p class="muted">Ieder kiest zelf of jij de toestellen mag zien. Voor iedereen vastleggen kan bij <a href="#instellingen/afspraken">Regels</a>.</p>' : ""}` : ""}
      ${weg.length ? `<h3 data-state="${weg.length}">Afgesloten</h3>${lijst(weg.slice(0, tonenDicht), true)}${weg.length > tonenDicht ? '<button type="button" class="ghost" data-meer-dicht>Meer laten zien</button>' : ""}` : ""}
      ${wie ? `<h3>Wie dit mag zien</h3>${wie}` : ""}
      <h3>Zo werkt afsluiten</h3><ul class="uitleg"><li>Het toestel is meteen uitgelogd. Staat het aan, dan wist het zich binnen een kwartier; anders zodra het weer verbinding heeft.</li><li>Wat nog niet naar je cloud was gestuurd, gaat verloren. In je cloud zelf blijft alles staan.</li><li>Zonder verbinding is er na 7 dagen niets meer te openen, behalve bestanden die iemand zelf offline bewaarde.</li><li>Wie het wachtwoord weet, kan opnieuw inloggen. Is een toestel gestolen, kies dan ook een nieuw wachtwoord.</li><li>Een ander ziet alleen welk toestel het is en op welke dag het is gebruikt. Niet wat je doet of waar je bent. Sluit een ander iets af, dan lees je in je postvak wie het deed.</li></ul>`;
    mensen(); foldSections(root, fold);
  }
  root.addEventListener("input", (e) => { if (e.target.id === "toestelZoek") { zoek = e.target.value; tonen = PER_PAGINA; mensen(); } });
  root.addEventListener("change", async (e) => {
    if (e.target.id !== "toestelKeuze") return;
    try { await api("/api/beleid/mij", { method: "PUT", body: { id: "toestellen-beheer", waarde: e.target.checked } }); await laad("Bewaard."); } catch (err) { teken(); melden(err); }
  });
  const melden = (err) => { const el = root.querySelector('[role="status"]'); el.className = "form-msg error"; el.textContent = err.message; };
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    try {
      if (b.dataset.toestel) een(vind(d, b.dataset.toestel));
      else if (b.dataset.mens) await toonMens(Number(b.dataset.mens));
      else if ("meer" in b.dataset) { tonen += PER_PAGINA; mensen(); }
      else if ("meerEigen" in b.dataset) { tonenEigen = Infinity; teken(); }
      else if ("meerDicht" in b.dataset) { tonenDicht += PER_PAGINA; teken(); }
      else if (b.id === "toestelRest" && await overalUit(api)) await laad("Alle andere toestellen zijn afgesloten.");
    } catch (err) { melden(err); }
  });
  async function laad(tekst) {
    try { d = await api("/api/toestellen"); teken(tekst); } catch (err) { root.innerHTML = `<h2>Toestellen</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  /** Zolang een toestel zich nog moet wissen, loopt de lijst vanzelf mee. */
  houdBij("toestellen", async () => { if (zoek || document.querySelector("dialog:modal")) return true; const voor = JSON.stringify(d); d = await api("/api/toestellen"); if (JSON.stringify(d) !== voor) teken(); return dicht(d).some((t) => !t.dicht.gewist); });
  return { show: (naam) => { if (naam === "toestellen") { zoek = ""; tonen = tonenDicht = PER_PAGINA; tonenEigen = eigenPer(); if (!d) root.innerHTML = "<h2>Toestellen</h2><p>Bezig met laden…</p>"; laad(); } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createToestellen, instellingen: (d, naam) => d.show(naam) };
