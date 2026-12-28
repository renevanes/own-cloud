import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";
import { phoneScreen } from "./fold.js";
import { zonderToetsenbord } from "./ruimte.js";
import { melding } from "./melding.js";
import { veegbaar } from "./vegen.js";
import { createBord } from "./bord.js";
import { maakBorden, STANDEN } from "./takenborden.js";
import { WEERGAVEN } from "./takengedrag.js";
import { dagTekst, dagVan, groepVan, invoerTijd, moment, over } from "./taakdag.js";
import { schermHoogte } from "/shared/schermhoogte.js";
import { maakWeergavekiezer } from "/shared/weergavekiezer.js";
import { weergaveVan } from "/shared/weergavevan.js";

export const HERHAAL = { "": "Niet", dag: "Elke dag", werkdag: "Elke werkdag", week: "Elke week", maand: "Elke maand", jaar: "Elk jaar" };
export { dagTekst, dagVan } from "./taakdag.js";

/** Eén taak als regel in een lijst, met een rondje om af te vinken (`t.kijk` = dat mag hier niet). `t.kop` = de dag staat er al boven, `t.begin` = het begin van de notitie. `naam` = de lijst waar hij in staat, als dat iets toevoegt. */
export function taakRegel(t, i, esc, naam = "", stip = "") {
  const sub = [t.datum && !t.kop ? `<span${t.datum < over(0) && !t.klaar ? ' class="laat"' : ""}>${esc(dagTekst(t.datum))}</span>` : "", t.herhaal ? `${icoon("herhaal", "klein")}${HERHAAL[t.herhaal].toLowerCase()}` : "", t.herinnering && !t.klaar ? `${icoon("bel", "klein")}${dagVan(new Date(t.herinnering)) === t.datum ? "" : `${esc(dagTekst(dagVan(new Date(t.herinnering))))} `}${tijd(t.herinnering)}` : "", t.voor ? `${icoon("persoon", "klein")}${esc(t.voor.naam)}` : "", t.stand && !t.klaar ? STANDEN[t.stand].toLowerCase() : "", t.reacties ? `${icoon("vraag", "klein")}${t.reacties}` : "", esc(naam)].filter(Boolean).join(" · ");
  return `<li><button type="button" class="vinkje" role="checkbox" aria-checked="${!!t.klaar}" data-check="${i}"${t.kijk ? " disabled" : ""} aria-label="${esc(t.titel)} ${t.klaar ? "weer openzetten" : "afvinken"}">${icoon("vink")}</button><button type="button" class="file-row" data-open="${i}"><span class="grow"><b>${stip}${esc(t.titel)}</b>${sub ? `<small>${sub}</small>` : ""}${t.begin ? `<small class="taak-begin">${esc(t.begin)}</small>` : ""}</span></button></li>`;
}

