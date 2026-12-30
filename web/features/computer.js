import { cloudAdres } from "/shared/cloudadres.js";
import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";

/**
 * "Op je computer": het programma dat mappen gelijk houdt (computer/, src/computers) ophalen, een computer koppelen en weer loskoppelen.
 * Daarnaast de netwerkmap (src/bestanden/dav.ts), voor wie niets wil installeren.
 */
const SOORT = { windows: "Windows", mac: "Mac", linux: "Linux" };
const dit = () => (/Mac/.test(navigator.userAgent) ? "mac" : /Linux/.test(navigator.userAgent) ? "linux" : "windows");
const HIER = "http://127.0.0.1:21747"; // het programma op deze computer (computer/programma/venster.go)
const wachtwoord = `<label>Je eigen wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label><label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label><p class="error" role="alert"></p>`;

/** Ophalen en openen. Het programma heeft nog geen gekochte handtekening; daarom staat erbij wat Windows of een Mac dan zegt. */
const OPHALEN = {
  windows: (arm) => ({ knoppen: [[arm ? "windows-arm" : "windows", "Ophalen voor Windows"]], stappen: ["Open het bestand dat je ophaalde. Het zet zichzelf op zijn plek.", "Zegt Windows dat het de app niet kent? Klik op Meer informatie en dan op Toch uitvoeren."] }),
  mac: () => ({ knoppen: [["mac", "Ophalen voor Mac"]], stappen: ["Open het bestand en sleep Eigen Cloud naar de map Apps. Open hem daar.", "Zegt je Mac dat hij de app niet kan controleren? Klik op Gereed. Ga naar Systeeminstellingen, Privacy en beveiliging, en klik onderaan op Open toch."] }),
  linux: (arm) => ({ knoppen: [[arm ? "linux-deb-arm" : "linux-deb", "Ubuntu, Debian of Mint"], [arm ? "linux-rpm-arm" : "linux-rpm", "Fedora of openSUSE"]], stappen: ["Dubbelklik op het bestand dat je ophaalde en kies Installeren.", "Open daarna Eigen Cloud vanuit je apps."] }),
};
const UITLEG = `<details class="files-uitleg"><summary>Zo werkt het</summary><ul>
  <li>Wat je in de map zet, wijzigt of weggooit, gebeurt ook in je cloud. En andersom.</li>
  <li>Wat op je computer staat werkt ook zonder internet. Daarna wordt het vanzelf gelijk.</li>
  <li>Weinig ruimte op je Windows-computer? Kies dan Pas ophalen als je iets opent. Je ziet al je bestanden, en de inhoud komt pas als je er een opent.</li>
  <li>Is een bestand aan twee kanten gewijzigd? Dan blijven beide versies staan.</li>
  <li>Gaan er veel bestanden tegelijk weg of veranderen ze, dan vraagt het programma eerst of dat klopt.</li>
  <li>Je kiest zelf welke mappen meedoen, en kunt ook een map toevoegen die al op je computer staat.</li>
  <li>De computer krijgt een eigen sleutel, die alleen bij je bestanden kan.</li></ul></details>`;

/** Hoe het met een gekoppelde computer gaat, in één regel. */
function hoe(c) {
  const min = Math.round((Date.now() - c.gezien) / 60_000);
  if (min > 3) return `Laatst gezien ${min < 60 ? `${min} minuten geleden` : new Date(c.gezien).toLocaleString("nl-NL", { day: "numeric", month: "short", ...(min < 24 * 60 ? { hour: "2-digit", minute: "2-digit" } : {}) })}`;
  if (c.fase === "bezig") return c.bezig ? `Bezig, nog ${c.bezig}` : "Bezig met gelijk maken";
  if (c.fase === "vraag") return "Er staat een vraag klaar op die computer";
  if (c.fase === "probleem") return "Er is iets mis. Kijk op die computer";
  if (c.fase === "pauze") return "Pauze";
  if (!c.mappen.length) return "Er zijn nog geen mappen gekozen";
  return c.mislukt ? `Bijna alles is gelijk, ${c.mislukt} lukken nog niet` : "Alles is gelijk";
}

