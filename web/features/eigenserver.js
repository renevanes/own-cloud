import { icoon } from "/shared/iconen.js";
import { vlag } from "/shared/soevereiniteit.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";

const ROL = { hoofd: "Hoofdcloud", reserve: "Reserve", getuige: "Scheidsrechter" };
const DOET = {
  hoofd: "Je hele cloud draait hier. De server die nu de hoofdcloud is, wordt de reserve.",
  reserve: "Houdt een kopie van alles bij en neemt het over als de hoofdcloud uitvalt.",
  getuige: "Beslist mee wie de hoofdcloud is bij een storing. Bewaart geen gegevens van je.",
};
/** Waar een poort voor is, zodat je weet wat je in je router openzet. */
const POORT = { 25: "mail ontvangen", 80: "het certificaat", 443: "de app en de website", 465: "mail versturen vanuit een mailprogramma", 993: "mail lezen in een mailprogramma" };
const LANDEN = ["NL", "BE", "DE", "FR", "LU", "AT", "CH", "DK", "SE", "NO", "FI", "PL", "CZ", "ES", "PT", "IT", "IE", "GB"];
const kernen = (n) => (n === 1 ? "1 kern" : `${n} kernen`);

/** Eigen servers: wat elke rol nodig heeft, en met één opdracht een eigen machine laten meedoen (src/cluster/eigenserver.ts). */
export function createEigenserver({ api, esc, section, me, houdBij }) {
  const root = section("eigenserver", "Eigen servers"), fold = {};
  let nu = null;
  const eis = (rol) => nu.eisen.find((e) => e.rol === rol);
  const land = (c) => new Intl.DisplayNames(["nl-NL"], { type: "region" }).of(c);
  const loopt = () => !!nu?.lopend && ["wacht", "bezig", "dicht", "gegevens"].includes(nu.lopend.fase);

  function teken() {
    const { lopend: l, servers } = nu;
    root.innerHTML = `<h2>Eigen servers</h2>
      <p>Je cloud kan op je eigen apparatuur draaien: thuis, op kantoor of op een machine die je zelf huurt. Elke rol kan.</p>
      ${l ? `<div class="card" data-nofold><p><b>${esc(l.eigennaam)}</b> · ${ROL[l.rol]}</p><p class="${l.fase === "dicht" || l.fase === "verlopen" ? "error" : "muted"}" role="status">${esc(l.tekst)}</p>${l.fase === "gegevens" || l.fase === "klaar" ? "" : `<button type="button" class="ghost" data-stop>Stoppen</button>`}</div>` : ""}
      ${servers.length ? `<ul class="sv-lijst" data-nofold>${servers.map((s) => `<li><div><span class="sv-naam"><b>${s.land ? vlag(s.land) : ""} ${esc(s.eigennaam || s.adres || s.id)}</b><small>${ROL[s.rol]}${s.adres ? ` · ${esc(s.adres)}` : ""}</small></span><span class="sv-merk ${s.status === "ready" ? "goed" : "matig"}">${s.status === "ready" ? "Doet mee" : "Haalt gegevens op"}</span></div></li>`).join("")}</ul>` : ""}
      <ul class="sv-lijst" data-nofold>${nu.eisen.map((e) => `<li><button type="button" data-rol="${e.rol}"><span class="sv-naam"><b>${ROL[e.rol]}</b><small>Minstens ${e.minstens.ram} GB geheugen en ${e.minstens.schijf} GB vrije schijf</small></span>${icoon("plus")}</button></li>`).join("")}
        <li><button type="button" data-nas><span class="sv-naam"><b>Kopie op je NAS</b><small>Alleen opslag nodig, geen open poorten</small></span>${icoon("plus")}</button></li></ul>
      <h3>Wat elke machine nodig heeft</h3>
      <ul><li>Een 64-bits processor van Intel of AMD. Een Raspberry Pi of andere ARM-machine werkt nog niet.</li><li>Ubuntu 22.04 of nieuwer, of Debian 12 of nieuwer. Een virtuele machine op je NAS of thuisserver mag ook.</li><li>Dag en nacht aan, met een vaste internetverbinding.</li><li>Een vast IPv4-adres, dat van buiten te bereiken is. Vraag je internetprovider ernaar.</li></ul>
      <h3>Is dat veilig?</h3>
      <ul><li>Op een hoofdcloud of reserve staan je gegevens en de sleutel van je cloud. Zet die alleen op een machine die je vertrouwt, het liefst met een versleutelde schijf.</li><li>Een scheidsrechter krijgt je gegevens en die sleutel niet.</li><li>De installatie laat de rest van je machine zoals die is. Updates van Ubuntu of Debian regel je zelf; je cloud werkt zichzelf bij.</li></ul>
      <h3>Weghalen</h3>
      <p>Haal de server eerst weg bij <a href="#nodes">Waar draait je cloud</a>. Wis daarna op de machine zelf alles met deze opdracht: <code>sudo /opt/eigen/weg.sh ja</code></p>`;
    foldSections(root, fold);
    root.querySelectorAll("[data-rol]").forEach((b) => { b.onclick = () => open(b.dataset.rol); });
    root.querySelector("[data-nas]").onclick = () => { location.hash = "instellingen/thuiskopie"; };
    const stop = root.querySelector("[data-stop]");
    if (stop) stop.onclick = async () => {
      if (!confirm("Deze server toch niet toevoegen? De opdracht werkt daarna niet meer.")) return;
      try { await api("/api/security/eigen-server", { method: "DELETE" }); await laad(); } catch (e) { melding(e.message); }
    };
  }

  function open(rol) {
    const e = eis(rol), d = document.createElement("dialog"); d.className = "dlg files-dlg eigen-dlg"; document.body.append(d); d.onclose = () => d.remove();
    const rij = (naam, a, b) => `<tr><th scope="row">${naam}</th><td>${a}</td><td>${b}</td></tr>`;
    d.innerHTML = `<h3>${ROL[rol]} op een eigen server</h3><p>${DOET[rol]}</p>
      <table class="eigen-eis"><thead><tr><th scope="col">Nodig</th><th scope="col">Minstens</th><th scope="col">Beter</th></tr></thead><tbody>
        ${rij("Processor", kernen(e.minstens.cpus), kernen(e.beter.cpus))}${rij("Geheugen", `${e.minstens.ram} GB`, `${e.beter.ram} GB`)}${rij("Vrije schijf", `${e.minstens.schijf} GB`, rol === "getuige" ? `${e.beter.schijf} GB` : `${e.beter.schijf} GB, SSD`)}
        ${rol === "getuige" ? rij("Internet", "Elke vaste lijn", "Een andere lijn dan je andere servers") : rij("Uploaden", "10 Mbit/s", "50 Mbit/s of meer")}</tbody></table>
      <details class="fold"><summary>Deze poorten open in je router</summary><ul>${e.poorten.map((p) => `<li><b>${p}</b>: ${POORT[p] ?? "contact met je andere servers"}</li>`).join("")}</ul></details>
      ${rol === "getuige" ? "" : `<details class="fold"><summary>Wanneer is meer nodig?</summary><ul><li>De schijf groeit mee met je gegevens. Het minimum hierboven past bij wat je cloud nu gebruikt.</li><li>De assistent met een middelgroot model: 4 GB geheugen en 2 kernen. Met het grote model: 8 GB en 4 kernen.</li><li>Veel foto's in één keer verwerken gaat sneller met 4 kernen.</li></ul></details>`}
      ${nu.enabled ? `<form class="form"><label>Naam<input name="naam" required maxlength="30" value="Thuis" autocomplete="off"></label><label>Land<select name="land">${LANDEN.map((c) => `<option value="${c}">${esc(land(c))}</option>`).join("")}</select></label>
        <details class="fold"><summary>Internetadres zelf invullen</summary><label>IPv4-adres<input name="adres" maxlength="21" placeholder="203.0.113.7" autocomplete="off"><small>Laat leeg als de machine via zijn eigen internetlijn naar buiten gaat. Dan vindt je cloud het adres zelf.</small></label></details>
        <label>Je wachtwoord van deze cloud<input name="wachtwoord" type="password" required autocomplete="current-password"></label><label>Tweede inlogcode, als je die gebruikt<input name="code" autocomplete="one-time-code"></label>
        <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Sluiten</button><button class="primary">Opdracht maken</button></div></form>`
        : `<p class="muted">Deze cloud draait op één losse server en kan er nog geen andere bij hebben.</p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Sluiten</button></div>`}`;
    d.querySelector("[data-dicht]").onclick = () => d.close();
    const form = d.querySelector("form");
    if (form) form.onsubmit = async (ev) => {
      ev.preventDefault(); const f = form.elements, knop = form.querySelector("button.primary"); knop.disabled = true;
      try {
        const r = await api("/api/security/eigen-server", { method: "POST", body: { rol, naam: f.naam.value, land: f.land.value, ...(f.adres.value.trim() ? { adres: f.adres.value.trim() } : {}), password: f.wachtwoord.value, code: f.code.value } });
        opdracht(d, rol, r.code); await laad(); kijk();
      } catch (x) { form.querySelector(".error").textContent = x.message; } finally { knop.disabled = false; }
    };
    d.showModal();
  }

  /** De opdracht voor op de machine. De code erin zie je maar één keer. */
  function opdracht(d, rol, code) {
    const regel = `curl -fsS4 -H 'x-code: ${code}' ${location.origin}/api/aansluiten | sudo bash`;
    d.innerHTML = `<h3>Geef deze opdracht op je server</h3><p class="kopie"><input readonly aria-label="Opdracht" value="${esc(regel)}"><button type="button" class="primary" data-kopie>Kopiëren</button></p>
      <ol class="files-stappen"><li>Log in op de machine die je wilt toevoegen en open daar een terminal.</li><li>Plak de opdracht en druk op Enter. Hij kijkt eerst of de machine geschikt is.</li><li>${rol === "getuige" ? "Na een paar minuten doet hij mee." : "Daarna haalt hij je gegevens op. Dat kan bij veel foto's uren duren; je cloud werkt gewoon door."}</li>
      ${rol !== "getuige" && !nu.adresVanzelf ? "<li>Zet het internetadres van deze server daarna ook bij de beheerder van je domein. Je cloud kan dat bij jou niet zelf.</li>" : ""}</ol>
      <p class="muted">De opdracht werkt twee uur en voor één server. Deel hem met niemand: wie hem heeft, kan een server aan je cloud toevoegen.</p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Klaar</button></div>`;
    d.querySelector("[data-dicht]").onclick = () => d.close();
    d.querySelector("[data-kopie]").onclick = async (e) => { const i = d.querySelector("input"); i.select(); try { await navigator.clipboard.writeText(i.value); } catch { document.execCommand("copy"); } e.target.textContent = "Gekopieerd"; };
  }

  async function laad() { nu = await api("/api/cluster/eigen"); teken(); }
  async function render() {
    if (!me()?.owner) { root.innerHTML = `<h2>Eigen servers</h2><p class="muted">Dit ziet alleen de eigenaar van deze cloud.</p>`; return; }
    try { await laad(); } catch (e) { root.innerHTML = `<h2>Eigen servers</h2><p class="error">${esc(e.message)}</p>`; }
  }
  const kijk = houdBij("eigenserver", async (knop) => { if (!me()?.owner) return false; const voor = JSON.stringify(nu); nu = await api("/api/cluster/eigen"); if (knop || JSON.stringify({ ...nu, gebruikt: 0 }) !== JSON.stringify({ ...JSON.parse(voor ?? "{}"), gebruikt: 0 })) teken(); return loopt(); });
  const bij = document.querySelector("#addEigen"); if (bij) bij.onclick = () => { location.hash = "instellingen/eigenserver"; };
  return { show: (naam) => (naam === "eigenserver" ? render() : undefined) };
}

export const onderdeel = { maak: createEigenserver, instellingen: (d, naam) => d.show(naam) };