/** Takenlijsten met datum, herhaling en herinnering (src/taken). */
export function createTaken({ api, esc, me, changed, gezin, omgevingen, verplaatsen, gedrag }) {
  const $ = (s, el = document) => el.querySelector(s), tab = $("#tab-taken"), list = $("#taskList"), pager = $("#taskPager"), kies = $("#taskView");
  const st = { items: [], total: 0, page: 0, lists: [] };
  let turn = 0;
  // Welke weergave: per toestel en per lijst onthouden. Vroeger was het alleen lijst of bord.
  try { for (const k of Object.keys(localStorage)) if (k.startsWith("eigen-bord:")) { if (localStorage.getItem(k) === "1") localStorage.setItem(`weergave-taken-${k.slice(11)}`, "bord"); localStorage.removeItem(k); } } catch { /* geen opslag */ }
  const beeld = weergaveVan({ id: () => `taken-${kies.value || "alles"}`, weergaven: WEERGAVEN, standaard: "datum", vast: () => gedrag().weergave() });
  /** Afgevinkt is altijd een lijst, en binnen één lijst valt er niets per lijst te verdelen. */
  const vorm = () => (kies.value === "klaar" ? "datum" : beeld.nu() === "lijst" && inList() !== null ? "datum" : beeld.nu());
  const kiezer = maakWeergavekiezer({ knop: $("#taskWeergave"), id: "taskWeergaveDlg", weergaven: WEERGAVEN, meer: { href: "#instellingen/takengedrag", tekst: "Instellingen van Taken" } });
  const bord = createBord({ esc, vak: $("#taskBord"), open: (t) => edit(t) }), borden = maakBorden({ api, esc, melding, check: (t) => check(t), klaar: () => after(), herlaad: () => load(), stip: (t) => (inList() === null ? omgevingen().stip("takenlijst", t.lijst) : ""), lijstNaam: (t) => (inList() === null ? naamVan(t) : "") });
  /** Met wie je deze lijst deelt en wie dus een taak kan doen; alleen jij = niets te verdelen. */
  const mensen = (id) => { const m = st.lists.find((l) => l.id === (id ?? null))?.mensen ?? []; return m.length > 1 ? m : []; };

  const perPage = () => (phoneScreen() ? Math.min(12, Math.max(4, Math.floor((schermHoogte() - 410) / (gedrag().is("regels", "compact") ? 48 : gedrag().is("notitie", "ja") ? 68 : 56)))) : 100);
  const inList = () => (/^-?\d+$/.test(kies.value) ? Number(kies.value) : null);
  /** De naam van de lijst waar een taak in staat, als dat iets toevoegt. */
  const naamVan = (t) => (st.lists.length > 1 && t.lijst ? st.lists.find((l) => l.id === t.lijst)?.naam ?? "" : "");

  /** Een lijst van een ander die je alleen mag bekijken. */
  const kijken = (id) => st.lists.find((l) => l.id === id)?.schrijven === false;

  async function loadLists() {
    st.lists = (await api("/api/taken/lijsten")).map((l) => (l.id === null ? { ...l, naam: "Mijn taken" } : l)); // onze eigen naam, dus in jouw taal
    const now = kies.value || gedrag().alles().begin, omg = omgevingen(), hier = st.lists.filter((l) => omg.hoort("takenlijst", l.id));
    const groep = (titel, lijsten) => (lijsten.length ? `<optgroup label="${titel}">${lijsten.map((l) => `<option value="${l.id ?? "geen"}">${esc(l.naam)}${l.open ? ` (${l.open})` : ""}</option>`).join("")}</optgroup>` : "");
    const lijsten = hier.length > 1 || omg.open() ? groep("Lijsten", hier.filter((l) => !l.eigenaar)) + groep("Met je gedeeld", hier.filter((l) => l.eigenaar)) : "";
    kies.innerHTML = `<option value="alles">Alle taken</option><option value="vandaag">Vandaag en te laat</option>${st.lists.some((l) => mensen(l.id).length) ? '<option value="mij">Op mijn naam</option><option value="anderen">Op naam van een ander</option>' : ""}${lijsten}<option value="klaar">Afgevinkt</option>`;
    // Een lijst die je zonder verbinding maakte, heeft in je cloud een ander nummer gekregen.
    kies.value = st.lists.find((l) => l.was === Number(now))?.id ?? now; if (!kies.value) kies.value = "alles";
    $("#taskListEdit").hidden = inList() === null;
  }

  async function load() {
    const v = kies.value, w = vorm(), mine = ++turn, welke = v === "vandaag" ? { tot: over(0) } : v === "mij" || v === "anderen" ? { voor: v } : v === "alles" || v === "klaar" ? {} : { lijst: v };
    kiezer.toon(w); $("#taskWeergave").hidden = v === "klaar"; const opBord = w === "week" || w === "bord"; list.hidden = opBord;
    // Een week laat altijd zeven dagen zien, ook als je bij Vandaag begint.
    if (opBord) { pager.hidden = true; $("#taskForm").hidden = kijken(inList()); return bord.toon(borden[w === "week" ? "week" : "stand"], new URLSearchParams(w === "week" && v === "vandaag" ? {} : welke).toString(), (t) => kijken(t.lijst)); }
    bord.weg();
    const p = new URLSearchParams({ aantal: perPage(), vanaf: st.page * perPage(), ...welke, ...(v === "klaar" ? { klaar: "1" } : w === "lijst" ? { sorteer: "lijst" } : {}) });
    let r;
    try { r = await api("/api/taken?" + p); }
    catch (err) { if (mine === turn) { list.innerHTML = `<li class="files-empty">${esc(err.message)}</li>`; pager.hidden = true; } return; }
    if (mine !== turn) return;
    if (!r.items.length && st.page) { st.page--; return load(); }
    st.items = r.items; st.total = r.totaal; draw();
  }
  async function refresh() { gezin().refresh(); try { await loadLists(); } catch { /* de lijst hieronder vertelt wat er mis is */ } await load(); }

  function draw() {
    const klaar = kies.value === "klaar", v = kies.value, perLijst = vorm() === "lijst";
    const alleen = kijken(inList()); $("#taskForm").hidden = klaar || alleen; $("#taskListEdit").hidden = inList() === null;
    list.dataset.regels = gedrag().alles().regels; let last = "";
    list.innerHTML = st.items.map((t, i) => {
      const g = klaar ? "" : perLijst ? st.lists.find((l) => l.id === (t.lijst ?? null))?.naam ?? "" : groepVan(t.datum), kop = g !== last ? `<li class="taak-kop${!perLijst && t.datum && t.datum < over(0) ? " laat" : ""}">${esc(g)}</li>` : ""; last = g;
      const naam = perLijst || inList() !== null ? "" : naamVan(t), begin = gedrag().is("notitie", "ja") ? (t.notitie ?? "").replace(/\s+/g, " ").trim().slice(0, 160) : "";
      return kop + taakRegel({ ...t, begin, kop: !klaar && !perLijst && [over(0), over(1)].includes(t.datum), kijk: kijken(t.lijst) }, i, esc, naam, omgevingen().stip("takenlijst", t.lijst));
    }).join("") || `<li class="files-empty">${icoon("taken")}${klaar ? "Nog niets afgevinkt." : v === "vandaag" ? "Niets te doen voor vandaag." : v === "mij" ? "Er staat niets op jouw naam." : v === "anderen" ? "Je hebt niets uitgedeeld." : "Geen open taken."}</li>`;
    const pages = Math.ceil(st.total / perPage());
    pager.hidden = pages < 2; $("span", pager).textContent = `${st.page + 1} van ${pages}`;
    $('[data-blad="-1"]', pager).disabled = !st.page; $('[data-blad="1"]', pager).disabled = st.page >= pages - 1;
  }

  /** Een korte melding, met als het kan een weg terug. */
  const say = (text, undo) => melding(text, undo && (async () => { await undo(); await after(); }));
  /** Een nieuwe taak die niet in beeld is, omdat hij op een later blad staat: zeg waar hij bleef. */
  function vertel(t) {
    if (tab.hidden || !list.offsetParent || st.items.some((x) => x.id === t.id)) return;
    say(`Toegevoegd. De taak staat onder "${vorm() === "lijst" ? st.lists.find((l) => l.id === (t.lijst ?? null))?.naam ?? "" : groepVan(t.datum)}".`, () => send("DELETE", `/${t.id}`));
  }
  /** Na elke wijziging: lijst, agenda en de wekker op de telefoon bijwerken. */
  async function after(reminder = false) { window.EigenPhone?.remindersChanged?.(reminder); await changed(); if (!tab.hidden) await refresh(); }
  /** In een omgeving komt een nieuwe taak in de lijst die daar hoort. */
  const metLijst = async (b) => { const id = b.lijst == null || b.lijst === "nieuw" ? await omgevingen().thuis("takenlijst") : null; return { ...b, lijst: id || (b.lijst === "nieuw" ? null : b.lijst ?? null) }; };
  const send = (method, path, body) => api("/api/taken" + path, { method, body: body ?? (method === "DELETE" ? undefined : {}) });
  const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

  async function check(t) {
    try {
      const r = await send("POST", `/${t.id}/klaar`, t.klaar ? { klaar: false } : { klaar: true, datum: t.datum });
      if (t.klaar) say("De taak staat weer open.");
      else if (r.klaar) say("Afgevinkt.", () => send("POST", `/${t.id}/klaar`, { klaar: false }));
      else say(`Afgevinkt. Volgende keer: ${dagTekst(r.datum)}.`, () => send("PATCH", `/${t.id}`, { datum: t.datum, herinnering: t.herinnering }));
      await after();
    } catch (err) { say(err.message); await after(); }
  }
  /** Naar de prullenbak; `vertel` = met een melding waarmee je hem terughaalt. */
  async function weg(t, vertel = true) {
    try { await send("DELETE", `/${t.id}`); if (vertel) say("De taak is verwijderd.", () => send("POST", `/${t.id}/terugzetten`)); } catch (err) { say(err.message); }
    await after();
  }
  const vegen = (t) => ({
    rechts: t.klaar ? { icoon: "wissel", tekst: "Weer open", kleur: "goed", doe: () => check(t) } : { icoon: "vink", tekst: "Afvinken", kleur: "goed", doe: () => check(t) },
    links: { icoon: "prullenbak", tekst: "Verwijderen", kleur: "weg", doe: () => weg(t) },
  });

  // ───────── Vensters ─────────
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "taskDlg"; document.body.append(dialog);
  dialog.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) dialog.close(); });

  /** Taak maken of wijzigen. `t` zonder id is een nieuwe taak. `bewaard` wordt aangeroepen als hij is opgeslagen. */
  function edit(t, bewaard = () => {}) {
    const HERINNER = { "": "Geen", dag: "Die dag om 9.00", avond: "De avond ervoor om 19.00", zelf: "Zelf kiezen" };
    const vast = (soort, datum) => (datum ? (soort === "dag" ? moment(datum, 0, 9) : moment(datum, -1, 19)) : null);
    const soort = !t.herinnering ? "" : t.herinnering === vast("dag", t.datum) ? "dag" : t.herinnering === vast("avond", t.datum) ? "avond" : "zelf";
    const opties = (o, now) => Object.entries(o).map(([k, l]) => `<option value="${k}" ${k === now ? "selected" : ""}>${l}</option>`).join("");
    const alleen = kijken(t.lijst), lijsten = st.lists.filter((l) => l.schrijven !== false || l.id === t.lijst), erbij = t.id ? "" : omgevingen().nieuwOptie("takenlijst"), inLijst = t.lijst ?? (t.id ? null : omgevingen().eerste("takenlijst") || null);
    dialog.className = "dlg vol"; dialog.innerHTML = `<form><h3>${t.id ? "Taak" : "Nieuwe taak"}</h3>${alleen ? `<p class="muted">Je mag hier alleen kijken.</p>` : ""}
      <label>Wat wil je doen<input name="titel" required maxlength="500" autocomplete="off" value="${esc(t.titel)}"></label>
      <div class="row taak-rij"><label>Datum<input type="date" name="datum" value="${t.datum ?? ""}"></label><label>Herhalen<select name="herhaal">${opties(HERHAAL, t.herhaal ?? "")}</select></label></div>
      <label>Herinnering<select name="soort">${opties(HERINNER, soort)}</select></label>
      <label data-zelf>Dag en tijd<input type="datetime-local" name="moment" value="${invoerTijd(t.herinnering ?? moment(t.datum ?? over(1), 0, 9))}"></label>
      ${lijsten.length > 1 || erbij ? `<label>Lijst<select name="lijst">${erbij}${lijsten.map((l) => `<option value="${l.id ?? ""}" ${l.id === inLijst ? "selected" : ""}>${esc(l.naam)}</option>`).join("")}</select></label>` : ""}
      <div class="row taak-rij"><label data-voor>Voor<select name="voor"></select></label>${t.id ? `<label>Hoe ver<select name="stand">${opties(STANDEN, t.stand ?? "")}</select></label>` : ""}</div>
      <label>Notitie<textarea name="notitie" rows="2" maxlength="20000">${esc(t.notitie ?? "")}</textarea></label>
      ${t.id && (t.reacties || mensen(t.lijst).length) ? `<button type="button" class="ghost" data-reacties>${icoon("vraag")}${t.reacties ? `Reacties (${t.reacties})` : "Reageren"}</button>` : ""}
      ${t.id ? verplaatsen().knop(true) : ""}<p class="error" role="alert"></p>
      <div class="row">${t.id && !alleen ? '<button type="button" class="ghost danger" data-weg>Verwijderen</button>' : ""}<span class="grow"></span>${alleen ? '<button type="button" class="primary" data-close>Sluiten</button>' : '<button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Opslaan</button>'}</div></form>`;
    const form = $("form", dialog), f = form.elements, fout = $(".error", form);
    if (alleen) for (const veld of form.querySelectorAll("input, select, textarea")) veld.disabled = true;
    // Wie het kan doen hangt af van de lijst.
    const vulVoor = () => {
      const wie = mensen(f.lijst ? (f.lijst.value ? Number(f.lijst.value) : null) : t.lijst), nu = f.voor.value || String(t.voor?.id ?? "");
      f.voor.innerHTML = `<option value="">Wie wil</option>${wie.map((m) => `<option value="${m.id}">${m.id === me().id ? "Ik" : esc(m.naam)}</option>`).join("")}`;
      f.voor.value = wie.some((m) => String(m.id) === nu) ? nu : ""; $("[data-voor]", form).hidden = !wie.length;
    };
    vulVoor(); if (f.lijst) f.lijst.onchange = vulVoor;
    $("[data-reacties]", form)?.addEventListener("click", () => reacties(t));
    // Herhalen of "die dag" kan niet zonder datum: dan vullen we vandaag of morgen alvast in.
    const vul = () => {
      if (!f.datum.value && (f.herhaal.value || ["dag", "avond"].includes(f.soort.value))) f.datum.value = f.soort.value ? over(vast(f.soort.value, over(0)) > Date.now() ? 0 : vast(f.soort.value, over(1)) > Date.now() ? 1 : 2) : over(0);
      $("[data-zelf]", form).hidden = f.soort.value !== "zelf";
    };
    f.herhaal.onchange = f.soort.onchange = vul; vul();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const herinnering = f.soort.value === "zelf" ? (f.moment.value ? new Date(f.moment.value).getTime() : null) : f.soort.value ? vast(f.soort.value, f.datum.value || null) : null;
      if (f.soort.value && herinnering === null) { fout.textContent = "Kies een dag en tijd voor de herinnering."; return; }
      if (herinnering && herinnering !== t.herinnering && herinnering <= Date.now()) { fout.textContent = "Dat moment is al voorbij. Kies een later moment voor de herinnering."; return; }
      const body = { titel: f.titel.value, notitie: f.notitie.value, datum: f.datum.value || null, herhaal: f.herhaal.value, herinnering, lijst: f.lijst ? (f.lijst.value === "nieuw" ? await omgevingen().thuis("takenlijst").catch(() => null) : f.lijst.value ? Number(f.lijst.value) : null) : t.lijst ?? null, tz: tz() };
      const voor = f.voor.value ? Number(f.voor.value) : null; if (voor !== (t.voor?.id ?? null)) body.voor = voor;
      if (f.stand && f.stand.value !== (t.stand ?? "")) body.stand = f.stand.value;
      try {
        const klaar = await send(t.id ? "PATCH" : "POST", t.id ? `/${t.id}` : "", body);
        dialog.close(); if (!t.id) $("#taskForm").reset(); bewaard(klaar);
        await after(!!herinnering); if (!t.id) vertel(klaar);
      } catch (err) { fout.textContent = err.message; }
    };
    $("[data-naar]", form)?.addEventListener("click", () => verplaatsen().kies("taak", t.id, { naam: t.titel, nu: omgevingen().van("takenlijst", t.lijst)?.id, vast: alleen, form, klaar: (naar) => { if (naar) dialog.close(); return refresh(); } }));
    $("[data-weg]", form)?.addEventListener("click", async () => {
      dialog.close(); await weg(t);
    });
    if (!dialog.open) dialog.showModal(); if (t.id) zonderToetsenbord(dialog);
  }

  /** Wat er bij een taak is gezegd. Sluiten brengt je terug bij de taak. */
  async function reacties(t) {
    const alleen = kijken(t.lijst);
    dialog.className = "dlg"; dialog.innerHTML = `<form><h3>${esc(t.titel)}</h3><ul class="reacties"></ul>${alleen ? "" : '<label>Reactie<textarea name="tekst" rows="2" maxlength="5000" required></textarea></label>'}<p class="error" role="alert"></p>
      <div class="row"><button type="button" class="ghost" data-terug>Naar de taak</button><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button>${alleen ? "" : '<button class="primary">Plaatsen</button>'}</div></form>`;
    const form = $("form", dialog), ul = $("ul", form), poging = async (doe) => { try { $(".error", form).textContent = ""; await doe(); } catch (err) { $(".error", form).textContent = err.message; } };
    const haal = async () => {
      const r = await api(`/api/taken/${t.id}/reacties`); t = { ...t, reacties: r.length };
      ul.innerHTML = r.map((x) => `<li><span class="grow"><b>${x.ik ? "Jij" : esc(x.naam)}</b> <small class="muted">${esc(dagTekst(dagVan(new Date(x.op))))} ${tijd(x.op)}</small><p>${esc(x.tekst)}</p></span>${x.ik ? `<button type="button" class="ghost icoonknop" data-wis="${x.id}" aria-label="Reactie verwijderen">${icoon("prullenbak")}</button>` : ""}</li>`).join("") || '<li class="muted">Nog geen reacties.</li>';
      ul.scrollTop = ul.scrollHeight;
    };
    ul.onclick = (e) => { const b = e.target.closest("[data-wis]"); if (b) void poging(async () => { await send("DELETE", `/${t.id}/reacties/${b.dataset.wis}`); await haal(); }); };
    form.onsubmit = (e) => { e.preventDefault(); void poging(async () => { await send("POST", `/${t.id}/reacties`, { tekst: form.elements.tekst.value }); form.reset(); await haal(); }); };
    $("[data-terug]", form).onclick = () => edit(t);
    await poging(haal);
  }

  /** Een lijst van een ander: van wie, wat je mag, en ermee stoppen. */
  function anderLijst(l) {
    const recht = l.schrijven ? "Jullie kunnen hier samen taken in zetten, wijzigen en afvinken." : "Je mag hier alleen kijken.";
    dialog.className = "dlg"; dialog.innerHTML = `<form><h3>${esc(l.naam)}</h3><p>Deze lijst is van ${esc(l.eigenaar)}.</p><p class="muted">${recht}</p>${l.beheer ? `<ul class="files-acts"><li><button type="button" class="meer-row" data-deel>${icoon("delen")}<span class="grow">Delen<small>Met iemand die niet in de groep zit</small></span>${icoon("rechts", "chev")}</button></li></ul>` : ""}${l.deling ? `<ul class="files-acts"><li><button type="button" class="meer-row danger" data-stop>${icoon("sluit")}<span class="grow">Niet meer met mij delen</span></button></li></ul>` : ""}<p class="error" role="alert"></p>
      <div class="row"><span class="grow"></span><button type="button" class="primary" data-close>Sluiten</button></div></form>`;
    if (l.beheer) $("[data-deel]", dialog).onclick = () => { dialog.close(); gezin().deel({ kind: "tasklist", id: l.id, naam: l.naam }); };
    if (l.deling) $("[data-stop]", dialog).onclick = async () => { try { await api(`/api/sharing/${l.deling}`, { method: "DELETE" }); dialog.close(); kies.value = "alles"; st.page = 0; await after(); } catch (err) { $(".error", dialog).textContent = err.message; } };
    dialog.showModal();
  }

  function editList(l) {
    if (l?.eigenaar) return anderLijst(l);
    const delen = l ? `<ul class="files-acts"><li><button type="button" class="meer-row" data-deel>${icoon("delen")}<span class="grow">Delen<small>${l.gedeeld ? "Gedeeld met iemand" : "Met iemand in je cloud of een andere cloud"}</small></span>${icoon("rechts", "chev")}</button></li></ul>` : "";
    dialog.className = "dlg"; dialog.innerHTML = `<form><h3>${l ? "Lijst wijzigen" : "Nieuwe lijst"}</h3><label>Naam<input name="naam" required maxlength="100" autocomplete="off" value="${esc(l?.naam ?? "")}" placeholder="Bijvoorbeeld Boodschappen"></label>${delen}<p class="error" role="alert"></p>
      <div class="row">${l ? '<button type="button" class="ghost danger" data-weg>Verwijderen</button>' : ""}<span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Opslaan</button></div></form>`;
    const form = $("form", dialog), fout = $(".error", form);
    $("[data-deel]", form)?.addEventListener("click", () => { dialog.close(); gezin().deel({ kind: "tasklist", id: l.id, naam: l.naam }); });
    const open = async (id) => { dialog.close(); await loadLists(); kies.value = String(id); st.page = 0; await load(); };
    form.onsubmit = async (e) => { e.preventDefault(); try { const r = await send(l ? "PATCH" : "POST", l ? `/lijsten/${l.id}` : "/lijsten", { naam: form.elements.naam.value }); if (!l) await omgevingen().laad(); await open(r.id); } catch (err) { fout.textContent = err.message; } };
    $("[data-weg]", form)?.addEventListener("click", async () => {
      if (!confirm(`De lijst ${l.naam} verwijderen? De taken erin blijven bestaan en gaan naar Mijn taken.`)) return;
      try { await send("DELETE", `/lijsten/${l.id}`); await open("alles"); } catch (err) { fout.textContent = err.message; }
    });
    dialog.showModal(); form.elements.naam.focus();
  }

  /** Een nieuwe taak hoort bij wat je ziet: de lijst, en in de week de dag die op de telefoon open staat. */
  const fresh = () => ({ titel: $("#taskForm").elements.titel.value.trim(), datum: vorm() === "week" ? (bord.kolom() ?? "geen").replace("geen", "") || null : kies.value === "vandaag" ? over(0) : null, lijst: inList() });
  $("#taskForm").onsubmit = async (e) => {
    e.preventDefault(); const t = fresh(); if (!t.titel) return $("#taskForm").elements.titel.focus();
    try { const n = await send("POST", "", { ...(await metLijst(t)), tz: tz() }); $("#taskForm").reset(); await after(); vertel(n); } catch (err) { say(err.message); }
  };
  $("#taskMore").onclick = () => edit(fresh());
  $("#taskListNew").onclick = () => editList(); $("#taskListEdit").onclick = () => editList(st.lists.find((l) => l.id === inList()));
  $("#taskWeergave").onclick = () => kiezer.kies(vorm(), (w) => { if (w === "lijst" && inList() !== null) kies.value = "alles"; beeld.kies(w); st.page = 0; load(); });
  kies.onchange = () => { st.page = 0; load(); };
  pager.onclick = (e) => { const b = e.target.closest("[data-blad]"); if (b) { st.page += Number(b.dataset.blad); load(); } };
  list.onclick = (e) => { const c = e.target.closest("[data-check]"), o = e.target.closest("[data-open]"); if (c) { c.disabled = true; c.setAttribute("aria-checked", "true"); check(st.items[c.dataset.check]); } else if (o) edit(st.items[o.dataset.open]); };
  veegbaar(list, "li:has([data-open])", (li) => { const t = st.items[$("[data-open]", li).dataset.open]; return t && !kijken(inList()) && vegen(t); });

  return {
    // Voor het beginscherm (vandaag.js): dezelfde handelingen, zonder dit scherm te openen.
    check, weg, vegen, ververs: refresh,
    /** Iets gewijzigd bij Hoe Taken werkt. */
    keuze(w) { if ("weergave" in w) beeld.opnieuw(); if ("begin" in w) kies.value = w.begin ?? "alles"; st.page = 0; if (kies.options.length) void load(); },
    async maak(body) { const t = await send("POST", "", { ...(await metLijst(body)), tz: tz() }); await after(!!body.herinnering); return t; },
    async open(t, bewaard) { await loadLists(); edit(t, bewaard); return dialog; },
    /** Weg van dit scherm (ook met de terugknop): dan hoort een open taak niet te blijven staan. */
    leave() { if (dialog.open) dialog.close(); },
    /** #taken, #taken/lijst-3, of #taken/12 om die taak meteen te openen (vanuit een melding of de zoekbalk). */
    async show(id) {
      const lijst = /^lijst-(-?\d+)$/.exec(id ?? "")?.[1];
      if (lijst) { history.replaceState(null, "", "#taken"); await loadLists(); kies.value = lijst; st.page = 0; }
      await refresh();
      if (!/^-?\d+$/.test(id ?? "")) return;
      history.replaceState(null, "", "#taken"); // anders opent hij bij vernieuwen steeds opnieuw
      try { edit(await api(`/api/taken/${id}`)); } catch (err) { say(err.message); }
    },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createTaken({ ...c, changed: c.tasksChanged, gezin: () => delen.gezin, omgevingen: () => delen.omgevingen, verplaatsen: () => delen.verplaatsen, gedrag: () => delen.takengedrag }) };
