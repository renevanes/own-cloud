import { cloudAdres } from "/shared/cloudadres.js";
import { takenVan } from "/shared/apparaat.js";
import { icoon } from "/shared/iconen.js";
import { onderdeelLink } from "/shared/onderdeellink.js";
import { vlag } from "/shared/soevereiniteit.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";

const ROL = { hoofd: "Hoofdcloud", reserve: "Reserve", getuige: "Scheidsrechter", opslag: "Back-up" };
const DOET = {
  hoofd: "Je hele cloud draait hier. De server die nu de hoofdcloud is, wordt de reserve.",
  reserve: "Houdt een kopie van alles bij en neemt het over als de hoofdcloud uitvalt.",
  getuige: "Beslist mee wie de hoofdcloud is bij een storing. Bewaart geen gegevens van je.",
  opslag: "Bewaart een versleutelde kopie van alles, op een server of een NAS. Je cloud kan er zelf uit herstellen.",
};
/** Waar een poort voor is, zodat je weet wat je in je router openzet. */
const POORT = { 25: "mail ontvangen", 80: "het certificaat", 443: "de app en de website", 465: "mail versturen vanuit een mailprogramma", 993: "mail lezen in een mailprogramma" };
const LANDEN = ["NL", "BE", "DE", "FR", "LU", "AT", "CH", "DK", "SE", "NO", "FI", "PL", "CZ", "ES", "PT", "IT", "IE", "GB"];
const kernen = (n) => (n === 1 ? "1 kern" : `${n} kernen`);

