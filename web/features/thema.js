import { kies } from "/shared/gedrag.js";
import { icoon } from "/shared/iconen.js";
import { tegel as beeld } from "/shared/keuzeiconen.js";
import { GROEN, HOEKEN, ingevuld, LETTERS, maakStijl, naarOklch, THEMAS, TINTEN, voorbeeld } from "/shared/stijl.js";
import { KEUZES, tinten, voorkant } from "/shared/voorkant.js";
import { bewaar as bewaarWeergave, weergave } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";

/** Hoe elk thema heet, en elke stijl die in de app zelf zit; dezelfde namen als in src/thema.ts. Een los pakket heeft zijn naam bij zich. */
export const NAMEN = { standaard: "Standaard", zee: "Zee", bos: "Bos", zand: "Zand", bes: "Bes", lavendel: "Lavendel", inkt: "Inkt", boek: "Boek", contrast: "Hoog contrast" };
export const SKINNAMEN = { strak: "Strak", vlak: "Vlak", glas: "Glas", relief: "Reliëf", strip: "Strip", klassiek: "Klassiek" };
const KLEUREN = [["#0c6b4e", "Groen"], ["#0b7285", "Petrol"], ["#1f5fbf", "Blauw"], ["#6741d9", "Paars"], ["#b02a6b", "Roze"], ["#c0342a", "Rood"], ["#b45309", "Oranje"], ["#37424a", "Grijs"]];
const ZOALS = "Vanzelf passend", VOORKANT = [ZOALS, "In de kleur van je thema", "In gewone kleuren", "Geen foto"], TINT = [ZOALS, "Neutraal grijs", "Zacht, in je eigen kleur", "Vol, in je eigen kleur"], HOEK = [ZOALS, "Recht", "Gewoon", "Rond"], LETTER = [ZOALS, "Geist (standaard)", "Atkinson, extra leesbaar", "Source Serif, met schreef", "Van dit apparaat"];
const LICHT = [["auto", "Automatisch"], ["licht", "Licht"], ["donker", "Donker"]];
const DOOR = { dienst: "Je aanbieder heeft het thema voor je gekozen.", cloud: "De eigenaar van de cloud heeft het thema voor je gekozen.", groep: "Een groep waar je in zit heeft het thema voor je gekozen." };
const STIJLDOOR = { dienst: "Je aanbieder heeft de stijl voor je gekozen.", cloud: "De eigenaar van de cloud heeft de stijl voor je gekozen.", groep: "Een groep waar je in zit heeft de stijl voor je gekozen." };
/** De tokens die ook naar de schermen van de Android-app gaan. */
const TOKENS = ["bg", "panel", "sunk", "line", "text", "muted", "accent", "accent-ink", "accent-soft", "trail", "warn", "warn-soft", "danger", "danger-soft", "merk", "radius-s", "radius", "radius-l", "hoek-knop", "hoek-vak", "font", "rand"].map((t) => `--${t}`);
const BEWAARD = "eigen-stijl", root = document.documentElement;

/**
 * Het thema (de kleuren): kiezen uit een lijst en zelf aanpassen. De stijl (de vorm, in de code skin) kies je op de plank in Meer (stijlen.js), en ook die
 * keuze loopt hierlangs. src/thema.ts bewaart alles bij je account. Wat je kiest zie je meteen. Op één toestel kan het anders: dat staat alleen daar. De uitgerekende kleuren blijven op het toestel klaarstaan, voor begin.js en het inlogscherm.
 */
