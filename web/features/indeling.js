import { icoon } from "/shared/iconen.js";
import { knip } from "/shared/knip.js";
import { magNiet } from "/shared/mag.js";
import { foldSections, phoneScreen } from "./fold.js";
import { SCHERMEN } from "./opbouw.js";
import { melding } from "./melding.js";

/**
 * Alles wat in de balk kan. Een nieuw scherm erbij: hier een regel, en een knop met data-tab in index.html. Met `adres` of `doe` (een
 * functie van de telefoonapp) komt de knop vanzelf. `onder`: een stuk van een ander scherm of menu, dus geen eigen app bij Meer. `smal`: staat altijd al
 * rechtsboven, dus alleen voor wie hem op de telefoon ook onder zijn duim wil.
 */
const KNOPPEN = [
  { id: "zoeken", naam: "Zoeken", icoon: "zoek", smal: true }, { id: "meldingen", naam: "Meldingen", icoon: "bel", smal: true }, { id: "vandaag", naam: "Vandaag", icoon: "zon" },
  { id: "mail", naam: "Mail", icoon: "mail" }, { id: "agenda", naam: "Agenda", icoon: "agenda" }, { id: "fotos", naam: "Foto's", icoon: "foto" },
  { id: "bestanden", naam: "Bestanden", icoon: "map" }, { id: "taken", naam: "Taken", icoon: "taken" }, { id: "notities", naam: "Notities", icoon: "notitie" },
  { id: "assistent", naam: "Assistent", icoon: "assistent", smal: true }, { id: "contacten", naam: "Contacten", icoon: "contacten" }, { id: "thuis", naam: "Gezin", icoon: "huis", deel: "thuis" }, { id: "werk", naam: "Werk", icoon: "bedrijf", deel: "werk" },
  { id: "nodes", naam: "Servers", icoon: "server" }, { id: "kluis", naam: "Kluis", icoon: "slot", adres: "/kluis/" },
  ...[["boodschappen", "Boodschappen", "koop"], ["eten", "Eten", "lijst"], ["klusjes", "Klusjes", "vink"], ["prikbord", "Prikbord", "vast"]].map(([id, naam, icoon]) => ({ id: `thuis-${id}`, naam, icoon, adres: `#thuis/${id}`, deel: "thuis", onder: true })),
  ...[["klanten", "Klanten", "personen"], ["uren", "Uren", "klok"], ["ritten", "Ritten", "kaart"], ["facturen", "Facturen", "bon"]].map(([id, naam, icoon]) => ({ id: `werk-${id}`, naam, icoon, adres: `#werk/${id}`, deel: "werk", onder: true })),
  { id: "beheer", naam: "Beheer", icoon: "wolk", doe: "openConsole", eigenaar: true, onder: true }, { id: "gmail", naam: "Gmail", icoon: "mail", doe: "openGmail", onder: true },
  { id: "instellingen", naam: "Instellingen", icoon: "instellingen", onder: true, smal: true },
];
/** Wat er op Vandaag kan staan. Snel toevoegen blijft altijd: de plusknop van de widgets komt daar uit. */
const BLOKKEN = [
  { id: "snel", naam: "Snel toevoegen", icoon: "plus", vast: true }, { id: "ochtend", naam: "Ochtendoverzicht", icoon: "assistent", app: "assistent" }, { id: "agenda", naam: "Agenda", icoon: "agenda" }, { id: "taken", naam: "Te doen", icoon: "taken" },
  { id: "mail", naam: "Nieuwe mail", icoon: "mail" }, { id: "thuis", naam: "Thuis", icoon: "huis", deel: "thuis" }, { id: "notities", naam: "Notities", icoon: "notitie" }, { id: "fotos", naam: "Nieuwste foto's", icoon: "foto" },
  { id: "herinnering", naam: "Op deze dag", icoon: "klok", app: "fotos" }, { id: "papieren", naam: "Papieren", icoon: "archief", deel: "papieren" },
];
const START = ["vandaag", "mail", "agenda", "fotos", "bestanden", "taken", "notities", "assistent", "contacten", "thuis", "werk"];
/** Naast Meer passen er op een telefoon vijf knoppen met een leesbaar woord eronder, en vier als je stijl er de knop Nieuw bij zet. */
const MAX_TELEFOON = 5;
/** Zoveel apps tegelijk om uit te kiezen op de telefoon: twee rijen van vijf, dan past alles met de balk erboven op het scherm. */
const PER_BLAD = 10;
const STANDAARD = {
  telefoon: ["vandaag", "mail", "agenda", "fotos", "bestanden"],
  computer: KNOPPEN.filter((k) => !k.deel && !k.adres && !k.doe && !k.smal && k.id !== "nodes").map((k) => k.id),
  vandaag: ["snel", "ochtend", "agenda", "taken", "mail", "thuis", "papieren", "herinnering"],
};

