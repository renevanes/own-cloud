/**
 * Mailprogramma's (Instellingen van Mail): kies een programma, krijg er een eigen wachtwoord voor en volg een paar korte stappen.
 * Outlook en Thunderbird vinden de servers zelf als hun naam (autodiscover en autoconfig) naar deze cloud wijst (src/mailprogramma);
 * anders staan ze erbij om over te nemen. Voor Apple is er een profiel (src/security/appleProfile.ts).
 */
import { icoon } from "/shared/iconen.js";
import { foldSections } from "./fold.js";

/** `zoekt`: onder welke naam dit programma zijn instellingen zoekt. `dav`: kan ook agenda en contacten aan. */
const PROGRAMMAS = {
  outlook: { icoon: "mail", titel: "Outlook", sub: "Op Windows of een Mac", naam: "Outlook", zoekt: "outlook" },
  thunderbird: { icoon: "computer", titel: "Thunderbird", sub: "Computer en Android", naam: "Thunderbird", zoekt: "thunderbird", dav: true },
  mac: { icoon: "computer", titel: "Apple Mail", sub: "Op je Mac", naam: "Mac", profiel: true },
  iphone: { icoon: "telefoon", titel: "iPhone of iPad", sub: "De apps die er al op staan", naam: "iPhone of iPad", profiel: true },
  ander: { icoon: "stekker", titel: "Ander programma", sub: "Alles met IMAP kan", naam: "Mailprogramma", dav: true },
};
const VINDT = { ja: "vindt alles zelf", nee: "servers zelf invullen", bezig: "even kijken" };
const DICHT = "Dit werkt zodra je domein gekoppeld is en de server een certificaat heeft.";