function maak({ api, esc, me, section }, delen) {
  const scherm = section("thema", "Thema en stijl"), fold = { open: "Thema" };
  let account = {}, hier = null, bezig = Promise.resolve(), open = 0, vorigeStijl = "";
  try { hier = JSON.parse(localStorage.getItem(BEWAARD))?.hier ?? null; } catch { /* nog niets bewaard */ }
  const huis = () => /^#[0-9a-f]{6}$/.exec(getComputedStyle(root).getPropertyValue("--huis-kleur").trim())?.[0] ?? null;
  /** Staat er een foto achter de app, dan horen de kleuren van de stijl bij die foto. */
  const metFoto = (pakket) => { const f = /^foto(-donker|-vak)?$/.test(pakket?.opbouw?.achter) ? delen.achterfoto.van((hier ?? account).foto) : null; return f ? { ...pakket, kleur: { ...pakket.kleur, h: naarOklch(f.kleur).h, kleur: f.kleur } } : pakket; };
  /** Wat er geldt. Het thema en de stijl kunnen elk apart zijn vastgezet. */
  const nu = () => { const eigen = hier ?? account, { skin, pakket } = account.skinVast ? account : eigen; return { ...(account.vast ? account : eigen), skin, pakket: metFoto(pakket), foto: eigen.foto }; };
  /** De foto op het inlogscherm, en in de app op het slot en bij het openen. */
  const vooraan = () => { const k = nu(); return voorkant({ achter: ingevuld(k).pakket?.opbouw?.achter, foto: k.foto, keuze: k.voorkant }); };
  /** De losse stijlen (stijlen/ en de winkel, src/stijlen). `plank` haalt ze opnieuw op: er kan er een bij zijn gekomen, los van een nieuwe versie van de cloud. */
  let pakketten = null;
  const plank = async () => { const r = await api("/api/stijlen"); pakketten = r.stijlen; return r; }, haalStijlen = async () => pakketten ?? (await plank()).stijlen;
  /** Zorgt dat de nieuwste versie van een stijl in je cloud staat; pas dan kan een toestel hem gebruiken. */
  async function neem(id) { if (id in SKINNAMEN) return; const { stijl } = await api(`/api/stijlen/${id}`, { method: "POST" }); pakketten = [...(pakketten ?? []).filter((p) => p.id !== id), stijl]; }

  function pas() {
    const stijl = maakStijl(nu(), huis());
    try { localStorage.setItem(BEWAARD, JSON.stringify({ nu: stijl, hier, voor: vooraan() })); } catch { /* geen opslag: alleen voor nu */ }
    window.eigenBegin(weergave(), stijl); naarApp(stijl); delen.achterfoto.bij();
    const wie = stijl?.blad ?? stijl?.skin ?? ""; if (wie !== vorigeStijl) { vorigeStijl = wie; window.dispatchEvent(new Event("stijl")); }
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
    const vooraf = { ...vooraan(), tint: tinten(css.getPropertyValue("--merk").trim() || huis() || GROEN) }, uit = standaard ? (nu().voorkant ? JSON.stringify({ voorkant: vooraf }) : "") : JSON.stringify({ voorkant: vooraf, stand: ["licht", "donker"].includes(w.thema) ? w.thema : stijl?.stand ?? w.thema, skin: stijl?.skin, licht: lees("licht"), donker: lees("donker") });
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
      ${kies("tint", "Achtergrond", TINTEN.map((t, i) => [t, TINT[i]]))}${kies("hoeken", "Hoeken", HOEKEN.map((t, i) => [t, HOEK[i]]))}${kies("letter", "Lettertype", LETTERS.map((t, i) => [t, LETTER[i]]))}${kies("voorkant", "Foto bij het inloggen", ["thema", ...KEUZES].map((t, i) => [t, VOORKANT[i]]))}
      <p class="muted"><small>Een kleur wordt zo nodig iets donkerder of lichter, zodat alles leesbaar blijft.</small></p></div>`;
  }
  const naamVan = (k) => SKINNAMEN[k.skin] ?? k.pakket.naam;
  const op = (door, laag) => `<p class="note">${icoon("slot", "klein")} ${door[laag] ?? door.cloud}</p>`;
  function teken(tekst = "") {
    if (scherm.hidden) return;
    const k = ingevuld(nu(), huis()), soort = window.eigenBegin(weergave(), maakStijl(nu(), huis())), licht = weergave().thema;
    scherm.innerHTML = `<header class="sec-head"><h2>Thema en stijl</h2><p class="muted">Kies hoe de app eruitziet, op al je apparaten.</p></header>
      <div class="seg thema-licht" role="radiogroup" aria-label="Licht of donker">${LICHT.map(([w, naam]) => `<label${w === "auto" ? ' data-teken="schemer"' : ""}><input type="radio" name="licht" value="${w}" ${licht === w ? "checked" : ""}> ${naam}</label>`).join("")}</div>
      ${account.skinVast ? op(STIJLDOOR, account.skinVast) : `<ul class="meer-group thema-stijl" data-nofold><li><a class="meer-row" href="#meer/stijlen">${beeld("lagen")}<span class="grow">Stijl<small>${esc(naamVan(k))}</small></span>${icoon("rechts", "chev")}</a></li></ul>`}
      <h3 data-state="${NAMEN[k.thema]}">Thema</h3>${account.vast ? op(DOOR, account.vast) : `<div class="thema-lijst" role="group" aria-label="Thema">${Object.keys(THEMAS).map((id) => tegel(id, soort)).join("")}</div>`}
      ${account.vast ? "" : aanpassen(k)}
      ${account.vast && account.skinVast ? "" : `<div class="thema-voet" data-nofold><label class="check"><input type="checkbox" name="hier" ${hier ? "checked" : ""}> Alleen op dit apparaat</label><button type="button" class="ghost" data-standaard>Terug naar standaard</button></div>`}
      <p class="form-msg ok" role="status" data-nofold>${esc(tekst)}</p>`;
    for (const naam of ["tint", "hoeken", "letter", "voorkant"]) { const el = scherm.querySelector(`select[name=${naam}]`); if (el) el.value = nu()[naam] ?? "thema"; }
    foldSections(scherm, fold);
  }

  /** Meteen laten zien, dan bewaren. Wat je snel achter elkaar kiest gaat op volgorde, en pas het laatste antwoord telt: anders sprong je nieuwste keuze even terug. Lukt het niet, dan staat er weer wat er stond. */
  function zet(wijziging, klaar) {
    const schoon = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null)), alles = "skin" in wijziging ? { ...wijziging, pakket: pakketten?.find((p) => p.id === wijziging.skin) ?? null } : wijziging;
    if (hier) { hier = schoon({ ...hier, ...alles }); pas(); teken("Opgeslagen."); klaar?.(); return Promise.resolve(); }
    const oud = account; account = schoon({ ...account, ...alles }); pas(); teken(); open++;
    return bezig = bezig.then(async () => {
      try {
        const { thema } = await api("/api/settings/thema", { method: "PUT", body: wijziging }); if (open === 1) account = { ...thema };
        void api("/api/me").catch(() => {}); /* zo kent de app je keuze ook zonder verbinding */ if (open === 1) { pas(); teken("Opgeslagen."); } klaar?.();
      } catch (err) { account = oud; pas(); teken(); melding(err.message); } finally { open--; }
    });
  }
  const LEEG = { thema: null, kleur: null, tint: null, hoeken: null, letter: null };
  /** Terug naar standaard: alles wat je zelf mag kiezen. */
  const alles = () => ({ ...(account.vast ? {} : { ...LEEG, voorkant: null }), ...(account.skinVast ? {} : { skin: null }) });

  scherm.addEventListener("change", (e) => {
    const { name, value, checked } = e.target;
    if (name === "licht") { bewaarWeergave({ thema: value }); teken(); scherm.querySelector(`[name=licht][value=${value}]`).focus({ preventScroll: true }); }
    if (name === "kleur") zet({ kleur: value });
    if (["tint", "hoeken", "letter", "voorkant"].includes(name)) zet({ [name]: value === "thema" ? null : value });
    if (name === "hier") { const { vast, skinVast, ...keuze } = account; hier = checked ? keuze : null; pas(); teken(checked ? "Wat je nu kiest geldt alleen hier." : "Je ziet weer wat je voor al je apparaten koos."); }
  });
  scherm.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.kies) { zet({ ...LEEG, thema: b.dataset.kies }); scherm.querySelector(`[data-kies=${b.dataset.kies}]`)?.focus({ preventScroll: true }); }
    if ("kleur" in b.dataset) zet({ kleur: b.dataset.kleur || null });
    if ("standaard" in b.dataset) { const leeg = alles(), oud = Object.fromEntries(Object.keys(leeg).map((k) => [k, nu()[k] ?? null])); zet(leeg, () => melding("Alles staat weer op standaard.", () => zet(oud))); }
  });
  // Licht of donker kan ook bij Weergave en regio, en het toestel wisselt zelf; de kleur van de cloud kan veranderen bij Huisstijl.
  window.addEventListener("weergave", () => { pas(); });
  window.addEventListener("nacht", () => teken());
  window.addEventListener("huisstijl", pas);
  /** Bewaarde dit toestel een eigen keuze, dan kan de stijl intussen een nieuwe versie hebben. */
  async function ververs() { if (!hier?.pakket) return; try { const p = (await haalStijlen()).find((x) => x.id === hier.skin); if (p?.heeft && p.pad !== hier.pakket.pad) { hier.pakket = p; pas(); } } catch { /* zonder verbinding: wat er staat blijft werken */ } }
  return {
    /** Welke tekeningen de gekozen stijl gebruikt (features/bouwstenen.js). */
    vormen: () => ingevuld(nu()).pakket?.vormen ?? {},
    /** De hele beschrijving van een los pakket, met de opbouw van schermen (features/opbouw.js). */
    pakket: () => ingevuld(nu()).pakket,
    /** De foto achter de app (features/achterfoto.js). */
    foto: () => nu().foto, kiesFoto: (id) => zet({ foto: id }), stijlOpnieuw: pas,
    /** Voor de plank met stijlen (features/stijlen.js). */
    plank, stijlen: haalStijlen, stijl: () => ingevuld(nu()).skin, kiesStijl: async (id) => { try { await neem(id); } catch (err) { return void melding(err.message); } await zet({ skin: id }); }, stijlVast: () => (account.skinVast ? STIJLDOOR[account.skinVast] ?? STIJLDOOR.cloud : ""), alleenHier: () => !!hier,
    /** Wat je cloud zegt (/api/me): na het inloggen en na een keuze op een ander scherm. */
    zet(t) { account = t ?? {}; pas(); void ververs(); },
    /** Eerst de stijlen: Terug naar standaard kan dan ook weer ongedaan worden gemaakt met een los pakket. */
    toon() { teken(); void haalStijlen().catch(() => {}); },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "thema") d.toon(); } };
