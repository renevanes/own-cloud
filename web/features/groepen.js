/**
 * Groepen: een gezin of team met een eigen map, agenda, takenlijst, fotoalbum en postvak (src/groepen). Een lid maakt een groep
 * voor mensen die hij kiest, tot de eigenaar dat uitzet. De eigenaar ziet ze allemaal. Een beheerder kiest wie erbij hoort.
 * Een adres geven, de groep openzetten voor mail van buiten en de groep weghalen blijven bij de eigenaar.
 */
import { icoon } from "/shared/iconen.js";
import { datumTijd } from "/shared/weergave.js";
import { regelLijst } from "./afspraken.js";
import { HOE, VAN, postFormulier, postGegevens, postUitleg } from "./groepspost.js";
import { melding } from "./melding.js";

const SOORT = { groep: "Groep", gezin: "Gezin", team: "Team" };
const DEEL = {
  file: ["Een map", "bestand", "Map openen", (id) => `bestanden/${id}`], calendar: ["Een agenda", "agenda", "Agenda openen", () => "agenda"],
  tasklist: ["Een takenlijst", "taken", "Taken openen", () => "taken"], album: ["Een fotoalbum", "foto", "Foto's openen", () => "fotos"],
};

function maak({ api, esc, me, section, reloadShared }, delen) {
  const root = section("groepen", "Groepen"), dialog = document.createElement("dialog"); dialog.className = "dlg groep-dlg"; document.body.append(dialog);
  let data = null;
  const kop = (titel) => `<div class="row"><h3 class="grow">${esc(titel)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const fout = '<p class="error" role="alert"></p>', mensen = (n) => `${n} ${n === 1 ? "persoon" : "mensen"}`;
  const actie = (id, beeld, naam, cls = "") => `<li><button type="button" class="meer-row ${cls}" data-act="${id}">${icoon(beeld)}<span class="grow">${naam}</span></button></li>`;
  function open(html) { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); }
  const omg = () => delen.omgevingen;
  dialog.onclick = (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); };
  const mislukt = (err) => { const p = dialog.querySelector(".error"); if (dialog.open && p) p.textContent = err.message; else melding(err.message); };

  function neem(d) {
    data = d; me().groepen = d.groepen.filter((g) => g.lid).map(({ id, naam, soort }) => ({ id, naam, soort }));
    root.innerHTML = `<h2>Groepen</h2><p class="muted">Een gezin of team met een eigen map, agenda en meer. Wie erbij komt, heeft meteen alles van de groep.</p>
      <ul class="meer-group">${d.groepen.map((g) => `<li><button type="button" class="meer-row" data-open="${g.id}">${icoon("personen")}<span class="grow">${esc(g.naam)}<small>${esc([g.soort !== "groep" && SOORT[g.soort], mensen(g.leden.length)].filter(Boolean).join(" · "))}</small></span>${icoon("rechts", "chev")}</button></li>`).join("") || `<li class="muted postvak-leeg">${d.maken ? "Er is nog geen groep." : "Je zit nog niet in een groep. De eigenaar van je cloud kan er een maken."}</li>`}</ul>
      ${!d.maken && !d.eigenaar && d.groepen.length ? `<p class="muted">Een nieuwe groep vraag je aan de eigenaar van je cloud.</p>` : ""}
      ${d.maken ? `${d.reden ? `<p class="muted">${esc(d.reden)}</p>` : ""}<div class="row-actions"><button type="button" class="primary" data-nieuw ${d.reden ? "disabled" : ""}>Nieuwe groep</button></div>` : ""}`;
  }
  root.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if ("nieuw" in b.dataset) formulier(); else if (b.dataset.open) toon(Number(b.dataset.open));
  };
  async function laad() { try { neem(await api("/api/groepen")); } catch (err) { root.innerHTML = `<h2>Groepen</h2><p class="error" role="alert">${esc(err.message)}</p>`; } }

  /** Eén groep: wie erin zit, en wat de groep samen heeft. */
  function toon(id) {
    const g = data.groepen.find((x) => x.id === id); if (!g) return dialog.close();
    const heeft = g.lid ? Object.entries(DEEL).filter(([k]) => g.delen[k]) : [];
    open(`${kop(g.naam)}<p>${g.leden.map((l) => `${esc(l.naam)}${l.beheer ? " (beheerder van de groep)" : ""}`).join(", ")}</p>${g.adres ? `<p class="muted">${esc(g.adres)}<br>${esc(HOE[g.post.hoe][2])} ${esc(VAN[g.post.van][2])}</p>` : ""}${g.beheer && !g.beslist ? `<p class="muted">${data.eigenaar ? "Over verlof, onkosten en regels van de leden beslist de beheerder niet. Dat zet je aan bij Groep wijzigen." : "Over verlof, onkosten en regels van de leden beslis je hier niet."}</p>` : ""}
      <ul class="files-acts">${g.lid && delen.chat.kan() ? actie("chat", "gesprek", "Gesprek van de groep") : ""}${g.post?.mailen ? actie("schrijf", "mail", "Mail aan de groep schrijven") : ""}${heeft.map(([k, [, beeld, naam, naar]]) => `<li><a class="meer-row" href="#${naar(g.delen[k])}" data-close>${icoon(beeld)}<span class="grow">${naam}</span>${icoon("rechts", "chev")}</a></li>`).join("")}
      ${g.lid ? omg().regel("groep", g.id) : ""}${g.lid && g.delen.file ? actie("prullenbak", "herhaal", "Verwijderde bestanden terughalen") : ""}${g.lid && g.open && !g.beheer ? actie("erbij", "plus", "Iemand toevoegen") : ""}${g.beheer ? actie("wijzig", "schrijf", "Groep wijzigen") + (g.adres || data.eigenaar ? actie("post", "instellingen", g.adres ? "Mail van de groep regelen" : "Een mailadres geven") : "") + (g.beslist ? actie("regels", "beveiligd", "Regels voor deze groep") : "") : ""}${data.eigenaar ? actie("rechten", "aanuit", "Wat de leden mogen") + actie("weg", "prullenbak", "Groep verwijderen", "danger") : ""}</ul>${fout}`);
    dialog.querySelector("ul").onclick = (e) => {
      const a = e.target.closest("[data-act]")?.dataset.act;
      if (a === "rechten") { dialog.close(); return delen.rechten.open(g.id, laad); }
      if (a === "omgeving") { dialog.close(); omg().kiesVoor("groep", g.id, g.naam); } else if (a === "schrijf") { dialog.close(); delen.mail.open({ to: g.adres }); } else if (a === "chat") { dialog.close(); void delen.chat.open({ over: "groep", ding: g.id }); } else if (a === "post") post(g); else if (a === "wijzig") formulier(g); else if (a === "regels") regels(g).catch(mislukt); else if (a === "erbij") erbij(g); else if (a === "weg") verwijder(g); else if (a === "prullenbak") prullenbak(g).catch(mislukt);
    };
  }

  function formulier(g) {
    const lid = (id) => g?.leden.find((l) => l.id === id), eigen = me().id;
    // Wie uitgeschakeld is, staat niet bij de mensen om te kiezen, maar mag wel in de groep blijven.
    const lijst = [...data.mensen, ...(g?.leden ?? []).filter((l) => !data.mensen.some((m) => m.id === l.id))];
    open(`${kop(g ? "Groep wijzigen" : "Nieuwe groep")}<form><label>Naam<input name="naam" required maxlength="60" autocomplete="off" value="${esc(g?.naam ?? "")}" placeholder="Bijvoorbeeld Thuis"></label>
      <label>Soort<select name="soort">${Object.entries(SOORT).map(([k, n]) => `<option value="${k}" ${k === (g?.soort ?? data.soort) ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <fieldset class="postvak-leden"><legend>Wie erin zit</legend>${lijst.map((m) => { const nu = lid(m.id), aan = g ? !!nu : m.id === eigen; return `<div class="row"><label class="check grow"><input type="checkbox" name="lid" value="${m.id}" ${aan ? "checked" : ""}> ${esc(m.naam)}</label><label class="check" ${aan ? "" : "hidden"}><input type="checkbox" data-beheer="${m.id}" ${(g ? nu?.beheer : aan) ? "checked" : ""}> Beheerder van de groep</label></div>`; }).join("")}</fieldset>
      <fieldset class="postvak-leden"><legend>Wat de groep samen heeft</legend>${Object.entries(DEEL).map(([k, [naam]]) => `<label class="check"><input type="checkbox" name="deel" value="${k}" ${!g || g.delen[k] ? "checked" : ""} ${g?.delen[k] ? "disabled" : ""}> ${naam}</label>`).join("")}</fieldset>
      ${g ? `<label class="check"><input type="checkbox" name="open" ${g.open ? "checked" : ""}> Elk lid mag iemand toevoegen</label>` : ""}
      ${g && data.eigenaar ? `<label class="check"><input type="checkbox" name="beslist" ${g.beslist ? "checked" : ""}> De beheerder beslist ook over de leden</label><small class="muted">Over hun verlof, onkosten, rooster en regels. In een gezin ook over de afspraken van een kind.</small>` : ""}
      ${data.eigenaar && !g?.adres ? `<label>Mailadres (mag leeg blijven)<span class="postvak-adres"><input name="adres" maxlength="64" autocomplete="off" autocapitalize="none" spellcheck="false"><span>@${esc(data.domein)}</span></span><small>Alleen mensen in deze cloud kunnen erheen mailen. Dat verander je later bij de groep.</small></label>` : ""}
      ${fout}<div class="row"><span class="grow"></span><button class="primary">${g ? "Opslaan" : "Maken"}</button></div></form>`);
    const form = dialog.querySelector("form"), f = form.elements;
    form.onchange = (e) => { if (e.target.name === "lid") form.querySelector(`[data-beheer="${e.target.value}"]`).parentElement.hidden = !e.target.checked; };
    form.onsubmit = async (e) => {
      e.preventDefault(); const knop = form.querySelector("button.primary"); knop.disabled = true;
      const leden = [...form.querySelectorAll("[name=lid]:checked")].map((v) => ({ id: Number(v.value), beheer: form.querySelector(`[data-beheer="${v.value}"]`).checked }));
      const delen = [...form.querySelectorAll("[name=deel]:checked:not(:disabled)")].map((v) => v.value), adres = f.adres?.value.trim();
      try {
        neem(await api(g ? `/api/groepen/${g.id}` : "/api/groepen", { method: g ? "PATCH" : "POST", body: { naam: f.naam.value, soort: f.soort.value, leden, delen, ...(g ? { open: f.open.checked } : {}), ...(f.beslist && f.beslist.checked !== g.beslist ? { beslist: f.beslist.checked } : {}), ...(adres ? { adres } : {}) } }));
        await omg().laad(); void reloadShared(); dialog.close(); melding(g ? "Opgeslagen." : "De groep is klaar.");
      } catch (err) { knop.disabled = false; mislukt(err); }
    };
  }

  /** Het adres, bij wie de mail komt en wie erheen mag mailen. */
  function post(g) {
    open(`${kop(`Mail aan ${g.naam}`)}<form>${postFormulier({ esc, groep: g, domein: data.domein, eigenaar: data.eigenaar })}${fout}<div class="row"><span class="grow"></span><button class="primary">Opslaan</button></div></form>`);
    const form = dialog.querySelector("form"); postUitleg(form);
    form.onsubmit = async (e) => {
      e.preventDefault(); const knop = form.querySelector("button.primary"); knop.disabled = true;
      try { neem(await api(`/api/groepen/${g.id}`, { method: "PATCH", body: postGegevens(form) })); void delen.postvakken.load(); dialog.close(); melding("Opgeslagen."); } catch (err) { knop.disabled = false; mislukt(err); }
    };
  }

  /** Voor een gewoon lid, als de groep dat goedvindt. */
  function erbij(g) {
    const wie = data.mensen.filter((m) => !g.leden.some((l) => l.id === m.id));
    open(`${kop(`Iemand toevoegen aan ${g.naam}`)}${wie.length ? `<form><label>Wie<select name="wie">${wie.map((m) => `<option value="${m.id}">${esc(m.naam)}</option>`).join("")}</select></label><p class="muted">Diegene ziet dan meteen alles van de groep.</p>${fout}<div class="row"><span class="grow"></span><button class="primary">Toevoegen</button></div></form>` : "<p>Iedereen uit deze cloud zit er al in.</p>"}`);
    const form = dialog.querySelector("form"); if (form) form.onsubmit = async (e) => {
      e.preventDefault();
      try { neem(await api(`/api/groepen/${g.id}/leden`, { method: "POST", body: { id: Number(form.elements.wie.value) } })); dialog.close(); melding("Toegevoegd."); } catch (err) { mislukt(err); }
    };
  }

  /** Wat iedereen in deze groep mag of moet; hetzelfde lijstje als bij de hele cloud. */
  async function regels(g) {
    const pad = `/api/groepen/${g.id}/beleid`, d = await api(pad);
    open(`${kop(`Regels voor ${g.naam}`)}<div data-regels></div>`);
    regelLijst(dialog.querySelector("[data-regels]"), { api, esc }, pad, "groep", d);
  }

  function verwijder(g) {
    open(`${kop("Groep verwijderen")}<form><p>Alles van de groep gaat weg, voor iedereen: de map, de agenda, de taken en de mail. Ieders eigen foto's blijven bewaard. Dit kun je niet terugdraaien.</p>
      <label>Typ ter bevestiging ${esc(g.naam)}<input name="confirm" required autocomplete="off" autocapitalize="none" spellcheck="false"></label>${fout}<div class="row"><span class="grow"></span><button class="primary danger">Verwijderen</button></div></form>`);
    dialog.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      try { neem(await api(`/api/groepen/${g.id}`, { method: "DELETE", body: { confirm: e.target.elements.confirm.value } })); dialog.close(); melding("De groep is verwijderd."); } catch (err) { mislukt(err); }
    };
  }

  async function prullenbak(g) {
    const { items } = await api(`/api/groepen/${g.id}/prullenbak`);
    open(`${kop("Terughalen")}${items.length ? `<ul class="files-acts kies">${items.map((f) => `<li class="deel-rij"><span class="grow"><b>${esc(f.naam)}</b><small>${esc(datumTijd(f.weg))}</small></span><button type="button" class="ghost" data-terug="${f.id}">Terugzetten</button></li>`).join("")}</ul>` : "<p>Er ligt niets in de prullenbak van deze groep.</p>"}${fout}`);
    const ul = dialog.querySelector("ul"); if (ul) ul.onclick = async (e) => {
      const b = e.target.closest("[data-terug]"); if (!b) return;
      b.disabled = true;
      try { await api(`/api/groepen/${g.id}/prullenbak/${b.dataset.terug}`, { method: "POST", body: {} }); await prullenbak(g); melding("Teruggezet."); } catch (err) { b.disabled = false; mislukt(err); }
    };
  }

  return { show: laad, open: async (id) => { await laad(); toon(id); }, nieuw: async () => { await laad(); formulier(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "groepen") d.show(); } };
