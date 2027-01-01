import { BEELDEN, UITGELICHT, beeldenVan } from "/shared/appbeelden.js";
import { BASISAPPS } from "/shared/basisapps.js";
import { hulpAdres } from "/shared/hulpadres.js";
import { icoon } from "/shared/iconen.js";
import { knip } from "/shared/knip.js";
import { MENU } from "/shared/menu.js";
import { plat } from "/shared/plat.js";
import { phoneScreen } from "./fold.js";
import { melding } from "./melding.js";

/**
 * Meer, in drie bladen: je apps, de winkel met wat er nog bij kan, en je stijl. Een app is een vast onderdeel van je cloud (shared/basisapps.js), een onderdeel dat
 * je zelf aanzet (src/gebruik, met zijn uitleg erbij) of een app van een ander (features/apps.js).
 *
 *   #meer            je apps, je stijl met een rij andere om op te tikken, en hoeveel er nog in de winkel staat
 *   #meer/winkel     alle apps, per soort, met bovenaan een carrousel van uitgelichte apps (icoon en tekening; tik voor de schermafbeeldingen)
 *   #meer/<id>       de pagina van één app: eerst het icoon, na een tik de schermafbeeldingen, openen, toevoegen, in de balk zetten, weghalen
 *   #meer/anderen    apps van anderen
 *   #meer/stijlen    hoe de app eruitziet (features/stijlen.js), en #meer/foto de foto erachter (features/achterfoto.js)
 *
 * Instellingen is een eigen scherm (features/menu.js) en hoort hier niet bij.
 */
/** Zoveel tegelijk op de telefoon, zodat elk blad op het scherm past. Met de carrousel erbij passen er minder rijen. */
const RIJEN = 10, PER_BLAD = 6, PER_BLAD_UIT = 3;
const LABEL = { proef: ["Proef", "Deze app werkt, maar kan nog veranderen."], prive: ["Privé", "Alleen voor deze cloud gemaakt."] };
const BASIS = "basis", MIJN = "mijn";

