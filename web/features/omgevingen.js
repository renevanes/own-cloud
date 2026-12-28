/**
 * Omgevingen (src/omgevingen): je mail, agenda en de rest van bijvoorbeeld Privé en Bedrijf A uit elkaar, met één inlog. Bovenin zie
 * je welke omgeving open staat; tikken wisselt. Zonder omgevingen is hier niets van te zien.
 *
 * Voor een scherm: `pad` vraagt de server alleen om wat in de open omgeving hoort, `hoort` zegt het van één ding, `stip` geeft in
 * Alles het gekleurde rondje, en `eerste` en `thuis` zeggen waar iets nieuws komt.
 */
import { icoon } from "/shared/iconen.js";
import { bytes } from "/shared/weergave.js";
import { melding } from "./melding.js";
import { KLEUREN } from "./gezin.js";

const SOORT = { prive: "Privé", bedrijf: "Eigen bedrijf", samenwerking: "Samenwerking" };
const UITLEG = { prive: "Voor jezelf, je gezin of je vrienden.", bedrijf: "Je eigen zaak, met klanten en facturen.", samenwerking: "Samen met anderen, zonder eigen facturen." };
const BEELD = { prive: "persoon", bedrijf: "bedrijf", samenwerking: "personen" };
const DING = { postvak: "Mail", agenda: "Agenda's", takenlijst: "Takenlijsten", bestand: "Mappen", adresboek: "Adresboeken", album: "Albums", telefoonmap: "Foto's van je telefoon", elders: "In een andere cloud of dienst", groep: "Groepen" };
const ZELF = { "takenlijst:0": "Mijn taken", "adresboek:0": "Mijn contacten" };
const NIEUW = { agenda: "Nieuwe agenda", takenlijst: "Nieuwe lijst", adresboek: "Nieuw adresboek" };
const DAGEN = [[1, "ma"], [2, "di"], [3, "wo"], [4, "do"], [5, "vr"], [6, "za"], [0, "zo"]];
/** Deze lijsten kan de server per omgeving geven. */
const PER_OMGEVING = /^\/api\/(taken|notities|albums|photos(\/(map|summary|herinneringen(\/fotos)?))?|faces|bestanden(\/gedeeld)?|elders|verbonden\/albums)(?=\?|$)/, MAIL = /^\/api\/mail\/(messages|folders)(?=\?|$)/;