export function openComputer({ api, esc, dialog, open, houdBij }) {
  const $ = (s) => dialog.querySelector(s); let soort = dit(), computers = [], dicht = null, arm = false;
  const zichtbaar = () => dialog.open && !!$("#computerLijst"), sluit = (tekst) => `<div class="row"><span class="grow"></span><button type="button" class="primary" data-close>${tekst}</button></div>`;
  const haal = async () => { ({ computers, dicht } = await api("/api/security/computers")); };
  const lijst = () => computers.map((c) => `<li>${icoon("computer")}<span class="grow"><b>${esc(c.naam)}</b><small>${esc(hoe(c))}</small></span><button type="button" class="ghost" data-los="${esc(c.id)}" aria-label="${esc(c.naam)} loskoppelen">Loskoppelen</button></li>`).join("");
  function begin() {
    const w = OPHALEN[soort](arm);
    open(`<h3>Een map op je computer</h3><p>Een klein programma houdt mappen op je computer gelijk met je cloud.</p>
      <ul class="feature-list" id="computerLijst">${lijst()}</ul>
      ${dicht ? `<p class="note">${esc(dicht)}</p>` : `<div class="files-soort" role="group" aria-label="Soort computer">${Object.entries(SOORT).map(([id, naam]) => `<button type="button" class="ghost" data-soort="${id}" aria-pressed="${id === soort}">${naam}</button>`).join("")}</div>
      <div class="row">${w.knoppen.map(([pakket, tekst], i) => `<a class="btn ${i ? "ghost" : "primary"}" href="/api/security/computers/programma?soort=${pakket}">${tekst}</a>`).join("")}</div>
      <ol class="files-stappen">${w.stappen.map((s) => `<li>${s}</li>`).join("")}<li>Klik daarna op <a href="${HIER}/koppel?cloud=${encodeURIComponent(cloudAdres())}" target="_blank" rel="noopener">Deze computer koppelen</a>.</li></ol>`}
      ${UITLEG}<p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-netwerkmap>Liever niets installeren</button><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button></div>`);
    $("[data-netwerkmap]").onclick = netwerkmap;
    const s = $(".files-soort"); if (s) s.onclick = (e) => { const b = e.target.closest("[data-soort]"); if (b) { soort = b.dataset.soort; begin(); $(`[data-soort="${soort}"]`).focus(); } };
    $("#computerLijst").onclick = (e) => { const c = computers.find((x) => x.id === e.target.closest("[data-los]")?.dataset.los); if (c) los(c); };
  }
  function los(c) {
    open(`<h3>${esc(c.naam)} loskoppelen?</h3><p>Die computer kan dan niet meer bij je cloud. De bestanden die er al staan blijven staan, en in je cloud verandert niets.</p><p class="error" role="alert"></p>
      <div class="row"><span class="grow"></span><button type="button" class="ghost" data-terug>Annuleren</button><button type="button" class="danger" data-ja>Loskoppelen</button></div>`);
    $("[data-terug]").onclick = begin; $("[data-ja]").onclick = async () => { try { await api(`/api/security/computers/${c.id}`, { method: "DELETE" }); await haal(); begin(); } catch (err) { $(".error").textContent = err.message; } };
  }
  /** Zonder programma: de map als netwerkmap, met een apart wachtwoord. */
  function netwerkmap() {
    open(`<h3>Een netwerkmap</h3><p>Je bestanden staan dan in een gewone map, zonder iets te installeren. Het werkt alleen met internet. Je krijgt er een apart wachtwoord voor, dat alleen bij je bestanden kan.</p>
      <form>${wachtwoord}<div class="row"><span class="grow"></span><button type="button" class="ghost" data-terug>Terug</button><button class="primary">Verder</button></div></form>`);
    $("[data-terug]").onclick = begin;
    $("form").onsubmit = async (e) => {
      e.preventDefault(); const el = e.target.elements;
      try { toonMap(await api("/api/security/credentials", { method: "POST", body: { label: "Map op je computer", password: el.password.value, code: el.code.value, scopes: ["bestanden"] } }), soort); }
      catch (err) { $(".error").textContent = err.message; }
    };
  }
  const folder = `${cloudAdres()}/dav/files/`;
  const HOW = {
    windows: { steps: ["Open Verkenner en klik met rechts op Deze pc.", "Kies Netwerkverbinding maken en plak het adres bij Map.", "Vink Verbinding maken met andere referenties aan en vul naam en wachtwoord in."], tip: "Windows opent zo bestanden tot 50 MB; grotere haal je op in de app. Komt er geen verbinding? Start dan de Windows-service WebClient." },
    mac: { steps: ["Open Finder en kies Ga, Verbind met server.", "Plak het adres en klik Verbind.", "Vul naam en wachtwoord in en laat je Mac ze bewaren."], tip: "Kopieer je oude bestanden, dan geeft een Mac hun datum niet door. Upload ze in de app als je die wilt houden." },
    linux: { address: folder.replace(/^http/, "dav"), steps: ["Open Bestanden en kies Andere locaties.", "Plak het adres bij Verbinden met server.", "Vul naam en wachtwoord in."] },
  };
  function toonMap(made, chosen) {
    const how = HOW[chosen], field = (label, value) => `<label>${label}<span class="kopie"><input readonly value="${esc(value)}"><button type="button" class="ghost" data-kopie>Kopiëren</button></span></label>`;
    open(`<h3>Koppel de map</h3><div class="files-soort" role="group" aria-label="Soort computer">${Object.entries(SOORT).map(([id, naam]) => `<button type="button" class="ghost" data-soort="${id}" aria-pressed="${id === chosen}">${naam}</button>`).join("")}</div>
      <ol class="files-stappen">${how.steps.map((s) => `<li>${s}</li>`).join("")}</ol>${field("Adres", how.address ?? folder)}${field("Naam", made.username)}${field("Wachtwoord", made.password)}
      <p class="muted">Dit wachtwoord zie je maar één keer. Intrekken kan bij Beveiliging. ${how.tip ?? ""}</p>${sluit("Klaar")}`);
    $(".files-soort").onclick = (e) => { const b = e.target.closest("[data-soort]"); if (b) toonMap(made, b.dataset.soort); };
    for (const b of dialog.querySelectorAll("[data-kopie]")) b.onclick = async () => { const input = b.previousElementSibling; input.select(); try { await navigator.clipboard.writeText(input.value); } catch { document.execCommand("copy"); } b.textContent = "Gekopieerd"; };
  }
  /** De lijst loopt mee zolang hij open staat: na het koppelen staat je computer er vanzelf bij. */
  const kijkMee = houdBij(zichtbaar, async () => { await haal(); const l = $("#computerLijst"); if (l && l.innerHTML !== lijst()) l.innerHTML = lijst(); return computers.some((c) => c.fase === "bezig"); });
  return async () => {
    try { arm = (await navigator.userAgentData?.getHighEntropyValues(["architecture"]))?.architecture === "arm"; } catch { /* dan de gewone */ }
    try { await haal(); } catch (err) { return melding(err.message); }
    soort = dit(); begin(); kijkMee?.();
  };
}

