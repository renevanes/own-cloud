import { kanBand, maakBand } from "./band.js";
import { maakGeluid } from "./castgeluid.js";
import { icoon } from "./iconen.js";
import { misschienGemist, NIEUWE_BEURT } from "./wakker.js";

/**
 * Eén speler voor alles wat geluid maakt: podcasts, radio en voorlezen. Hij blijft spelen als je naar een ander scherm gaat: onderin
 * staat dan een balk. Een stuk om te spelen:
 *   { sleutel, titel, sub, beeld, url, live, plek, duur, over: [{van, tot, waarom}], hoofdstukken: [{van, titel}], snelheid,
 *     reserve: "/api/…" als het rechtstreeks niet lukt, band: "/api/…" om live radio te kunnen terugspoelen (band.js), link: het scherm erbij,
 *     bewaar(plek, duur, klaar, gemist) (gemist = waar je nog wakker was, als je misschien sliep toen het afliep), daarna(): het volgende stuk of null, kies: { snelheid(n) } }
 * Tijden in seconden.
 */
const el = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const klok = (s) => { const n = Math.max(0, Math.floor(s || 0)), p = (x) => String(x).padStart(2, "0"); return n >= 3600 ? `${Math.floor(n / 3600)}:${p(Math.floor(n / 60) % 60)}:${p(n % 60)}` : `${Math.floor(n / 60)}:${p(n % 60)}`; };
export const beeldVak = (url, naam = "geluid", klas = "") => `<span class="hoes ${klas}">${icoon(naam)}${url ? `<img src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}</span>`;
// Een plaatje dat er niet is: dan zie je het icoon eronder.
document.addEventListener("error", (e) => { if (e.target.tagName === "IMG" && e.target.closest(".hoes")) e.target.remove(); }, true);

const SNEL = [0.8, 1, 1.2, 1.5, 1.75, 2, 2.5], SLAAP = [15, 30, 45, 60];
let enig;
export const speler = (kit) => (enig ??= maak(kit));

function maak({ melding }) {
  document.head.append(el('<link rel="stylesheet" href="/shared/speler.css">'));
  const telefoon = window.EigenPhone, audio = maakGeluid(telefoon, verMis), media = navigator.mediaSession, luisteraars = new Set();
  let nu = null, wil = false, reserve = false, bewaardOp = 0, toegestaan = new Set(), slaap = null, spoel = { terug: 15, vooruit: 30 }, beurt = 0, gemeld = "", pogingen = 0, elders = false, band = null, bandKlok, wakker = { op: Date.now() }, beurtVan = 0, stilSinds = 0;
  const balk = el(`<div id="spelerBalk" role="region" aria-label="Speler" hidden><progress max="1" value="0" aria-hidden="true"></progress>
    <button type="button" class="speler-open" aria-label="Speler openen"></button>
    <button type="button" class="ghost icoonknop" data-doe="speel" aria-label="Afspelen"></button><button type="button" class="ghost icoonknop" data-doe="dicht" aria-label="Speler sluiten">${icoon("sluit")}</button></div>`);
  document.querySelector("#app").append(balk);
  const dlg = el('<dialog class="dlg vol speler" id="spelerDlg" aria-label="Speler"></dialog>'); document.body.append(dlg);

  // Live zonder band: dan is er alleen nu, en geen plek om heen te gaan.
  const vast = () => !!nu?.live && !band, begin = () => band?.begin() ?? 0, achter = () => (band ? Math.max(0, band.eind() - audio.currentTime) : 0), LIVE = 15, RAND = 4;
  const plek = () => (audio.readyState ? audio.currentTime : nu?.plek ?? 0), duur = () => (band ? band.eind() : Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : nu?.duur ?? 0);
  /** Je deed iets: dan sliep je niet, en heb je alles tot hier gehoord. */
  const wakkerNu = () => { wakker = { op: Date.now(), stuk: nu, plek: plek() }; };
  for (const n of ["pointerdown", "keydown"]) addEventListener(n, wakkerNu, { capture: true, passive: true });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) wakkerNu(); });
  const roep = () => { for (const f of luisteraars) try { f(nu, wil); } catch (e) { console.error(e); } };

  // ───────── Volume ─────────
  // Fijner dan de volumeknoppen: ook tussen "net te hard" en "net te zacht". Kwadratisch, want zo hoort een oor het gelijkmatig.
  let volume = Number(localStorage.getItem("speler.volume") ?? 100);
  function zetVolume(v) { if (audio.ver()) { audio.volume = v / 100; return; } volume = v; audio.volume = (v / 100) ** 2; localStorage.setItem("speler.volume", String(v)); }
  zetVolume(Number.isFinite(volume) ? Math.min(100, Math.max(0, volume)) : 100);

  // ───────── Los venster ─────────
  // Op de computer een klein venster dat boven alles blijft; in de app een knop die over andere apps zweeft (Zweef.java).
  const pip = window.documentPictureInPicture; let los = null, zweeft = typeof telefoon?.zweef === "function" && telefoon.zweef("") === "aan";
  const kanLos = () => !!pip || typeof telefoon?.zweef === "function";
  async function maakLos() {
    if (typeof telefoon?.zweef === "function") {
      const r = telefoon.zweef(zweeft ? "uit" : "aan"); zweeft = r === "aan"; groot();
      melding(r === "aan" ? "Ga je naar een andere app, dan blijft er een kleine speler in beeld." : r === "vraag" ? "Geef Eigen Cloud toestemming om over andere apps te staan, en tik daarna nog eens." : "De zwevende speler staat uit.", null, 5000); return;
    }
    if (los) { los.close(); return; }
    los = await pip.requestWindow({ width: 340, height: 84 }); const d = los.document;
    d.documentElement.className = document.documentElement.className; for (const a of document.documentElement.attributes) d.documentElement.setAttribute(a.name, a.value);
    // De regels zelf overnemen: bestanden laden lukt in zo'n venster niet altijd.
    const stijl = d.createElement("style"); stijl.textContent = [...document.styleSheets].map((b) => { try { return [...b.cssRules].map((r) => r.cssText).join("\n"); } catch { return ""; } }).join("\n"); d.head.append(stijl);
    d.body.className = "speler-los"; d.body.addEventListener("click", (e) => { const doe = e.target.closest("[data-doe]")?.dataset.doe; if (doe) { wakkerNu(); handel[doe](); } });
    los.addEventListener("pagehide", () => { los = null; if (dlg.open) groot(); }); tekenLos(); dlg.close();
  }
  function tekenLos() {
    if (!los) return; if (!nu) { los.close(); return; }
    los.document.title = nu.titel; los.document.body.innerHTML = `${beeldVak(nu.beeld)}<span class="grow"><b>${esc(nu.titel)}</b><small>${esc(nu.sub)}</small></span>${vast() ? "" : `<button type="button" class="ghost icoonknop" data-doe="terug" aria-label="${spoel.terug} seconden terug">${icoon("terugdraai")}</button>`}<button type="button" class="primary icoonknop" data-doe="speel" aria-label="${wil ? "Pauzeren" : "Afspelen"}">${icoon(wil ? "pauze" : "speel")}</button>${vast() ? "" : `<button type="button" class="ghost icoonknop" data-doe="vooruit" aria-label="${spoel.vooruit} seconden vooruit">${icoon("terugdraai", "spiegel")}</button>`}`;
  }

  // ───────── In huis ─────────
  const huis = el('<dialog class="dlg" id="castDlg" aria-label="Afspelen op"></dialog>'); document.body.append(huis);
  huis.addEventListener("click", (e) => {
    if (e.target === huis || e.target.closest("[data-close]")) return huis.close();
    const k = e.target.closest("[data-cast]"); if (!k) return; huis.close(); verplaats(k.dataset.cast ? audio.zoek().apparaten.find((a) => a.id === k.dataset.cast) : null);
  });
  function tekenHuis() {
    const { apparaten, zoekt } = audio.zoek(), ver = audio.ver(), rij = (id, naam, ic, aan) => `<li><button type="button" class="file-row" data-cast="${esc(id)}" aria-pressed="${aan}">${icoon(ic)}<span class="grow"><b>${naam}</b></span>${aan ? icoon("vink") : ""}</button></li>`;
    huis.innerHTML = `<h3>Afspelen op</h3><ul class="file-list">${rij("", "Deze telefoon", "telefoon", !ver)}${apparaten.map((a) => rij(a.id, esc(a.naam), "cast", ver?.id === a.id)).join("")}</ul>
      <p class="muted" role="status">${zoekt ? "Zoeken in je wifi-netwerk…" : apparaten.length ? "" : "Geen Chromecast of luidspreker gevonden. Zit je telefoon op hetzelfde wifi-netwerk?"}</p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button></div>`;
  }
  audio.bij(() => { if (huis.open) tekenHuis(); });
  /** Verder op een ander apparaat, vanaf dezelfde plek. */
  function verplaats(naarToe) {
    if (!nu || audio.ver()?.id === naarToe?.id) return;
    const p = band ? 0 : plek(); losBand(); audio.naar(naarToe); beurt++; nu.plek = nu.live ? 0 : p; reserve = false; pogingen = 0; laad(nu.url, nu.plek); teken(); if (wil || naarToe) start();
  }
  /** Het apparaat is weg of kan dit niet: gepauzeerd terug op de telefoon, want die begint niet zomaar geluid te maken. */
  function verMis(naam, staat, p) {
    audio.naar(null); if (!nu) return; beurt++; wil = false; if (!nu.live && p > 0) nu.plek = p; reserve = false; pogingen = 0; if (!nu.live) laad(nu.url, nu.plek ?? 0);
    bewaar(); teken(); roep(); systeem(); melding(staat === "fout" ? `Dit kan niet op ${naam}. Je luistert verder op je telefoon.` : `${naam} is gestopt. Je luistert verder op je telefoon.`, null, 5000);
  }

  // ───────── Tekenen ─────────
  function teken() {
    balk.hidden = !nu; document.body.classList.toggle("speelt", !!nu);
    tekenLos(); if (!nu) { if (dlg.open) dlg.close(); return; }
    balk.querySelector(".speler-open").innerHTML = `${beeldVak(nu.beeld)}<span class="grow"><b>${esc(nu.titel)}</b><small>${esc(nu.sub)}</small></span>`;
    knoppen(); tijd(); if (dlg.open) groot();
  }
  function knoppen() {
    tekenLos();
    for (const b of document.querySelectorAll('#spelerBalk [data-doe="speel"], #spelerDlg [data-doe="speel"]')) { b.innerHTML = icoon(wil ? "pauze" : "speel"); b.setAttribute("aria-label", wil ? "Pauzeren" : "Afspelen"); }
  }
  function tijd() {
    if (!nu) return;
    const p = plek(), d = duur(); balk.querySelector("progress").value = d && !band ? p / d : 0;
    const hard = dlg.querySelector("[name=volume]"); if (dlg.open && hard && audio.ver() && !hard.matches(":active")) hard.value = Math.round(audio.volume * 100);
    const schuif = dlg.querySelector("[name=plek]"); if (!dlg.open || !schuif) return;
    if (band) {
      const a = achter(), nog = a < LIVE; if (!schuif.matches(":active")) { schuif.min = Math.round(begin()); schuif.max = Math.max(1, Math.round(d)); schuif.value = Math.round(p); schuif.setAttribute("aria-valuetext", nog ? "Live" : `${klok(a)} terug`); dlg.querySelector("[data-plek]").textContent = nog ? "Live" : `${klok(a)} terug`; }
      dlg.querySelector('[data-doe="live"]').hidden = nog; return;
    }
    if (!schuif.matches(":active")) { schuif.max = Math.max(1, Math.round(d)); schuif.value = Math.round(p); schuif.setAttribute("aria-valuetext", klok(p)); dlg.querySelector("[data-plek]").textContent = klok(p); }
    dlg.querySelector("[data-rest]").textContent = d ? `-${klok(d - p)}` : "";
    const h = nu.hoofdstukken?.findLast((x) => x.van <= p); const kop = dlg.querySelector("[data-hoofdstuk]"); if (kop) kop.textContent = h?.titel || "Hoofdstukken";
  }
  function groot() {
    const live = nu.live, stil = vast();
    dlg.innerHTML = `<div class="speler-vak"><div class="row speler-kop"><button type="button" class="ghost icoonknop" data-doe="klein" aria-label="Kleiner maken">${icoon("terug")}</button><span class="grow"></span>${audio.kan ? `<button type="button" class="ghost icoonknop" data-doe="cast" aria-pressed="${!!audio.ver()}" aria-label="Afspelen op" title="Afspelen op">${icoon("cast")}</button>` : ""}${kanLos() ? `<button type="button" class="ghost icoonknop" data-doe="los" aria-pressed="${!!los || zweeft}" aria-label="Zwevende speler" title="Zwevende speler">${icoon("extern")}</button>` : ""}${nu.link ? `<a class="btn ghost" href="#${esc(nu.link)}" data-doe="klein">${live ? "Zender" : "Over deze aflevering"}</a>` : ""}</div>
      ${beeldVak(nu.beeld, "geluid", "groot")}<div class="speler-titel"><h2>${esc(nu.titel)}</h2><p class="muted">${esc(nu.sub)}</p>${audio.ver() ? `<p class="speler-ver">${icoon("cast")}${esc(audio.ver().naam)}</p>` : ""}</div>
      ${stil ? "" : `<label class="speler-schuif"><span class="sr">Plek</span><input type="range" name="plek" min="0" step="1"><span class="speler-tijd"><span data-plek></span>${band ? '<button type="button" class="link" data-doe="live" hidden>Naar live</button>' : "<span data-rest></span>"}</span></label>`}
      <div class="speler-knoppen">${stil ? "" : `<button type="button" class="ghost" data-doe="terug" aria-label="${spoel.terug} seconden terug">${icoon("terugdraai")}<small>${spoel.terug}</small></button>`}<button type="button" class="primary" data-doe="speel"></button>${stil ? "" : `<button type="button" class="ghost" data-doe="vooruit" aria-label="${spoel.vooruit} seconden vooruit">${icoon("terugdraai", "spiegel")}<small>${spoel.vooruit}</small></button>`}</div>
      <div class="speler-extra">${live ? "" : `<label>Snelheid<select name="snelheid">${SNEL.concat(SNEL.includes(nu.snelheid) ? [] : [nu.snelheid]).sort((a, b) => a - b).map((s) => `<option value="${s}" ${s === nu.snelheid ? "selected" : ""}>${String(s).replace(".", ",")}×</option>`).join("")}</select></label>`}
        <label>Slaapstand<select name="slaap"><option value="">Uit</option>${live ? "" : `<option value="eind" ${slaap?.eind ? "selected" : ""}>Na deze aflevering</option>`}${SLAAP.map((m) => `<option value="${m}" ${slaap?.min === m ? "selected" : ""}>${m} minuten</option>`).join("")}</select></label>
        <label class="speler-volume">Volume<input type="range" name="volume" min="0" max="100" value="${audio.ver() ? Math.round(audio.volume * 100) : volume}"></label>
        ${nu.hoofdstukken?.length ? `<details class="speler-hoofd"><summary data-hoofdstuk>Hoofdstukken</summary><ul class="file-list">${nu.hoofdstukken.map((h, i) => `<li><button type="button" class="file-row" data-hoofd="${i}"><span class="grow"><b>${esc(h.titel || `Deel ${i + 1}`)}</b></span><small>${klok(h.van)}</small></button></li>`).join("")}</ul></details>` : ""}</div></div>`;
    knoppen(); tijd();
  }
  dlg.addEventListener("input", (e) => { if (e.target.name === "volume") zetVolume(Number(e.target.value)); if (e.target.name === "plek") dlg.querySelector("[data-plek]").textContent = band ? `${klok(band.eind() - e.target.value)} terug` : klok(e.target.value); });
  dlg.addEventListener("change", (e) => {
    const { name, value } = e.target;
    if (name === "plek") naar(Number(value), true);
    if (name === "snelheid") { nu.snelheid = audio.playbackRate = audio.defaultPlaybackRate = Number(value); nu.kies?.snelheid?.(nu.snelheid); systeem(); }
    if (name === "slaap") zetSlaap(value);
  });
  let terugknop = null;
  dlg.addEventListener("close", () => { if (terugknop) { removeEventListener("popstate", terugknop); terugknop = null; if (history.state?.venster === "spelerDlg") history.back(); } });
  function open() {
    if (!nu || dlg.open) return;
    groot(); dlg.showModal(); tijd(); history.pushState({ venster: "spelerDlg" }, "");
    terugknop = () => { terugknop = null; dlg.close(); }; addEventListener("popstate", terugknop, { once: true });
  }
  const opTik = (e) => {
    if (e.target === dlg) return dlg.close();
    if (e.target.closest(".speler-open")) return open();
    const h = e.target.closest("[data-hoofd]"); if (h) { naar(nu.hoofdstukken[h.dataset.hoofd].van, true); return; }
    const doel = e.target.closest("[data-doe]"), doe = doel?.dataset.doe;
    if (doe === "klein") {
      // Een link naar een ander scherm: eerst het venster uit de geschiedenis, dan pas verder.
      if (doel.hash) { e.preventDefault(); const hash = doel.hash; addEventListener("popstate", () => { location.hash = hash; }, { once: true }); }
      dlg.close();
    } else if (doe) handel[doe]();
  };
  balk.addEventListener("click", opTik); dlg.addEventListener("click", opTik);

  // ───────── Spelen ─────────
  const handel = {
    speel: () => (wil ? pauze() : verder()), terug: () => naar(plek() - spoel.terug, true), vooruit: () => naar(plek() + spoel.vooruit, true),
    live: () => naar(Infinity, true), los: () => maakLos().catch(() => melding("Een los venster lukt hier niet.")), dicht: () => stop(), cast: () => { audio.zoeken(); tekenHuis(); if (!huis.open) huis.showModal(); }, volgende: () => volgende(),
  };
  async function start() {
    const mij = beurt; dispatchEvent(new CustomEvent("geluid", { detail: "speler" })); wil = true; if (!beurtVan || (stilSinds && Date.now() - stilSinds > NIEUWE_BEURT)) beurtVan = Date.now(); stilSinds = 0; knoppen(); roep(); systeem();
    try { await audio.play(); pogingen = 0; }
    catch (e) { if (mij !== beurt || e.name === "AbortError") return; if (e.name === "NotAllowedError") { wil = false; knoppen(); roep(); systeem(); } /* de rest loopt via het error-event */ }
  }
  function losBand() { clearTimeout(bandKlok); const b = band; band = null; b?.sluit(); }
  function laad(url, vanaf) {
    losBand();
    if (audio.ver()) { audio.zet({ url: new URL(nu.cast ?? url, location.href).href, titel: nu.titel, sub: nu.sub, beeld: nu.beeld ?? "", live: !!nu.live, plek: nu.live ? 0 : vanaf, duur: nu.duur, snelheid: nu.live ? 1 : nu.snelheid ?? 1 }); return; }
    if (nu.band && kanBand()) {
      const mij = beurt, dit = nu;
      band = maakBand(audio.echt, nu.band, () => { band = null; if (mij !== beurt) return; dit.band = null; if (wil) { laad(dit.url, 0); start(); } teken(); }); return;
    }
    audio.src = url; audio.defaultPlaybackRate = audio.playbackRate = nu.live ? 1 : nu.snelheid ?? 1;
    if (!nu.live && vanaf > 0) audio.addEventListener("loadedmetadata", () => { if (!audio.duration || vanaf < audio.duration - 2) audio.currentTime = vanaf; }, { once: true });
  }
  /** Begint met een ander stuk; van het vorige wordt eerst de plek bewaard. */
  function speel(stuk) {
    if (nu && nu.sleutel === stuk.sleutel) { if (!wil) verder(); return; }
    bewaar(); beurt++; nu = { snelheid: 1, begin: stuk.plek ?? 0, ...stuk }; reserve = false; pogingen = 0; toegestaan = new Set();
    // Begin je halverwege een stuk dat we zouden overslaan, dan koos je daar zelf voor.
    if (nu.plek) for (const o of nu.over ?? []) if (nu.plek > o.van && nu.plek < o.tot) toegestaan.add(o.van);
    laad(nu.url, nu.plek ?? 0); teken(); return start();
  }
  function verder() {
    if (!nu) return;
    // Na lang pauzeren is een stream oud: opnieuw beginnen bij wat er nu te horen is.
    if (nu.live && !band) { laad(reserve ? nu.reserve : nu.url, 0); if (band && dlg.open) groot(); }
    else if (audio.error || !audio.src) laad(reserve && nu.reserve ? nu.reserve : nu.url, nu.plek);
    return start();
  }
  const leeg = () => { audio.removeAttribute("src"); audio.load(); };
  function pauze() { wil = false; audio.pause();
    // Met een band loopt de opname door, zodat je straks verdergaat waar je was. Na een half uur stopt dat: het kost data.
    if (!band && nu?.live) leeg();
    bewaar(); knoppen(); roep(); systeem(); }
  function stop() { bewaar(); beurt++; wil = false; nu = null; losBand(); audio.pause(); leeg(); if (audio.ver()) audio.naar(null); zetSlaap(""); teken(); roep(); systeem(); }
  function naar(s, zelf) {
    if (!nu || vast()) return;
    const d = duur(), p = Math.max(begin(), d ? Math.min(s, d - (band ? RAND : 0.5)) : s);
    if (zelf) for (const o of nu.over ?? []) if (p >= o.van && p < o.tot) toegestaan.add(o.van); // zelf hierheen gegaan: dan speelt het
    nu.plek = p; if (audio.readyState) audio.currentTime = p; if (zelf) wakkerNu(); tijd(); systeem();
  }
  function bewaar(klaar = false) {
    // Afgelopen is afgelopen: het stoppen erna mag dat niet weer openzetten.
    if (nu?.klaar) return; if (nu && klaar) nu.klaar = true;
    if (!nu?.bewaar || nu.live) return;
    const p = klaar ? 0 : plek(); if (!klaar && (p < 3 || Math.abs(p - (nu.bewaard ?? -9)) < 1)) return;
    const gemist = klaar && misschienGemist({ nu: Date.now(), slaapstand: !!slaap, wakker: wakker.op, beurt: beurtVan }) ? Math.round((wakker.stuk === nu ? wakker.plek : nu.begin) ?? 0) : undefined;
    nu.plek = nu.bewaard = p; bewaardOp = Date.now(); Promise.resolve(nu.bewaar(p, duur(), klaar, gemist)).catch(() => {});
  }
  async function volgende() {
    const mij = beurt, dit = nu; if (!dit) return;
    if (slaap?.eind) { stop(); return; }
    let v = null; try { v = await dit.daarna?.(); } catch { /* geen verbinding: dan stopt het hier */ }
    if (mij !== beurt) return;
    if (v) { nu = null; await speel(v); } else stop();
  }
  audio.addEventListener("timeupdate", () => {
    if (!nu) return; tijd();
    if (nu.live) { if (band && Date.now() - bewaardOp > 20_000) { bewaardOp = Date.now(); systeem(); } return; }
    const p = audio.currentTime, o = (nu.over ?? []).find((x) => p >= x.van && p < x.tot - 1.5 && !toegestaan.has(x.van));
    if (o && wil) {
      toegestaan.add(o.van);
      if (o.waarom === "eind") { bewaar(true); volgende(); return; }
      audio.currentTime = o.tot;
      if (o.waarom === "reclame") melding("Reclame overgeslagen.", () => { audio.currentTime = o.van; });
    }
    if (Date.now() - bewaardOp > 20_000) bewaar();
  });
  audio.addEventListener("ended", () => { if (!nu) return; if (nu.live) return hapert(); bewaar(true); volgende(); });
  audio.addEventListener("durationchange", () => { tijd(); systeem(); });
  audio.addEventListener("playing", () => { pogingen = 0; systeem(); });
  // Een ander programma of een telefoontje kan het geluid stilzetten: dan klopt de knop weer.
  audio.addEventListener("pause", () => {
    stilSinds = Date.now();
    if (band) { clearTimeout(bandKlok); bandKlok = setTimeout(() => { losBand(); leeg(); if (dlg.open) groot(); }, 30 * 60_000); }
    if (nu && wil && !audio.ended && !audio.error && audio.readyState > 2) { wil = false; bewaar(); knoppen(); roep(); systeem(); }
  });
  audio.addEventListener("play", () => { clearTimeout(bandKlok); if (nu && !wil) { wil = true; knoppen(); roep(); systeem(); } });
  function hapert() {
    if (!nu || !audio.src) return;
    if (band) { nu.band = null; losBand(); }
    const p = Math.max(nu.plek ?? 0, audio.currentTime || 0), mij = beurt;
    if (nu.reserve && !reserve) { reserve = true; laad(nu.reserve, p); if (wil) start(); return; }
    if (wil && ++pogingen <= 4) { setTimeout(() => { if (mij === beurt && wil) { reserve = !reserve && !!nu.reserve; laad(reserve ? nu.reserve : nu.url, p); start(); } }, 1500 * pogingen); return; }
    wil = false; knoppen(); roep(); systeem(); melding(navigator.onLine ? "Afspelen lukt nu niet. Probeer het later nog eens." : "Er is geen verbinding. Je kunt verder luisteren zodra die er weer is.");
  }
  audio.addEventListener("error", hapert);
  addEventListener("pagehide", () => bewaar()); document.addEventListener("visibilitychange", () => { if (document.hidden) bewaar(); });

  function zetSlaap(v) {
    clearTimeout(slaap?.timer); slaap = null; if (!v) return;
    slaap = v === "eind" ? { eind: true } : { min: Number(v), timer: setTimeout(() => { slaap = null; pauze(); if (dlg.open) groot(); }, v * 60_000) };
    melding(v === "eind" ? "Het stopt na deze aflevering." : `Het stopt over ${v} minuten.`, null, 3000);
  }

  // ───────── Vergrendelscherm, koptelefoon en de app ─────────
  function systeem() {
    if (media) {
      media.metadata = nu ? new MediaMetadata({ title: nu.titel, artist: nu.sub, artwork: nu.beeld ? [{ src: nu.beeld }] : [] }) : null;
      media.playbackState = nu ? (wil ? "playing" : "paused") : "none";
      const d = duur(); try { if (nu && !vast() && d) media.setPositionState({ duration: d - begin(), position: Math.max(0, Math.min(plek(), d) - begin()), playbackRate: audio.playbackRate }); else media.setPositionState(); } catch { /* nog geen lengte */ }
    }
    // De app zet hiermee een melding met knoppen neer en houdt het geluid aan met het scherm uit.
    if (typeof telefoon?.speler === "function" && !elders) {
      const s = JSON.stringify(nu ? { titel: nu.titel, sub: nu.sub, beeld: nu.beeld ?? "", speelt: wil, live: vast(), plek: Math.round((plek() - begin()) * 1000), duur: Math.round((duur() - begin()) * 1000), snelheid: audio.playbackRate, ...spoel } : {});
      if (s !== gemeld) telefoon.speler(gemeld = s);
    }
  }
  // Begint er iets anders (voorlezen, shared/voorlezen.js), dan stopt dit even en zijn de knoppen op de telefoon van dat andere.
  addEventListener("geluid", (e) => { elders = e.detail !== "speler"; gemeld = ""; if (elders && wil) pauze(); });
  const actie = { play: verder, pause: pauze, stop, seekbackward: handel.terug, seekforward: handel.vooruit, previoustrack: handel.terug, nexttrack: handel.vooruit, seekto: (d) => naar(begin() + d.seekTime, true) };
  for (const [naam, doe] of Object.entries(actie)) try { media?.setActionHandler(naam, (d) => { wakkerNu(); doe(d); }); } catch { /* kent deze browser niet */ }
  addEventListener("eigenphone", ({ detail: d }) => { if (d?.type !== "speler" || !nu || elders) return; wakkerNu(); if (d.doe === "naar") naar(begin() + d.plek / 1000, true); else ({ speel: () => wil || verder(), pauze: () => wil && pauze(), stop, terug: handel.terug, vooruit: handel.vooruit })[d.doe]?.(); });

  return {
    speel, stop, open, nu: () => nu, speelt: (sleutel) => !!nu && wil && (!sleutel || nu.sleutel === sleutel), wissel: (sleutel) => nu?.sleutel === sleutel && (handel.speel(), true),
    spoel: (s) => { spoel = { terug: s.terug, vooruit: s.vooruit }; }, bij: (f) => { luisteraars.add(f); return () => luisteraars.delete(f); },
    /** Nieuwe tekst bij hetzelfde stuk, zoals het nummer op de radio. */
    /** Live radio: waar je bent en tot waar er opgenomen is, in seconden. */
    band: () => (band ? { plek: plek(), eind: band.eind() } : null),
    tekst: (sleutel, sub) => { if (nu?.sleutel === sleutel && nu.sub !== sub) { nu.sub = sub; teken(); systeem(); } },
  };
}
