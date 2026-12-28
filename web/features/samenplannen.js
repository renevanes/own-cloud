import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";

/**
 * Samen plannen (src/calendar/samen.ts): bij een afspraak een moment zoeken dat iedereen past en een ruimte reserveren, en bij Instellingen
 * kiezen of anderen zien wanneer je bezet bent en welke ruimtes en spullen er zijn.
 */
const UUR = 3600e3, DAG = 864e5, VAN = 8, TOT = 19, EVEN = 6, DUUR = [15, 30, 45, 60, 90, 120, 180, 240];
const minuten = (s) => { const [u, m] = s.split(":").map(Number); return u * 60 + m; };
const klok = (ms) => new Date(ms).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short" });
const lokaal = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
const beginDag = (ms) => new Date(ms).setHours(0, 0, 0, 0);
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function createSamenplannen({ api, esc, me, section }) {
  const f = document.querySelector("#eventForm").elements, dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "samenDlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s), balk = document.createElement("div"); balk.className = "samen-balk"; balk.hidden = true; document.querySelector("#guestState").after(balk);
  let mensen = [], groepen = [], ruimtes = [], gekozen = new Set(), stond = "", beurt = 0, alleenLezen = false;
  const sleutel = () => [...gekozen].sort((a, b) => a - b).join();
  const kop = (titel, uitleg = "") => `<div class="row"><h3 class="grow">${titel}</h3><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>${uitleg ? `<p class="muted">${uitleg}</p>` : ""}`;
  const naamRuimte = (r) => `${esc(r.naam)}${r.plekken ? `<small class="muted"> · ${r.plekken === 1 ? "1 plek" : `${r.plekken} plekken`}</small>` : ""}`;
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-dicht]")) dialog.close(); });

  // ───────── In het venster van de afspraak ─────────

  function tekenBalk() {
    const namen = ruimtes.filter((r) => gekozen.has(r.id)).map((r) => r.naam).join(", ");
    balk.hidden = alleenLezen ? !namen : !mensen.length && !ruimtes.length;
    balk.innerHTML = alleenLezen ? `<span>${icoon("deur", "klein")} ${esc(namen)}</span>`
      : `${mensen.length || ruimtes.length ? `<button type="button" class="ghost" data-moment>${icoon("klok")}Zoek een moment</button>` : ""}${ruimtes.length ? `<button type="button" class="ghost" data-ruimte>${icoon("deur")}<span>${esc(namen) || "Ruimte kiezen"}</span></button>` : ""}`;
  }
  async function vul(ev, lees) {
    const mijn = ++beurt; alleenLezen = lees; gekozen = new Set(); stond = ""; balk.hidden = true;
    const [m, r, nu] = await Promise.all([api("/api/sharing/people").catch(() => []), api("/api/ruimtes").catch(() => ({ ruimtes: [] })), ev?.id ? api(`/api/events/${ev.id}/ruimtes`).catch(() => ({ ruimtes: [] })) : { ruimtes: [] }]);
    if (mijn !== beurt) return;
    mensen = m.filter((x) => !x.groep && !x.gast); groepen = m.filter((x) => x.groep && x.leden?.some((id) => mensen.some((y) => y.id === id))); ruimtes = r.ruimtes; gekozen = new Set(nu.ruimtes); stond = sleutel(); tekenBalk();
  }
  /** Na het opslaan van de afspraak. Is een ruimte net bezet geraakt, dan staat de afspraak er wel. */
  async function bewaar(id) {
    if (sleutel() === stond) return;
    if (!id) return melding("De afspraak wacht op verbinding. Open hem daarna om een ruimte te reserveren.");
    try { await api(`/api/events/${id}/ruimtes`, { method: "PUT", body: { ruimtes: [...gekozen] } }); } catch (err) { melding(`De afspraak staat in je agenda, maar er is niets gereserveerd. ${err.message}`); }
  }
  /** Het moment dat nu in het venster staat. */
  function moment() {
    const heel = f.all_day.checked, a = new Date(heel ? `${f.start.value}T00:00` : f.start.value).getTime(), b = new Date(heel ? `${f.end.value}T00:00` : f.end.value).getTime() + (heel ? DAG : 0);
    return Number.isFinite(a) ? [a, b > a ? b : a + UUR] : [Date.now(), Date.now() + UUR];
  }
  balk.addEventListener("click", (e) => { if (e.target.closest("[data-moment]")) zoek(); else if (e.target.closest("[data-ruimte]")) kiesRuimte(); });

  async function kiesRuimte() {
    const [van, tot] = moment(); let vrij = new Map();
    try { vrij = new Map((await api(`/api/agenda/samen?van=${van}&tot=${Math.min(tot, van + 60 * DAG)}&tz=${encodeURIComponent(zone())}&ruimtes=${ruimtes.slice(0, 20).map((r) => r.id)}`)).ruimtes.map((r) => [r.id, !r.bezet.length])); } catch { /* dan zonder */ }
    dialog.innerHTML = `${kop("Ruimte of spullen kiezen", `${dag(van)}, ${klok(van)} – ${klok(tot)}`)}<ul class="files-acts kies">${ruimtes.map((r) => `<li><label class="check meer-row"><input type="checkbox" value="${r.id}" ${gekozen.has(r.id) ? "checked" : ""}>
      <span class="grow">${naamRuimte(r)}</span>${vrij.has(r.id) && !stond.split(",").includes(String(r.id)) ? `<small class="${vrij.get(r.id) ? "ok" : "bezet"}">${vrij.get(r.id) ? "vrij" : "bezet"}</small>` : ""}</label></li>`).join("")}</ul>
      <div class="row"><span class="grow"></span><button type="button" class="primary" data-dicht>Klaar</button></div>`;
    $("ul").onchange = (e) => { const id = Number(e.target.value); if (e.target.checked) gekozen.add(id); else gekozen.delete(id); tekenBalk(); };
    dialog.showModal();
  }

  // ───────── Een moment zoeken ─────────

  function zoek() {
    const [van, tot] = moment(), nuDuur = Math.round((tot - van) / 60e3), mails = f.guests.value.toLowerCase(), st = {
      wie: new Set(mensen.filter((m) => mails.includes(m.address.toLowerCase())).map((m) => m.id)), wat: new Set(gekozen), duur: DUUR.includes(nuDuur) ? nuDuur : 60, dag: beginDag(Math.max(van, Date.now())), perDag: false, tonen: EVEN, momenten: [] };
    const vinkjes = (rijen, soort, set) => rijen.map((x) => `<button type="button" data-${soort}="${x.id}" aria-pressed="${set.has(x.id)}">${esc(x.name ?? x.naam)}</button>`).join("");
    dialog.innerHTML = `${kop("Zoek een moment")}
      ${mensen.length ? `<div class="chips samen-wie" role="group" aria-label="Met wie">${groepen.map((g) => `<button type="button" data-team="${g.id}">${icoon("personen", "klein")} ${esc(g.name)}</button>`).join("")}${vinkjes(mensen, "wie", st.wie)}</div>` : ""}${ruimtes.length ? `<div class="chips samen-wie" role="group" aria-label="Ruimtes en spullen">${vinkjes(ruimtes, "wat", st.wat)}</div>` : ""}
      <div class="samen-hoe"><label>Duur<select name="duur">${DUUR.map((n) => `<option value="${n}" ${n === st.duur ? "selected" : ""}>${n < 60 ? `${n} min` : `${String(n / 60).replace(".", ",")} uur`}</option>`).join("")}</select></label>
        <label>Vanaf<input type="date" name="vanaf" value="${lokaal(st.dag).slice(0, 10)}"></label></div>
      <details class="fold"><summary>Meer keuzes</summary><div class="samen-hoe"><label>Niet eerder dan<input type="time" name="begin" value="09:00" step="1800"></label><label>Klaar om<input type="time" name="eind" value="17:00" step="1800"></label></div>
        <label class="check"><input type="checkbox" name="weekend"> Ook in het weekend</label></details>
      <div class="chips samen-tab" role="tablist"><button type="button" role="tab" data-tab="0" aria-selected="true">Momenten</button><button type="button" role="tab" data-tab="1" aria-selected="false">Per dag</button></div><div class="samen-uit" aria-live="polite"></div>`;
    const v = (n) => dialog.querySelector(`[name=${n}]`), uit = $(".samen-uit"); let keer = 0;
    const basis = () => new URLSearchParams({ mensen: [...st.wie], ruimtes: [...st.wat], tz: zone() });

    const onbekend = (rij) => rij.map((m) => `<p class="note">${esc(m.naam)} laat nog niet zien wanneer het uitkomt. <button type="button" class="link" data-vraag="${m.id}">Vraag het</button></p>`).join("");
    function tekenMomenten() {
      uit.innerHTML = `${onbekend(st.onbekend)}<ul class="files-acts">${st.momenten.slice(0, st.tonen).map((m, i) => `<li><button type="button" class="meer-row" data-kies="${i}">${icoon("klok")}<span class="grow">${dag(m.start)}, ${klok(m.start)} – ${klok(m.eind)}${
        m.heledag.length ? `<br><small class="muted">Die dag heeft ${esc(m.heledag.join(", "))} iets dat de hele dag duurt</small>` : ""}</span></button></li>`).join("") || `<li class="files-empty">In deze vier weken past het niet. Kies een kortere duur of ruimere tijden.</li>`}</ul>
        ${st.momenten.length > st.tonen ? `<button type="button" class="link" data-meer>Meer momenten</button>` : ""}`;
    }
    function tekenDag(d) {
      const a = st.dag + VAN * UUR, breed = (TOT - VAN) * UUR, blokken = (rij, soort) => rij.map(([x, y]) => [Math.max(x, a), Math.min(y, a + breed)]).filter(([x, y]) => y > x).map(([x, y]) => `<i class="${soort}" style="left:${((x - a) / breed) * 100}%;width:${((y - x) / breed) * 100}%" title="${klok(x)} – ${klok(y)}"></i>`).join("");
      const lees = (rij) => rij.map(([x, y]) => `${klok(x)} – ${klok(y)}`).join(", ") || "vrij";
      const rij = (naam, x, weet = true) => `<li><span>${esc(naam)}</span><div class="samen-baan ${weet ? "" : "onbekend"}" role="img" aria-label="${weet ? `Bezet: ${lees([...(x.heledag ?? []), ...x.bezet])}` : "Niet bekend"}">${blokken(x.heledag ?? [], "heel")}${blokken(x.bezet, "vol")}</div></li>`;
      uit.innerHTML = `<div class="row samen-blader"><button type="button" class="ghost icoonknop" data-stap="-1" aria-label="Vorige dag">${icoon("links")}</button><b class="grow">${dag(st.dag)}</b><button type="button" class="ghost icoonknop" data-stap="1" aria-label="Volgende dag">${icoon("rechts")}</button></div>
        <ul class="samen-dag"><li class="uren"><span></span><div>${[8, 10, 12, 14, 16, 18].map((u) => `<small style="left:${((u - VAN) / (TOT - VAN)) * 100}%">${u}</small>`).join("")}</div></li>
        ${d.mensen.map((m) => rij(m.ik ? "Jij" : m.naam, m, m.deelt)).join("")}${d.ruimtes.map((r) => rij(r.naam, r)).join("")}</ul>${onbekend(d.mensen.filter((m) => !m.deelt))}`;
    }
    async function haal() {
      const mijn = ++keer;
      try {
        if (st.perDag) { const d = await api(`/api/agenda/samen?${basis()}&van=${st.dag}&tot=${beginDag(st.dag + 36 * UUR)}`); if (mijn === keer) tekenDag(d); return; }
        const begin = Math.max(Date.now(), new Date(`${v("vanaf").value || lokaal(Date.now()).slice(0, 10)}T00:00`).getTime());
        const r = await api(`/api/agenda/samen/momenten?${basis()}&van=${begin}&tot=${begin + 28 * DAG}&duur=${v("duur").value}&begin=${minuten(v("begin").value || "09:00")}&eind=${minuten(v("eind").value || "17:00")}&weekend=${v("weekend").checked}`);
        if (mijn === keer) { st.momenten = r.momenten; st.onbekend = r.onbekend; st.tonen = EVEN; tekenMomenten(); }
      } catch (err) { if (mijn === keer) uit.innerHTML = `<p class="error" role="alert">${esc(err.message)}</p>`; }
    }
    function neem(m) {
      f.all_day.checked = false; f.all_day.onchange({ target: f.all_day }); f.start.value = lokaal(m.start); f.end.value = lokaal(m.eind);
      const al = f.guests.value.toLowerCase(), erbij = mensen.filter((x) => st.wie.has(x.id) && !al.includes(x.address.toLowerCase())).map((x) => `${x.name.replace(/[,<>]/g, " ")} <${x.address}>`);
      if (!f.guests.hidden) f.guests.value = [f.guests.value.trim().replace(/,$/, ""), ...erbij].filter(Boolean).join(", ");
      gekozen = new Set(st.wat); tekenBalk(); dialog.close();
    }
    dialog.onchange = (e) => { if (e.target.name === "vanaf" && e.target.value) st.dag = new Date(`${e.target.value}T00:00`).getTime(); haal(); };
    dialog.onclick = async (e) => {
      const b = e.target.closest("button"); if (!b || b.dataset.dicht !== undefined) return;
      const d = b.dataset, set = d.wie ? st.wie : d.wat ? st.wat : null, id = Number(d.wie ?? d.wat);
      // Een groep vinkt iedereen erin aan; staan ze allemaal al aan, dan gaan ze er weer uit.
      if (d.team) {
        const leden = groepen.find((g) => g.id === Number(d.team)).leden.filter((x) => mensen.some((m) => m.id === x)), eruit = leden.every((x) => st.wie.has(x));
        for (const x of leden) { if (eruit) st.wie.delete(x); else st.wie.add(x); }
        for (const k of dialog.querySelectorAll("[data-wie]")) k.setAttribute("aria-pressed", st.wie.has(Number(k.dataset.wie)));
        haal();
      } else if (set) { if (!set.delete(id)) set.add(id); b.setAttribute("aria-pressed", set.has(id)); haal(); }
      else if (d.tab) { st.perDag = d.tab === "1"; for (const t of dialog.querySelectorAll("[data-tab]")) t.setAttribute("aria-selected", t === b); haal(); }
      else if (d.stap) { st.dag = beginDag(st.dag + (Number(d.stap) > 0 ? 36 : -12) * UUR); haal(); }
      else if (d.kies) neem(st.momenten[Number(d.kies)]);
      else if (d.meer !== undefined) { st.tonen = 99; tekenMomenten(); }
      else if (d.vraag) { b.disabled = true; try { await api("/api/agenda/samen/vraag", { method: "POST", body: { wie: Number(d.vraag) } }); b.textContent = "Gevraagd"; } catch (err) { b.disabled = false; melding(err.message); } }
    };
    haal(); dialog.showModal();
  }
  dialog.addEventListener("close", () => { dialog.onclick = dialog.onchange = null; });

  // ───────── Instellingen ─────────

  const root = section("samenplannen", "Samen plannen");
  async function show() {
    try {
      const [keuze, r] = await Promise.all([api("/api/beleid/mij").then((r) => r.instellingen.find((i) => i.id === "vrij-bezet")), api("/api/ruimtes")]); ruimtes = r.ruimtes;
      const stand = (x) => (x.bezetTot ? `bezet tot ${klok(x.bezetTot)}` : x.straks ? `vrij tot ${x.straks - Date.now() < DAG ? klok(x.straks) : dag(x.straks)}` : "vrij");
      root.innerHTML = `<h2>Samen plannen</h2><label class="check"><input type="checkbox" id="samenZien" ${keuze.waarde ? "checked" : ""} ${keuze.stand === "verplicht" ? "disabled" : ""}> Laat anderen in deze cloud zien wanneer je bezet bent</label>
        <p class="muted">Ze zien alleen de tijden, nooit wat er in je agenda staat.${keuze.stand === "verplicht" ? " Wie je cloud beheert, heeft dit vastgezet." : ""}</p><p class="error" role="status"></p><h3>Ruimtes en spullen</h3>
        ${ruimtes.length ? `<ul class="feature-list" id="ruimteLijst">${ruimtes.map((x, i) => `<li><button type="button" class="link grow" data-i="${i}"><b>${esc(x.naam)}</b><small>${[x.plekken ? (x.plekken === 1 ? "1 plek" : `${x.plekken} plekken`) : "", stand(x)].filter(Boolean).join(" · ")}</small></button></li>`).join("")}</ul>` : `<p class="muted">${me().owner ? "Zet hier een vergaderruimte, een auto of een beamer neer. Iedereen reserveert die daarna bij een afspraak." : "Er is nog niets om te reserveren. De eigenaar van de cloud kan het hier neerzetten."}</p>`}
        ${me().owner ? `<button type="button" class="ghost" data-nieuw>${icoon("plus")}Ruimte of iets anders erbij</button>` : ""}`;
    } catch (err) { root.innerHTML = `<h2>Samen plannen</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  root.addEventListener("change", async (e) => {
    if (e.target.id !== "samenZien") return;
    try { await api("/api/beleid/mij", { method: "PUT", body: { id: "vrij-bezet", waarde: e.target.checked } }); } catch (err) { e.target.checked = !e.target.checked; root.querySelector(".error").textContent = err.message; }
  });
  root.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b?.dataset.i) ruimte(ruimtes[Number(b.dataset.i)]); else if (b?.dataset.nieuw !== undefined) formulier(); });

  async function ruimte(r) {
    const van = beginDag(Date.now()); let d;
    try { d = await api(`/api/ruimtes/${r.id}?van=${van}&tot=${van + 14 * DAG}&tz=${encodeURIComponent(zone())}`); } catch (err) { return melding(err.message); }
    const komt = d.reserveringen.filter((x) => x.tot > Date.now());
    dialog.innerHTML = `${kop(naamRuimte(d), esc(d.uitleg))}<ul class="files-acts">${komt.slice(0, 8).map((x) => `<li class="meer-row"><span class="grow">${dag(x.van)}, ${klok(x.van)} – ${klok(x.tot)}</span><small class="muted">${x.ik ? "Jij" : esc(x.door)}</small></li>`).join("") || `<li class="files-empty">De komende twee weken vrij.</li>`}</ul>
      ${komt.length > 8 ? `<p class="muted">En nog ${komt.length - 8} keer.</p>` : ""}<p class="error" role="status"></p>${me().owner ? `<div class="row"><button type="button" class="ghost danger" data-weg>Verwijderen</button><span class="grow"></span><button type="button" class="ghost" data-wijzig>Wijzigen</button></div>` : ""}`;
    dialog.onclick = async (e) => {
      if (e.target.closest("[data-wijzig]")) return formulier(d);
      if (!e.target.closest("[data-weg]") || !confirm(`${d.naam} verwijderen? De reserveringen vervallen, de afspraken blijven staan.`)) return;
      try { await api(`/api/ruimtes/${d.id}`, { method: "DELETE" }); dialog.close(); show(); } catch (err) { $(".error").textContent = err.message; }
    };
    if (!dialog.open) dialog.showModal();
  }
  function formulier(r) {
    dialog.innerHTML = `${kop(r ? "Wijzigen" : "Ruimte of iets anders erbij")}<form><label>Naam<input name="naam" required maxlength="80" autocomplete="off" value="${esc(r?.naam ?? "")}" placeholder="Bijvoorbeeld vergaderruimte"></label>
      <div class="samen-hoe"><label>Wat is het<select name="soort"><option value="ruimte">Een ruimte</option><option value="ding" ${r?.soort === "ding" ? "selected" : ""}>Iets anders, zoals een auto</option></select></label><label>Plekken<input name="plekken" type="number" min="1" max="10000" inputmode="numeric" value="${r?.plekken ?? ""}"></label></div>
      <label>Uitleg<input name="uitleg" maxlength="300" autocomplete="off" value="${esc(r?.uitleg ?? "")}" placeholder="Bijvoorbeeld waar de sleutel hangt"></label>
      <p class="error" role="status"></p><div class="row"><span class="grow"></span><button class="primary">${r ? "Opslaan" : "Toevoegen"}</button></div></form>`;
    dialog.onclick = null;
    $("form").onsubmit = async (e) => {
      e.preventDefault(); const x = e.target.elements, body = { naam: x.naam.value, soort: x.soort.value, plekken: x.plekken.value ? Number(x.plekken.value) : null, uitleg: x.uitleg.value };
      try { await api(r ? `/api/ruimtes/${r.id}` : "/api/ruimtes", { method: r ? "PATCH" : "POST", body }); dialog.close(); show(); } catch (err) { $(".error").textContent = err.message; }
    };
    if (!dialog.open) dialog.showModal();
  }
  return { vul, bewaar, show };
}

export const onderdeel = { maak: createSamenplannen, instellingen: (deel, naam) => { if (naam === "samenplannen") deel.show(); } };