function maak({ api, esc, me, section, reloadShared, reloadMail, lijst: mailLijst }, delen) {
  const root = section("omgevingen", "Omgevingen"), dialog = document.createElement("dialog"); dialog.className = "dlg omg-dlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s), knoppen = [...document.querySelectorAll("[data-omgeving-knop]")], sleutel = () => `eigen-omgeving:${me()?.id}`;
  let data = { lijst: [], dingen: {} }, keuze = null;

  const lijst = () => data.lijst, meer = () => lijst().length > 1, vind = (id) => lijst().find((o) => o.id === Number(id));
  /** De omgeving die open staat; null = Alles. */
  const open = () => (meer() ? vind(keuze) ?? null : null);
  const ding = (soort, id) => data.dingen[soort]?.find((d) => String(d.id) === String(id ?? 0));
  const van = (soort, id) => vind(ding(soort, id)?.omgeving) ?? lijst()[0];
  const hoort = (soort, id) => !open() || van(soort, id) === open();
  const rondje = (o) => `<i class="omg-stip" style="background:${esc(o.kleur)}"></i>`;
  /** Groter, in een lijst om uit te kiezen: het beeld van de soort, in de kleur van de omgeving. */
  const beeld = (o) => `<i class="omg-beeld" style="color:${esc(o.kleur)}">${icoon(BEELD[o.soort])}</i>`;
  const stip = (soort, id) => { if (!meer() || open()) return ""; const o = van(soort, id); return `<i class="omg-stip" style="background:${esc(o.kleur)}" title="${esc(o.naam)}"></i>`; };

  /** Hetzelfde voor losse dingen, zoals een foto: de server geeft `omgeving` erbij. */
  const stipVan = (id) => { const o = meer() && !open() && vind(id); return o ? `<i class="omg-stip" style="background:${esc(o.kleur)}" title="${esc(o.naam)}"></i>` : ""; };
  /** Regel voor het menu van een map, een album of iets anders wat je in een andere omgeving kunt zetten. */
  const regel = (soort, id, nu) => (meer() ? `<li><button type="button" class="meer-row" data-act="omgeving">${icoon("wissel")}<span class="grow">${esc(`Omgeving: ${(nu ? vind(nu) : van(soort, id))?.naam ?? ""}`)}</span></button></li>` : "");

  function pad(path, method = "GET") {
    const o = open(); if (!o || method !== "GET" || /[?&](omgeving|lijst|map|album)=/.test(path)) return path;
    const erbij = (p) => `${p}${p.includes("?") ? "&" : "?"}omgeving=${o.id}`;
    if (MAIL.test(path)) return erbij(path); // postvakken.js zette er al bij uit welk postvak
    return PER_OMGEVING.test(path) ? erbij(path) : path;
  }

  /** Waar iets nieuws komt: het nummer, "nieuw" als deze omgeving er nog geen heeft, of null als er niets te kiezen valt. */
  const eerste = (soort) => (open() ? data.dingen[soort]?.find((d) => d.nieuw && d.omgeving === open().id)?.id ?? "nieuw" : null);
  const nieuwOptie = (soort) => (eerste(soort) === "nieuw" ? `<option value="nieuw">${NIEUW[soort]}: ${esc(open().naam)}</option>` : "");
  async function thuis(soort) {
    const er = eerste(soort); if (er !== "nieuw") return er;
    const { id } = await api(`/api/omgevingen/${open().id}/thuis`, { method: "POST", body: { soort } }); await laad(); return id;
  }

  // ───────── De knop bovenin ─────────
  function teken() {
    // De server leest dit als er iets nieuws komt dat geen eigen plek heeft: een bestand, een notitie of een foto.
    document.cookie = `omgeving=${open()?.id ?? ""}; path=/; SameSite=Lax; max-age=${open() ? 31536000 : 0}`;
    const o = open(), html = o ? `${rondje(o)}<span>${esc(o.naam)}</span>` : `<i class="omg-stip alles"></i><span>Alles</span>`;
    for (const k of knoppen) { k.hidden = !meer(); if (k.dataset.html !== html) k.innerHTML = k.dataset.html = html; k.setAttribute("aria-label", `${o?.naam ?? "Alles"}, omgeving kiezen`); }
  }
  for (const k of knoppen) k.onclick = () => wissel();
  const kop = (titel) => `<div class="row"><h3 class="grow">${esc(titel)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  function venster(html) { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); }
  dialog.onclick = (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); };
  const probeer = async (werk) => { try { await werk(); } catch (err) { const p = $(".error"); if (dialog.open && p) p.textContent = err.message; else melding(err.message); } };
  const keuzes = (nu, alles) => `<ul class="files-acts">${[...(alles ? [{ id: "", naam: "Alles" }] : []), ...lijst()].map((o) => `<li><button type="button" class="meer-row" data-geen-icoon data-omg="${o.id}" aria-pressed="${String(o.id) === String(nu ?? "")}">${o.id ? beeld(o) : '<i class="omg-beeld"><i class="omg-stip alles"></i></i>'}<span class="grow">${o.id ? esc(o.naam) : "Alles"}</span>${String(o.id) === String(nu ?? "") ? icoon("vink") : ""}</button></li>`).join("")}</ul>`;
  function wissel() {
    venster(`${kop("Wat wil je zien?")}${keuzes(open()?.id, true)}<div class="row"><a class="link" href="#instellingen/omgevingen" data-close>Omgevingen instellen</a></div>`);
    $("ul").onclick = (e) => { const b = e.target.closest("[data-omg]"); if (b) { dialog.close(); void zet(b.dataset.omg || null).catch((err) => melding(err.message)); } };
  }
  /** Lukt een deel niet (zonder verbinding), dan ververst de rest toch: elk scherm zegt zelf wat er ontbreekt. */
  async function zet(id) {
    keuze = id ? Number(id) : null;
    try { localStorage.setItem(sleutel(), keuze ?? ""); } catch { /* dan onthoudt dit toestel het niet */ }
    teken(); delen.postvakken.kies("alle"); mailLijst.shut(); reloadMail();
    await reloadShared().catch(() => {}); delen.zoeken.wissel(); delen.verversen.alles();
  }
  async function laad() {
    const d = await api("/api/omgevingen").catch(() => null); if (d) data = d; // zonder verbinding: wat we al wisten
    keuze ??= Number(localStorage.getItem(sleutel())) || null; teken(); return data;
  }
  const neem = async (d) => { data = d; teken(); render(); delen.postvakken.teken(); reloadMail(); await reloadShared(); delen.verversen.alles(); };
  const stuur = async (method, pad, body) => neem(await api(`/api/omgevingen${pad}`, { method, body }));

  /** Eén ding (of een lijst met nummers) in een andere omgeving zetten, vanuit zijn eigen scherm. */
  function kiesVoor(soort, id, naam, nu, klaar = () => dialog.close(), uitleg) {
    if (delen.verplaatsen.kan(soort)) return delen.verplaatsen.kies(soort, id, { naam, nu: nu || null, klaar, uitleg });
    venster(`${kop(naam)}<p class="muted">In welke omgeving hoort dit?</p>${keuzes(nu ?? van(soort, id)?.id, false)}<p class="error" role="alert"></p>`);
    $("ul").onclick = (e) => { const b = e.target.closest("[data-omg]"); if (b) void probeer(async () => { await stuur("PUT", `/${b.dataset.omg}/dingen`, { soort, ids: [id].flat().map(Number) }); await klaar(); }); };
  }

  /** Bij een import: in welke omgeving alles komt. Eerst staat er wat er open staat. */
  function importKeuze(vak) {
    vak.hidden = !meer(); const kies = vak.querySelector("select"), nu = kies.value || String(open()?.id ?? lijst()[0]?.id ?? "");
    kies.innerHTML = lijst().map((o) => `<option value="${o.id}" ${String(o.id) === nu ? "selected" : ""}>${esc(o.naam)}</option>`).join("");
  }

  /**
   * Vóór het versturen: gaat er mail naar een zakelijk contact vanuit een privépostvak, dan vragen we eerst of dat klopt. Geeft "goed", "stop"
   * of het postvak waar het beter vanuit kan. Zonder zakelijk postvak valt er niets te kiezen en vragen we niets.
   */
  async function afzender(postvak, aan) {
    if (!meer() || delen.postvakken.vanAnder(postvak) || van("postvak", postvak)?.soort !== "prive") return "goed";
    const { anders } = await api("/api/omgevingen/afzender", { method: "POST", body: { postvak, aan } }).catch(() => ({})); if (!anders) return "goed";
    const o = vind(anders.omgeving), beter = delen.postvakken.afzenders().find((b) => van("postvak", b.id) === o); if (!beter) return "goed";
    return new Promise((klaar) => {
      venster(`${kop("Klopt de afzender?")}<p>${esc(`${anders.wie} hoort bij ${o.naam}, maar je schrijft vanuit ${van("postvak", postvak).naam}.`)}</p><div class="row omg-keuze"><button type="button" class="primary" data-geen-icoon data-uit="${beter.id}">${esc(`Versturen als ${beter.address}`)}</button><button type="button" class="ghost" data-geen-icoon data-uit="goed">Toch zo versturen</button></div>`);
      dialog.addEventListener("close", () => klaar(dialog.returnValue === "goed" ? "goed" : Number(dialog.returnValue) || "stop"), { once: true }); dialog.returnValue = "";
      $(".omg-keuze").onclick = (e) => { const b = e.target.closest("[data-uit]"); if (b) dialog.close(b.dataset.uit); };
    });
  }

  // ───────── Instellingen ─────────
  const naamVan = (soort, d) => (soort === "postvak" && d.id === me().id ? "Mijn postvak" : ZELF[`${soort}:${d.id}`] ?? d.naam);
  const inhoud = (o) => Object.keys(DING).flatMap((s) => (data.dingen[s] ?? []).filter((d) => d.omgeving === o.id).map((d) => naamVan(s, d)));
  let staat; // wat er nu staat: alleen iets nieuws tekenen, anders valt een tik weg die net onder je vinger ververst
  function render() {
    const html = `<h2>Omgevingen</h2>${lijst().length ? `<p class="muted">Wissel met de knop bovenin. Alleen jij ziet deze indeling.</p>
      <ul class="meer-group">${lijst().map((o) => `<li><button type="button" class="meer-row" data-geen-icoon data-open="${o.id}">${beeld(o)}<span class="grow">${esc(o.naam)}<small>${esc(inhoud(o).slice(0, 4).join(", ") || SOORT[o.soort])}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>
      <div class="row-actions"><button type="button" class="primary" data-nieuw>Nieuwe omgeving</button>${meer() ? '<button type="button" class="ghost" data-geen-icoon data-verplaats>Verplaatsen</button>' : ""}</div>
      ${data.terug ? `<p class="muted">${esc(`Alles uit ${data.terug.van} staat nu in ${data.terug.naar}.`)} <button type="button" class="link" data-geen-icoon data-terug>Terugzetten</button></p>` : ""}`
      : `<p>Houd werk en privé uit elkaar, met één inlog. Je mail, agenda's, taken, bestanden en foto's krijgen elk hun plek, en met één tik zie je alleen je werk, alleen privé of alles.</p>
      <div class="row-actions"><button type="button" class="primary" data-begin>Beginnen met Privé en Werk</button><button type="button" class="ghost" data-nieuw>Zelf kiezen</button></div>`}`;
    if (html !== staat) root.innerHTML = staat = html;
    void delen.verplaatsen.erbij(root);
  }
  root.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if ("begin" in b.dataset) void probeer(async () => { b.disabled = true; try { await stuur("POST", "/begin", {}); } finally { b.disabled = false; } });
    else if ("verplaats" in b.dataset) delen.verplaatsen.open(); else if ("terug" in b.dataset) void probeer(async () => { b.disabled = true; try { await terugzetten(); } finally { b.disabled = false; } });
    else if ("nieuw" in b.dataset) formulier(); else if (b.dataset.open) toon(vind(b.dataset.open));
  };
  async function toon(o) {
    const ruimte = (await api("/api/omgevingen/ruimte").catch(() => ({})))[o.id] ?? 0, n = Object.keys(DING).reduce((t, s) => t + (data.dingen[s] ?? []).filter((d) => d.omgeving === o.id).length, 0);
    const rij = (act, beeld, naam, sub, cls = "") => `<li><button type="button" class="meer-row ${cls}" data-act="${act}">${icoon(beeld)}<span class="grow">${naam}${sub ? `<small>${esc(sub)}</small>` : ""}</span></button></li>`;
    venster(`${kop(o.naam)}<ul class="files-acts">${rij("inhoud", "map", "Wat hoort erbij", n ? inhoud(o).slice(0, 3).join(", ") : "Nog niets")}${n && lijst().length > 1 ? rij("verhuis", "wissel", "Alles verplaatsen", "Naar een andere omgeving") : ""}${rij("samen", "personen", "Samen met anderen", "")}${rij("uren", "bel", "Meldingen", o.uren.aan ? `Van ${o.uren.van} tot ${o.uren.tot}` : "Altijd")}${rij("wijzig", "palet", "Naam en kleur", SOORT[o.soort])}${lijst().length > 1 ? rij("weg", "prullenbak", "Weghalen", "", "danger") : ""}</ul>${ruimte ? `<p class="muted">${esc(`Bestanden en foto's: ${bytes(ruimte)}`)}</p>` : ""}`);
    $("ul").onclick = (e) => { const a = e.target.closest("[data-act]")?.dataset.act; if (a) ({ inhoud: dingen, verhuis, samen: (x) => probeer(() => samen(x)), uren, wijzig: formulier, weg })[a](o); };
  }
  function formulier(o) {
    const kleur = o?.kleur ?? KLEUREN.map(([k]) => k).find((k) => !lijst().some((x) => x.kleur === k)) ?? KLEUREN[0][0], soort = o?.soort ?? "bedrijf";
    venster(`${kop(o ? "Naam en kleur" : "Nieuwe omgeving")}<form><label>Naam<input name="naam" required maxlength="40" autocomplete="off" value="${esc(o?.naam ?? "")}" placeholder="Bijvoorbeeld de naam van je bedrijf"></label>
      <label>Soort<select name="soort">${Object.entries(SOORT).map(([k, n]) => `<option value="${k}" ${k === soort ? "selected" : ""}>${n}</option>`).join("")}</select></label><p class="muted" data-uitleg></p>
      <fieldset class="kleuren"><legend>Kleur</legend>${KLEUREN.map(([k, n]) => `<label title="${n}"><input type="radio" name="kleur" value="${k}" aria-label="${n}" ${k === kleur ? "checked" : ""}><i style="background:${k}"></i></label>`).join("")}</fieldset>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">${o ? "Opslaan" : "Maken"}</button></div></form>`);
    const form = $("form"), f = form.elements, leg = () => { $("[data-uitleg]").textContent = UITLEG[f.soort.value]; }; leg(); f.soort.onchange = leg;
    form.onsubmit = (e) => { e.preventDefault(); void probeer(async () => {
      const body = { naam: f.naam.value, soort: f.soort.value, kleur: f.kleur.value || kleur };
      if (o) { await stuur("PATCH", `/${o.id}`, body); return dialog.close(); }
      const d = await api("/api/omgevingen", { method: "POST", body }); await neem(d); dingen(vind(d.id));
    }); };
  }
  // ───────── Alles in één keer naar een andere omgeving (src/omgevingen/verhuis.ts) ─────────
  const TEL = { postvak: "Postvakken", agenda: "Agenda's", takenlijst: "Takenlijsten", bestand: "Mappen en bestanden", adresboek: "Adresboeken", foto: "Foto's", album: "Albums", notitie: "Notities", telefoonmap: "Mappen op je telefoon", elders: "In een andere cloud of dienst", groep: "Groepen" };
  const terugzetten = async () => { await stuur("POST", "/terug", {}); melding("Alles staat weer waar het stond"); };
  async function verhuis(uit = open() ?? lijst()[0]) {
    const opties = (nu, zonder) => lijst().filter((o) => o !== zonder).map((o) => `<option value="${o.id}" ${o === nu ? "selected" : ""}>${esc(o.naam)}</option>`).join("");
    venster(`${kop("Alles verplaatsen")}<form><label>Van<select name="van">${opties(uit)}</select></label><label>Naar<select name="naar">${opties(null, uit)}</select></label>
      <p class="muted" data-wat>Laden…</p><label class="check" data-later><input type="checkbox" name="later" checked><span class="grow">Ook wat er later bij komt</span></label>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary" data-geen-icoon>Verplaatsen</button></div></form>`);
    const form = $("form"), f = form.elements, knop = $("form .primary");
    // Alleen uit je eerste omgeving: daar komt alles wat je nergens anders neerzet.
    const bij = () => probeer(async () => {
      const o = vind(f.van.value); $("[data-later]").hidden = !o.vast; knop.disabled = true; const t = await api(`/api/omgevingen/${o.id}/telling`); if (!form.isConnected || f.van.value !== String(o.id)) return;
      const er = Object.keys(TEL).filter((k) => t[k]); $("[data-wat]").textContent = er.length ? er.map((k) => `${TEL[k]}: ${t[k].toLocaleString()}`).join(", ") : "Hier staat nog niets."; knop.disabled = !er.length;
    });
    f.van.onchange = () => { f.naar.innerHTML = opties(vind(f.naar.value), vind(f.van.value)); void bij(); }; void bij();
    form.onsubmit = (e) => { e.preventDefault(); const van = vind(f.van.value), naar = vind(f.naar.value); knop.disabled = true; knop.textContent = "Bezig…"; void probeer(async () => {
      try { await stuur("POST", `/${van.id}/verhuis`, { naar: naar.id, later: van.vast && f.later.checked }); } finally { knop.disabled = false; knop.textContent = "Verplaatsen"; }
      dialog.close(); melding(`Alles uit ${van.naam} staat nu in ${naar.naam}`, terugzetten);
    }); };
  }
  /** Aanvinken wat erbij hoort. Wat je weghaalt, gaat naar je eerste omgeving. */
  function dingen(o) {
    const eerst = lijst().find((x) => x !== o), blok = (s) => { const rijen = data.dingen[s] ?? []; return rijen.length ? `<fieldset class="omg-dingen"><legend>${DING[s]}</legend>${rijen.map((d) => `<label class="check"><input type="checkbox" data-soort="${s}" value="${esc(d.id)}" ${d.omgeving === o.id ? "checked" : ""}><span class="grow">${esc(naamVan(s, d))}</span>${d.omgeving === o.id ? "" : `<small class="muted">${esc(vind(d.omgeving)?.naam ?? "")}</small>`}</label>`).join("")}</fieldset>` : ""; };
    venster(`${kop(`Wat hoort bij ${o.naam}?`)}<form><div class="omg-lijst">${Object.keys(DING).map(blok).join("")}</div>${eerst ? `<p class="muted">Haal je een vinkje weg, dan gaat het naar ${esc(eerst.naam)}.</p>` : ""}<p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Opslaan</button></div></form>`);
    if (!eerst) for (const v of dialog.querySelectorAll("[data-soort]")) v.disabled = true;
    $("form").onsubmit = (e) => { e.preventDefault(); void probeer(async () => {
      let d = null; const anders = [...dialog.querySelectorAll("[data-soort]")].filter((v) => v.checked !== (ding(v.dataset.soort, v.value).omgeving === o.id));
      for (const soort of Object.keys(DING)) for (const aan of [true, false]) {
        const ids = anders.filter((v) => v.dataset.soort === soort && v.checked === aan).map((v) => (["telefoonmap", "elders"].includes(soort) ? v.value : Number(v.value)));
        if (ids.length) d = await api(`/api/omgevingen/${aan ? o.id : eerst.id}/dingen`, { method: "PUT", body: { soort, ids } });
      }
      if (d) await neem(d); dialog.close();
    }); };
  }
  const DEELBAAR = { file: "Map", calendar: "Agenda", tasklist: "Takenlijst", album: "Album" };
  /** Wie hier meedoet: groepen, mensen uit je cloud en gasten van buiten. */
  async function samen(o) {
    const d = await api(`/api/omgevingen/${o.id}/samen`), rij = (attr, beeld, naam, sub) => `<li><button type="button" class="meer-row" ${attr}>${icoon(beeld)}<span class="grow">${esc(naam)}<small>${esc(sub)}</small></span>${icoon("rechts", "chev")}</button></li>`;
    const leeg = !d.groepen.length && !d.mensen.length;
    venster(`${kop(`Samen in ${o.naam}`)}${leeg ? "<p>Hier doet nog niemand mee.</p>" : ""}<p class="muted">Anderen zien alleen wat je met ze deelt, niet deze omgeving.</p>
      ${leeg ? "" : `<ul class="files-acts">${d.groepen.map((g) => rij(`data-groep="${g.id}"`, "personen", g.naam, g.leden.join(", ") || "Alleen jij")).join("")}${d.mensen.map((m) => `<li class="deel-rij"><span class="grow"><b>${esc(m.naam)}</b><small>${esc(m.gast ? `Gast, ziet ${m.dingen.join(", ")}` : `Ziet ${m.dingen.join(", ")}`)}</small></span></li>`).join("")}</ul>`}
      <div class="row omg-keuze">${me().gasten ? '<button type="button" class="primary" data-geen-icoon data-gast>Gast uitnodigen</button>' : ""}${me().owner ? '<button type="button" class="ghost" data-geen-icoon data-nieuwgroep>Nieuwe groep</button>' : ""}</div><p class="error" role="alert"></p>`);
    for (const b of dialog.querySelectorAll("[data-groep]")) b.onclick = () => { dialog.close(); void delen.groepen.open(Number(b.dataset.groep)); };
    const nieuw = $("[data-nieuwgroep]"); if (nieuw) nieuw.onclick = () => probeer(async () => { if (open() !== o) await zet(o.id); dialog.close(); await delen.groepen.nieuw(); });
    const g = $("[data-gast]"); if (g) g.onclick = () => gast(o, d.dingen);
  }
  /** Een partner van buiten: kies wat je deelt, of begin met een nieuwe map. Alleen dat ziet je gast. */
  function gast(o, dingen) {
    venster(`${kop("Gast uitnodigen")}<form><label>Wat deel je<select name="wat"><option value="">Een nieuwe map</option>${dingen.map((d, i) => `<option value="${i}">${esc(`${DEELBAAR[d.kind]}: ${d.naam}`)}</option>`).join("")}</select></label>
      <label data-map>Naam van de map<input name="naam" maxlength="100" value="${esc(o.naam)}" autocomplete="off"></label><p class="muted">Later kun je meer delen, met Delen bij een map, lijst, agenda of album.</p><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Verder</button></div></form>`);
    const f = $("form").elements, bij = () => { $("[data-map]").hidden = f.wat.value !== ""; }; bij(); f.wat.onchange = bij;
    $("form").onsubmit = (e) => { e.preventDefault(); void probeer(async () => {
      let ding = dingen[f.wat.value];
      if (f.wat.value === "") { const naam = f.naam.value.trim() || o.naam, m = await api("/api/bestanden/map", { method: "POST", body: { naam } }); ding = { kind: "file", id: m.id, naam }; await stuur("PUT", `/${o.id}/dingen`, { soort: "bestand", ids: [m.id] }); }
      dialog.close(); const album = ding.kind === "album";
      delen.gasten.nodigUit({ ...ding, samen: true, rechten: ["Alleen bekijken", album ? "Ook foto's toevoegen" : "Samen wijzigen"] }, () => void probeer(() => samen(o)));
    }); };
  }
  function uren(o) {
    const u = o.uren; let dagen = [...u.dagen];
    venster(`${kop(`Meldingen van ${o.naam}`)}<form><label class="switch"><input type="checkbox" name="aan" ${u.aan ? "checked" : ""}><span><b>Alleen op vaste tijden</b><small>De rest krijg je in één bericht als het weer mag.</small></span></label>
      <div class="stille-uren"><div class="row"><label>Van<input type="time" name="van" value="${u.van}" required></label><label>Tot<input type="time" name="tot" value="${u.tot}" required></label></div>
      <div class="dagen" role="group" aria-label="Op deze dagen">${DAGEN.map(([d, n]) => `<button type="button" class="ghost" data-geen-icoon data-dag="${d}" aria-pressed="${dagen.includes(d)}">${n}</button>`).join("")}</div></div>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Opslaan</button></div></form>`);
    const f = $("form").elements, bij = () => { $(".stille-uren").hidden = !f.aan.checked; }; bij(); f.aan.onchange = bij;
    $(".dagen").onclick = (e) => { const b = e.target.closest("[data-dag]"); if (!b) return; const n = Number(b.dataset.dag); dagen = dagen.includes(n) ? dagen.filter((x) => x !== n) : [...dagen, n]; b.setAttribute("aria-pressed", String(dagen.includes(n))); };
    $("form").onsubmit = (e) => { e.preventDefault(); void probeer(async () => { await stuur("PATCH", `/${o.id}`, { uren: { aan: f.aan.checked, van: f.van.value, tot: f.tot.value, dagen } }); dialog.close(); }); };
  }
  function weg(o) {
    const rest = lijst().filter((x) => x !== o);
    venster(`${kop(`${o.naam} weghalen`)}<form><p>Er gaat niets verloren. Alles wat hier stond, komt in een andere omgeving.</p><label>Waar moet het heen<select name="naar">${rest.map((x) => `<option value="${x.id}">${esc(x.naam)}</option>`).join("")}</select></label>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary danger">Weghalen</button></div></form>`);
    $("form").onsubmit = (e) => { e.preventDefault(); void probeer(async () => { const naar = Number(e.target.elements.naar.value); await stuur("DELETE", `/${o.id}`, { naar }); dialog.close(); }); };
  }

  return { lijst, vind, beeld, naamVan, neem, verhuis, dingen: (soort) => data.dingen[soort] ?? [], afzender, importKeuze, sluit: () => dialog.close(), laad, teken, zet, open, meer, hoort, van, stip, stipVan, regel, pad, eerste, nieuwOptie, thuis, kiesVoor, async show() { render(); await laad(); render(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (deel, naam) => { if (naam === "omgevingen") void deel.show(); } };
