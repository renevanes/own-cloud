import * as gevonden from "../stukken/lijst.js"; // maakt de server uit de bestanden in web/stukken (src/webschil.ts)
import { icoon } from "/shared/iconen.js";
import { trekLa } from "/shared/la.js";
import { magNiet } from "/shared/mag.js";
import { melding } from "./melding.js";

/** De schermen waarvan de opbouw te kiezen is, zoals ze bij Indeling heten. Dezelfde als SCHERMEN in src/stijlen/pakket.ts. */
export const SCHERMEN = { vandaag: "Vandaag", mail: "Mail op een breed scherm", bericht: "Een geopende mail", balk: "Balk met knoppen" };

/**
 * De opbouw van schermen. Een stijl noemt per scherm welke stukken er staan en waar (`opbouw` in stijl.json, stijlen/LEESMIJ.md); een stuk is een bestand in
 * web/stukken dat zichzelf tekent. Hier komen ze op hun plek: onder elkaar, samen op een vel, in een la die je omhoog trekt, of in kolommen. Bij Indeling kan
 * iemand per scherm de opbouw van een andere stijl nemen. Noemt niemand iets, dan gebeurt hier niets en is elk scherm zoals het altijd was.
 */
function maak({ api, esc, me, post, agenda, metTerugknop, naarScherm }, delen) {
  const $ = (s, el = document) => el.querySelector(s), app = $("#app"), dag = $("#tab-vandaag"), balk = $("#app > .topbar"), kopDag = $(".dag-kop", dag), inrichten = $("#dagInrichten"), snel = $('[data-blok="snel"]', dag), snelPlek = document.createComment("snel");
  const smal = matchMedia("(max-width: 900px)"), ruim = matchMedia("(min-width: 1560px)"), nieuwDlg = document.createElement("dialog"), nieuwKnop = document.createElement("button");
  snel.before(snelPlek);

  /** De opbouw die voor dit scherm geldt, of null als het gewoon is. */
  function van(scherm) {
    const { opbouw = {}, opbouwen = {} } = delen.indeling.keuze(), kies = opbouw[scherm];
    return (kies ? opbouwen[kies] : delen.thema.pakket()?.opbouw)?.[scherm] ?? null;
  }
  const doe = {
    afspraak: (e) => agenda.open(e).catch((err) => melding(err.message)),
    nieuw: (start) => agenda.nieuw({ start }).catch((err) => melding(err.message)),
    /** Een andere dag in de tijdlijn. */
    kies(ms) { gekozen = ms; opnieuw(); },
    naar: (hash) => { location.hash = hash; },
    taak: { klaar: (t) => delen.taken.check(t), open: async (t) => metTerugknop(await delen.taken.open(t)), vegen: (t) => delen.taken.vegen(t) },
    mail: {
      open: (id) => post.open({ id }).catch((err) => melding(err.message)),
      async antwoord(id) { try { const m = await post.open({ id }); if (m) await delen.voorstel.open(m); } catch (err) { melding(err.message); } },
      hoeftNiet: (w) => delen.ochtend.hoeftNiet(w),
    },
    klus: (x) => delen.vandaag.klus(x),
    /** De kleur achter de statusbalk van de telefoon, zolang Vandaag open is. */
    rand(kleur) { rand = kleur; randBij(); },
    opnieuw: () => opnieuw(),
  };
  let gekozen = null, rand = null, laatst = null;
  const context = { api, esc, doe, delen, post, app };

  /** Maakt van een lijst plekken de vakken op het scherm. `stukken` krijgt elk stuk dat erin zit. */
  function zet(plekken, stukken) {
    return plekken.flatMap((p) => {
      if (typeof p === "string") {
        const soort = gevonden[p]; if (!soort) return []; // een stuk uit een nieuwere versie: de rest staat er gewoon
        const el = document.createElement("section"); el.className = "stuk"; el.dataset.stuk = p; el.classList.toggle("vult", !!soort.vult); stukken.push({ soort, el, ...soort.maak(el, context) }); return [el];
      }
      const vel = document.createElement("div"), binnen = zet(p.la ?? p, stukken); vel.className = p.la ? "op-la" : "op-vel"; vel.classList.toggle("vult", !p.la && binnen.some((b) => b.classList.contains("vult")));
      if (p.la) { const la = trekLa(vel, binnen); stukken.push({ soort: {}, teken() {}, open: la.dicht, weg: la.weg }); } else vel.append(...binnen);
      return [vel];
    });
  }

  // ───────── Vandaag ─────────
  const vak = document.createElement("div"); vak.className = "opbouw"; dag.append(vak); vak.hidden = true;
  let staat = "", opDag = [];
  function bouwDag() {
    const hoe = van("vandaag"), soort = smal.matches ? "telefoon" : "computer", nu = hoe ? soort + JSON.stringify(hoe[soort]) : ""; if (nu === staat) return; staat = nu;
    // Wat van het scherm zelf is gaat eerst terug naar zijn plek; de stukken worden opnieuw gemaakt.
    dag.prepend(kopDag); kopDag.after($("#dagHeld"), $("#dagCijfers"), inrichten); for (const b of vak.querySelectorAll("[data-blok]")) dag.append(b);
    for (const s of opDag) s.weg?.(); opDag = []; vak.replaceChildren(); vak.hidden = !hoe; dag.toggleAttribute("data-opbouw", !!hoe); app.toggleAttribute("data-lucht", false); if (!hoe) return;
    if (soort === "telefoon") vak.append(...zet(hoe.telefoon, opDag));
    else vak.append(...hoe.computer.map((k) => { const kolom = document.createElement("div"); kolom.className = "op-kolom"; kolom.style.flexGrow = k.breed; kolom.append(...zet(k.stukken, opDag)); return kolom; }));
    if (!opDag.some((s) => s.soort.blokken)) vak.append(...zet(["rest"], opDag)); // wat iemand zelf neerzette raakt nooit kwijt
    app.toggleAttribute("data-lucht", !!$('[data-stuk="lucht"]', vak)); opDag.find((s) => s.kop)?.kop.append(kopDag); rest().before(inrichten); vak.dataset.soort = soort;
  }
  const rest = () => opDag.find((s) => s.soort.blokken).el;
  /** Wat vandaag.js moet weten om de gewone blokken te schikken: waar ze heen gaan en welke er al in een stuk zitten. null = zoals altijd. */
  function dagplan() {
    bouwDag(); if (!staat) return null;
    return { sleutel: `${staat} ${plus()}`, rest: rest(), dekt: new Set([...opDag.flatMap((s) => s.soort.dekt ?? []), ...(plus() ? ["snel"] : [])]) };
  }
  function tekenDag(d) {
    const nu = Date.now(), begin = new Date(nu).setHours(0, 0, 0, 0); if (gekozen === null || gekozen < begin) gekozen = begin;
    laatst = { ...d, nu, begin, gekozen, wacht: delen.ochtend.wacht(), kleur: (e) => d.kleuren.get(e.calendar_id) ?? "#5b6470" };
    for (const s of opDag) s.teken(laatst);
  }

  // ───────── Mail ─────────
  /** Naast de mail: de dag van vandaag, op een scherm dat breed genoeg is. Haalt alleen je agenda op, en alleen zolang je het ziet. */
  const naast = document.createElement("aside"); naast.id = "mailNaast"; naast.hidden = true; naast.setAttribute("aria-label", "Je dag"); let naastStaat = "", opNaast = [], naastDag = null;
  function bouwNaast() {
    const hoe = !smal.matches && ruim.matches && !magNiet(me(), "app-agenda") ? van("mail")?.naast : null, nu = JSON.stringify(hoe ?? null); if (nu === naastStaat) return !!hoe; naastStaat = nu;
    for (const s of opNaast) s.weg?.(); opNaast = []; naast.replaceChildren(...(hoe ? zet(hoe, opNaast) : [])); naast.hidden = !hoe; if (hoe && !naast.parentElement) $("#tab-mail").append(naast); if (!hoe) naast.remove(); return !!hoe;
  }
  async function toonNaast(opnieuw = false) {
    if ($("#tab-mail").hidden || !bouwNaast()) return;
    const nu = Date.now(), begin = new Date(nu).setHours(0, 0, 0, 0), eind = new Date(begin); eind.setDate(eind.getDate() + 7); if (gekozen === null || gekozen < begin) gekozen = begin;
    if (!opnieuw || !naastDag) try { const [ev, ag] = await Promise.all([api(`/api/events?from=${begin}&to=${eind.getTime()}`), api("/api/calendars")]); naastDag = { week: delen.vandaag.opVolgorde(ev), kleuren: new Map(ag.map((c) => [c.id, c.color])) }; } catch { return; }
    const d = { ...naastDag, nu, begin, gekozen, geladen: true, grens: delen.vandaag.grens, mag: (b) => b === "agenda", kleur: (e) => naastDag.kleuren.get(e.calendar_id) ?? "#5b6470" }; for (const s of opNaast) s.teken(d);
  }
  /** Onder een geopende mail; schermen/mail.js roept dit aan als het bericht er staat. */
  function bericht(m) {
    const hoe = van("bericht")?.onder; if (!hoe) return; const onder = document.createElement("div"), stukken = []; onder.className = "bericht-onder"; onder.append(...zet(hoe, stukken));
    $("#reader").append(onder); for (const s of stukken) s.teken({ bericht: m }); onder.hidden = [...onder.children].every((x) => x.hidden);
  }

  // ───────── De balk ─────────
  const plus = () => !!van("balk")?.[smal.matches ? "telefoon" : "computer"];
  Object.assign(nieuwKnop, { type: "button", id: "balkNieuw", innerHTML: `${icoon("plus")}<span>Nieuw</span>` }); nieuwKnop.setAttribute("aria-label", "Nieuw"); nieuwKnop.dataset.geenIcoon = "";
  nieuwDlg.id = "nieuwDlg"; nieuwDlg.className = "dlg"; document.body.append(nieuwDlg);
  const NIEUW = { mail: ["mail", "Bericht", () => delen.mail.open({})], agenda: ["agenda", "Afspraak", () => agenda.nieuw({ start: heelUur() })], taken: ["taken", "Taak", async () => metTerugknop(await delen.taken.open({}))], notities: ["notitie", "Notitie", () => { location.hash = "notities/nieuw"; }] };
  const heelUur = () => new Date().setHours(new Date().getHours() + 1, 0, 0, 0);
  function bouwBalk() {
    const hoe = van("balk"), aan = plus(); app.toggleAttribute("data-plus", aan); app.toggleAttribute("data-breed", !smal.matches && hoe?.computer === "breed");
    if (!aan) { nieuwKnop.remove(); if (snel.parentElement === nieuwDlg) snelPlek.after(snel); return; }
    if (smal.matches) balk.append(nieuwKnop); else $(".tabs").before(nieuwKnop);
  }
  nieuwKnop.onclick = () => {
    nieuwDlg.innerHTML = `<div class="row"><h2 class="grow">Nieuw</h2><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div><div class="nieuw-snel"></div>
      <div class="nieuw-rij">${Object.entries(NIEUW).filter(([k]) => !magNiet(me(), `app-${k}`)).map(([k, [teken, naam]]) => `<button type="button" data-geen-icoon data-nieuw="${k}"><span class="tegel">${icoon(teken)}</span>${naam}</button>`).join("")}</div>`;
    snel.hidden = false; $(".nieuw-snel", nieuwDlg).append(snel); nieuwDlg.showModal(); metTerugknop(nieuwDlg);
  };
  nieuwDlg.addEventListener("close", () => { snelPlek.after(snel); snel.hidden = !!dagplan()?.dekt.has("snel"); });
  /** Eerst dit venster dicht, met zijn stap in de geschiedenis; dan pas het volgende. */
  const sluitNieuw = () => new Promise((klaar) => { if (!nieuwDlg.open) return klaar(); addEventListener("popstate", () => klaar(), { once: true }); nieuwDlg.close(); });
  nieuwDlg.addEventListener("click", async (e) => { if (e.target === nieuwDlg || e.target.closest("[data-dicht]")) return nieuwDlg.close(); const b = e.target.closest("[data-nieuw]"); if (b) { await sluitNieuw(); try { await NIEUW[b.dataset.nieuw][2](); } catch (err) { melding(err.message); } } });

  // ───────── Bijhouden ─────────
  function randBij() { const kleur = !dag.hidden && !app.hidden && app.hasAttribute("data-lucht") && smal.matches ? rand : null; $("meta[name=theme-color]")?.setAttribute("content", kleur ?? getComputedStyle(document.documentElement).getPropertyValue("--bg").trim()); window.EigenPhone?.rand?.(kleur ?? ""); }
  function opnieuw() { if (!dag.hidden && laatst) tekenDag(laatst); void toonNaast(true); }
  /** Een andere stijl, een andere keuze bij Indeling, of het venster werd smal of breed. */
  function bij() { bouwBalk(); delen.indeling.opnieuw(); if (!dag.hidden) delen.vandaag.teken(); void toonNaast(); randBij(); }
  window.addEventListener("stijl", bij); smal.addEventListener("change", bij); ruim.addEventListener("change", () => void toonNaast()); window.addEventListener("nacht", opnieuw);
  setInterval(() => { if (!document.hidden) void toonNaast(); }, 60_000);

  return {
    van, plus, dag: dagplan, teken: tekenDag, bericht, bij,
    /** Er gaat een scherm open (schermen/tabs.js). */
    open(tab) { if (tab === "vandaag") { gekozen = null; for (const s of opDag) s.open?.(); } if (tab === "mail") { gekozen = null; for (const s of opNaast) s.open?.(); void toonNaast(); } if (tab !== "vandaag") randBij(); },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
