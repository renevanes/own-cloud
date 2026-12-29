import { veegVlak } from "./gebaren.js";
import { vergrootFoto } from "/shared/vergroten.js";
import { icoon } from "/shared/iconen.js";
import { bestandRij, dag, kolomKoppen, soortVan, WEERGAVEN } from "./bestandrijen.js";
import { maakWeergavekiezer } from "/shared/weergavekiezer.js";
import { weergaveVan } from "/shared/weergavevan.js";
import { phoneScreen } from "./fold.js";
import { createDelen } from "./delen.js";
import { openComputer } from "./computer.js";
import { createScannen } from "./scannen.js";
import { createBewerken } from "./bewerken.js";
import { createOpslagplek } from "./opslagplek.js";
import { createBestandkeuze } from "./bestandkeuze.js";
import { createVersies } from "./versies.js";
import { NAAR_PDF } from "/shared/pdftekst.js";
import { LEESBAAR, leesDocument, toonDocument } from "/shared/leesdoc.js";
import { pdfLezer } from "/shared/pdflezer.js";
import { leesbalk } from "/shared/leesbalk.js";
import { createUitgepakt } from "./uitgepakt.js";
import { createElders } from "./elders.js";
import { kluisActies, kluisNoot, kluisRij, naarKluis } from "./kluisbij.js";
import { schermHoogte } from "/shared/schermhoogte.js";

/** Wat je nog kunt met een bestand waar een virus in zit. De rest heeft de inhoud nodig, en die gaat niet open. */
const MAG_OP_SLOT = ["vast", "rename", "move", "versions", "plek", "forget", "leave", "trash", "restore", "destroy"];