/** Het programma vraagt of deze computer erbij mag (#computer?…, src/computers/koppelen.ts). */
function createKoppelen({ api, esc }) {
  const m = /^#computer\?(.*)$/.exec(location.hash);
  if (m) { try { sessionStorage.setItem("computer", m[1]); } catch { /* dan niet */ } history.replaceState(null, "", location.pathname + location.search); }
  const wacht = (weg) => { try { const v = sessionStorage.getItem("computer"); if (weg) sessionStorage.removeItem("computer"); return v; } catch { return null; } };
  function ingelogd() {
    const v = wacht(true); if (!v) return;
    const q = new URLSearchParams(v), naam = q.get("naam") || "Computer", systeem = q.get("systeem"), dlg = document.createElement("dialog"); dlg.className = "dlg files-dlg"; dlg.id = "computerKoppel"; document.body.append(dlg); dlg.onclose = () => dlg.remove();
    dlg.innerHTML = `<h3>Deze computer koppelen?</h3><p><b>${esc(naam)}</b>${SOORT[systeem] ? ` (${SOORT[systeem]})` : ""} krijgt een eigen sleutel en kan dan bij je bestanden. Bij je mail, agenda en foto's kan hij niet.</p>
      <p class="muted">Klikte je niet zelf net op Verder in het programma Eigen Cloud? Sluit dit dan.</p><form>${wachtwoord}<div class="row"><span class="grow"></span><button type="button" class="ghost" data-nee>Annuleren</button><button class="primary">Koppelen</button></div></form>`;
    dlg.querySelector("[data-nee]").onclick = () => dlg.close();
    dlg.querySelector("form").onsubmit = async (e) => {
      e.preventDefault(); const el = e.target.elements, knop = dlg.querySelector(".primary"), fout = dlg.querySelector(".error"); knop.disabled = true; fout.textContent = "";
      try { location.replace((await api("/api/security/computers", { method: "POST", body: { naam: naam.slice(0, 60), systeem, poort: Number(q.get("poort")), uitdaging: q.get("uitdaging"), staat: q.get("staat"), password: el.password.value, code: el.code.value } })).url); }
      catch (err) { fout.textContent = err.message; knop.disabled = false; }
    };
    dlg.showModal();
  }
  /** Bij het inlogscherm: waarom je hier bent. */
  const login = () => { if (wacht(false)) document.querySelector("#loginError").textContent = "Log in om je computer te koppelen."; };
  return { ingelogd, login };
}
export const onderdeel = { maak: createKoppelen };