/** Eigen servers: wat elke rol nodig heeft, en met één opdracht een eigen machine laten meedoen (src/cluster/eigenserver.ts). */
export function createEigenserver({ api, esc, section, me, houdBij }) {
  const root = section("eigenserver", "Eigen servers"), fold = {};
  let nu = null;
  const alleEisen = () => [...nu.eisen, nu.opslagEis], eis = (rol) => alleEisen().find((e) => e.rol === rol);
  const land = (c) => new Intl.DisplayNames(["nl-NL"], { type: "region" }).of(c);
  const loopt = () => !!nu?.lopend && ["wacht", "bezig", "dicht", "gegevens"].includes(nu.lopend.fase) || !!nu?.opslagLopend || !!nu?.opslagVult;
  /** Hoe het gaat met wat er net bij komt. */
  const lopend = (l, rol, stop) => `<div class="card" data-nofold><p><b>${esc(l.eigennaam)}</b> · ${rol}</p><p class="${["dicht", "mis", "verlopen"].includes(l.fase) ? "error" : "muted"}" role="status">${esc(l.tekst)}</p>${l.fase === "gegevens" || l.fase === "klaar" ? "" : `<button type="button" class="ghost" ${stop}>Stoppen</button>`}</div>`;
  const merk = (goed, tekst) => `<span class="sv-merk ${goed ? "goed" : "matig"}">${tekst}</span>`;
  const gb = (n) => (n >= 1e12 ? `${(n / 1e12).toLocaleString("nl-NL", { maximumFractionDigits: 1 })} TB` : `${Math.floor(n / 1e9)} GB`);

  /** Je telefoon of NAS: geen server, wel iets wat voor je cloud draait. */
  const rijApparaat = (a) => { const l = takenVan(a), mis = l.find((t) => t.let); return `<li data-teken="${a.soort === "nas" ? "huis" : "telefoon"}"><div><span class="sv-naam"><b><a href="${esc(onderdeelLink(a.id))}">${esc(a.naam)}</a></b><small>${esc((mis ? [mis] : l).map((t) => (t === mis ? `${t.wat}. ${t.hoe}` : t.wat)).join(" · "))}</small></span>${merk(!mis, mis ? "Let op" : "Doet mee")}</div></li>`; };

  function teken() {
    const { lopend: l, servers, apparaten = [] } = nu;
    root.innerHTML = `<h2>Eigen servers</h2>
      <p>Je cloud kan op je eigen apparatuur draaien: thuis, op kantoor of op een machine die je zelf huurt. Elke rol kan.</p>
      ${l ? lopend(l, ROL[l.rol], "data-stop") : ""}${nu.opslagLopend ? lopend(nu.opslagLopend, ROL.opslag, "data-stopopslag") : ""}
      ${servers.length || nu.opslag.length || apparaten.length ? `<ul class="sv-lijst" data-nofold>${servers.map((s) => `<li><div><span class="sv-naam"><b>${s.land ? vlag(s.land) : ""} ${esc(s.eigennaam || s.adres || s.id)}</b><small>${ROL[s.rol]}${s.apparaat ? ` · ${esc(s.apparaat)}` : ""}${s.adres ? ` · ${esc(s.adres)}` : ""}</small></span>${merk(s.status === "ready", s.status === "ready" ? "Doet mee" : "Haalt gegevens op")}</div></li>`).join("")}${nu.opslag.map((s) => `<li><button type="button" data-kopieplek="${esc(s.id)}"><span class="sv-naam"><b>${s.land ? vlag(s.land) : ""} ${esc(s.eigennaam)}</b><small>${ROL.opslag}${s.vrij === null ? "" : ` · ${gb(s.vrij)} vrij`}</small></span>${!s.werkt ? merk(false, "Reageert niet") : nu.opslagVult === s.eigennaam ? merk(false, "Wordt gevuld") : merk(true, "Doet mee")}</button></li>`).join("")}${apparaten.map(rijApparaat).join("")}</ul>` : ""}
      <ul class="sv-lijst" data-nofold>${alleEisen().map((e) => `<li><button type="button" data-rol="${e.rol}"><span class="sv-naam"><b>${ROL[e.rol]}</b><small>Minstens ${e.minstens.ram} GB geheugen en ${e.minstens.schijf} GB vrije schijf</small></span>${icoon("plus")}</button></li>`).join("")}
        <li data-teken="telefoon"><button type="button" data-tel><span class="sv-naam"><b>Je telefoon</b><small>Beslist mee als een server uitvalt</small></span>${icoon("plus")}</button></li>
        <li><button type="button" data-nas><span class="sv-naam"><b>Kopie thuis</b><small>Je NAS of telefoon haalt hem zelf op, zonder open poort</small></span>${icoon("plus")}</button></li></ul>
      <h3>Wat elke machine nodig heeft</h3>
      <ul><li>Een 64-bits processor van Intel, AMD of ARM.</li><li>Ubuntu 22.04 of nieuwer, Debian 12 of nieuwer, of Raspberry Pi OS. Een virtuele machine op je NAS of thuisserver mag ook. Voor een back-up is een NAS of andere Linux-machine met Docker genoeg.</li><li>Dag en nacht aan, met een vaste internetverbinding.</li><li>Een vast IPv4-adres, dat van buiten te bereiken is. Vraag je internetprovider ernaar.</li></ul>
      <h3>Op een Raspberry Pi</h3>
      <ul><li><b>Hoofdcloud of reserve:</b> een Raspberry Pi 4 of 5 met minstens 2 GB geheugen. Een model 5 met 4 GB of meer werkt een stuk vlotter.</li><li><b>Scheidsrechter of back-up:</b> een Raspberry Pi 3 met 1 GB geheugen is genoeg.</li><li>Zet er de 64-bits versie van Raspberry Pi OS op.</li><li>Laat hem opstarten vanaf een SSD. Een geheugenkaartje is traag en kan na een tijd stukgaan.</li><li>De assistent en gesprekken uitschrijven kunnen op een Raspberry Pi 5. Op een ouder model werkt de rest wel, en de assistent op je telefoon ook.</li></ul>
      <h3>Is dat veilig?</h3>
      <ul><li>Op een hoofdcloud of reserve staan je gegevens en de sleutel van je cloud. Zet die alleen op een machine die je vertrouwt, het liefst met een versleutelde schijf.</li><li>Een scheidsrechter krijgt je gegevens en die sleutel niet.</li><li>Een back-up is versleuteld: de machine kan hem niet openen. Je cloud kan er niets op wissen, dus ook niemand die in je cloud inbreekt.</li><li>De installatie laat de rest van je machine zoals die is. Updates van het systeem regel je zelf; je cloud werkt zichzelf bij.</li></ul>
      ${nu.regels ? `<h3>Hoe het werkt en wat je kunt kiezen</h3>
      <ul><li>Valt de hoofdcloud uit, dan neemt de reserve het vanzelf over. De scheidsrechter beslist mee, zodat er nooit twee hoofdclouds tegelijk zijn.</li><li>Reageert een eigen server niet meer, dan krijg je bericht. Nu gekozen: <b>${esc(nu.regels.tekst)}</b>. Je kiest dit bij <a href="#instellingen/afspraken">Regels</a>.</li><li>Volledige back-up: elke ${nu.regels.backupUren} uur. Proef met terugzetten: elke ${nu.regels.proefDagen} dagen. Je kiest dit bij <a href="#instellingen/profiel">Profiel</a>.</li><li>Hoe lang een eigen back-up alles bewaart, kies je bij het toevoegen. Later pas je het op de machine zelf aan, zodat niemand het via je cloud kan inkorten.</li><li>Wie wat veranderde, staat in het <a href="#instellingen/logboek">logboek van de cloud</a>.</li></ul>` : ""}
      <h3>Weghalen</h3>
      <p>Haal de server eerst weg bij <a href="#nodes">Servers</a>. Wis daarna op de machine zelf alles met deze opdracht: <code>sudo /opt/eigen/weg.sh ja</code></p><p>Een back-up haal je weg door er hierboven op te tikken. De bestanden op de machine blijven staan tot je de map zelf weggooit.</p>`;
    foldSections(root, fold);
    root.querySelectorAll("[data-rol]").forEach((b) => { b.onclick = () => open(b.dataset.rol); });
    root.querySelector("[data-tel]").onclick = () => { location.hash = "instellingen/meebeslissen"; };
    root.querySelector("[data-nas]").onclick = () => { location.hash = "instellingen/thuiskopie"; };
    root.querySelectorAll("[data-kopieplek]").forEach((b) => { b.onclick = () => plek(nu.opslag.find((s) => s.id === b.dataset.kopieplek)); });
    const stopo = root.querySelector("[data-stopopslag]");
    if (stopo) stopo.onclick = async () => {
      if (!confirm("Deze back-up toch niet toevoegen? De opdracht werkt daarna niet meer.")) return;
      try { await api("/api/security/eigen-opslag", { method: "DELETE" }); await laad(); } catch (e) { melding(e.message); }
    };
    const stop = root.querySelector("[data-stop]");
    if (stop) stop.onclick = async () => {
      if (!confirm("Deze server toch niet toevoegen? De opdracht werkt daarna niet meer.")) return;
      try { await api("/api/security/eigen-server", { method: "DELETE" }); await laad(); } catch (e) { melding(e.message); }
    };
  }

  const venster = () => { const d = document.createElement("dialog"); d.className = "dlg files-dlg eigen-dlg"; document.body.append(d); d.onclose = () => d.remove(); return d; };

  /** Een back-up op een eigen machine: bijwerken en weghalen. */
  function plek(s) {
    const d = venster(), map = nu.opslagMap;
    d.innerHTML = `<h3>${esc(s.eigennaam)}</h3><p>${DOET.opslag}</p>
      <p class="muted">${s.werkt ? `Er is ${gb(s.vrij)} vrij. Versie ${esc(s.versie)}.${s.dagen ? ` Oude back-ups blijven hier ${s.dagen} dagen staan.` : ""}` : "Deze machine reageert nu niet. Kijk of hij aanstaat en of de poort in je router open is."}</p>
      <details class="fold"><summary>Bijwerken</summary><p>Dit gaat hier niet vanzelf. Geef af en toe deze opdracht op de machine. Koos je een andere map, zet die er dan in.</p><p><code>sudo bash ${esc(map)}/.beheer.sh bijwerken</code></p></details>
      <details class="fold"><summary>Oude back-ups langer of korter bewaren</summary><p>Geef op de machine deze opdracht, met het aantal dagen erachter. Minder dan 30 kan niet. Dit kan alleen daar, zodat niemand via je cloud oude back-ups kan laten verdwijnen.</p><p><code>sudo bash ${esc(map)}/.beheer.sh bewaren 90</code></p></details>
      <p class="error" role="alert"></p><div class="row"><button type="button" class="ghost danger" data-haalweg>Niet meer gebruiken</button><span class="grow"></span><button type="button" class="ghost" data-dicht>Sluiten</button></div>`;
    d.querySelector("[data-dicht]").onclick = () => d.close();
    d.querySelector("[data-haalweg]").onclick = async (ev) => {
      if (!confirm("Deze back-up niet meer gebruiken? Je cloud schrijft er dan niets meer naartoe. Wat er op de machine staat, blijft staan.")) return;
      ev.target.disabled = true;
      try { await api(`/api/security/eigen-opslag?id=${encodeURIComponent(s.id)}`, { method: "DELETE" }); d.close(); await laad(); } catch (x) { d.querySelector(".error").textContent = x.message; ev.target.disabled = false; }
    };
    d.showModal();
  }

  function open(rol) {
    const e = eis(rol), kopie = rol === "opslag", d = venster();
    const rij = (naam, a, b) => `<tr><th scope="row">${naam}</th><td>${a}</td><td>${b}</td></tr>`;
    d.innerHTML = `<h3>${kopie ? "Back-up op een eigen machine" : `${ROL[rol]} op een eigen server`}</h3><p>${DOET[rol]}</p>
      <table class="eigen-eis"><thead><tr><th scope="col">Nodig</th><th scope="col">Minstens</th><th scope="col">Beter</th></tr></thead><tbody>
        ${rij("Processor", kernen(e.minstens.cpus), kernen(e.beter.cpus))}${rij("Geheugen", `${e.minstens.ram} GB`, `${e.beter.ram} GB`)}${rij("Vrije schijf", `${e.minstens.schijf} GB`, rol === "getuige" || kopie ? `${e.beter.schijf} GB` : `${e.beter.schijf} GB, SSD`)}
        ${rol === "getuige" ? rij("Internet", "Elke vaste lijn", "Een andere lijn dan je andere servers") : rij("Uploaden", "10 Mbit/s", "50 Mbit/s of meer")}</tbody></table>
      <details class="fold"><summary>Deze poorten open in je router</summary><ul>${e.poorten.map((p) => `<li><b>${p}</b>: ${POORT[p] ?? (kopie ? "je back-up" : "contact met je andere servers")}</li>`).join("")}</ul></details>
      ${kopie ? `<p class="muted">Heb je geen vast internetadres, of wil je geen poort openzetten? Kies dan Kopie thuis in de lijst.</p>` : rol === "getuige" ? "" : `<details class="fold"><summary>Wanneer is meer nodig?</summary><ul><li>De schijf groeit mee met je gegevens. Het minimum hierboven past bij wat je cloud nu gebruikt.</li><li>De assistent met een middelgroot model: 4 GB geheugen en 2 kernen. Met het grote model: 8 GB en 4 kernen.</li><li>Veel foto's in één keer verwerken gaat sneller met 4 kernen.</li></ul></details>`}
      ${nu.enabled ? `<form class="form"><label>Naam<input name="naam" required maxlength="30" value="Thuis" autocomplete="off"></label><label>Land<select name="land">${LANDEN.map((c) => `<option value="${c}">${esc(land(c))}</option>`).join("")}</select></label>
        ${kopie ? `<label>Map op de machine<input name="map" maxlength="200" value="${esc(nu.opslagMap)}" autocomplete="off" spellcheck="false"><small>Een nieuwe, lege map. Op een NAS bijvoorbeeld /volume1/eigen-cloud.</small></label><label>Oude back-ups bewaren<select name="dagen"><option value="30">30 dagen</option><option value="90">90 dagen</option><option value="180">Een half jaar</option><option value="365">Een jaar</option></select><small>Langer bewaren vraagt meer schijfruimte.</small></label>` : ""}
        <details class="fold"><summary>Internetadres zelf invullen</summary><label>IPv4-adres<input name="adres" maxlength="21" placeholder="Bijvoorbeeld 203.0.113.7" autocomplete="off"><small>Laat leeg als de machine via zijn eigen internetlijn naar buiten gaat. Dan vindt je cloud het adres zelf.</small></label></details>
        <label>Je wachtwoord van deze cloud<input name="wachtwoord" type="password" required autocomplete="current-password"></label><label>Tweede inlogcode, als je die gebruikt<input name="code" autocomplete="one-time-code"></label>
        <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Sluiten</button><button class="primary">Opdracht maken</button></div></form>`
        : `<p class="muted">Deze cloud draait op één losse server en kan er nog geen andere bij hebben.</p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Sluiten</button></div>`}`;
    d.querySelector("[data-dicht]").onclick = () => d.close();
    const form = d.querySelector("form");
    if (form) form.onsubmit = async (ev) => {
      ev.preventDefault(); const f = form.elements, knop = form.querySelector("button.primary"); knop.disabled = true;
      try {
        const r = await api(kopie ? "/api/security/eigen-opslag" : "/api/security/eigen-server", { method: "POST", body: { ...(kopie ? { map: f.map.value.trim(), dagen: Number(f.dagen.value) } : { rol }), naam: f.naam.value, land: f.land.value, ...(f.adres.value.trim() ? { adres: f.adres.value.trim() } : {}), password: f.wachtwoord.value, code: f.code.value } });
        opdracht(d, rol, r.code); await laad(); kijk();
      } catch (x) { form.querySelector(".error").textContent = x.message; } finally { knop.disabled = false; }
    };
    d.showModal();
  }

  /** De opdracht voor op de machine. De code erin zie je maar één keer. */
  function opdracht(d, rol, code) {
    const kopie = rol === "opslag", regel = `curl -fsS4 -H 'x-code: ${code}' ${cloudAdres()}/api/aansluiten${kopie ? "/opslag" : ""} | sudo bash`;
    d.innerHTML = `<h3>${kopie ? "Geef deze opdracht op je machine" : "Geef deze opdracht op je server"}</h3><p class="kopie"><input readonly aria-label="Opdracht" value="${esc(regel)}"><button type="button" class="primary" data-kopie>Kopiëren</button></p>
      <ol class="files-stappen"><li>${kopie ? "Open een terminal op de machine. Op een NAS zet je daarvoor eerst SSH aan en installeer je Docker." : "Log in op de machine die je wilt toevoegen en open daar een terminal."}</li><li>Plak de opdracht en druk op Enter. Hij kijkt eerst of de machine geschikt is.</li><li>${kopie ? "Daarna vult je cloud de back-up. Dat kan bij veel foto's dagen duren; je cloud werkt gewoon door." : rol === "getuige" ? "Na een paar minuten doet hij mee." : "Daarna haalt hij je gegevens op. Dat kan bij veel foto's uren duren; je cloud werkt gewoon door."}</li>
      ${rol !== "getuige" && !kopie && !nu.adresVanzelf ? "<li>Zet het internetadres van deze server daarna ook bij de beheerder van je domein. Je cloud kan dat bij jou niet zelf.</li>" : ""}</ol>
      <p class="muted">De opdracht werkt twee uur en voor één server. Deel hem met niemand: wie hem heeft, kan er een machine mee aan je cloud toevoegen.</p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Klaar</button></div>`;
    d.querySelector("[data-dicht]").onclick = () => d.close();
    d.querySelector("[data-kopie]").onclick = async (e) => { const i = d.querySelector("input"); i.select(); try { await navigator.clipboard.writeText(i.value); } catch { document.execCommand("copy"); } e.target.textContent = "Gekopieerd"; };
  }

  async function laad() { nu = await api("/api/cluster/eigen"); teken(); }
  async function render() {
    if (!me()?.owner) { root.innerHTML = `<h2>Eigen servers</h2><p class="muted">Dit ziet alleen de eigenaar van deze cloud.</p>`; return; }
    try { await laad(); } catch (e) { root.innerHTML = `<h2>Eigen servers</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  const kijk = houdBij("eigenserver", async (knop) => { if (!me()?.owner) return false; const voor = JSON.stringify(nu); nu = await api("/api/cluster/eigen"); if (knop || JSON.stringify({ ...nu, gebruikt: 0 }) !== JSON.stringify({ ...JSON.parse(voor ?? "{}"), gebruikt: 0 })) teken(); return loopt(); });
  const bij = document.querySelector("#addEigen"); if (bij) bij.onclick = () => { location.hash = "instellingen/eigenserver"; };
  return { show: (naam) => (naam === "eigenserver" ? render() : undefined) };
}

export const onderdeel = { maak: createEigenserver, instellingen: (d, naam) => d.show(naam) };
