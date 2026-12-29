import * as gevonden from "../stukken/lijst.js"; // maakt de server uit de bestanden in web/stukken (src/webschil.ts)
import { icoon } from "/shared/iconen.js";
import { trekLa } from "/shared/la.js";
import { zetLucht } from "/shared/lucht.js";
import { magNiet } from "/shared/mag.js";
import { groot } from "/shared/wanneer.js";
import { melding } from "./melding.js";

/** De schermen waarvan de opbouw te kiezen is, zoals ze bij Indeling heten. Dezelfde als SCHERMEN in src/stijlen/pakket.ts. */
export const SCHERMEN = { vandaag: "Vandaag", mail: "Mail", bericht: "Een geopende mail", balk: "Balk met knoppen" };

/**
 * De opbouw van schermen. Een stijl noemt per scherm welke stukken er staan en waar (`opbouw` in stijl.json, stijlen/LEESMIJ.md); een stuk is een bestand in
 * web/stukken dat zichzelf tekent. Hier komen ze op hun plek: onder elkaar, samen op een vel, naast elkaar, in een la die je omhoog trekt, of in kolommen. Bij Indeling kan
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
    nieuw: (start, meer = {}) => agenda.nieuw({ start, ...meer }).catch((err) => melding(err.message)),
    /** Een andere dag in de tijdlijn. */
    kies(ms) { gekozen = ms; opnieuw(); },
    /** Een dag laten zien: hier als er een stuk staat dat dat kan, en anders in Agenda. */
    dag(ms) { if (opDag.some((s) => s.soort.dagen)) return doe.kies(ms); const x = new Date(ms); Object.assign(agenda.stand(), { selected: x, month: new Date(x.getFullYear(), x.getMonth(), 1) }); location.hash = "agenda"; agenda.gewijzigd(); },
    naar: (hash) => { location.hash = hash; },
    taak: { klaar: (t) => delen.taken.check(t), open: async (t) => metTerugknop(await delen.taken.open(t)), vegen: (t) => delen.taken.vegen(t) },
    mail: {
      open: (id) => post.open({ id }).catch((err) => melding(err.message)),
      async antwoord(id, wat) { try { const m = await post.open({ id }); if (m) await delen.voorstel.open(m, wat); } catch (err) { melding(err.message); } },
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
      const vak = document.createElement("div"), soort = Array.isArray(p) ? "vel" : Object.keys(p)[0], binnen = zet(Array.isArray(p) ? p : p[soort], stukken), vult = soort === "rol" || soort !== "la" && binnen.some((b) => b.classList.contains("vult"));
      vak.className = `op-${soort}`; vak.classList.toggle("vult", vult); if (soort !== "la") { vak.append(...binnen); return [vak]; }
      const la = trekLa(vak, binnen); stukken.push({ soort: {}, teken() {}, open: la.dicht, weg: la.weg });
      return [vak];
    });
  }

  // ───────── Vandaag ─────────
  /** De kolommen op de computer, elk met zijn eigen breedte. */
  const kolommen = (hoe) => hoe.computer.map((k) => { const kolom = document.createElement("div"); kolom.className = "op-kolom"; kolom.style.flexGrow = k.breed; kolom.append(...zet(k.stukken, opDag)); return kolom; });
  const vak = document.createElement("div"); vak.className = "opbouw"; dag.append(vak); vak.hidden = true;
  let staat = "", opDag = []; new ResizeObserver(() => window.dispatchEvent(new Event("opfoto"))).observe(vak); // er kwam een melding boven, of iets werd hoger: de letters op de foto schoven mee
  function bouwDag() {
    const hoe = van("vandaag"), soort = smal.matches ? "telefoon" : "computer", nu = hoe ? soort + JSON.stringify([hoe[soort], hoe.boven]) : ""; if (nu === staat) return; staat = nu;
    // Wat van het scherm zelf is gaat eerst terug naar zijn plek; de stukken worden opnieuw gemaakt.
    dag.prepend(kopDag); kopDag.after($("#dagHeld"), $("#dagCijfers"), inrichten); for (const b of vak.querySelectorAll("[data-blok]")) dag.append(b);
    for (const s of opDag) s.weg?.(); opDag = []; vak.replaceChildren(); vak.hidden = !hoe; dag.toggleAttribute("data-opbouw", !!hoe); app.toggleAttribute("data-lucht", false); if (!hoe) return;
    if (soort === "telefoon") vak.append(...zet(hoe.telefoon, opDag));
    else if (hoe.boven) { const kop = document.createElement("div"), onder = document.createElement("div"); kop.className = "op-boven"; onder.className = "op-kolommen"; kop.append(...zet(hoe.boven, opDag)); onder.append(...kolommen(hoe)); vak.append(kop, onder); } else vak.append(...kolommen(hoe));
    if (!opDag.some((s) => s.soort.blokken)) vak.append(...zet(["rest"], opDag)); // wat iemand zelf neerzette raakt nooit kwijt
    app.toggleAttribute("data-lucht", !!$('[data-stuk="lucht"]', vak)); opDag.find((s) => s.kop)?.kop.append(kopDag); rest().before(inrichten); vak.dataset.soort = soort; delen.bovenbalk.bij();
  }
  const rest = () => opDag.find((s) => s.soort.blokken).el;
  /** Wat vandaag.js moet weten om de gewone blokken te schikken: waar ze heen gaan en welke er al in een stuk zitten. null = zoals altijd. */
  function dagplan() {
    bouwDag(); if (!staat) return null;
    return { sleutel: `${staat} ${plus()}`, rest: rest(), dekt: new Set([...opDag.flatMap((s) => s.soort.dekt ?? []), ...(balkSoort() ? ["snel"] : [])]) };
  }
  function tekenDag(d) {
    const nu = Date.now(), begin = new Date(nu).setHours(0, 0, 0, 0); if (gekozen === null || gekozen < begin) gekozen = begin; achter();
    laatst = { ...d, nu, begin, gekozen, wacht: delen.ochtend.wacht(), kleur: (e) => d.kleuren.get(e.calendar_id) ?? "#5b6470" };
    for (const s of opDag) s.teken(laatst); window.dispatchEvent(new Event("opfoto")); // wat er los op een foto staat, staat nu op zijn plek
  }

  // ───────── Mail ─────────
  /** Naast de mail: de dag van vandaag, op een scherm dat breed genoeg is. Haalt alleen je agenda op, en alleen zolang je het ziet. */
  const naast = document.createElement("aside"); naast.id = "mailNaast"; naast.hidden = true; naast.setAttribute("aria-label", "Je dag"); let naastStaat = "", opNaast = [], naastDag = null;
  function bouwNaast() {
    const hoe = !smal.matches && ruim.matches && !magNiet(me(), "app-agenda") ? van("mail")?.naast ?? null : null, nu = JSON.stringify(hoe ?? null); if (nu === naastStaat) return !!hoe; naastStaat = nu;
    for (const s of opNaast) s.weg?.(); opNaast = []; naast.replaceChildren(...(hoe ? zet(hoe, opNaast) : [])); naast.hidden = !hoe; if (hoe && !naast.parentElement) $("#tab-mail").append(naast); if (!hoe) naast.remove(); return !!hoe;
  }
  async function toonNaast(opnieuw = false) {
    if ($("#tab-mail").hidden || !bouwNaast()) return;
    const nu = Date.now(), begin = new Date(nu).setHours(0, 0, 0, 0), eind = new Date(begin); eind.setDate(eind.getDate() + 7); if (gekozen === null || gekozen < begin) gekozen = begin;
    if (!opnieuw || !naastDag) try { const [ev, ag] = await Promise.all([api(`/api/events?from=${begin}&to=${eind.getTime()}`), api("/api/calendars")]); naastDag = { week: delen.vandaag.opVolgorde(ev), kleuren: new Map(ag.map((c) => [c.id, c.color])) }; } catch { return; }
    const d = { ...naastDag, nu, begin, gekozen, geladen: true, grens: delen.vandaag.grens, mag: (b) => b === "agenda", kleur: (e) => naastDag.kleuren.get(e.calendar_id) ?? "#5b6470" }; for (const s of opNaast) s.teken(d);
  }
  /** Boven de berichten in je inbox, niet als je zoekt of in een andere map bent; schermen/mail.js roept dit aan als de lijst er staat. */
  const boven = document.createElement("div"); boven.id = "mailBoven"; let bovenStaat = "", opBoven = [], gehaald = 0, inbox = false;
  function berichten(o = {}) {
    inbox = o.inbox ?? inbox; const hoe = van("mail")?.boven ?? null, nu = JSON.stringify(hoe); if (nu !== bovenStaat) { bovenStaat = nu; for (const s of opBoven) s.weg?.(); opBoven = []; boven.replaceChildren(...(hoe ? zet(hoe, opBoven) : [])); if (hoe) $("#messages").before(boven); else boven.remove(); }
    if (!hoe) return; boven.hidden = !inbox; for (const s of opBoven) s.teken({ nu: Date.now(), wacht: delen.ochtend.wacht() });
    if (inbox && Date.now() - gehaald > 60_000) { gehaald = Date.now(); delen.ochtend.haal().then(() => berichten()).catch(() => {}); }
  }
  /** Onder een geopende mail; schermen/mail.js roept dit aan als het bericht er staat. */
  function bericht(m) {
    const hoe = van("bericht")?.onder; if (!hoe) return; const onder = document.createElement("div"), stukken = []; onder.className = "bericht-onder"; onder.append(...zet(hoe, stukken));
    $("#reader").append(onder); for (const s of stukken) s.teken({ bericht: m, mag: magApp }); onder.hidden = [...onder.children].every((x) => x.hidden);
  }

  // ───────── De balk ─────────
  const balkSoort = () => van("balk")?.[smal.matches ? "telefoon" : "computer"] ?? null, /** Kost de knop Nieuw een plek in de balk? */ plus = () => ["plus", "zweeft"].includes(balkSoort());
  Object.assign(nieuwKnop, { type: "button", id: "balkNieuw", innerHTML: `${icoon("plus")}<span>Nieuw</span>` }); nieuwKnop.setAttribute("aria-label", "Nieuw"); nieuwKnop.dataset.geenIcoon = "";
  nieuwDlg.id = "nieuwDlg"; nieuwDlg.className = "dlg"; document.body.append(nieuwDlg);
  const NIEUW = { mail: ["mail", "Bericht", () => delen.mail.open({})], agenda: ["agenda", "Afspraak", () => agenda.nieuw({ start: heelUur() })], taken: ["taken", "Taak", async () => metTerugknop(await delen.taken.open({}))], notities: ["notitie", "Notitie", () => { location.hash = "notities/nieuw"; }] };
  /** Alleen van een app die je mag gebruiken. */
  const magApp = (app) => !magNiet(me(), `app-${app}`), nieuw = () => Object.entries(NIEUW).filter(([app]) => magApp(app));
  const heelUur = () => new Date().setHours(new Date().getHours() + 1, 0, 0, 0);
  function bouwBalk() {
    const hoe = balkSoort(), aan = !!hoe && hoe !== "zoek"; for (const [naam, is] of Object.entries({ plus: aan, breed: !smal.matches && ["breed", "zoek"].includes(hoe), boven: hoe === "boven", zweeft: hoe === "zweeft", zoek: hoe === "zoek" })) app.toggleAttribute(`data-${naam}`, is);
    delen.doebalk.plaats(hoe === "zoek"); if (!aan) { nieuwKnop.remove(); if (snel.parentElement === nieuwDlg) snelPlek.after(snel); return; }
    if (smal.matches || hoe === "boven") balk.append(nieuwKnop); else $(".tabs").before(nieuwKnop);
  }
  nieuwKnop.onclick = () => {
    nieuwDlg.innerHTML = `<div class="row"><h2 class="grow">Nieuw</h2><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div><div class="nieuw-snel"></div>
      <div class="nieuw-rij">${nieuw().map(([k, [teken, naam]]) => `<button type="button" data-geen-icoon data-nieuw="${k}"><span class="tegel">${icoon(teken)}</span>${naam}</button>`).join("")}</div>`;
    snel.hidden = false; $(".nieuw-snel", nieuwDlg).append(snel); nieuwDlg.showModal(); metTerugknop(nieuwDlg);
  };
  nieuwDlg.addEventListener("close", () => { snelPlek.after(snel); snel.hidden = !!dagplan()?.dekt.has("snel"); });
  /** Eerst dit venster dicht, met zijn stap in de geschiedenis; dan pas het volgende. */
  const sluitNieuw = () => new Promise((klaar) => { if (!nieuwDlg.open) return klaar(); addEventListener("popstate", () => klaar(), { once: true }); nieuwDlg.close(); });
  const begin = async (soort) => { try { await NIEUW[soort][2](); } catch (err) { melding(err.message); } };
  nieuwDlg.addEventListener("click", async (e) => { if (e.target === nieuwDlg || e.target.closest("[data-dicht]")) return nieuwDlg.close(); const b = e.target.closest("[data-nieuw]"); if (b) { await sluitNieuw(); await begin(b.dataset.nieuw); } });

  // ───────── Achter alles ─────────
  /** Het licht van de dag achter alle schermen, als de stijl daarom vraagt. */
  function achter() { const aan = delen.thema.pakket()?.opbouw?.achter === "licht"; app.toggleAttribute("data-licht", aan); if (aan) zetLucht(document.body, Date.now()); }

  // ───────── Bijhouden ─────────
  /** De randen van de telefoon, boven en onder de app, in de kleur van wat daar achter de app staat: de lucht, of de foto. */
  function randBij() { const foto = !app.hidden && smal.matches ? delen.achterfoto.randen() : null, kleur = !dag.hidden && !app.hidden && app.hasAttribute("data-lucht") && smal.matches ? rand : foto?.boven ?? null; window.EigenPhone?.randOnder?.(foto?.onder ?? ""); $("meta[name=theme-color]")?.setAttribute("content", kleur ?? getComputedStyle(document.documentElement).getPropertyValue("--bg").trim()); window.EigenPhone?.rand?.(kleur ?? ""); }
  function opnieuw() { if (!dag.hidden && laatst) tekenDag(laatst); void toonNaast(true); }
  /** Een andere stijl, een andere keuze bij Indeling, of het venster werd smal of breed. */
  function bij() { achter(); bouwBalk(); berichten(); delen.indeling.opnieuw(); if (!dag.hidden) delen.vandaag.teken(); void toonNaast(); randBij(); }
  window.addEventListener("stijl", bij); smal.addEventListener("change", bij); ruim.addEventListener("change", () => void toonNaast()); window.addEventListener("nacht", () => { achter(); opnieuw(); });
  setInterval(() => { if (!document.hidden) { achter(); void toonNaast(); } }, 60_000);

  return {
    van, plus, dag: dagplan, teken: tekenDag, berichten, bericht, bij, rand: randBij, /** Iets nieuws maken: mail, agenda, taken of notities. */ begin, nieuw, magApp,
    /** Wat er op de telefoon bovenaan Vandaag staat, of null als dat gewoon "Vandaag" is. `kort`: voor als het anders niet past. */
    titel(tab, kort) {
      const soort = tab === "vandaag" && smal.matches ? van("vandaag")?.titel : null, nu = new Date(); dag.dataset.titel = soort ?? ""; if (!soort) return null;
      return groot(nu.toLocaleDateString("nl-NL", soort === "dag" ? { weekday: "short", day: "numeric", month: "short" } : { weekday: kort ? "short" : "long", day: "numeric", month: "long" }));
    },
    /** Er gaat een scherm open (schermen/tabs.js). */
    open(tab) { if (tab === "vandaag") { gekozen = null; for (const s of opDag) s.open?.(); } if (tab === "mail") { gekozen = null; for (const s of opNaast) s.open?.(); void toonNaast(); } if (tab !== "vandaag") randBij(); },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