/**
 * De eigen indeling: knoppen in de balk, blokken op Vandaag en het scherm waarmee de app opent. Hoort bij je account
 * (src/indeling.ts); telefoon en computer hebben elk een eigen balk. Meer staat altijd achteraan in de balk en kan niet weg: daar
 * staan al je apps (features/meer.js), ook wat je uit de balk haalt. Zo raakt niemand iets kwijt.
 */
export function createIndeling({ api, esc, me, section }, vandaag, apps, chat, opbouw, thema) {
  const root = section("indeling", "Indeling"), balk = document.querySelector(".tabs"), fold = { open: "Knoppen in de balk" }, dialog = document.createElement("dialog");
  dialog.className = "dlg"; dialog.id = "indelingDlg"; document.body.append(dialog); let blad = 0;
  const knop = (id) => balk.querySelector(`[data-tab="${id}"]`), welke = () => (phoneScreen() ? "telefoon" : "computer");
  let bewaard = {}, stijlen = []; const plaats = () => MAX_TELEFOON - (phoneScreen() && opbouw().plus() ? 1 : 0);
  /** Ook een uitbreiding met een eigen scherm (features/uitbreidingen.js) en een app van een ander (features/apps.js) kan in de balk. */
  const knoppen = () => [...KNOPPEN, ...(me()?.uitbreidingen ?? []).map((u) => ({ id: `deel-${u.id}`, naam: u.naam, icoon: u.icoon, adres: `#deel/${u.id}` })), ...(me()?.apps ?? []).map((a) => ({ id: `app-${a.nr}`, naam: a.naam, icoon: "pakket", app: a.nr }))];
  const soort = (deel) => (deel === "vandaag" ? BLOKKEN : knoppen().filter((k) => deel === "telefoon" || !k.smal));

  /** Iets nieuws komt achter wat er standaard voor staat: een overzicht hoort niet onderaan. Staat dat er niet, dan achteraan. */
  function plekVoor(deel, id, aan) { const voor = STANDAARD[deel].slice(0, Math.max(0, STANDAARD[deel].indexOf(id))).findLast((x) => aan.includes(x)); return voor ? aan.indexOf(voor) + 1 : aan.length; }
  /** Wat er staat, in volgorde. Iets wat er sinds je keuze bij kwam, staat er zoals bij iedereen; wat niet meer bestaat valt weg. */
  function lijst(deel) {
    const bekend = soort(deel), b = bewaard[deel];
    if (!b) return deel === "telefoon" ? STANDAARD[deel].slice(0, plaats()) : STANDAARD[deel];
    const aan = b.aan.filter((id) => bekend.some((x) => x.id === id));
    for (const x of bekend) if (!aan.includes(x.id) && (x.vast || !b.uit.includes(x.id) && STANDAARD[deel].includes(x.id))) aan.splice(plekVoor(deel, x.id, aan), 0, x.id);
    // Wat hier nu niet kan (Beheer buiten de telefoonapp, een onderdeel dat uit staat) neemt geen plek in, maar blijft wel je keuze.
    let n = 0; return deel === "telefoon" ? aan.filter((id) => !kan(bekend.find((x) => x.id === id)) || ++n <= plaats()) : aan;
  }
  const start = () => (START.includes(bewaard.start) && kan(KNOPPEN.find((k) => k.id === bewaard.start)) ? bewaard.start : "vandaag");
  /** Waar draai ik is er alleen voor de eigenaar van een cloud met meer servers, en een onderdeel (src/gebruik) als het aan staat. Een app kan ook voor jou uit staan (src/rechten). */
  const kan = (x) => !magNiet(me(), `app-${BLOKKEN.includes(x) && x.app || x.id}`) && (x.deel ? !!me()?.onderdelen?.includes(x.deel) : x.doe ? typeof window.EigenPhone?.[x.doe] === "function" && (!x.eigenaar || !!me()?.owner) : x.id !== "nodes" || !knop("nodes").hidden);
  /** Openen wat geen eigen scherm in de balk heeft. */
  const open = (x) => { if (x.app) apps().start(x.app); else if (x.doe) window.EigenPhone[x.doe](); else location.href = x.adres; };

  function balkBij() {
    for (const k of balk.querySelectorAll("[data-tab^=deel-], [data-tab^=app-]")) if (!knoppen().some((x) => x.id === k.dataset.tab)) k.remove();
    for (const x of knoppen()) if (!knop(x.id)) {
      const k = document.createElement("button"); k.dataset.tab = x.id; k.innerHTML = `${icoon(x.icoon)}<span>${esc(x.naam)}</span>`;
      k.onclick = () => open(x); balk.append(k);
    }
    const aan = [...lijst(welke()), "meer"];
    for (const { id } of knoppen()) {
      const k = knop(id), lang = k.querySelector("span").textContent.length;
      k.classList.remove("wide-only"); k.classList.toggle("uit-balk", !aan.includes(id));
      k.classList.toggle("breed", lang > 10 && lang < 15); // een heel lange naam past toch niet, en zou de andere knoppen wegdrukken
    }
    for (const k of KNOPPEN) if (k.id !== "nodes") knop(k.id).hidden = !kan(k);
    for (const id of aan) balk.append(knop(id));
    chat().toon(); // het aantal nieuwe berichten op de knop
  }
  function zet(nieuw) { bewaard = nieuw ?? {}; balkBij(); }

  /** Meteen laten zien, dan bewaren. Lukt dat niet, dan komt terug wat er stond. */
  let beurt = 0;
  async function bewaar(wijziging, daarna) {
    const oud = bewaard, mijn = ++beurt;
    zet(Object.fromEntries(Object.entries({ ...bewaard, ...wijziging }).filter(([, v]) => v !== null))); toon();
    if ("vandaag" in wijziging) vandaag().refresh();
    try {
      const r = await api("/api/settings/indeling", { method: "PUT", body: wijziging });
      if ("opbouw" in wijziging && mijn === beurt && r?.indeling) { bewaard = r.indeling; opbouw().bij(); } // hoe die andere stijl het doet, weet de cloud
      daarna?.(oud);
    }
    catch (err) { if (mijn === beurt) { zet(oud); toon(); } melding(err.message); }
  }
  /** Van uitbreidingen en apps hoeft niet bewaard dat je ze niet koos: die komen nooit vanzelf in de balk. */
  const kies = (deel, aan) => bewaar({ [deel]: { aan, uit: (deel === "vandaag" ? BLOKKEN : KNOPPEN).map((x) => x.id).filter((id) => !aan.includes(id)) } });

  function regels(deel) {
    const aan = lijst(deel).map((id) => soort(deel).find((x) => x.id === id)).filter(kan);
    return `<ul class="indeling" data-deel="${deel}">${aan.map((x, i) => `<li data-id="${x.id}">${icoon(x.icoon)}<span class="grow">${esc(x.naam)}</span>
      <button type="button" class="ghost icoonknop omhoog" data-doe="omhoog" aria-label="Omhoog: ${esc(x.naam)}" ${i ? "" : "disabled"}>${icoon("links")}</button>
      ${x.vast ? "" : `<button type="button" class="ghost icoonknop" data-doe="weg" aria-label="Weghalen: ${esc(x.naam)}">${icoon("sluit")}</button>`}
      <span class="greep" title="Sleep om te verplaatsen" aria-hidden="true">${icoon("meer")}</span></li>`).join("")}</ul>`;
  }
  function erbij(deel) {
    const aan = lijst(deel), over = soort(deel).filter((x) => !aan.includes(x.id) && kan(x));
    if (!over.length) return "";
    if (deel === "vandaag") return `<p class="muted">Tik om toe te voegen:</p>
      <div class="indeling-erbij" data-deel="${deel}">${over.map((x) => `<button type="button" data-erbij="${x.id}">${icoon(x.icoon)}${esc(x.naam)}</button>`).join("")}</div>`;
    const tegels = over.map((x) => `<button type="button" data-erbij="${esc(x.id)}"><span class="tegel">${icoon(x.icoon)}</span>${esc(knip(x.naam))}</button>`);
    if (me()?.uitbreidbaar) tegels.push(`<a href="#meer"><span class="tegel">${icoon("plus")}</span>Meer apps</a>`);
    const bladen = deel === "telefoon" ? Math.ceil(tegels.length / PER_BLAD) : 1; blad = Math.max(0, Math.min(blad, bladen - 1));
    return `<p class="muted">Tik op een app om hem in de balk te zetten. Telefoon en computer hebben elk een eigen balk.</p>
      <div class="menu-apps indeling-apps" data-deel="${deel}">${(bladen > 1 ? tegels.slice(blad * PER_BLAD, (blad + 1) * PER_BLAD) : tegels).join("")}</div>
      ${bladen > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${blad ? "" : "disabled"}>Vorige</button><span class="muted">${blad + 1} van ${bladen}</span><button type="button" class="ghost" data-blad="1" ${blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}`;
  }
  const vol = (deel) => deel === "telefoon" && lijst(deel).filter((id) => kan(knoppen().find((x) => x.id === id))).length >= plaats();
  /** De balk is vol: welke knop maakt plaats? De nieuwe komt op dezelfde plek. `klaar` ook als je niets kiest. */
  function ruil(deel, id, klaar) {
    const aan = lijst(deel), van = (x) => knoppen().find((k) => k.id === x), nieuw = van(id);
    dialog.innerHTML = `<div class="row"><h3 class="grow">${esc(nieuw.naam)} in de balk</h3><button type="button" class="ghost icoonknop" data-sluit aria-label="Sluiten">${icoon("sluit")}</button></div>
      <p class="muted">Naast Meer is er geen plek meer in de balk. Welke gaat ervoor weg?</p>
      <ul class="files-acts">${aan.map(van).filter(kan).map((x) => `<li><button type="button" class="meer-row" data-ruil="${esc(x.id)}">${icoon(x.icoon)}<span class="grow">${esc(x.naam)}</span></button></li>`).join("")}</ul>`;
    dialog.onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      dialog.close(); if (b.dataset.ruil) kies(deel, aan.map((x) => (x === b.dataset.ruil ? id : x)));
    };
    dialog.onclose = () => klaar?.();
    dialog.showModal();
  }

  /** Per scherm van welke stijl de opbouw komt. Alleen stijlen die er zelf iets mee doen staan in de lijst. */
  function opgebouwd() {
    const met = (s) => stijlen.filter((x) => x.opbouw?.[s]), nu = bewaard.opbouw ?? {}, regel = ([s, naam]) => `<label>${naam}<select name="opbouw" data-scherm="${s}"><option value="">Zoals je stijl</option><option value="gewoon" ${nu[s] === "gewoon" ? "selected" : ""}>Gewoon</option>${met(s).map((x) => `<option value="${esc(x.id)}" ${nu[s] === x.id ? "selected" : ""}>Van ${esc(x.naam)}</option>`).join("")}</select></label>`;
    if (!stijlen.some((x) => x.opbouw)) return "";
    return `<h3>Opbouw van je schermen</h3><div class="form"><p class="muted">Sommige stijlen zetten een scherm heel anders neer. Je mag dat per scherm mengen, los van de kleuren en vormen van je stijl.</p>${Object.entries(SCHERMEN).filter(([s]) => met(s).length).map(regel).join("")}</div>`;
  }
  function toon() {
    if (root.hidden) return;
    const deel = welke(), namen = START.map((id) => KNOPPEN.find((k) => k.id === id)).filter(kan);
    root.innerHTML = `<header class="sec-head"><h2>Indeling</h2></header>
      <h3>Knoppen in de balk</h3>
      ${regels(deel)}${erbij(deel)}
      <h3>Blokken op Vandaag</h3>${regels("vandaag")}${erbij("vandaag")}
      <h3>Openen met</h3>
      <label class="indeling-start">Dit scherm zie je als eerste<select name="start">${namen.map((k) => `<option value="${k.id}" ${k.id === start() ? "selected" : ""}>${esc(k.naam)}</option>`).join("")}</select></label>
      ${opgebouwd()}
      <p data-nofold><button type="button" class="ghost" data-standaard>Terug naar standaard</button></p>`;
    foldSections(root, fold);
  }

  root.addEventListener("change", (e) => {
    const { name, value, dataset } = e.target; if (name === "start") bewaar({ start: value });
    if (name === "opbouw") { const { [dataset.scherm]: _, ...rest } = bewaard.opbouw ?? {}, nieuw = { ...rest, ...(value ? { [dataset.scherm]: value } : {}) }; bewaar({ opbouw: Object.keys(nieuw).length ? nieuw : null }).then(() => root.querySelector(`[data-scherm="${dataset.scherm}"]`)?.focus({ preventScroll: true })); }
  });
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if ("standaard" in b.dataset) return bewaar({ telefoon: null, computer: null, vandaag: null, start: null, opbouw: null }, (oud) => melding("Alles staat weer zoals standaard.", () => { const { opbouwen: _, ...was } = oud; return bewaar(was); }));
    if (b.dataset.blad) { const stap = b.dataset.blad; blad += Number(stap); toon(); return root.querySelector(`[data-blad="${stap}"]:enabled, [data-blad]:enabled`)?.focus({ preventScroll: true }); }
    const deel = b.closest("[data-deel]")?.dataset.deel; if (!deel) return;
    const aan = [...lijst(deel)];
    if (b.dataset.erbij) return vol(deel) ? ruil(deel, b.dataset.erbij) : kies(deel, [...aan, b.dataset.erbij]);
    const id = b.closest("li").dataset.id, zien = [...b.closest("ul").children].map((li) => li.dataset.id), voor = zien[zien.indexOf(id) - 1];
    aan.splice(aan.indexOf(id), 1);
    if (b.dataset.doe === "omhoog") aan.splice(aan.indexOf(voor), 0, id);
    kies(deel, aan);
    // Het scherm is opnieuw getekend: blijf met het toetsenbord bij dezelfde regel.
    const nu = root.querySelector(`ul[data-deel="${deel}"] [data-id="${id}"]`);
    (nu?.querySelector("[data-doe]:not(:disabled)") ?? root.querySelector(`ul[data-deel="${deel}"] [data-doe]:not(:disabled)`))?.focus({ preventScroll: true });
  });

  // Slepen aan de greep, met muis of vinger. De regel schuift meteen mee; bij loslaten wordt het bewaard.
  root.addEventListener("pointerdown", (e) => {
    const greep = e.target.closest(".greep"); if (!greep || e.button) return;
    e.preventDefault();
    const li = greep.closest("li"), ul = li.parentElement, deel = ul.dataset.deel, volgorde = () => [...ul.children].map((x) => x.dataset.id), begin = volgorde().join();
    // Op de lijst vangen: de greep zelf verhuist mee, en verliest dan de vinger.
    ul.setPointerCapture(e.pointerId); li.classList.add("sleept");
    const schuif = (ev) => {
      const ander = [...ul.children].find((x) => { const r = x.getBoundingClientRect(); return x !== li && ev.clientY > r.top + r.height * .25 && ev.clientY < r.bottom - r.height * .25; });
      if (ander) ul.insertBefore(li, li.compareDocumentPosition(ander) & Node.DOCUMENT_POSITION_FOLLOWING ? ander.nextSibling : ander);
    };
    const los = (ev) => {
      ul.removeEventListener("pointermove", schuif); ul.removeEventListener("pointerup", los); ul.removeEventListener("pointercancel", los);
      li.classList.remove("sleept");
      if (ev.type === "pointercancel") return toon();
      const nu = volgorde(); if (nu.join() !== begin) kies(deel, [...nu, ...lijst(deel).filter((id) => !nu.includes(id))]);
    };
    ul.addEventListener("pointermove", schuif); ul.addEventListener("pointerup", los); ul.addEventListener("pointercancel", los);
  });

  // De balk lang indrukken (of rechtsklikken) brengt je hier.
  balk.addEventListener("contextmenu", (e) => { e.preventDefault(); fold.open = "Knoppen in de balk"; location.hash = "instellingen/indeling"; });
  matchMedia("(max-width: 900px)").addEventListener("change", () => { balkBij(); toon(); });

  return {
    zet, start, opnieuw: balkBij, toon() { toon(); thema().stijlen().then((l) => { const nieuw = l.filter((x) => x.opbouw); if (nieuw.length !== stijlen.length) { stijlen = nieuw; toon(); } }).catch(() => {}); },
    /** Van welke stijl elk scherm zijn opbouw heeft, als iemand dat zelf koos (features/opbouw.js). */
    keuze: () => bewaard, open: (id) => open(knoppen().find((x) => x.id === id)),
    blokken: () => lijst("vandaag").filter((id) => kan(BLOKKEN.find((x) => x.id === id))),
    /** Al je apps, voor Meer. Servers staat bij Mijn cloud, en zoeken en meldingen staan altijd rechtsboven. `past`: kan hij hier in de balk? */
    apps() {
      const deel = welke(), aan = lijst(deel), past = new Set(soort(deel).map((k) => k.id));
      return knoppen().filter((k) => !["nodes", "zoeken", "meldingen"].includes(k.id) && !k.onder && kan(k)).map((k) => ({ ...k, inBalk: aan.includes(k.id), past: past.has(k.id) }));
    },
    /** Een app in de balk zetten of eruit halen; is de balk vol, dan kies je eerst wat ervoor weggaat. */
    async inBalk(id, erin, klaar) {
      const deel = welke(), aan = lijst(deel);
      if (erin && vol(deel)) return ruil(deel, id, klaar);
      const klaarMee = kies(deel, erin ? [...aan, id] : aan.filter((x) => x !== id)); klaar(); await klaarMee; klaar();
    },
    vanVandaag() { fold.open = "Blokken op Vandaag"; },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createIndeling(c, () => delen.vandaag, () => delen.apps, () => delen.chat, () => delen.opbouw, () => delen.thema), instellingen: (i, naam) => { if (naam === "indeling") i.toon(); } };