function maak({ api, esc, section, metTerugknop, houdBij }) {
  const root = section("mailprogramma", "Mailprogramma's"), vouw = {}, dlg = document.createElement("dialog");
  dlg.className = "dlg mailstart-dlg"; dlg.id = "mailprogrammaDlg"; document.body.append(dlg);
  let d = null, s = null, getekend = "";
  const haalOp = async () => { [d, s] = await Promise.all([api("/api/mailprogramma"), api("/api/security")]); };
  const kijktNog = () => [...d.adressen, ...(d.domeinen ?? [])].some((x) => x.outlook === "bezig" || x.thunderbird === "bezig");
  const datum = (t) => new Date(t).toLocaleDateString("nl-NL");

  // ───────── Het scherm ─────────
  function render() {
    getekend = JSON.stringify([d, s.credentials]);
    const tegel = ([id, p]) => `<button type="button" class="start-tegel" data-programma="${id}" ${d.beschikbaar ? "" : "disabled"}>${icoon(p.icoon)}<b>${esc(p.titel)}</b><small>${esc(p.sub)}</small></button>`;
    const al = s.credentials.filter((c) => JSON.parse(c.scopes).includes("mail"));
    const domein = (x) => `<li><span class="grow">${esc(x.domein)}<small>Outlook: ${VINDT[x.outlook]}<br>Thunderbird: ${VINDT[x.thunderbird]}</small></span></li>`;
    const mist = d.aan && d.beschikbaar && d.domeinen?.some((x) => x.outlook === "nee" || x.thunderbird === "nee");
    root.innerHTML = `<h2>Mailprogramma's</h2><p>${d.beschikbaar ? "Lees je mail ook in een ander programma. Kies welk, dan krijg je er een eigen wachtwoord voor." : DICHT}</p><p class="error" role="alert"></p>
      <div class="start-tegels">${Object.entries(PROGRAMMAS).map(tegel).join("")}</div>
      <h3 data-state="${al.length || ""}">Al ingesteld</h3><ul class="feature-list">${al.map((c) => `<li><span class="grow">${esc(c.label)}<small>Verloopt ${datum(c.expires)}</small></span><button class="ghost danger" data-weg="${esc(c.id)}">Intrekken</button></li>`).join("") || "<li>Nog geen programma.</li>"}</ul>
      ${al.length ? '<p class="muted">Trek je een wachtwoord in, dan kan dat programma meteen niet meer bij je mail. De mail blijft in je cloud staan.</p>' : ""}
      <h3>Zo werkt het</h3><p>Je mail blijft in je cloud. Het programma laat dezelfde mail zien: wat je daar leest, verplaatst of weggooit, zie je hier ook.</p>
      <p>Een programma krijgt nooit je gewone wachtwoord, maar een eigen. Raak je een apparaat kwijt, dan trek je alleen dat in.</p>
      <p>Outlook en Thunderbird vragen bij je domein met welke server ze moeten praten. Je cloud geeft dan antwoord. Lukt dat niet, dan neem je deze over:</p>${servers()}
      ${d.eigenaar ? `<h3 data-state="${d.aan ? "Aan" : "Uit"}">Instellingen vanzelf vinden</h3><label class="check"><input type="checkbox" name="aan" ${d.aan ? "checked" : ""}> Mailprogramma's vinden je cloud zelf</label>
        <p class="muted">Je cloud vertelt dan aan wie het vraagt op welke server je mail staat. Welke adressen er bestaan, vertelt hij niet.</p>
        ${d.aan && d.beschikbaar ? `<ul class="feature-list">${d.domeinen.map(domein).join("")}</ul>` : ""}
        ${mist ? `<details class="note"><summary>Waarom vindt een programma het niet?</summary><p>Het zoekt op een vaste naam binnen je domein. Die moet naar je cloud wijzen. Dat is niet verplicht: zonder vul je de servers één keer zelf in.</p><ul>${d.domeinen.flatMap((x) => x.namen).map((n) => `<li>${esc(n)}</li>`).join("")}</ul><p>Wil je het toch, zet deze namen dan bij de beheerder van je domein, soort CNAME, met als waarde <b>${esc(d.host)}</b>.</p></details>` : ""}` : ""}`;
    foldSections(root, vouw);
  }
  const servers = () => `<ul class="feature-list"><li><span class="grow">Mail lezen (IMAP)<small>${esc(d.host)}, poort ${d.imap}, SSL/TLS</small></span></li><li><span class="grow">Mail versturen (SMTP)<small>${esc(d.host)}, poort ${d.smtp}, SSL/TLS</small></span></li></ul>`;
  const fout = (e) => { root.querySelector(".error").textContent = e.message; };

  root.onclick = async (e) => {
    const b = e.target.closest("[data-programma], [data-weg]"); if (!b) return;
    if (b.dataset.programma) return begin(b.dataset.programma);
    if (!confirm("Dit wachtwoord intrekken? Het programma kan dan niet meer bij je mail.")) return;
    try { await api(`/api/security/credentials/${encodeURIComponent(b.dataset.weg)}`, { method: "DELETE" }); await haalOp(); render(); } catch (err) { fout(err); }
  };
  root.onchange = async (e) => {
    if (e.target.name !== "aan") return;
    try { d = await api("/api/mailprogramma", { method: "PUT", body: { aan: e.target.checked } }); render(); kijkWeer(); } catch (err) { e.target.checked = !e.target.checked; fout(err); }
  };
  // Of een programma het zelf vindt, zoekt de cloud op de achtergrond uit. De eerste keer kan dat even duren.
  const kijkWeer = houdBij("mailprogramma", async (knop) => { await haalOp(); if (knop || JSON.stringify([d, s.credentials]) !== getekend) render(); return kijktNog(); });

  // ───────── Het venster ─────────
  const scherm = (titel, html) => { dlg.innerHTML = `<div class="row"><h2 class="grow">${esc(titel)}</h2><button type="button" class="ghost" data-sluit>Sluiten</button></div>${html}`; if (!dlg.open) { dlg.showModal(); metTerugknop(dlg); } };
  dlg.addEventListener("click", (e) => { if (e.target.closest("[data-sluit]")) dlg.close(); });
  dlg.addEventListener("close", () => { dlg.innerHTML = ""; }); // het wachtwoord staat er maar één keer
  const kopie = (id, waarde, label) => `<div class="copyline"><input id="mp-${id}" readonly value="${esc(waarde)}" aria-label="${esc(label)}"><button type="button" class="ghost" data-copy="mp-${id}">Kopiëren</button></div>`;

  function begin(id) {
    const p = PROGRAMMAS[id];
    if (!s.wachtwoord) return scherm(p.titel, "<p>Je logt hier in zonder wachtwoord. Voor een mailprogramma is er een nodig, om te weten dat jij het bent. Vraag de eigenaar van deze cloud om er een in te stellen.</p>");
    scherm(p.titel, `<form autocomplete="off">
      ${p.profiel ? `<p>Je krijgt een bestand dat je mail, agenda en contacten in één keer instelt. ${id === "mac" ? "Doe dit op je Mac zelf." : "Doe dit in Safari op je iPhone of iPad."}</p>`
        : d.adressen.length > 1 ? `<label>Welk adres<select name="adres">${d.adressen.map((a) => `<option>${esc(a.adres)}</option>`).join("")}</select></label>` : `<p>${esc(d.adressen[0].adres)}</p>`}
      ${p.dav ? '<label class="check"><input type="checkbox" name="dav" checked> Ook voor je agenda en contacten</label>' : ""}
      <label>Je wachtwoord van deze cloud<input name="password" type="password" autocomplete="current-password" required maxlength="1024"></label>
      ${s.mfa ? '<label>Tweede inlogcode of herstelcode<input name="code" autocomplete="one-time-code" required maxlength="100"></label>' : ""}
      ${id === "outlook" ? '<p class="muted">De nieuwe Outlook en Outlook op je telefoon kunnen een kopie van je mail bij Microsoft bewaren. Wil je dat niet, neem dan de klassieke Outlook of Thunderbird.</p>' : ""}
      <p class="error" role="alert"></p><div class="row-actions"><button class="primary">${p.profiel ? "Bestand maken" : "Verder"}</button></div></form>`);
    const form = dlg.querySelector("form"), f = form.elements;
    form.onsubmit = async (e) => {
      e.preventDefault(); const knop = form.querySelector(".primary"), wie = { password: f.password.value, code: f.code?.value }; knop.disabled = true;
      try {
        if (p.profiel) { const r = await api("/api/security/apple-profile", { method: "POST", body: { ...wie, label: p.naam, mail: true, webclip: false } }); profiel(id); location.href = r.url; }
        else {
          const dav = !!f.dav?.checked, adres = f.adres?.value ?? d.adressen[0].adres;
          const r = await api("/api/security/credentials", { method: "POST", body: { ...wie, label: p.naam, scopes: ["mail", ...(dav ? ["caldav", "carddav"] : [])] } });
          await haalOp().catch(() => {}); stappen(id, adres, r.password, dav);
        }
        haalOp().then(render).catch(() => {});
      } catch (err) { if (dlg.open) dlg.querySelector(".error").textContent = err.message; knop.disabled = false; }
    };
    f.password.focus();
  }

  function stappen(id, adres, wachtwoord, dav) {
    const p = PROGRAMMAS[id], vindt = d.aan && p.zoekt && d.adressen.find((a) => a.adres === adres)?.[p.zoekt] === "ja";
    const waar = { outlook: "Open Outlook en kies <b>Bestand</b>, <b>Account toevoegen</b>. In de nieuwe Outlook: <b>Beeld</b>, <b>Instellingen weergeven</b>, <b>Accounts</b>.",
      thunderbird: "Open Thunderbird, tik op het menu (☰) en kies <b>Account toevoegen</b> of <b>Nieuw account</b>, en dan <b>E-mail</b>.",
      ander: "Voeg in het programma een account toe. Kies <b>IMAP</b> als het daarom vraagt." }[id];
    scherm(p.titel, `<ol class="howto"><li>${waar}</li><li>Vul je adres in:${kopie("adres", adres, "Je adres")}</li><li>Vul dit wachtwoord in:${kopie("wachtwoord", wachtwoord, "Wachtwoord voor dit programma")}</li>
      <li>${vindt ? "De rest vindt het programma zelf." : "Vraagt het om servers, neem die dan hieronder over."}</li></ol>
      <details ${vindt ? "" : "open"}><summary>${vindt ? "Vraagt het toch om servers?" : "Servers"}</summary>${servers()}<p class="muted">Gebruikersnaam is bij allebei je hele adres.</p></details>
      ${dav ? `<details><summary>Ook je agenda en contacten</summary><p>Voeg in het programma een agenda of adresboek van het netwerk toe (CalDAV of CardDAV), met hetzelfde adres en wachtwoord en deze locatie:</p>${kopie("dav", `${d.cloud}/`, "Locatie van je agenda en contacten")}</details>` : ""}
      <p class="muted">Dit wachtwoord zie je maar één keer. Kwijt? Maak dan gewoon een nieuw.</p><div class="row-actions"><button type="button" class="primary" data-sluit>Klaar</button></div>`);
  }
  function profiel(id) {
    scherm(PROGRAMMAS[id].titel, `<ol class="howto">${(id === "mac" ? ["Open het bestand dat je net hebt gedownload.", "Open het Apple-menu en kies <b>Systeeminstellingen</b>, <b>Algemeen</b>, <b>Apparaatbeheer</b>.", "Klik twee keer op <b>Eigen Cloud</b> en kies <b>Installeer</b>.", "Open Mail. Je mail staat er vanzelf in."]
      : ["Tik op <b>Sta toe</b> als Safari vraagt of je het profiel wilt downloaden.", "Open <b>Instellingen</b> en tik op <b>Profiel gedownload</b>.", "Tik op <b>Installeer</b> en vul de toegangscode van je toestel in."]).map((t) => `<li>${t}</li>`).join("")}</ol>
      <p class="muted">Apple zegt dat het profiel niet ondertekend is. Dat klopt: het komt van je eigen cloud. In het bestand staat een wachtwoord, dus gooi het daarna weg.</p><div class="row-actions"><button type="button" class="primary" data-sluit>Klaar</button></div>`);
  }

  return { show: async () => { try { await haalOp(); render(); kijkWeer(); } catch (e) { root.innerHTML = `<h2>Mailprogramma's</h2><p class="error" role="alert">${esc(e.message)}</p>`; } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "mailprogramma") d.show(); } };
