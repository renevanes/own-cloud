import { icoon } from "./iconen.js";

/**
 * Eén speler voor alles wat geluid maakt: podcasts, radio en voorlezen. Hij blijft spelen als je naar een ander scherm gaat: onderin
 * staat dan een balk. Een stuk om te spelen:
 *   { sleutel, titel, sub, beeld, url, live, plek, duur, over: [{van, tot, waarom}], hoofdstukken: [{van, titel}], snelheid,
 *     reserve: "/api/…" als het rechtstreeks niet lukt, link: het scherm erbij,
 *     bewaar(plek, duur, klaar), daarna(): het volgende stuk of null, kies: { snelheid(n) } }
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
  const audio = new Audio(), telefoon = window.EigenPhone, media = navigator.mediaSession, luisteraars = new Set(); audio.preload = "auto";
  let nu = null, wil = false, reserve = false, bewaardOp = 0, toegestaan = new Set(), slaap = null, spoel = { terug: 15, vooruit: 30 }, beurt = 0, gemeld = "", pogingen = 0, elders = false;
  const balk = el(`<div id="spelerBalk" role="region" aria-label="Speler" hidden><progress max="1" value="0" aria-hidden="true"></progress>
    <button type="button" class="speler-open" aria-label="Speler openen"></button>
    <button type="button" class="ghost icoonknop" data-doe="speel" aria-label="Afspelen"></button><button type="button" class="ghost icoonknop" data-doe="dicht" aria-label="Speler sluiten">${icoon("sluit")}</button></div>`);
  document.querySelector("#app").append(balk);
  const dlg = el('<dialog class="dlg vol speler" id="spelerDlg" aria-label="Speler"></dialog>'); document.body.append(dlg);

  const plek = () => (audio.readyState ? audio.currentTime : nu?.plek ?? 0), duur = () => (Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : nu?.duur ?? 0);
  const roep = () => { for (const f of luisteraars) try { f(nu, wil); } catch (e) { console.error(e); } };

  // ───────── Tekenen ─────────
  function teken() {
    balk.hidden = !nu; document.body.classList.toggle("speelt", !!nu);
    if (!nu) { if (dlg.open) dlg.close(); return; }
    balk.querySelector(".speler-open").innerHTML = `${beeldVak(nu.beeld)}<span class="grow"><b>${esc(nu.titel)}</b><small>${esc(nu.sub)}</small></span>`;
    knoppen(); tijd(); if (dlg.open) groot();
  }
  function knoppen() {
    for (const b of document.querySelectorAll('#spelerBalk [data-doe="speel"], #spelerDlg [data-doe="speel"]')) { b.innerHTML = icoon(wil ? "pauze" : "speel"); b.setAttribute("aria-label", wil ? "Pauzeren" : "Afspelen"); }
  }
  function tijd() {
    if (!nu) return;
    const p = plek(), d = duur(); balk.querySelector("progress").value = d ? p / d : 0;
    const schuif = dlg.querySelector("[name=plek]"); if (!dlg.open || !schuif) return;
    if (!schuif.matches(":active")) { schuif.max = Math.max(1, Math.round(d)); schuif.value = Math.round(p); schuif.setAttribute("aria-valuetext", klok(p)); dlg.querySelector("[data-plek]").textContent = klok(p); }
    dlg.querySelector("[data-rest]").textContent = d ? `-${klok(d - p)}` : "";
    const h = nu.hoofdstukken?.findLast((x) => x.van <= p); const kop = dlg.querySelector("[data-hoofdstuk]"); if (kop) kop.textContent = h?.titel || "Hoofdstukken";
  }
  function groot() {
    const live = nu.live;
    dlg.innerHTML = `<div class="speler-vak"><div class="row speler-kop"><button type="button" class="ghost icoonknop" data-doe="klein" aria-label="Kleiner maken">${icoon("terug")}</button><span class="grow"></span>${nu.link ? `<a class="btn ghost" href="#${esc(nu.link)}" data-doe="klein">${live ? "Zender" : "Over deze aflevering"}</a>` : ""}</div>
      ${beeldVak(nu.beeld, "geluid", "groot")}<div class="speler-titel"><h2>${esc(nu.titel)}</h2><p class="muted">${esc(nu.sub)}</p></div>
      ${live ? "" : `<label class="speler-schuif"><span class="sr">Plek</span><input type="range" name="plek" min="0" step="1"><span class="speler-tijd"><span data-plek></span><span data-rest></span></span></label>`}
      <div class="speler-knoppen">${live ? "" : `<button type="button" class="ghost" data-doe="terug" aria-label="${spoel.terug} seconden terug">${icoon("terugdraai")}<small>${spoel.terug}</small></button>`}<button type="button" class="primary" data-doe="speel"></button>${live ? "" : `<button type="button" class="ghost" data-doe="vooruit" aria-label="${spoel.vooruit} seconden vooruit">${icoon("terugdraai", "spiegel")}<small>${spoel.vooruit}</small></button>`}</div>
      <div class="speler-extra">${live ? "" : `<label>Snelheid<select name="snelheid">${SNEL.concat(SNEL.includes(nu.snelheid) ? [] : [nu.snelheid]).sort((a, b) => a - b).map((s) => `<option value="${s}" ${s === nu.snelheid ? "selected" : ""}>${String(s).replace(".", ",")}×</option>`).join("")}</select></label>`}
        <label>Slaapstand<select name="slaap"><option value="">Uit</option>${live ? "" : `<option value="eind" ${slaap?.eind ? "selected" : ""}>Na deze aflevering</option>`}${SLAAP.map((m) => `<option value="${m}" ${slaap?.min === m ? "selected" : ""}>${m} minuten</option>`).join("")}</select></label>
        ${nu.hoofdstukken?.length ? `<details class="speler-hoofd"><summary data-hoofdstuk>Hoofdstukken</summary><ul class="file-list">${nu.hoofdstukken.map((h, i) => `<li><button type="button" class="file-row" data-hoofd="${i}"><span class="grow"><b>${esc(h.titel || `Deel ${i + 1}`)}</b></span><small>${klok(h.van)}</small></button></li>`).join("")}</ul></details>` : ""}</div></div>`;
    knoppen(); tijd();
  }
  dlg.addEventListener("input", (e) => { if (e.target.name === "plek") dlg.querySelector("[data-plek]").textContent = klok(e.target.value); });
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
    dicht: () => stop(), volgende: () => volgende(),
  };
  async function start() {
    const mij = beurt; dispatchEvent(new CustomEvent("geluid", { detail: "speler" })); wil = true; knoppen(); roep(); systeem();
    try { await audio.play(); pogingen = 0; }
    catch (e) { if (mij !== beurt || e.name === "AbortError") return; if (e.name === "NotAllowedError") { wil = false; knoppen(); roep(); systeem(); } /* de rest loopt via het error-event */ }
  }
  function laad(url, vanaf) {
    audio.src = url; audio.defaultPlaybackRate = audio.playbackRate = nu.live ? 1 : nu.snelheid ?? 1;
    if (!nu.live && vanaf > 0) audio.addEventListener("loadedmetadata", () => { if (!audio.duration || vanaf < audio.duration - 2) audio.currentTime = vanaf; }, { once: true });
  }
  /** Begint met een ander stuk; van het vorige wordt eerst de plek bewaard. */
  function speel(stuk) {
    if (nu && nu.sleutel === stuk.sleutel) { if (!wil) verder(); return; }
    bewaar(); beurt++; nu = { snelheid: 1, ...stuk }; reserve = false; pogingen = 0; toegestaan = new Set();
    // Begin je halverwege een stuk dat we zouden overslaan, dan koos je daar zelf voor.
    if (nu.plek) for (const o of nu.over ?? []) if (nu.plek > o.van && nu.plek < o.tot) toegestaan.add(o.van);
    laad(nu.url, nu.plek ?? 0); teken(); return start();
  }
  function verder() {
    if (!nu) return;
    // Na lang pauzeren is een stream oud: opnieuw beginnen bij wat er nu te horen is.
    if (nu.live) laad(reserve ? nu.reserve : nu.url, 0);
    else if (audio.error || !audio.src) laad(reserve && nu.reserve ? nu.reserve : nu.url, nu.plek);
    return start();
  }
  function pauze() { wil = false; audio.pause(); if (nu?.live) { audio.removeAttribute("src"); audio.load(); } bewaar(); knoppen(); roep(); systeem(); }
  function stop() { bewaar(); beurt++; wil = false; nu = null; audio.pause(); audio.removeAttribute("src"); audio.load(); zetSlaap(""); teken(); roep(); systeem(); }
  function naar(s, zelf) {
    if (!nu || nu.live) return;
    const d = duur(), p = Math.max(0, d ? Math.min(s, d - 0.5) : s);
    if (zelf) for (const o of nu.over ?? []) if (p >= o.van && p < o.tot) toegestaan.add(o.van); // zelf hierheen gegaan: dan speelt het
    nu.plek = p; if (audio.readyState) audio.currentTime = p; tijd(); systeem();
  }
  function bewaar(klaar = false) {
    if (!nu?.bewaar || nu.live) return;
    const p = klaar ? 0 : plek(); if (!klaar && (p < 3 || Math.abs(p - (nu.bewaard ?? -9)) < 1)) return;
    nu.plek = nu.bewaard = p; bewaardOp = Date.now(); Promise.resolve(nu.bewaar(p, duur(), klaar)).catch(() => {});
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
    if (nu.live) return;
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
  audio.addEventListener("pause", () => { if (nu && wil && !audio.ended && !audio.error && audio.readyState > 2) { wil = false; bewaar(); knoppen(); roep(); systeem(); } });
  audio.addEventListener("play", () => { if (nu && !wil) { wil = true; knoppen(); roep(); systeem(); } });
  function hapert() {
    if (!nu || !audio.src) return;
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
      const d = duur(); try { if (nu && !nu.live && d) media.setPositionState({ duration: d, position: Math.min(plek(), d), playbackRate: audio.playbackRate }); else media.setPositionState(); } catch { /* nog geen lengte */ }
    }
    // De app zet hiermee een melding met knoppen neer en houdt het geluid aan met het scherm uit.
    if (typeof telefoon?.speler === "function" && !elders) {
      const s = JSON.stringify(nu ? { titel: nu.titel, sub: nu.sub, beeld: nu.beeld ?? "", speelt: wil, live: !!nu.live, plek: Math.round(plek() * 1000), duur: Math.round(duur() * 1000), snelheid: audio.playbackRate, ...spoel } : {});
      if (s !== gemeld) telefoon.speler(gemeld = s);
    }
  }
  // Begint er iets anders (voorlezen, shared/voorlezen.js), dan stopt dit even en zijn de knoppen op de telefoon van dat andere.
  addEventListener("geluid", (e) => { elders = e.detail !== "speler"; gemeld = ""; if (elders && wil) pauze(); });
  const actie = { play: verder, pause: pauze, stop, seekbackward: handel.terug, seekforward: handel.vooruit, previoustrack: handel.terug, nexttrack: handel.vooruit, seekto: (d) => naar(d.seekTime, true) };
  for (const [naam, doe] of Object.entries(actie)) try { media?.setActionHandler(naam, doe); } catch { /* kent deze browser niet */ }
  addEventListener("eigenphone", ({ detail: d }) => { if (d?.type !== "speler" || !nu || elders) return; if (d.doe === "naar") naar(d.plek / 1000, true); else ({ speel: () => wil || verder(), pauze: () => wil && pauze(), stop, terug: handel.terug, vooruit: handel.vooruit })[d.doe]?.(); });

  return {
    speel, stop, open, nu: () => nu, speelt: (sleutel) => !!nu && wil && (!sleutel || nu.sleutel === sleutel), wissel: (sleutel) => nu?.sleutel === sleutel && (handel.speel(), true),
    spoel: (s) => { spoel = { terug: s.terug, vooruit: s.vooruit }; }, bij: (f) => { luisteraars.add(f); return () => luisteraars.delete(f); },
    /** Nieuwe tekst bij hetzelfde stuk, zoals het nummer op de radio. */
    tekst: (sleutel, sub) => { if (nu?.sleutel === sleutel && nu.sub !== sub) { nu.sub = sub; teken(); systeem(); } },
  };
}
