import { icoon } from "/shared/iconen.js";

/**
 * Noodhulp (src/noodhulp): de eigenaar wijst iemand aan die het beheer kan overnemen als hij er niet is. Wie is aangewezen, vraagt
 * het hier aan, en ziet zolang het open staat wat er mis is en wat hij daaraan kan doen.
 */
function maak({ api, esc, me, section, melding }, delen) {
  const root = section("noodhulp", "Noodhulp");
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "noodhulpDlg"; document.body.append(dialog);
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); });
  const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
  let d = null, beurt = 0; // de controle kan even duren: is er intussen iets anders getekend, dan komt die er niet meer overheen

  const uitleg = () => `<details class="fold"><summary>Hoe werkt het?</summary>
    <p>Vraagt deze persoon om het beheer, dan krijg jij meteen een melding en een bericht in je postvak, en daarna nog een paar keer. Jij zegt ja of nee. Reageer je ${d.dagen.wacht} dagen niet, dan gaat het vanzelf open.</p>
    <p>Het blijft ${d.dagen.open} dagen open. Je kunt het altijd eerder stoppen.</p>
    <p>Noodhulp kan zien wat er mis is, dat herstellen, een back-up maken, bijwerken en opnieuw starten. Ook de kosten, wie toegang heeft en het logboek zijn te zien.</p>
    <p>Je mail, foto's, bestanden en wachtwoorden blijven dicht. Mensen toevoegen of weghalen kan ook niet.</p></details>`;

  // ───────── De eigenaar ─────────

  const vraagt = (w) => `<div class="noodhulp-vak" role="alert"><h3>${esc(w.naam)} wil je helpen met het beheer</h3>${w.reden ? `<p>${esc(w.reden)}</p>` : ""}<p>Reageer je niet, dan gaat het vanzelf open op ${dag(w.vanaf)}.</p>
    <div class="row"><button type="button" data-stop>Nee</button><button type="button" class="primary" data-ja>Ja, ${esc(w.naam)} mag erbij</button></div></div>`;
  const helpt = (w) => `<div class="noodhulp-vak" role="status"><h3>${esc(w.naam)} kan nu bij het beheer</h3><p>Dit duurt tot ${dag(w.tot)}. Wat er gebeurt, staat in het <a href="#instellingen/logboek">logboek</a>.</p><button type="button" class="primary" data-stop>Nu stoppen</button></div>`;
  function tekenEigenaar() {
    const w = d.wie;
    root.innerHTML = `<h2>Noodhulp</h2>${!w ? "" : w.stand === "wacht" ? vraagt(w) : w.stand === "open" ? helpt(w) : ""}
      ${w && w.stand !== "rust" ? "" : `<p>Kies iemand die het beheer van je cloud kan overnemen als jij er niet bent. Dat kan pas als jij ja zegt, of als je ${d.dagen.wacht} dagen niet reageert.</p>`}
      ${w ? `<ul class="meer-group"><li><button type="button" class="meer-row" data-kies><span class="tegel">${icoon("persoon")}</span><span class="grow">${esc(w.naam)}<small>Jouw noodhulp</small></span>${icoon("rechts", "chev")}</button></li></ul>`
        : d.kan.length ? '<button type="button" class="primary" data-kies>Iemand kiezen</button>' : '<p class="muted">Er is nog niemand anders in je cloud. Voeg eerst iemand toe bij <a href="#instellingen/gebruikers">Gebruikers</a>.</p>'}
      <p class="error" role="alert"></p>${uitleg()}`;
  }
  function kies() {
    const w = d.wie;
    dialog.innerHTML = `<form><h3>Wie is jouw noodhulp?</h3><label>Persoon<select name="wie">${d.kan.map((p) => `<option value="${p.id}" ${p.id === w?.id ? "selected" : ""}>${esc(p.naam)}</option>`).join("")}</select></label>
      <label>Je wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label>
      <label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label><p class="error" role="alert"></p>
      <div class="row">${w ? '<button type="button" class="ghost danger" data-weg>Verwijderen</button>' : ""}<span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Opslaan</button></div></form>`;
    const stuur = async (body) => { try { d = await api("/api/noodhulp", { method: "PUT", body }); dialog.close(); teken(); } catch (err) { dialog.querySelector(".error").textContent = err.message; } };
    dialog.querySelector("form").onsubmit = (e) => { e.preventDefault(); const f = e.target.elements; stuur({ wie: Number(f.wie.value), password: f.password.value, code: f.code.value }); };
    if (w) dialog.querySelector("[data-weg]").onclick = () => { if (confirm(`${w.naam} is dan niet meer jouw noodhulp. Doorgaan?`)) stuur({ wie: null }); };
    dialog.showModal();
  }

  // ───────── Wie is aangewezen ─────────

  function tekenHelper() {
    const w = d.wie, van = esc(d.van);
    if (!w) { root.innerHTML = `<h2>Noodhulp</h2><p>De eigenaar van deze cloud kan iemand kiezen die het beheer overneemt als het nodig is. Dat ben jij nu niet.</p>`; return; }
    if (w.stand === "open") { tekenBeheer(); return; }
    root.innerHTML = `<h2>Noodhulp</h2>${w.stand === "wacht"
      ? `<div class="noodhulp-vak" role="status"><h3>Je vraag is verstuurd</h3><p>${van} kan ja of nee zeggen. Komt er geen antwoord, dan gaat het beheer open op ${dag(w.vanaf)}. Je krijgt dan bericht.</p><button type="button" class="ghost" data-stop>Toch niet nodig</button></div>`
      : `<p>${van} heeft jou gekozen om te helpen als er iets mis is met de cloud en ${van} er niet is.</p>
        <form data-vraag><label>Wat is er aan de hand? (mag leeg blijven)<textarea name="reden" rows="3" maxlength="300"></textarea></label><button class="primary">Vraag om het beheer</button></form>
        <p class="muted">${van} krijgt meteen bericht en zegt ja of nee. Komt er ${d.dagen.wacht} dagen geen antwoord, dan gaat het vanzelf open.</p>`}<p class="error" role="alert"></p>`;
  }
  const rij = (wat, naam, sub, icon) => `<li><button type="button" class="meer-row" data-doe="${wat}"><span class="tegel">${icoon(icon)}</span><span class="grow">${naam}<small>${sub}</small></span></button></li>`;
  const naar = (sec, naam, icon) => `<li><a class="meer-row" href="#instellingen/${sec}"><span class="tegel">${icoon(icon)}</span><span class="grow">${naam}</span>${icoon("rechts", "chev")}</a></li>`;
  const punt = (c) => `<li><span class="grow"><b>${esc(c.titel)}</b><small>${esc(c.uitleg)}</small></span>${c.doe ? `<button type="button" class="ghost" data-doe="${esc(c.doe)}">${esc(c.knop)}</button>` : ""}</li>`;
  async function tekenBeheer(klaar = "") {
    // Kosten, toegang en logboek gaan mee open; dat wist de app nog niet als het net gebeurde.
    const ik = ++beurt; Object.assign(me(), { costs: true, logboek: true });
    const kop = `<h2>Noodhulp</h2><p>Je kunt helpen tot ${dag(d.wie.tot)}. ${esc(d.van)} ziet in het logboek wat je doet.</p>`;
    root.innerHTML = `${kop}<p class="muted">Bezig met controleren…</p><p class="error" role="alert"></p>`;
    let b; try { b = await api("/api/noodhulp/beheer"); } catch (err) { if (ik !== beurt) return; root.querySelector(".muted").remove(); root.querySelector(".error").textContent = err.message; return; }
    if (ik !== beurt) return;
    root.innerHTML = `${kop}${klaar ? `<p class="form-msg ok" role="status">${esc(klaar)}</p>` : ""}
      ${b.mis.length ? `<ul class="feature-list">${b.mis.slice(0, 3).map(punt).join("")}</ul>` : "<p><b>Alles werkt goed.</b></p>"}
      ${b.mis.length > 3 ? `<details class="fold"><summary>Wat er nog meer aandacht vraagt</summary><ul class="feature-list">${b.mis.slice(3).map(punt).join("")}</ul></details>` : ""}
      <ul class="meer-group">${b.servers ? rij("snapshot:run", "Back-up maken", "Van alles in deze cloud", "bewaar") + rij("update:run", "Cloud bijwerken", "Naar de nieuwste versie", "download") : ""}${b.herstart ? rij("herstart", "Opnieuw starten", "De cloud is dan een paar minuten weg", "herhaal") : ""}${naar("kosten", "Kosten", "kosten")}${naar("toegang", "Wie heeft toegang", "sleutel")}${naar("logboek", "Logboek van de cloud", "klok")}</ul>
      <p class="error" role="alert"></p><button type="button" class="ghost" data-stop>Ik ben klaar met helpen</button>`;
  }

  const teken = () => { beurt++; return d.eigenaar ? tekenEigenaar() : tekenHelper(); };
  const post = (pad, body) => api(`/api/noodhulp/${pad}`, { method: "POST", ...(body ? { body } : {}) });
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-kies], [data-ja], [data-stop], [data-doe]"); if (!b) return;
    if ("kies" in b.dataset) return kies();
    const { doe } = b.dataset;
    if (doe === "herstart" && !confirm("De cloud is dan een paar minuten weg, voor iedereen. Doorgaan?")) return;
    b.disabled = true;
    try {
      if (doe) return await tekenBeheer((await post("doe", { wat: doe })).bericht);
      d = await post("ja" in b.dataset ? "ja" : "stop"); teken();
      if (d.eigenaar) void delen.doen.bij(); else melding("Dank je wel. De eigenaar krijgt bericht.");
    } catch (err) { b.disabled = false; root.querySelector(".error").textContent = err.message; }
  });
  root.addEventListener("submit", async (e) => {
    e.preventDefault(); const knop = e.target.querySelector("button"); knop.disabled = true;
    try { d = await post("vraag", { reden: e.target.elements.reden.value }); teken(); } catch (err) { knop.disabled = false; root.querySelector(".error").textContent = err.message; }
  });
  return { async show() { root.innerHTML = "<h2>Noodhulp</h2><p>Bezig met laden…</p>"; try { d = await api("/api/noodhulp"); teken(); } catch (err) { root.innerHTML = `<h2>Noodhulp</h2><p class="error">${esc(err.message)}</p>`; } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (n, naam) => { if (naam === "noodhulp") n.show(); } };
