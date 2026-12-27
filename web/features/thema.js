import { kies } from "/shared/gedrag.js";
import { icoon } from "/shared/iconen.js";
import { GROEN, HOEKEN, ingevuld, LETTERS, maakStijl, THEMAS, TINTEN, voorbeeld } from "/shared/stijl.js";
import { bewaar as bewaarWeergave, weergave } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";

/** Hoe elk thema heet; dezelfde namen als in src/thema.ts. */
export const NAMEN = { standaard: "Standaard", zee: "Zee", bos: "Bos", zand: "Zand", bes: "Bes", lavendel: "Lavendel", inkt: "Inkt", boek: "Boek", contrast: "Hoog contrast" };
const KLEUREN = [["#0c6b4e", "Groen"], ["#0b7285", "Petrol"], ["#1f5fbf", "Blauw"], ["#6741d9", "Paars"], ["#b02a6b", "Roze"], ["#c0342a", "Rood"], ["#b45309", "Oranje"], ["#37424a", "Grijs"]];
const ZOALS = "Zoals bij het thema", TINT = [ZOALS, "Neutraal grijs", "Zacht, in je eigen kleur", "Vol, in je eigen kleur"], HOEK = [ZOALS, "Recht", "Gewoon", "Rond"], LETTER = [ZOALS, "Geist (standaard)", "Atkinson, extra leesbaar", "Source Serif, met schreef", "Van dit apparaat"];
const LICHT = [["auto", "Automatisch"], ["licht", "Licht"], ["donker", "Donker"]];
const DOOR = { dienst: "Je aanbieder heeft het thema voor je gekozen.", cloud: "De eigenaar van de cloud heeft het thema voor je gekozen.", groep: "Een groep waar je in zit heeft het thema voor je gekozen." };
/** De tokens die ook naar de schermen van de Android-app gaan. */
const TOKENS = ["bg", "panel", "sunk", "line", "text", "muted", "accent", "accent-ink", "accent-soft", "trail", "warn", "warn-soft", "danger", "danger-soft", "merk", "radius-s", "radius", "radius-l", "hoek-knop", "hoek-vak", "font"].map((t) => `--${t}`);
const BEWAARD = "eigen-stijl", root = document.documentElement;

/**
 * Het thema: kiezen uit een lijst en zelf aanpassen (src/thema.ts bewaart het bij je account). Wat je kiest zie je meteen. Op één toestel
 * kan het anders: dat staat alleen daar. De uitgerekende kleuren blijven op het toestel klaarstaan, voor begin.js en het inlogscherm.
 */