function maak({ api, esc, me }, delen) {
  const $ = (s) => document.querySelector(s), tab = $("#tab-meer"), begin = $("#meerBegin"), thuis = $("#meerThuis"), een = $("#meerApp"), anderen = $("#meerAnderen"), stijlen = $("#meerStijlen"), foto = $("#meerFoto");
  let stand = null, fout = "", soort = "", blad = 0, alles = false, vraag = "", hier = "", winkelt = false, volgorde = [], bezig = false, uitPlek = 0, uitKlok = 0, platenOpen = false, kijkId = "", kijkPlek = 0;
  const kijker = document.createElement("dialog"); kijker.id = "appBeeldDlg"; kijker.className = "viewer"; kijker.setAttribute("aria-label", "Schermafbeelding"); document.body.append(kijker);

  // ───────── Welke apps er zijn ─────────

  const knoppen = () => delen.indeling.apps();
  /** Alles bij elkaar, in één vorm. `knop` = hoe je hem opent; een app zonder eigen scherm werkt binnen een andere. */
  function apps() {
    const extra = (stand?.pakketten ?? []).flatMap((p) => p.delen.map((o) => ({ ...o, extra: true, soort: p.id, soortnaam: p.naam, knop: knoppen().find((k) => [o.id, `deel-${o.id}`].includes(k.id)) })));
    const vast = knoppen().filter((k) => BASISAPPS[k.id]).map((k) => ({ id: k.id, naam: k.naam, icoon: k.icoon, ...BASISAPPS[k.id], aan: true, soort: BASIS, soortnaam: "Basis", knop: k }));
    return [...extra, ...vast];
  }
  const vind = (id) => apps().find((a) => a.id === id);

  // ───────── Je apps en de winkel ─────────

  const tegel = (k) => { const in_ = `<span class="tegel">${icoon(k.icoon)}</span>${esc(knip(k.naam))}`, wie = `data-tegel="${esc(k.id)}"`; return k.app ? `<button type="button" data-app="${esc(k.id)}" ${wie}>${in_}</button>` : `<a href="${esc(k.adres ?? `#${k.id}`)}" ${wie}>${in_}</a>`; };
  const pil = (a) => (LABEL[a.label] ? ` <span class="pill" title="${LABEL[a.label][1]}">${LABEL[a.label][0]}</span>` : "");
  const knopVan = (a) => (!a.aan ? (a.vast ? "" : `<button type="button" class="btn" data-erbij="${esc(a.id)}" data-geen-icoon aria-label="${esc(a.naam)} toevoegen">Toevoegen</button>`)
    : a.knop ? `<a class="btn ghost" href="${esc(a.knop.adres ?? `#${a.knop.id}`)}" data-geen-icoon aria-label="${esc(a.naam)} openen">Openen</a>` : `<span class="muted">Staat aan</span>`);
  const regel = (a) => `<li data-id="${esc(a.id)}"><a class="winkel-app" href="#meer/${esc(a.id)}"><span class="tegel">${icoon(a.icoon)}</span><span class="grow"><b>${esc(a.naam)}${pil(a)}</b><small>${esc(a.uitleg)}</small></span></a>${knopVan(a)}</li>`;

  /** Wat je nog niet hebt eerst. Blijft staan zolang je kijkt: anders springt een app weg op het moment dat je hem toevoegt. */
  function orden() { volgorde = apps().sort((a, b) => Number(a.aan) - Number(b.aan) || Number(a.soort === BASIS) - Number(b.soort === BASIS)).map((a) => a.id); }
  const beeld = (id, n, naam) => `<img src="${beeldenVan(id)[n]}" alt="${esc(n ? `${naam}, tweede scherm` : naam)}" width="390" height="760" loading="lazy" decoding="async">`;
  const vormVan = (id) => [...id].reduce((n, c) => n + c.charCodeAt(0), 0) % 4;
  /** Het beginplaatje: het icoon bovenaan, met tekeningen eromheen. Geen schermafbeelding. */
  const plaat = (a, extra = "") => `<span class="tegel">${icoon(a.icoon)}</span><i></i><i></i><i></i>${extra}`;
  /** Uitgelichte apps die je nog niet hebt, van de gekozen soort. */
  function uitgelicht() {
    if (soort === MIJN || soort === BASIS) return [];
    const past = (a) => a && a.extra && !a.aan && !a.vast && BEELDEN[a.id] && (!soort || a.soort === soort);
    const eerst = UITGELICHT.map(vind).filter(past), rest = apps().filter((a) => past(a) && !eerst.includes(a));
    return [...eerst, ...rest].slice(0, 6);
  }
  function carrousel() {
    const l = uitgelicht(); if (l.length < 2) return "";
    uitPlek = Math.max(0, Math.min(uitPlek, l.length - 1));
    return `<section class="app-carrousel" aria-roledescription="carrousel" aria-label="Uitgelicht">
      <div class="meer-kop"><h3>Uitgelicht</h3><button type="button" class="ghost icoonknop" data-uit="-1" data-geen-icoon aria-label="Vorige">${icoon("links")}</button><button type="button" class="ghost icoonknop" data-uit="1" data-geen-icoon aria-label="Volgende">${icoon("rechts")}</button></div>
      <div class="app-carrousel-rij" tabindex="0">${l.map((a, i) => `<article class="app-kaart" data-i="${i}"><button type="button" class="app-plaat" data-kijk="${esc(a.id)}" data-vorm="${vormVan(a.id)}" data-geen-icoon aria-label="${esc(`Schermafbeeldingen van ${a.naam}`)}">${plaat(a)}</button><a href="#meer/${esc(a.id)}"><span><b>${esc(a.naam)}${pil(a)}</b><small>${esc(a.uitleg)}</small></span></a>${knopVan(a)}</article>`).join("")}</div>
      <div class="app-stippen" role="tablist" aria-label="Uitgelicht">${l.map((a, i) => `<button type="button" role="tab" data-stip="${i}" data-geen-icoon aria-label="${esc(a.naam)}" aria-selected="${i === uitPlek}"></button>`).join("")}</div>
    </section>`;
  }
  function schuifUit(n, naar) {
    const rij = $("#meerList .app-carrousel-rij"), kaarten = [...(rij?.querySelectorAll(".app-kaart") ?? [])]; if (!kaarten.length) return;
    uitPlek = naar ?? (uitPlek + n + kaarten.length) % kaarten.length;
    kaarten[uitPlek].scrollIntoView({ inline: "start", block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    for (const s of $("#meerList .app-stippen")?.children ?? []) s.setAttribute("aria-selected", String(Number(s.dataset.stip) === uitPlek));
  }
  function uitBij() {
    clearInterval(uitKlok); const rij = $("#meerList .app-carrousel-rij"); if (!rij) return;
    rij.addEventListener("scroll", () => { const kaarten = [...rij.querySelectorAll(".app-kaart")]; const i = kaarten.findIndex((k) => k.offsetLeft + k.offsetWidth / 2 > rij.scrollLeft + 8); if (i >= 0 && i !== uitPlek) { uitPlek = i; for (const s of $("#meerList .app-stippen")?.children ?? []) s.setAttribute("aria-selected", String(Number(s.dataset.stip) === uitPlek)); } }, { passive: true });
    rij.addEventListener("keydown", (e) => { if (e.key === "ArrowRight") { e.preventDefault(); schuifUit(1); } if (e.key === "ArrowLeft") { e.preventDefault(); schuifUit(-1); } });
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) uitKlok = setInterval(() => { if (!tab.hidden && winkelt && !vraag && !rij.matches(":hover") && !rij.contains(document.activeElement)) schuifUit(1); }, 6000);
    schuifUit(0, uitPlek);
  }
  function winkel() {
    const soorten = [["", "Alles"], ...(apps().some((a) => a.extra && a.aan) ? [[MIJN, "Toegevoegd"]] : []), ...stand.pakketten.map((p) => [p.id, p.naam]), [BASIS, "Basis"]];
    if (!soorten.some(([id]) => id === soort)) soort = ""; // de laatste van die soort is weg
    const lijst = volgorde.map(vind).filter((a) => a && (!soort || (soort === MIJN ? a.extra && a.aan : a.soort === soort)));
    const per = phoneScreen() ? (uitgelicht().length >= 2 ? PER_BLAD_UIT : PER_BLAD) : lijst.length;
    const bladen = phoneScreen() ? Math.ceil(lijst.length / per) : 1; blad = Math.max(0, Math.min(blad, bladen - 1));
    return `${carrousel()}<div class="winkel-soorten" role="tablist" aria-label="Soort">${soorten.map(([id, naam]) => `<button type="button" role="tab" data-soort="${esc(id)}" data-geen-icoon aria-selected="${id === soort}">${esc(naam)}</button>`).join("")}</div>
      <ul class="winkel">${(bladen > 1 ? lijst.slice(blad * per, (blad + 1) * per) : lijst).map(regel).join("")}</ul>
      ${bladen > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${blad ? "" : "disabled"}>Vorige</button><span class="muted">${blad + 1} van ${bladen}</span><button type="button" class="ghost" data-blad="1" ${blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}
      <p class="winkel-voet"><a href="#meer/anderen">Apps van anderen</a></p>`;
  }
  /** Wat er in de winkel ligt, in één regel. */
  function wenk() {
    const erbij = apps().filter((a) => a.extra && !a.aan && !a.vast); if (!erbij.length) return "";
    return `<a class="winkel-wenk" href="#meer/winkel"><span class="wenk-iconen" aria-hidden="true">${erbij.slice(0, 3).map((a) => `<span class="tegel">${icoon(a.icoon)}</span>`).join("")}</span><span class="grow"><b>${erbij.length === 1 ? "Nog 1 app om toe te voegen" : `Nog ${erbij.length} apps om toe te voegen`}</b><small>${esc(erbij.slice(0, 3).map((a) => a.naam).join(", "))}</small></span>${icoon("rechts", "chev")}</a>`;
  }
  function gevonden() {
    const woorden = plat(vraag).split(/\s+/).filter(Boolean), past = (...s) => { const t = plat(s.join(" ")); return woorden.every((w) => t.includes(w)); };
    // Wat in de naam staat eerst.
    const lijst = apps().filter((a) => past(a.naam, a.uitleg, a.soortnaam, ...a.kan)).sort((a, b) => Number(past(b.naam)) - Number(past(a.naam))), los = knoppen().filter((k) => k.app && past(k.naam));
    if (!lijst.length && !los.length) return `<p class="muted">Geen app gevonden. <a href="#zoeken">Zoeken in alles</a></p>`;
    return `${los.length ? `<nav class="menu-apps" aria-label="Apps">${los.map(tegel).join("")}</nav>` : ""}<ul class="winkel">${lijst.slice(0, phoneScreen() ? 8 : 40).map(regel).join("")}</ul>`;
  }
  function vul() {
    // Op de telefoon eerst Chat als daar iets nieuws is (dat staat dan ook op de knop Meer), en daarna wat je onderin nog niet ziet staan.
    const mijn = knoppen(), eerst = (k) => (k.id === "deel-chat" && !k.inBalk && delen.chat.nieuw() ? 0 : k.inBalk ? 2 : 1), rij = phoneScreen() ? mijn.toSorted((a, b) => eerst(a) - eerst(b)) : mijn, kort = phoneScreen() && !alles && rij.length > RIJEN;
    const mis = fout ? `<p class="error" role="alert">${esc(fout)}</p>` : "";
    $("#meerList").innerHTML = vraag ? gevonden() : winkelt ? (stand?.pakketten.length ? winkel() : mis || `<p class="muted">Laden…</p>`) : `<section class="meer-apps"><div class="meer-kop"><h3>Jouw apps</h3>${kort ? `<button type="button" class="ghost" data-alles data-geen-icoon>${esc(`Alle ${rij.length}`)}</button>` : ""}<a href="#instellingen/indeling">Balk aanpassen</a></div>
      <nav class="menu-apps" aria-label="Apps">${(kort ? rij.slice(0, RIJEN) : rij).map(tegel).join("")}</nav></section>
      <section class="meer-stijl"><div class="meer-kop"><h3>Jouw stijl</h3>${delen.stijlen.metFoto() ? `<a href="#meer/foto">Foto kiezen</a>` : ""}<a href="#meer/stijlen">Alle stijlen</a></div>${delen.stijlen.rij()}</section>
      ${stand?.pakketten.length ? wenk() : mis}`;
    delen.chat.toon(); // hoeveel berichten er nieuw zijn
    // De gekozen soort in beeld, ook als de rij breder is dan het scherm.
    const gekozen = $("#meerList .winkel-soorten [aria-selected=true]"), rijtje = gekozen?.parentElement;
    if (rijtje) rijtje.scrollLeft = gekozen.offsetLeft - rijtje.offsetLeft - (rijtje.clientWidth - gekozen.offsetWidth) / 2;
    uitBij();
  }

  // ───────── De pagina van één app ─────────

  const schakel = (wat, aan, naam, sub, uit = false) => `<li><label class="switch"><input type="checkbox" role="switch" data-wat="${wat}" ${aan ? "checked" : ""} ${uit ? "disabled" : ""}><span>${naam}<small>${sub}</small></span></label></li>`;
  function tekenApp() {
    const a = vind(hier);
    if (!a) { een.innerHTML = `<p class="${stand || fout ? "" : "muted"}">${esc(!stand && !fout ? "Laden…" : fout || "Deze app is er niet in jouw cloud.")}</p><p><a class="btn" href="#meer">Naar Meer</a></p>`; return; }
    const eigen = Object.entries(MENU).find(([, m]) => m.tab === a.id), [label, zegt] = LABEL[a.label] ?? [];
    const rijen = [a.aan && a.knop?.past ? schakel("balk", a.knop.inBalk, "In de balk", phoneScreen() ? "Onderin op je telefoon" : "Links op je computer") : "",
      a.extra && stand.samen ? schakel("anderen", a.anderen, "Ook voor de anderen", "Iedereen in je cloud kan hem dan gebruiken") : "",
      eigen ? `<li><a class="meer-row" href="#instellingen/${eigen[0]}"><span class="grow">${esc(eigen[1].naam)}</span>${icoon("rechts", "chev")}</a></li>` : ""].filter(Boolean);
    const platen = beeldenVan(a.id), kan = `${a.kan.length ? `<ul class="app-kan">${a.kan.map((k) => `<li>${icoon("vink")}<span>${esc(k)}</span></li>`).join("")}</ul>` : ""}${a.gegevens ? `<p class="app-gegevens">${icoon("slot")}<span>${esc(a.gegevens)}</span></p>` : ""}`;
    een.innerHTML = `<header class="app-kop"><span class="tegel">${icoon(a.icoon)}</span><div><h2>${esc(a.naam)}</h2><p class="muted">${esc(a.soortnaam)}${label ? ` <span class="pill">${label}</span>` : ""}</p></div></header>
      <p class="app-doe">${!a.aan ? (a.vast ? "" : `<button type="button" class="primary" data-erbij="${esc(a.id)}">Toevoegen</button>`) : a.knop ? `<a class="btn primary" href="${esc(a.knop.adres ?? `#${a.knop.id}`)}">Openen</a>` : ""} <a class="btn" href="${hulpAdres(`#meer/${a.id}`)}" target="_blank" rel="noopener noreferrer">Uitleg</a></p>
      ${platen.length ? `<button type="button" class="app-plaat app-plaat-groot" data-beelden data-vorm="${vormVan(a.id)}" data-geen-icoon aria-expanded="${platenOpen}" aria-controls="appBeelden" aria-label="${esc(`Schermafbeeldingen van ${a.naam} laten zien`)}">${plaat(a, `<small>${platenOpen ? "Schermafbeeldingen" : "Tik om de schermafbeeldingen te zien"}</small>`)}</button>${platenOpen ? `<div class="app-beelden" id="appBeelden" role="group" tabindex="0" aria-label="${esc(`Schermafbeeldingen van ${a.naam}`)}">${platen.map((_, i) => `<button type="button" class="app-beeld" data-beeld="${i}" data-geen-icoon aria-label="${esc(i ? `${a.naam}, tweede scherm, hele scherm` : `${a.naam}, hele scherm`)}">${beeld(a.id, i, a.naam)}</button>`).join("")}</div>` : ""}` : ""}
      <p>${esc(a.uitleg)}</p>${label ? `<p class="muted">${esc(zegt)}</p>` : ""}
      ${phoneScreen() && kan ? `<details class="fold"><summary>Wat je ermee kunt</summary>${kan}</details>` : kan}
      ${rijen.length ? `<ul class="meer-group">${rijen.join("")}</ul>` : ""}
      ${!a.extra ? "" : a.vast ? `<p class="muted">De eigenaar heeft dit voor je vastgezet.</p>` : a.aan ? `<p class="app-weg"><button type="button" class="ghost" data-weg="${esc(a.id)}">Weghalen</button><small class="muted">Wat je erin bewaarde, blijft bewaard.</small></p>` : ""}`;
  }

  // ───────── Halen en bewaren ─────────

  const teken = () => { if (hier) tekenApp(); else vul(); };
  function neem(nieuw) {
    stand = nieuw; fout = ""; Object.assign(me(), { onderdelen: nieuw.onderdelen, uitbreidingen: nieuw.uitbreidingen });
    delen.indeling.opnieuw(); delen.uitbreidingen.bewaar();
  }
  async function haal() {
    try { neem(await api("/api/uitbreidingen")); } catch (err) { if (!stand) fout = navigator.onLine ? err.message : "Zonder verbinding zie je alleen de apps die je al hebt."; }
  }
  /** Aan- of uitzetten, voor jezelf of voor de anderen. Uitzetten kan meteen terug. */
  async function zet(id, body) {
    if (bezig) return; bezig = true; tab.querySelectorAll(":is(#meerList, #meerApp) :is(button, input)").forEach((k) => { k.disabled = true; });
    try { neem(await api(`/api/uitbreidingen/${id}`, { method: "PUT", body })); return true; } catch (err) { melding(err.message); return false; } finally { bezig = false; teken(); }
  }
  async function weg(id) {
    const naam = vind(id).naam;
    if (await zet(id, { aan: false })) melding(`${naam} is weggehaald.`, () => zet(id, { aan: true }));
    een.querySelector("button")?.focus();
  }

  // ───────── Schermafbeeldingen, ook op het hele scherm ─────────

  function tekenKijk() {
    const a = vind(kijkId), platen = beeldenVan(kijkId); if (!a || !platen.length) return kijker.open && kijker.close();
    kijkPlek = Math.max(0, Math.min(kijkPlek, platen.length - 1));
    const naam = kijkPlek ? `${a.naam}, tweede scherm` : a.naam, heel = !!document.fullscreenElement;
    kijker.innerHTML = `<div class="viewer-bar"><button type="button" class="ghost icoonknop" data-kijk-stap="-1" data-geen-icoon aria-label="Vorige" ${kijkPlek ? "" : "disabled"}>${icoon("links")}</button><span class="grow">${esc(platen.length > 1 ? `${kijkPlek + 1} van ${platen.length}` : a.naam)}</span><button type="button" class="ghost icoonknop" data-heel data-geen-icoon aria-label="${heel ? "Hele scherm uit" : "Hele scherm"}">${icoon("vergroot")}</button><button type="button" class="ghost icoonknop" data-kijk-dicht data-geen-icoon aria-label="Sluiten">${icoon("sluit")}</button><button type="button" class="ghost icoonknop" data-kijk-stap="1" data-geen-icoon aria-label="Volgende" ${kijkPlek < platen.length - 1 ? "" : "disabled"}>${icoon("rechts")}</button></div>
      <div class="viewer-media"><img src="${platen[kijkPlek]}" alt="${esc(naam)}"></div>`;
  }
  function openKijk(id, n) {
    kijkId = id; kijkPlek = n; tekenKijk();
    if (!kijker.open) { kijker.showModal(); history.pushState({ venster: kijker.id }, ""); }
    kijker.querySelector("[data-kijk-dicht]")?.focus();
  }
  function dichtKijk() { if (document.fullscreenElement) void document.exitFullscreen(); if (kijker.open) kijker.close(); }
  kijker.addEventListener("click", (e) => {
    if (e.target === kijker || e.target.closest("[data-kijk-dicht]")) return dichtKijk();
    const stap = e.target.closest("[data-kijk-stap]"); if (stap) { kijkPlek += Number(stap.dataset.kijkStap); tekenKijk(); return; }
    if (e.target.closest("[data-heel]")) { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen?.().catch(() => {}); }
  });
  kijker.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") { e.preventDefault(); kijkPlek += 1; tekenKijk(); }
    if (e.key === "ArrowLeft") { e.preventDefault(); kijkPlek -= 1; tekenKijk(); }
  });
  kijker.addEventListener("close", () => { if (document.fullscreenElement) void document.exitFullscreen(); if (history.state?.venster === kijker.id) history.back(); });
  document.addEventListener("fullscreenchange", () => { if (kijker.open) tekenKijk(); });
  addEventListener("popstate", () => { if (kijker.open && history.state?.venster !== kijker.id) dichtKijk(); });

  tab.addEventListener("click", async (e) => {
    const b = e.target.closest(":is(#meerList, #meerApp) button"); if (!b) return; const d = b.dataset; // de stijlen en de foto regelen hun eigen knoppen
    if (d.app) return delen.indeling.open(d.app);
    if ("alles" in d) { alles = true; vul(); return $(`#meerList .menu-apps > :nth-child(${RIJEN + 1})`).focus(); }
    if ("soort" in d) { soort = d.soort; blad = 0; uitPlek = 0; orden(); vul(); return $(`[data-soort="${soort}"]`).focus(); }
    if (d.uit) return schuifUit(Number(d.uit));
    if ("stip" in d) return schuifUit(0, Number(d.stip));
    if (d.kijk) return openKijk(d.kijk, 0);
    if ("beelden" in d) { platenOpen = !platenOpen; tekenApp(); return (platenOpen ? $("#meerApp .app-beelden button") : $("#meerApp [data-beelden]"))?.focus({ preventScroll: true }); }
    if ("beeld" in d) return openKijk(hier, Number(d.beeld));
    if (d.blad) { blad += Number(d.blad); vul(); return ($(`#meerList [data-blad="${d.blad}"]:enabled`) ?? $("#meerList [data-blad]:enabled")).focus({ preventScroll: true }); }
    if (d.weg) return weg(d.weg);
    if (!d.erbij) return;
    if (!await zet(d.erbij, { aan: true })) return;
    // Meteen kunnen openen: de knop die je net indrukte wordt Openen.
    (hier ? $("#meerApp .app-doe a") : $(`#meerList [data-id="${d.erbij}"] > .btn`) ?? $(`#meerList [data-id="${d.erbij}"] a`))?.focus({ preventScroll: true });
  });
  tab.addEventListener("change", async (e) => {
    const t = e.target;
    const { wat } = t.dataset; if (!wat) return;
    if (wat === "balk") await delen.indeling.inBalk(vind(hier).knop.id, t.checked, teken); else await zet(hier, { anderen: t.checked });
    $(`#meerApp [data-wat="${wat}"]`)?.focus({ preventScroll: true });
  });
  // Een app ingedrukt houden (of rechtsklikken) opent zijn pagina, waar je hem ook weghaalt of in de balk zet.
  tab.addEventListener("contextmenu", (e) => { const id = e.target.closest("[data-tegel]")?.dataset.tegel.replace(/^deel-/, ""); if (id && vind(id)) { e.preventDefault(); location.hash = `meer/${id}`; } });
  const veld = $("#meerZoek");
  veld.addEventListener("input", () => { vraag = veld.value.trim(); vul(); });
  veld.form.addEventListener("submit", (e) => { e.preventDefault(); veld.blur(); });
  matchMedia("(max-width: 900px)").addEventListener("change", () => { if (!tab.hidden && !anderen.contains(document.activeElement)) teken(); });

  return {
    async show(sub = "") {
      const ander = sub === "anderen", vorm = delen.stijlen.past(sub), beeld = sub === "foto", blad1 = ["", "winkel", "stijlen"].includes(sub); winkelt = sub === "winkel"; const volgende = ander || vorm || beeld || blad1 ? "" : sub; if (volgende !== hier) platenOpen = false; hier = volgende;
      begin.hidden = !blad1; thuis.hidden = !blad1 || vorm; een.hidden = !hier; anderen.hidden = !ander; stijlen.hidden = !vorm; foto.hidden = !beeld; delen.terug.pijl(!blad1 && `meer/${sub}`);
      for (const a of begin.querySelectorAll("nav a")) if (a.hash === (sub ? `#meer/${sub}` : "#meer")) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
      if (blad1) { orden(); blad = 0; uitPlek = 0; } tab.scrollTop = 0; if (vorm) return delen.stijlen.show(sub); if (beeld) return delen.achterfoto.show(); if (!ander) teken();
      if (ander) return delen.apps.show();
      if (!sub) void delen.stijlen.haal().then(() => { if (!thuis.hidden && !winkelt && !vraag) teken(); });
      await haal(); if (!volgorde.length || !hier && !vraag) orden(); teken();
    },
    /** De balk veranderde, of er kwam een app bij. */
    bij() { if (!tab.hidden && anderen.hidden && stijlen.hidden && foto.hidden) teken(); },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
