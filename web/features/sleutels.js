import { cloudAdres } from "/shared/cloudadres.js";
import { icoon } from "/shared/iconen.js";

/** De rechten per onderdeel. Bekijken zit in wijzigen, dus één keuze per onderdeel is genoeg. */
export const DELEN = [["calendar", "Agenda", "agenda"], ["tasks", "Taken", "taken"], ["notes", "Notities", "notitie"], ["contacts", "Contacten", "contacten"], ["files", "Bestanden", "map"], ["photos", "Foto's", "foto"], ["work", "Werk", "bon"], ["team", "Team", "personen"], ["mail", "Mail", "mail"], ["notify", "Meldingen", "bel"], ["webhooks", "Seintjes", "wissel"]];
const KEUZES = { read: "Bekijken", write: "Bekijken en wijzigen", draft: "Concepten klaarzetten", send: "Mij een melding sturen", "webhooks:write": "Krijgen bij wijzigingen" };
const datum = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
/** "Agenda, Mail": waar iets bij mag, kort genoeg voor een regel in een lijst. */
export const kort = (rechten) => DELEN.filter(([id]) => rechten.some((r) => r.startsWith(`${id}:`))).map(([, naam]) => naam).join(", ");

/** Sleutels waarmee een ander programma bij je cloud kan (src/platform). */
export function createSleutels({ api, esc, section }) {
  const root = section("sleutels", "Sleutels"), dialog = document.createElement("dialog");
  dialog.className = "dlg"; dialog.id = "sleutelDlg"; document.body.append(dialog);
  let data = null;
  const $ = (s) => dialog.querySelector(s);
  const stand = (s) => (!s.werkt ? (s.verloopt && s.verloopt < Date.now() ? "Verlopen" : "Werkt niet meer sinds je nieuwe wachtwoord") : s.laatst ? `Laatst gebruikt op ${datum(s.laatst)}` : "Nog niet gebruikt");

  function teken(tekst = "") {
    root.innerHTML = `<h2>Sleutels</h2><p class="muted">Laat een ander programma bij je agenda, taken of bestanden. Elk programma krijgt een eigen sleutel met alleen wat het nodig heeft.</p><p class="form-msg ok" role="status">${esc(tekst)}</p>
      ${data.reden ? `<p class="note">${esc(data.reden)}</p>` : ""}
      ${data.sleutels.length ? `<ul class="meer-group">${data.sleutels.map((s) => `<li><button type="button" class="meer-row" data-open="${esc(s.id)}">${icoon(s.werkt ? "sleutel" : "let-op")}<span class="grow">${esc(s.naam)}<small${s.werkt ? "" : ' class="error"'}>${esc(stand(s))}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>` : '<p class="muted">Je hebt nog geen sleutels.</p>'}
      <div class="row-actions"><button type="button" class="primary" data-nieuw ${data.reden ? "disabled" : ""}>Sleutel maken</button></div><a class="klein-link" href="/api/v1" target="_blank" rel="noopener">Uitleg voor bouwers</a>`;
  }
  root.onclick = (e) => { const b = e.target.closest("button"); if (!b || !data) return; if ("nieuw" in b.dataset) maak(); else if (b.dataset.open) toon(data.sleutels.find((s) => s.id === b.dataset.open)); };

  const kop = (titel) => `<div class="row"><h3 class="grow">${esc(titel)}</h3><button type="button" class="ghost icoonknop" data-act="sluit" aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const open = (html) => { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); };
  dialog.addEventListener("click", (e) => { if (e.target.closest('[data-act="sluit"]')) dialog.close(); });
  // De sleutel staat nergens meer als het venster dicht is.
  dialog.addEventListener("close", () => { if (!dialog.open) dialog.innerHTML = ""; }); // het seintje komt iets later: dan kan hij alweer open zijn
  const ververs = async (tekst) => { data = await api("/api/sleutels"); teken(tekst); };

  function maak() {
    const mogelijk = data.rechten.map((r) => r.id);
    open(`${kop("Sleutel maken")}<form class="form"><label>Voor welk programma?<input name="naam" maxlength="80" required placeholder="Bijvoorbeeld: Kassa"></label>
      <fieldset class="recht-keuze"><legend>Waar mag het bij?</legend>${DELEN.map(([id, naam]) => `<label><span class="grow">${esc(naam)}</span><select data-recht="${id}"><option value="">Nee</option>${mogelijk.filter((r) => r.startsWith(`${id}:`)).map((r) => `<option value="${r}">${esc(KEUZES[r] ?? KEUZES[r.split(":")[1]])}</option>`).join("")}${id === "mail" ? '<option value="mail:read mail:draft">Lezen en concepten</option>' : ""}</select></label>`).join("")}</fieldset>
      <label>Hoe lang?<select name="dagen"><option value="30">Een maand</option><option value="365" selected>Een jaar</option><option value="">Tot ik hem intrek</option></select></label>
      <label>Je wachtwoord<input name="password" type="password" autocomplete="current-password" required></label>${data.tweestap ? '<label>Tweede inlogcode<input name="code" autocomplete="one-time-code" required></label>' : ""}
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Sleutel maken</button></div></form>`);
    $("form").onsubmit = async (e) => {
      e.preventDefault(); const f = e.target.elements, knop = $("button.primary"), rechten = [...dialog.querySelectorAll("[data-recht]")].flatMap((s) => s.value.split(" ")).filter(Boolean);
      if (!rechten.length) { $(".error").textContent = "Kies waar het programma bij mag."; return; }
      knop.disabled = true; $(".error").textContent = "";
      try {
        const r = await api("/api/sleutels", { method: "POST", body: { naam: f.naam.value, rechten, dagen: Number(f.dagen.value) || undefined, password: f.password.value, code: f.code?.value } });
        await ververs(); klaar(r.token);
      } catch (err) { $(".error").textContent = err.message; knop.disabled = false; }
    };
  }
  function klaar(token) {
    open(`${kop("Je sleutel is klaar")}<p>Zet hem nu in het programma. Hierna is hij niet meer te zien.</p><p class="row"><input class="grow" readonly aria-label="Sleutel" value="${esc(token)}"><button type="button" class="primary" data-kopie>Kopiëren</button></p>
      <p class="muted">Het programma vraagt misschien ook om het adres:</p><p><code>${esc(cloudAdres())}/api/v1</code></p>`);
    $("[data-kopie]").onclick = async (e) => { const i = $("input"); i.select(); try { await navigator.clipboard.writeText(token); } catch { document.execCommand("copy"); } e.target.textContent = "Gekopieerd"; };
  }
  function toon(s) {
    const naam = Object.fromEntries(data.rechten.map((r) => [r.id, r.naam]));
    open(`${kop(s.naam)}<p class="muted">${esc(stand(s))}</p><h4>Mag dit</h4><ul>${s.rechten.map((r) => `<li>${esc(naam[r] ?? r)}</li>`).join("")}</ul>
      <p class="muted">${esc(s.verloopt ? `Gemaakt op ${datum(s.gemaakt)}, geldig tot ${datum(s.verloopt)}.` : `Gemaakt op ${datum(s.gemaakt)}, geldig tot je hem intrekt.`)}</p><p class="error" role="alert"></p>
      <div class="row"><button type="button" class="ghost danger" data-act="weg">Intrekken</button></div>`);
    $('[data-act="weg"]').onclick = async () => {
      if (!confirm("Deze sleutel intrekken? Het programma kan dan meteen nergens meer bij.")) return;
      try { await api(`/api/sleutels/${s.id}`, { method: "DELETE" }); await ververs("De sleutel is ingetrokken."); dialog.close(); } catch (err) { $(".error").textContent = err.message; }
    };
  }

  return { async show(naam) {
    if (naam !== "sleutels") return;
    if (!data) root.innerHTML = `<h2>Sleutels</h2><p class="muted">Laden…</p>`;
    try { await ververs(); } catch (err) { root.innerHTML = `<h2>Sleutels</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createSleutels, instellingen: (k, naam) => k.show(naam) };