function maak({ api, esc, me, section }) {
  const scherm = section("thema", "Thema"), fold = {};
  let account = {}, hier = null, bezig = Promise.resolve();
  try { hier = JSON.parse(localStorage.getItem(BEWAARD))?.hier ?? null; } catch { /* nog niets bewaard */ }
  const huis = () => /^#[0-9a-f]{6}$/.exec(getComputedStyle(root).getPropertyValue("--huis-kleur").trim())?.[0] ?? null;
  const nu = () => (account.vast ? account : hier ?? account);

  function pas() {
    const stijl = maakStijl(nu(), huis());
    try { localStorage.setItem(BEWAARD, JSON.stringify({ nu: stijl, hier })); } catch { /* geen opslag: alleen voor nu */ }
    window.eigenBegin(weergave(), stijl); naarApp(stijl);
  }
  /**
   * De Kluis, Beheer en de andere schermen van de Android-app zitten in de app zelf en krijgen de kleuren hiervandaan, net als de balken van de
   * telefoon. We lezen ze van de pagina, in licht en in donker, zodat de kleur van de huisstijl er ook in zit.
   */
  let gestuurd;
  function naarApp(stijl) {
    if (!window.EigenPhone?.thema) return;
    const w = weergave(), standaard = !stijl && !huis() && !w.zwart && !["licht", "donker"].includes(w.thema), css = getComputedStyle(root);
    const lees = (thema) => { window.eigenBegin({ ...w, thema }, stijl); return Object.fromEntries(TOKENS.map((t) => [t, css.getPropertyValue(t).trim()]).filter(([, v]) => v)); };
    const uit = standaard ? "" : JSON.stringify({ stand: w.thema, licht: lees("licht"), donker: lees("donker") });
    if (!standaard) window.eigenBegin(w, stijl);
    if (uit !== gestuurd) window.EigenPhone.thema(gestuurd = uit);
  }

  const tegel = (id, soort) => {
    const vars = Object.entries(voorbeeld({ thema: id }, soort, huis())).map(([k, v]) => `${k}:${v}`).join(";");
    return `<button type="button" class="thema-tegel" data-kies="${id}" data-geen-icoon aria-pressed="${ingevuld(nu()).thema === id}"><span class="thema-beeld" style="${esc(vars)}" aria-hidden="true"><b>Aa</b><i></i><i></i><u></u></span><span>${NAMEN[id]}</span></button>`;
  };
  function aanpassen(k) {
    const huiskleur = huis(), eigen = nu(), eigenKleur = eigen.kleur && eigen.kleur !== "huis" && !KLEUREN.some(([c]) => c === eigen.kleur);
    const bol = (waarde, kleur, naam, aan) => `<button type="button" data-kleur="${waarde}" data-geen-icoon style="--k:${kleur}" title="${naam}" aria-label="${naam}" aria-pressed="${aan}"></button>`;
    return `<h3>Zelf aanpassen</h3><div class="form">
      <div class="huis-kleuren" role="group" aria-label="Kleur"><span>Kleur</span>${bol("", THEMAS[k.thema].kleur ?? huiskleur ?? GROEN, ZOALS, !eigen.kleur)}${huiskleur && k.thema !== "standaard" ? bol("huis", huiskleur, "De kleur van je cloud", eigen.kleur === "huis") : ""}${KLEUREN.map(([c, naam]) => bol(c, c, naam, eigen.kleur === c)).join("")}<input type="color" name="kleur" value="${k.kleur}" title="Eigen kleur" aria-label="Eigen kleur" ${eigenKleur ? "data-aan" : ""}></div>
      ${kies("tint", "Achtergrond", TINTEN.map((t, i) => [t, TINT[i]]))}${kies("hoeken", "Hoeken", HOEKEN.map((t, i) => [t, HOEK[i]]))}${kies("letter", "Lettertype", LETTERS.map((t, i) => [t, LETTER[i]]))}
      <p class="muted"><small>Een kleur wordt zo nodig iets donkerder of lichter, zodat alles leesbaar blijft.</small></p></div>`;
  }
  function teken(tekst = "") {
    if (scherm.hidden) return;
    const k = ingevuld(nu(), huis()), soort = window.eigenBegin(weergave(), maakStijl(nu(), huis())), licht = weergave().thema;
    scherm.innerHTML = `<header class="sec-head"><h2>Thema</h2><p class="muted">Kies hoe de app eruitziet, op al je apparaten.</p></header>
      <div class="seg thema-licht" role="radiogroup" aria-label="Licht of donker">${LICHT.map(([w, naam]) => `<label><input type="radio" name="licht" value="${w}" ${licht === w ? "checked" : ""}> ${naam}</label>`).join("")}</div>
      ${account.vast ? `<p class="note">${icoon("slot", "klein")} ${DOOR[account.vast] ?? DOOR.cloud}</p>` : `<div class="thema-lijst" role="group" aria-label="Thema">${Object.keys(THEMAS).map((id) => tegel(id, soort)).join("")}</div>
      ${aanpassen(k)}
      <div class="thema-voet" data-nofold><label class="check"><input type="checkbox" name="hier" ${hier ? "checked" : ""}> Alleen op dit apparaat</label><button type="button" class="ghost" data-standaard>Terug naar standaard</button></div>`}
      <p class="form-msg ok" role="status" data-nofold>${esc(tekst)}</p>`;
    for (const naam of ["tint", "hoeken", "letter"]) { const el = scherm.querySelector(`select[name=${naam}]`); if (el) el.value = nu()[naam] ?? "thema"; }
    foldSections(scherm, fold);
  }

  /** Meteen laten zien, dan bewaren; wat je snel achter elkaar kiest gaat op volgorde. Lukt het niet, dan staat er weer wat er stond. */
  function zet(wijziging, klaar) {
    const schoon = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));
    if (hier) { hier = schoon({ ...hier, ...wijziging }); pas(); teken("Opgeslagen."); klaar?.(); return; }
    const oud = account; account = schoon({ ...account, ...wijziging }); pas(); teken();
    bezig = bezig.then(async () => {
      try { account = { ...(await api("/api/settings/thema", { method: "PUT", body: wijziging })).thema }; void api("/api/me").catch(() => {}); /* zo kent de app je keuze ook zonder verbinding */ pas(); teken("Opgeslagen."); klaar?.(); }
      catch (err) { account = oud; pas(); teken(); melding(err.message); }
    });
  }
  const LEEG = { thema: null, kleur: null, tint: null, hoeken: null, letter: null };

  scherm.addEventListener("change", (e) => {
    const { name, value, checked } = e.target;
    if (name === "licht") { bewaarWeergave({ thema: value }); teken(); scherm.querySelector(`[name=licht][value=${value}]`).focus({ preventScroll: true }); }
    if (name === "kleur") zet({ kleur: value });
    if (["tint", "hoeken", "letter"].includes(name)) zet({ [name]: value === "thema" ? null : value });
    if (name === "hier") { const { vast, ...keuze } = account; hier = checked ? keuze : null; pas(); teken(checked ? "Wat je nu kiest geldt alleen hier." : "Je ziet weer het thema van je account."); }
  });
  scherm.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.kies) { zet({ ...LEEG, thema: b.dataset.kies }); scherm.querySelector(`[data-kies=${b.dataset.kies}]`)?.focus({ preventScroll: true }); }
    if ("kleur" in b.dataset) zet({ kleur: b.dataset.kleur || null });
    if ("standaard" in b.dataset) { const oud = { ...LEEG, ...nu() }; zet(LEEG, () => melding("Je thema staat weer op standaard.", () => zet(oud))); }
  });
  // Licht of donker kan ook bij Weergave en regio, en het toestel wisselt zelf; de kleur van de cloud kan veranderen bij Huisstijl.
  window.addEventListener("weergave", () => { pas(); });
  window.addEventListener("nacht", () => teken());
  window.addEventListener("huisstijl", pas);
  return { /** Wat je cloud zegt (/api/me): na het inloggen en na een keuze op een ander scherm. */ zet(t) { account = t ?? {}; pas(); }, toon: teken };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "thema") d.toon(); } };