/** Bestanden: mappen en documenten in je cloud (src/bestanden), en wat bij een andere dienst blijft staan (elders.js). De map waarin je bent staat in het adres: #bestanden/12. */
export function createBestanden({ api, esc, me, offline, mailen, akkoord, bijlage, foto, afdrukken, omgevingen, papieren, tekenen, onkosten, kiesMap, bewaren, archief, gedrag, houdBij, chat, melding, virusscanner }) {
  const $ = (s, el = document) => el.querySelector(s), tab = $("#tab-bestanden"), list = $("#fileList"), pager = $("#filesPager"), busy = $("#filesBusy"), note = $("#filesNote");
  const st = { map: null, /** ergens anders: { bron, map } */ daar: null, trash: false, shared: false, from: null, invites: [], count: 0, q: "", page: 0, total: 0, items: [], path: [], days: 30 };
  let turn = 0, zoekDaar = "";

  // Telefoon: precies zoveel regels als er op het scherm passen, daarna een volgende bladzijde. Computer: een lange lijst mag.
  const beeld = weergaveVan({ id: "bestanden", weergaven: WEERGAVEN, standaard: "lijst", vast: () => gedrag().weergave() });
  const PAST = { lijst: [58, 12], compact: [47, 16], details: [84, 12] };
  function perPage() {
    if (!phoneScreen()) return 100;
    const hoog = schermHoogte() - 340, vorm = beeld.nu();
    if (vorm === "tegels") return Math.max(2, Math.floor(hoog / 142)) * Math.max(2, Math.floor((tab.clientWidth - 20) / 112)); // de maten in shared/bestanden.css
    return Math.min(PAST[vorm][1], Math.max(4, Math.floor(hoog / PAST[vorm][0])));
  }
  const url = (f, download) => f.data ? uitgepakt.adres(f) : f.adres ? f.adres + (download ? (f.adres.includes("?") ? "&" : "?") + "download=1" : "") : `/api/bestanden/${f.id}/inhoud/${encodeURIComponent(f.naam)}${download ? "?download=1" : ""}`;
  const kind = (f) => soortVan(f)[0];
  const go = (map) => { const to = "#bestanden" + (map ? "/" + map : ""); if (location.hash === to) show(map); else location.hash = to; };
  const say = (text) => { note.hidden = !text; note.textContent = text ?? ""; };

  async function load() {
    const mine = ++turn, p = new URLSearchParams({ sorteer: $("#filesSort").value, aantal: perPage(), vanaf: st.page * perPage(), ...(gedrag().is("mappen", "tussen") ? { tussen: "1" } : {}) });
    if (st.trash) p.set("prullenbak", "1"); else if (st.q) p.set("q", st.q); else if (st.map) p.set("map", st.map);
    let r, rijen = "";
    try {
      // Zoek je in je cloud, dan zeggen we erbij waar elders ook iets gevonden is.
      if (st.daar) r = await daar.haal(st.daar, st.q, p);
      else [r, rijen] = await Promise.all([api(st.shared ? "/api/bestanden/gedeeld" : "/api/bestanden?" + p), st.shared ? daar.vanMensen() : st.trash || st.page || (st.map && !st.q) ? "" : daar.rijen(st.q)]);
      if (st.shared) r = { ...r, totaal: r.items.length, pad: [], items: r.items.slice(st.page * perPage(), (st.page + 1) * perPage()) };
    }
    catch (err) {
      if (mine !== turn) return;
      if (err.status === 404 && (st.map || st.daar)) return go(null); // map is intussen weg
      list.innerHTML = `<li class="files-empty">${esc(err.message)}</li>`; pager.hidden = true; return;
    }
    if (mine !== turn) return;
    if (!r.items.length && st.page) { st.page--; return load(); }
    Object.assign(st, { items: r.items, total: r.totaal, path: r.pad, days: r.bewaarDagen, offline: !!r.offline, from: r.van ?? null, ziet: !!r.ziet, count: r.gedeeld ?? 0, invites: r.uitnodigingen ?? [], rijen: r.rijen ?? rijen, uitleg: r.uitleg ?? "", kluis: r.kluis ?? null, kluismap: r.kluismap ?? null, bron: r.bron ?? null, label: !!r.vertrouwelijk });
    draw();
    const before = st.items.map((f) => offline.has(f.id)).join(); offline.kept().then(() => { if (mine === turn && before !== st.items.map((f) => offline.has(f.id)).join()) draw(); }).catch(() => {});
  }

  function draw() {
    const here = st.path.at(-1), top = !here && !st.daar && !st.trash && !st.shared && !st.offline && !st.q;
    $("#filesTitle").textContent = st.shared ? "Gedeeld met mij" : st.daar && !here ? "Bestanden elders" : st.offline ? "Offline bewaard" : st.trash ? "Prullenbak" : here?.name ?? "Bestanden";
    $("#filesUp").hidden = !st.trash && !st.shared && !st.daar && !here;
    $("#filesComputer").hidden = !top || phoneScreen();
    $("#filesTrash").hidden = st.trash || st.shared || !!st.daar || st.offline || !!here; $("#filesEmpty").hidden = !st.trash || !st.total;
    $("#filesNew").hidden = $("#filesUpload").hidden = !canAdd(); $("#filesScan").hidden = !canAdd() || !!st.daar; $(".files-tools", tab).hidden = st.trash || st.shared || !!st.daar && !st.daar.bron;
    // Kruimels: alleen nuttig als je dieper dan één map zit.
    $("#filesPath").innerHTML = st.path.length > 1 && !st.q ? [st.from ? { id: "gedeeld", name: "Gedeeld met mij" } : { id: "", name: "Bestanden" }, ...st.path.slice(0, -1)].map((p) => `<a href="#bestanden${p.id ? "/" + p.id : ""}">${esc(p.name)}</a>`).join(icoon("rechts", "klein")) : "";
    say(st.offline ? "Geen verbinding met je cloud. Dit zijn de bestanden die je hier hebt bewaard." : st.from ? `Van ${st.from.naam}.${st.from.schrijven ? "" : " Je kunt hier alleen kijken."}${st.from.ziet ? ` ${st.from.naam} ziet wanneer je iets opent.` : ""}` : st.shared && st.ziet ? "Wie iets met je deelt, ziet wanneer je het opent." : st.trash && st.total ? `Na ${st.days} dagen gaat het vanzelf definitief weg.` : st.label ? "Alles in deze map is vertrouwelijk." : "");
    if (st.uitleg || st.kluismap) { note.hidden = false; note.innerHTML = st.uitleg || kluisNoot(st.kluismap); }
    const extra = top && !st.page && st.count ? `<li><button type="button" class="file-row" data-shared><span class="tegel map">${icoon("personen")}</span><span class="grow"><b>Gedeeld met mij</b><small>Van anderen</small></span></button></li>`
      : st.invites.map((v) => `<li class="deel-rij"><span class="grow"><b>${esc(v.naam)}</b><small>${esc(v.eigenaar)} wil dit met je delen</small></span><button type="button" class="ghost" data-nee="${esc(v.id)}">Nee</button><button type="button" class="primary" data-ja="${esc(v.id)}">Aannemen</button></li>`).join(""), nog = (st.page || st.offline ? "" : kluisRij(st.kluis, st.q, esc)) + extra + (st.page ? "" : st.rijen ?? "");
    const vorm = beeld.nu(), o = { vorm, beeld: !st.offline && gedrag().is("voorbeeld", "ja"), regel: gedrag().alles().regel, weg: st.trash };
    kiezer.toon(vorm); list.dataset.aanzicht = vorm;
    list.innerHTML = nog + (st.items.length && vorm === "details" && !phoneScreen() && !st.trash && !st.shared ? kolomKoppen($("#filesSort").value) : "") + (st.items.map((f, i) => bestandRij(f, i, esc, { ...o, stip: omgevingen().stipVan(f.omgeving),
      extra: [f.eigenaar ? `van ${esc(f.eigenaar)}` : "", f.vertrouwelijk && (f.vertrouwelijk.eigen || st.q) ? "vertrouwelijk" : "", f.gedeeld ? "gedeeld" : "", f.virus?.slot ? "op slot" : f.virus ? "kijk uit" : "", st.q && !st.offline ? "in " + esc(f.in || "Bestanden") : "", offline.has(f.id) && !st.offline ? "offline bewaard" : ""].filter(Boolean) })).join("")
      || (st.rijen && (st.q || st.daar || st.shared) ? "" : `<li class="files-empty">${icoon(st.trash ? "prullenbak" : st.q ? "zoek" : "map")}${st.trash ? "De prullenbak is leeg." : st.shared ? "Er is nu niets met je gedeeld." : st.q ? "Niets gevonden." : st.map || st.daar ? "Deze map is leeg." : `Nog geen bestanden. Tik op Uploaden${phoneScreen() ? "" : " of sleep ze hierheen"}.`}</li>`));
    if (st.invites.length && !st.items.length) $(".files-empty", list)?.remove();
    const pages = Math.ceil(st.total / perPage());
    keuze.teken(); pager.hidden = pages < 2; $("span", pager).textContent = `${st.page + 1} van ${pages}`;
    $('[data-blad="-1"]', pager).disabled = !st.page; $('[data-blad="1"]', pager).disabled = st.page >= pages - 1;
  }

  // ───────── Vensters ─────────

  const dialog = document.createElement("dialog"); dialog.className = "dlg files-dlg"; document.body.append(dialog);
  function open(html) {
    dialog.innerHTML = html; if (!dialog.open) dialog.showModal();
    dialog.onclick = (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); };
  }
  /** Staat het in het archief en niet op je server, dan kan het zijn dat je het eerst moet terughalen (archief.js). */
  const uitArchief = (f) => !f.isMap && !!f.opslag?.ver && !!(f.opslag.wijze || f.opslag.komt);
  const share = createDelen({ api, esc, me, dialog, open, changed: () => load() });
  const daar = createElders({ api, esc, dialog, open, stip: (o) => omgevingen().stipVan(o), kiesMap });
  const opslagplek = createOpslagplek({ api, esc, dialog, open, klaar: () => load() });
  const versies = createVersies({ api, esc, dialog, open, changed: () => { closeViewer(); load(); } });
  /** Een vraag met één tekstveld. `save` mag een fout geven; die komt onder het veld te staan. */
  function ask(title, label, value, button, save) {
    open(`<form><h3>${esc(title)}</h3><label>${esc(label)}<input name="v" required maxlength="200" autocomplete="off" value="${esc(value)}"></label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">${esc(button)}</button></div></form>`);
    const f = $("form", dialog), input = f.elements.v, dot = value.lastIndexOf(".");
    input.focus(); input.setSelectionRange(0, dot > 0 ? dot : value.length);
    f.onsubmit = async (e) => { e.preventDefault(); try { await save(input.value); dialog.close(); load(); } catch (err) { $(".error", f).textContent = err.message; } };
  }

  /** Een foto of plaatje bewerken: dezelfde bewerker als bij Foto's. Ook wat de browser zelf niet kent (HEIC, TIFF) laat de server zien. */
  const FOTO = /\.(jpe?g|png|webp|avif|bmp|tiff?|heic|heif)$/i, bewerkbaar = (f) => !f.isMap && !f.data && !f.adres && !st.offline && !st.trash && st.from?.schrijven !== false && FOTO.test(f.naam);
  const bewerkFoto = (f) => foto(f, (r) => { load(); if (viewer.open) view({ ...f, ...r, v: Date.now() }); });

  function mail(f) { dialog.close(); if (!viewer.open) return mailen(f); addEventListener("popstate", () => mailen(f), { once: true }); return closeViewer(); }

  function actions(f) {
    if (f.data) return uitgepakt.bewaar(f);
    if (f.elders) return daar.acties(f, { downloaden: url(f, true), mailen: mail, vraag: ask, klaar: () => { closeViewer(); load(); }, hier: st.daar && !st.q ? st.daar.map ?? "" : undefined });
    if (f.acties) return f.acties(f); // uit een ander onderdeel, zoals een gesprek in Chat
    if (f.adres) return bijlage(f);
    const act = (id, icon, label, cls = "") => `<li><button type="button" class="meer-row ${cls}" data-act="${id}">${icoon(icon)}<span class="grow">${label}</span></button></li>`;
    const label = (f) => (f.vertrouwelijk && !f.vertrouwelijk.eigen ? "" : act("label", "beveiligd", f.vertrouwelijk ? "Niet meer vertrouwelijk" : "Vertrouwelijk maken<small>Dan gaat het niet zomaar naar buiten</small>"));
    open(`<div class="row"><h3 class="grow">${esc(f.naam)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>${virusscanner().zin(f.virus)}
      ${f.vertrouwelijk?.map ? `<p class="muted">Vertrouwelijk, want het zit in de map ${esc(f.vertrouwelijk.map)}.</p>` : ""}<ul class="files-acts">${st.trash ? act("restore", "herhaal", "Terugzetten") + act("destroy", "prullenbak", "Definitief verwijderen", "danger") : [
        f.kluis ? "" : f.isMap ? (st.offline ? "" : `<li><a class="meer-row" href="/api/bestanden/${f.id}/zip" download="${esc(f.naam)}.zip" data-close>${icoon("download")}<span class="grow">Alles downloaden</span></a></li>`) : `<li><a class="meer-row" href="${esc(url(f, true))}" download="${esc(f.naam)}" data-close>${icoon("download")}<span class="grow">Downloaden</span></a></li>`,
        f.isMap || st.offline ? "" : act("mail", "mail", "Mailen"),
        f.soort === "application/pdf" && !st.offline && me()?.onderdelen?.includes("pdf") ? act("pdf", "schrijf", "Bladzijden, tekst en handtekening") : !f.isMap && !st.offline && NAAR_PDF.test(f.naam) && me()?.onderdelen?.includes("pdf") ? act("pdf", "tekst", "Pdf van maken") : "",
        f.isMap || st.offline || st.shared || st.from ? "" : papieren().actie(act) + onkosten().actie(act, f.naam), f.kluis || st.kluismap || st.offline || st.shared || st.from ? "" : tekenen().actie(act, f),
        !st.offline && !f.kluis && (f.gedeeld || st.shared || st.from) ? chat().actie(act) : "",
        bewerkbaar(f) ? act("foto", "weergave", "Foto bewerken") : "",
        f.isMap || !offline.can() ? "" : offline.has(f.id) ? act("forget", "offline", "Niet meer offline bewaren") : act("keep", "offline", "Offline bewaren"),
        st.offline || st.trash || !(st.shared || f.map === null) ? "" : omgevingen().regel("bestand", f.id, f.omgeving),
        st.offline || st.trash || st.shared || f.map === null || st.from || !omgevingen().meer() ? "" : act("omgeving", "wissel", "Naar een andere omgeving"),
        ...(st.offline || st.from?.schrijven === false ? [] : st.shared ? [f.beheer ? act("share", "delen", "Delen") + label(f) : "", f.delen ? act("leave", "sluit", "Niet meer met mij delen", "danger") : ""] : [st.from && !st.from.beheer || f.kluis || st.kluismap ? "" : act("share", "delen", "Delen") + label(f), act("rename", "schrijf", "Naam wijzigen"), f.isMap ? "" : act("versions", "klok", "Oude versies"), st.from ? "" : act("plek", "opslag", "Waar het bewaard wordt") + (f.kluis || st.kluismap ? "" : f.opslag?.wijze ? act("eruit", "terugdraai", "Uit het archief halen") : act("archief", "archief", "Archiveren")) + (f.isMap && f.opslag?.wijze === "diep" ? act("haal", "ophalen", "Alles erin terughalen") : ""), bewerken.kanSjabloon(f) ? act("template", "kopieer", "Bewaren als sjabloon") : "", f.isMap || !me().onderdelen?.includes("team") ? "" : act("akkoord", "goed", "Akkoord vragen"), act("move", "map-in", "Verplaatsen"), st.from && !st.from.beheer || f.kluis || st.kluismap ? "" : act("vast", "slot", "Vastzetten tot een datum"), st.from || st.kluismap ? "" : kluisActies(f, me()?.onderdelen?.includes("formulieren")), !mag() || viewer.open || !kiesbaar(f) ? "" : act("kies", "taken", "Meer tegelijk kiezen"), act("trash", "prullenbak", "Naar de prullenbak", "danger")])].join("")}</ul><p class="error" role="alert"></p>`);
    if (f.virus?.slot) for (const li of dialog.querySelectorAll(".files-acts > li")) if (!MAG_OP_SLOT.includes(li.firstElementChild.dataset.act)) li.remove();
    $("ul", dialog).onclick = async (e) => {
      const l = e.target.closest("a[download]"); if (l && !l.dataset.mag && uitArchief(f)) { e.preventDefault(); e.stopPropagation(); if (!await archief().opent(f)) return dialog.close(); l.dataset.mag = "1"; return l.click(); }
      const a = e.target.closest("[data-act]")?.dataset.act; if (!a) return;
      try {
        if (a === "rename") return ask("Naam wijzigen", "Nieuwe naam", f.naam, "Opslaan", (naam) => api(`/api/bestanden/${f.id}`, { method: "PATCH", body: { naam } }));
        if (a === "move") return move(f, st.from ? st.path[0].id : null);
        if (a === "share") return share({ ...f, soort: undefined, van: f.eigenaar ?? st.from?.naam });
        if (a === "label") {
          const r = await api(`/api/bestanden/${f.id}/label`, { method: "PUT", body: { vertrouwelijk: !f.vertrouwelijk } }); f.vertrouwelijk = r.vertrouwelijk; dialog.close(); await load();
          return say(!r.vertrouwelijk ? `${f.naam} is niet meer vertrouwelijk.` : r.stil === 1 ? `${f.naam} is nu vertrouwelijk. De link die er al was, werkt niet meer.` : r.stil ? `${f.naam} is nu vertrouwelijk. ${r.stil} links die er al waren, werken niet meer.` : `${f.naam} is nu vertrouwelijk.`);
        }
        if (a === "omgeving") { dialog.close(); return omgevingen().kiesVoor("bestand", f.id, f.naam, f.map === null || st.shared ? f.omgeving : null, load, f.isMap ? "map" : undefined); }
        if (a === "inzien") { dialog.close(); return go(f.id); }
        if (a === "versions") return versies(f);
        if (a === "plek") return opslagplek(f);
        if (a === "archief") { await archief().kies([f], closeViewer); return dialog.close(); }
        if (a === "eruit") { await archief().eruit(f, closeViewer); return dialog.close(); }
        if (a === "haal") { await archief().haal(f, () => {}); return dialog.close(); }
        if (a === "kies") { dialog.close(); return keuze.wissel(st.items.indexOf(f)); }
        if (a === "vast") { await bewaren().vastzetten(f); return dialog.close(); }
        if (a === "template") { await bewerken.alsSjabloon(f, url(f)); dialog.close(); await load(); return say("Staat bij je sjablonen. Je kiest het bij Nieuw."); }
        if (a === "akkoord") { await akkoord(f); return dialog.close(); }
        if (a === "tekenen") { const naar = () => tekenen().met(f.id).catch((err) => say(err.message)); dialog.close(); if (!viewer.open) return naar(); addEventListener("popstate", naar, { once: true }); return closeViewer(); }
        if (a === "onkosten") { await onkosten().zetErin({ bestand: f.id }); return dialog.close(); }
        if (a === "papier") { await papieren().zetErin({ bestand: f.id }); return dialog.close(); }
        if (a === "mail") return mail(f);
        if (a === "chat") { const naar = () => chat().open({ over: "bestand", ding: f.id }); dialog.close(); if (!viewer.open) return naar(); addEventListener("popstate", naar, { once: true }); return closeViewer(); }
        if (a === "pdf") { const naar = () => { location.hash = `deel/pdf/${f.id}`; }; dialog.close(); if (!viewer.open) return naar(); addEventListener("popstate", naar, { once: true }); return closeViewer(); }
        if (a === "foto") { await bewerkFoto(f); return dialog.close(); }
        if (a === "leave") { await api(`/api/sharing/${f.delen}`, { method: "DELETE" }); dialog.close(); return load(); }
        if (a === "keep") return keep(f);
        if (a === "forget") { await offline.drop(f.id); dialog.close(); return load(); }
        if (a === "destroy" && !confirm(`${f.naam} definitief verwijderen?`)) return;
        if (a === "restore") await api(`/api/bestanden/${f.id}/terugzetten`, { method: "POST", body: {} });
        else await api(`/api/bestanden/${f.id}`, { method: "DELETE" });
        dialog.close(); closeViewer(); load();
      } catch (err) { $(".error", dialog).textContent = err.message; }
    };
  }

  /** Een kopie op dit apparaat, om ook zonder verbinding te openen. */
  async function keep(f) {
    const bar = $(".error", dialog); bar.className = "muted"; bar.textContent = "Wordt bewaard…";
    try { await offline.keep(f, (p) => { bar.textContent = `Wordt bewaard… ${Math.min(100, Math.round(p * 100))}%`; }); dialog.close(); draw(); }
    catch (err) { bar.className = "error"; bar.textContent = err.message; }
  }

  /** Blader naar de map waar het heen moet. */
  async function move(f, to = null) {
    let r;
    try { r = await api("/api/bestanden?" + new URLSearchParams({ mappen: 1, aantal: 200, ...(to ? { map: to } : {}) })); } catch (err) { $(".error", dialog).textContent = err.message; return; }
    const here = r.pad.at(-1), top = st.from && r.pad.length < 2, up = r.pad.at(-2)?.id ?? null;
    open(`<h3>${esc(f.naam)} verplaatsen</h3><p class="files-where">${here && !top ? `<button type="button" class="ghost icoonknop" data-up aria-label="Terug">${icoon("links")}</button>` : ""}<b>${esc(here?.name ?? "Bestanden")}</b></p>
      <ul class="files-acts kies">${r.items.filter((m) => m.id !== f.id).map((m) => `<li><button type="button" class="meer-row" data-map="${m.id}">${icoon("map")}<span class="grow">${esc(m.naam)}</span>${icoon("rechts", "chev")}</button></li>`).join("") || `<li class="files-empty">Hier zijn geen mappen.</li>`}</ul>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button type="button" class="primary" data-here ${(f.map ?? null) === to ? "disabled" : ""}>Hierheen</button></div>`);
    $("ul", dialog).onclick = (e) => { const m = e.target.closest("[data-map]"); if (m) move(f, Number(m.dataset.map)); };
    $("[data-up]", dialog)?.addEventListener("click", () => move(f, up));
    $("[data-here]", dialog).onclick = async () => { try { await api(`/api/bestanden/${f.id}`, { method: "PATCH", body: { map: to } }); dialog.close(); closeViewer(); load(); } catch (err) { $(".error", dialog).textContent = err.message; } };
  }

  // ───────── Bekijken ─────────

  const viewer = document.createElement("dialog"); viewer.className = "viewer"; viewer.id = "fileViewer";
  viewer.innerHTML = `<div class="viewer-bar"><span class="grow files-name" data-titel></span><button type="button" class="ghost" data-bewerk hidden></button><a class="ghost btn icoonknop" data-download aria-label="Downloaden">${icoon("download")}</a><button type="button" class="ghost icoonknop" data-more aria-label="Meer">${icoon("puntjes")}</button><button type="button" class="ghost icoonknop" data-shut aria-label="Sluiten">${icoon("sluit")}</button></div><div class="viewer-media"></div>`;
  document.body.append(viewer);
  let shown = null, pdf = null, balk = null;
  // De terugknop van de telefoon sluit eerst het bestand, daarna pas de map.
  function closeViewer() { if (viewer.open) history.back(); }
  const bewerken = createBewerken({ api, esc, me, viewer, sluit: closeViewer, klaar: () => load() });
  const uitgepakt = createUitgepakt({ api, esc, open, dialog, view, klaar: () => load() });
  window.addEventListener("popstate", () => { if (viewer.open && !bewerken.houTegen() && !uitgepakt.terug()) viewer.close(); });
  viewer.addEventListener("cancel", (e) => { e.preventDefault(); closeViewer(); });
  const stopLezen = () => { balk?.(); balk = null; bewerken.stop(); pdf?.dicht(); pdf = null; };
  viewer.addEventListener("close", () => { shown = null; stopLezen(); uitgepakt.leeg(); $(".viewer-media", viewer).innerHTML = ""; });
  vergrootFoto($(".viewer-media", viewer)); veegVlak($(".viewer-media", viewer), { omlaag: () => { if ($(".viewer-media > img", viewer)) closeViewer(); } });
  $("[data-shut]", viewer).onclick = closeViewer; $("[data-more]", viewer).onclick = () => actions(shown);

  async function view(f, meteen = false) {
    if (f.dicht || f.virus?.slot) return actions(f);
    if (uitArchief(f) && !await archief().opent(f)) return;
    const box = $(".viewer-media", viewer), src = url(f);
    shown = f; $(".files-name", viewer).textContent = f.naam;
    const dl = $("[data-download]", viewer); dl.href = url(f, true); dl.download = f.naam;
    box.className = "viewer-media";
    if (!viewer.open) { viewer.showModal(); history.pushState({ bestand: f.id }, ""); }
    const failed = (text) => { if (shown === f) box.innerHTML = `<div class="files-geen">${icoon(kind(f))}<p>${esc(text)}</p>${virusscanner().zin(f.virus)}<a class="btn primary" href="${esc(url(f, true))}" download="${esc(f.naam)}">Downloaden</a></div>`; if (f.id && !f.data && !f.adres && !f.elders && !st.offline) void archief().opent(f); };
    stopLezen();
    if (f.elders) {
      box.innerHTML = `<div class="files-geen" role="status">${icoon(kind(f))}<p>Wordt opgehaald…</p></div>`;
      try { await daar.klaar(f); } catch (err) { if (shown === f) $("p", box).textContent = err.message; return; }
      if (shown !== f) return; box.innerHTML = "";
    }
    const lezen = (vel) => { if (shown === f && vel) balk = leesbalk(viewer, vel, f.naam); };
    if (bewerken.kan(f) && await bewerken.toon(f, box, { meteen, lezen: url(f), alleenKijken: st.offline || !!(f.adres || f.data) })) return lezen($(".vel, pre", box));
    if (/^image/.test(f.soort) || f.beeldAdres || (FOTO.test(f.naam) && f.id && !f.adres)) {
      const plaat = new Image(), server = f.beeldAdres ?? (f.id && !f.data && !f.adres && !st.offline && `/api/bestanden/${f.id}/beeld`); plaat.alt = f.naam; box.replaceChildren(plaat);
      plaat.onerror = () => { if (server && !plaat.src.endsWith(server)) plaat.src = server; else failed("Deze afbeelding kan hier niet worden getoond."); }; plaat.src = /^image/.test(f.soort) ? src + (f.v ? `?v=${f.v}` : "") : server;
      if (bewerkbaar(f)) { const k = $("[data-bewerk]", viewer); k.hidden = false; k.textContent = "Bewerken"; k.onclick = () => bewerkFoto(f).catch((err) => failed(err.message)); }
    }
    else if (/^(video|audio)/.test(f.soort)) { const t = f.soort.slice(0, 5); box.innerHTML = `<${t} src="${esc(src)}" controls autoplay playsinline></${t}>`; }
    else if (f.soort === "application/pdf") {
      if (navigator.pdfViewerEnabled) box.innerHTML = `<iframe src="${esc(src)}" title="${esc(f.naam)}"></iframe>`;
      else try { const l = await pdfLezer({ venster: viewer, box, bron: f.data ? { data: f.data } : { url: src }, titel: f.naam, afdrukken, weg: () => shown !== f }); if (shown === f) pdf = l; else l?.dicht(); } // een WebView (de app) kan zelf geen pdf tonen
      catch { failed("Deze pdf kan hier niet worden getoond."); }
    } else if (f.soort === "text/plain" && f.grootte < 1e6) {
      try { const r = f.data ? new Response(f.data) : await fetch(src); if (!r.ok) throw new Error(); const text = await r.text(); if (shown !== f) return; box.innerHTML = "<pre></pre>"; $("pre", box).textContent = text; box.classList.add("papier"); lezen($("pre", box)); }
      catch { failed("Dit bestand kon niet worden opgehaald."); }
    } else if (LEESBAAR.test(f.naam) && f.grootte < 40e6) {
      box.textContent = "Laden…";
      try {
        const r = f.data ? new Response(f.data) : await fetch(src); if (!r.ok) throw new Error("Dit bestand kon niet worden opgehaald."); const d = await leesDocument(await r.arrayBuffer(), f.naam, { beelden: true }); if (shown !== f) return;
        box.className = "viewer-media papier"; box.innerHTML = `<article class="leesdoc"></article>`; toonDocument(d, box.firstChild, (b) => uitgepakt.kijk(b, f).catch((err) => failed(err.message))); lezen(box.firstChild);
      } catch (err) { failed(err.message); }
    } else failed("Dit soort bestand kun je hier niet bekijken. Download het om het te openen.");
  }

  // ───────── Uploaden ─────────

  const queue = []; let running = null;
  async function send(file, map, onProgress) {
    if (map?.bron) return stuur(file, daar.uploadAdres(map, queue[1]?.map === map), onProgress); // in een map uit een andere cloud
    const naar = "/api/bestanden/upload" + (map ? "?map=" + map : "");
    // Weten we dat je cloud weg is, of hoort het bij een map die hij nog niet kent, dan wacht het bestand hier.
    if ((map < 0 || await offline.weg()) && await offline.wachten(file, naar)) return { wacht: true };
    try { return await stuur(file, naar, onProgress); }
    catch (err) { if (err.weg && await offline.wachten(file, naar)) return { wacht: true }; throw err; }
  }
  function stuur(file, naar, onProgress) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest(), fd = new FormData();
      fd.append("lastModified", String(file.lastModified)); fd.append("file", file, file.name);
      x.open("POST", naar);
      x.upload.onprogress = (e) => onProgress(e.loaded / Math.max(1, e.total));
      x.onerror = () => reject(Object.assign(new Error("De verbinding viel weg. Kies het bestand opnieuw."), { weg: true })); x.onabort = () => reject(Object.assign(new Error("Gestopt"), { stopped: true }));
      x.onload = () => {
        let r; try { r = JSON.parse(x.responseText); } catch { r = { geen: true }; }
        if (r.uncertain) resolve({ later: true }); // staat er, alleen loopt de tweede kopie van een groot bestand nog
        else if (x.status !== 200) reject(Object.assign(new Error(r.error || "Uploaden lukte niet"), { weg: x.status >= 502 && !!r.geen })); else r[0]?.fout ? reject(new Error(r[0].fout)) : resolve(r[0] ?? {});
      };
      running.xhr = x; x.send(fd);
    });
  }
  async function upload(files, map = st.daar ?? st.map) {
    queue.push(...[...files].map((f) => ({ file: f.file ?? f, map: f.file ? f.map : map })));
    if (running || !queue.length) return;
    running = {}; let done = 0, double = 0, wacht = 0; const errors = [], bij = new Set();
    const total = () => done + double + wacht + errors.length + queue.length;
    busy.hidden = false; busy.innerHTML = `<span class="grow"></span><button type="button" class="ghost">Stoppen</button><i class="bar"><i></i></i>`;
    $("button", busy).onclick = () => { queue.length = 0; running?.xhr?.abort(); };
    while (queue.length) {
      const { file, map: target } = queue[0], n = done + double + wacht + errors.length + 1;
      $("span", busy).textContent = `${file.name}${total() > 1 ? ` (${n} van ${total()})` : ""}`;
      try { const r = await send(file, target, (p) => { $(".bar i", busy).style.width = `${Math.round(p * 100)}%`; }); queue.shift(); if (r.wacht) wacht++; else if (r.dubbel) double++; else { done++; bij.add(target?.bron ? daar.vanWie(target.bron) : ""); } }
      catch (err) { if (err.stopped) break; queue.shift(); errors.push(`${file.name}: ${err.message}`); }
      if (target === (st.daar ?? st.map) && !st.trash) load();
    }
    running = null;
    busy.innerHTML = `<span class="grow">${esc([!done ? "" : bij.size === 1 && !bij.has("") ? `${done} ${done === 1 ? "bestand staat" : "bestanden staan"} nu bij ${[...bij][0]}.` : `${done} ${done === 1 ? "bestand staat" : "bestanden staan"} in je cloud.`, double ? `${double} ${double === 1 ? "stond" : "stonden"} er al.` : "", wacht ? (wacht === 1 ? "Het bestand gaat naar je cloud zodra er verbinding is." : `${wacht} bestanden gaan naar je cloud zodra er verbinding is.`) : "", ...errors.slice(0, 3)].filter(Boolean).join(" ") || "Gestopt.")}</span><button type="button" class="ghost">Sluiten</button>`;
    $("button", busy).onclick = () => { busy.hidden = true; };
    if (!errors.length) { const now = busy.firstElementChild; setTimeout(() => { if (busy.firstElementChild === now) busy.hidden = true; }, 6000); }
    load();
  }

  /** Gesleept vanaf de computer: ook hele mappen, met alles erin. */
  async function dropped(entries, map) {
    const out = [];
    const walk = async (entry, target) => {
      if (entry.isFile) { out.push({ file: await new Promise((ok, no) => entry.file(ok, no)), map: target }); return; }
      const naar = target?.bron ? { bron: target.bron, map: (await daar.nieuweMap(target, entry.name, true)).ding } : (await api("/api/bestanden/map", { method: "POST", body: { naam: entry.name, map: target, hergebruik: true, hier: true } })).id, reader = entry.createReader();
      for (;;) { const some = await new Promise((ok, no) => reader.readEntries(ok, no)); if (!some.length) break; for (const e of some) await walk(e, naar); }
    };
    for (const e of entries) await walk(e, map);
    return out;
  }
  const canAdd = () => !st.trash && !st.shared && !st.offline && (st.daar ? !!st.bron?.schrijven : st.from?.schrijven !== false);
  tab.addEventListener("dragover", (e) => { if (canAdd()) { e.preventDefault(); tab.classList.add("over"); } });
  tab.addEventListener("dragleave", (e) => { if (!tab.contains(e.relatedTarget)) tab.classList.remove("over"); });
  tab.addEventListener("drop", async (e) => {
    e.preventDefault(); tab.classList.remove("over"); if (!canAdd()) return;
    const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    try { upload(await dropped(entries, st.daar ?? st.map)); } catch (err) { say(err.message); }
    load();
  });

  // ───────── Knoppen ─────────

  const kiezer = maakWeergavekiezer({ knop: $("#filesWeergave"), id: "filesWeergaveDlg", weergaven: WEERGAVEN, meer: { href: "#instellingen/bestandengedrag", tekst: "Instellingen van Bestanden" } });
  $("#filesWeergave").onclick = () => kiezer.kies(beeld.nu(), (w) => { beeld.kies(w); st.page = 0; load(); });
  /** Je volgorde van Hoe Bestanden werkt, tot je op het scherm zelf iets anders kiest. */
  let volgorde = null; const zetVolgorde = () => { const s = gedrag().alles().sorteer; if (s !== volgorde) $("#filesSort").value = volgorde = s; };
  // Lukt een klein voorbeeld niet, dan het icoon. Een fout bij een plaatje borrelt niet op, dus hier al bij het afdalen.
  list.addEventListener("error", (e) => { const t = e.target.closest?.(".tegel.beeld"); if (t) { t.className = "tegel tint"; t.style.setProperty("--tint", soortVan(st.items[t.closest("[data-open]").dataset.open])[1]); t.innerHTML = icoon("foto"); } }, true);

  $("#filesInput").onchange = (e) => { upload(e.target.files); e.target.value = ""; };
  $("#filesNew").onclick = () => { const plek = st.daar; if (plek) return ask("Nieuwe map", "Naam", "", "Maken", (naam) => daar.nieuweMap(plek, naam)); ask("Nieuw", "Naam", "", "Maken", async (naam) => { const f = await bewerken.maak(dialog, naam, st.map); if (f) queueMicrotask(() => view(f, true)); }); bewerken.kies(dialog); };
  let vraagt = null; // een ander onderdeel vroeg om een scan in zijn eigen map
  const scannen = createScannen({ esc, map: () => vraagt?.map ?? st.map, klaar({ naam }) {
    if (vraagt) return vraagt.klaar();
    busy.hidden = false; busy.innerHTML = `<span class="grow">${esc(naam)} staat in je cloud. Over een paar minuten vind je hem ook op de tekst die erin staat.</span><button type="button" class="ghost">Sluiten</button>`;
    $("button", busy).onclick = () => { busy.hidden = true; }; const dit = busy.firstElementChild; setTimeout(() => { if (busy.firstElementChild === dit) busy.hidden = true; }, 10_000);
    load();
  } });
  $("#filesScan").onclick = () => { vraagt = null; scannen.open(); };
  $("#filesComputer").onclick = openComputer({ api, esc, dialog, open, houdBij });
  $("#filesTrash").onclick = () => go("prullenbak");
  $("#filesUp").onclick = () => go(st.trash || st.shared ? null : st.path.at(-2)?.id ?? (st.from ? "gedeeld" : st.daar ? daar.terug(st.daar) : null));
  $("#filesEmpty").onclick = async () => { if (!confirm("Alles in de prullenbak definitief verwijderen?")) return; try { await api("/api/bestanden/prullenbak", { method: "DELETE" }); load(); } catch (err) { say(err.message); } };
  $("#filesSort").onchange = () => { st.page = 0; load(); };
  // Meer tegelijk kiezen (bestandkeuze.js): alleen in je eigen mappen.
  const mag = () => !st.trash && !st.shared && !st.offline && !st.daar && !st.from && !st.kluismap, kiesbaar = (f) => f.id > 0 && !f.kluis && !f.elders && !f.data && !f.adres && !f.acties && !f.eigenaar;
  const keuze = createBestandkeuze({ api, list, melding, kiesMap, mag, kan: kiesbaar, rijen: () => st.items, klaar: load, archiveer: (l, klaar) => archief().kies(l, klaar), async alle(max) {
    if (st.total <= st.items.length) return st.items; const uit = [];
    for (let vanaf = 0; vanaf < Math.min(st.total, max); vanaf += 200) uit.push(...(await api("/api/bestanden?" + new URLSearchParams({ aantal: 200, vanaf, ...(st.q ? { q: st.q } : st.map ? { map: st.map } : {}) }))).items);
    return uit.slice(0, max);
  } });
  let timer; $("#filesSearch").oninput = (e) => { clearTimeout(timer); timer = setTimeout(() => { st.q = e.target.value.trim(); st.page = 0; load(); }, 250); };
  pager.onclick = (e) => { const b = e.target.closest("[data-blad]"); if (b) { st.page += Number(b.dataset.blad); load(); } };
  list.onclick = async (e) => {
    if (keuze.tik(e)) return;
    const op = e.target.closest("[data-sorteer]")?.dataset.sorteer; if (op) { $("#filesSort").value = op; st.page = 0; return load(); }
    if (e.target.closest("[data-shared]")) return go("gedeeld");
    const naar = e.target.closest("[data-elders]")?.dataset.elders; if (naar) { zoekDaar = st.q; return go(naar); }
    const answer = e.target.closest("[data-ja],[data-nee]")?.dataset;
    if (answer) { try { await api(`/api/sharing/${answer.ja ?? answer.nee}/respond`, { method: "POST", body: { accept: !!answer.ja } }); load(); } catch (err) { say(err.message); } return; }
    const more = e.target.closest("[data-more]"), row = e.target.closest("[data-open]"), f = st.items[more?.dataset.more ?? row?.dataset.open];
    if (!f) return;
    if (more || st.trash) actions(f); else if (f.kluis) naarKluis(`map-bij/${f.id}`); else if (f.isMap) go(f.id); else view(f);
  };

  /** sub = map-nummer, "prullenbak", "gedeeld", een plek bij een andere dienst (elders.js) of leeg. */
  function show(sub) {
    const trash = sub === "prullenbak", shared = sub === "gedeeld", map = Number(sub) || null, plek = daar.lees(sub), q = plek ? zoekDaar : ""; zoekDaar = ""; zetVolgorde();
    if (trash !== st.trash || shared !== st.shared || map !== st.map || JSON.stringify(plek) !== JSON.stringify(st.daar)) { st.page = 0; st.path = []; list.innerHTML = ""; keuze.stop(); }
    Object.assign(st, { trash, shared, map, daar: plek, q }); $("#filesSearch").value = q;
    return load();
  }
  return { show, view, ververs: load,
    /** Er is iets gekozen bij Hoe Bestanden werkt. */
    keuze(w) { if ("weergave" in w) beeld.opnieuw(); st.page = 0; if (!tab.hidden) { zetVolgorde(); load(); } },
    scan(map, klaar) { vraagt = { map, klaar }; scannen.open(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createBestanden({ ...c, chat: () => delen.chat, virusscanner: () => delen.virusscanner, omgevingen: () => delen.omgevingen, papieren: () => delen.papieren, tekenen: () => delen.tekenen, onkosten: () => delen.onkosten, bewaren: () => delen.bewaartermijnen, archief: () => delen.archief, gedrag: () => delen.bestandengedrag, kiesMap: (o) => delen.bijlagen.kiesMap(o), offline: delen.offline.files, mailen: (f) => delen.bijlagen.mailen([f]), akkoord: async (f) => (await delen.uitbreidingen.laad("team")).vraagAkkoord(f), bijlage: (f) => delen.bijlagen.acties(f), afdrukken: (...a) => delen.afdrukken.print(...a), foto: (f, klaar) => delen.fotobewerken.openBestand(f, klaar) }) };
