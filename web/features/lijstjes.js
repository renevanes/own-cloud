import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";

/** Een regel met ☐ of ☑ ervoor is een punt van een afvinklijstje; de rest van de notitie blijft gewone tekst (src/taken/herhaal.ts). */
const PUNT = /^(\s*)([☐☑])\s?(.*)$/;
export const isLijstje = (tekst) => tekst.split("\n").some((r) => PUNT.test(r));
/** Van gewone regels een lijstje maken. Streepjes, bolletjes en nummers ervoor gaan weg; een kopje dat eindigt op : blijft een kopje. */
export const maakLijstje = (tekst) => tekst.split("\n").map((r) => (!r.trim() || PUNT.test(r) || /:\s*$/.test(r) ? r : `☐ ${r.trim().replace(/^(?:[-*•–]|\d{1,3}[.)]|\[[ xX]?\])\s+/, "")}`)).join("\n");
/** Wat je typt of plakt erbij: elke regel een punt, en op één regel ook met komma's of puntkomma's ("melk, brood, kaas"). */
export function erbij(tekst, nieuw) {
  const regels = nieuw.split("\n").map((r) => r.trim()).filter(Boolean), los = regels.length > 1 ? regels : (regels[0] ?? "").split(/\s*;\s*|\s*,\s+/).filter(Boolean);
  const punten = maakLijstje(los.map((r) => r.replace(/:$/, "")).join("\n")); if (!punten) return tekst;
  const over = tekst.replace(/\s+$/, ""); return over ? `${over}\n${punten}` : punten;
}
export const zetVinkje = (tekst, nr, aan) => tekst.split("\n").map((r, i) => (i === nr ? r.replace(PUNT, `$1${aan ? "☑" : "☐"} $3`) : r)).join("\n");
export const zonderAfgevinkt = (tekst) => tekst.split("\n").filter((r) => PUNT.exec(r)?.[2] !== "☑").join("\n");
export const allesOpen = (tekst) => tekst.replace(/^(\s*)☑/gm, "$1☐");
/** Terugdraaien van "Afgevinkt weg" en "Alles weer open". Schreef je intussen verder, dan blijft dat staan. */
export function draaiTerug(voor, na, nu) {
  if (nu === na) return voor;
  const af = voor.split("\n").filter((r) => PUNT.exec(r)?.[2] === "☑"), regels = nu.split("\n");
  for (const r of af) { const open = regels.indexOf(allesOpen(r)); if (na === allesOpen(voor) && open >= 0) regels[open] = r; else if (na !== allesOpen(voor)) regels.push(r); }
  return regels.join("\n");
}

const ELKE = { "": "Blijft afgevinkt", dag: "Elke dag weer open", werkdag: "Elke werkdag weer open", week: "Elke maandag weer open", maand: "Elke eerste van de maand weer open" };

/**
 * Het lijstje onder de titel van een notitie. `lees` en `schrijf` gaan over de tekst van de notitie; hier staat dus niets dubbel.
 * `herhaal(elke)` bewaart wanneer het vanzelf weer opengaat; `herinner()` maakt er een taak van; `versies()` laat zien hoe hij eerder was.
 */
export function createLijstje({ esc, tekstvak, schrijf, herhaal, herinner, versies }) {
  const vak = document.createElement("div"), balk = document.createElement("div"); vak.id = "noteLijst"; balk.id = "noteDoen"; tekstvak.after(vak, balk);
  vak.dataset.geenIcoon = ""; // je eigen woorden: "Oplader telefoon" is geen knop die een icoon nodig heeft (shared/knopiconen.js)
  let mag = false, alsTekst = false, begin = false, elke = null, bestaat = false, notitie = null;
  const lees = () => tekstvak.value, zet = (t) => { schrijf(t); teken(); };

  /** Alleen de regels die anders zijn komen er opnieuw in: vinkt een ander iets af, dan blijft staan waar jij op tikt of in typt. */
  function zetRegels(html, nummers) {
    const t = document.createElement("template"); t.innerHTML = html; for (const b of vak.querySelectorAll("[data-nr]")) b.removeAttribute("data-nr");
    const oud = [...vak.childNodes], nieuw = [...t.content.childNodes], gelijk = (x, y) => x.nodeName === y.nodeName && (x.nodeName === "FORM" || x.isEqualNode(y));
    let voor = 0, na = 0; while (voor < oud.length && voor < nieuw.length && gelijk(oud[voor], nieuw[voor])) voor++;
    while (na < oud.length - voor && na < nieuw.length - voor && gelijk(oud.at(-1 - na), nieuw.at(-1 - na))) na++;
    const plek = oud[oud.length - na] ?? null; for (const x of oud.slice(voor, oud.length - na)) x.remove(); for (const x of nieuw.slice(voor, nieuw.length - na)) vak.insertBefore(x, plek);
    vak.querySelectorAll(".punt").forEach((b, i) => { b.dataset.nr = nummers[i]; });
  }
  function teken() {
    const tekst = lees(), lijst = !alsTekst && (begin || isLijstje(tekst)), nummers = [];
    tekstvak.hidden = lijst; vak.hidden = !lijst;
    zetRegels(!lijst ? "" : `${tekst.split("\n").map((r, i) => { const p = PUNT.exec(r), aan = p?.[2] === "☑"; if (p) nummers.push(i); return p
      ? `<button type="button" class="punt" role="checkbox" aria-checked="${aan}" ${mag ? "" : "disabled"}><span class="vak">${aan ? icoon("vink") : ""}</span><span>${esc(p[3]) || "&nbsp;"}</span></button>`
      : r.trim() ? `<p>${esc(r)}</p>` : ""; }).join("")}${mag ? `<form><input type="text" aria-label="Iets toevoegen aan het lijstje" placeholder="Nog iets, of plak een hele lijst" autocomplete="off" enterkeyhint="done"><button class="ghost icoonknop" aria-label="Toevoegen">${icoon("plus")}</button></form>` : ""}`, nummers);
    tekenBalk();
  }
  let balkNu = "";
  function tekenBalk() {
    const tekst = lees(), lijst = !vak.hidden, af = /^\s*☑/m.test(tekst); balk.hidden = !mag;
    const herinnerKnop = bestaat ? `<button type="button" class="ghost" data-l="herinner">${icoon("bel")}Herinner me</button><button type="button" class="ghost" data-l="versies" aria-label="Eerdere versies">${icoon("klok")}Versies</button>` : "";
    const html = lijst ? `${af ? `<button type="button" class="ghost" data-l="weg">${icoon("prullenbak")}Afgevinkt weg</button><button type="button" class="ghost" data-l="open">Alles weer open</button>` : ""}<button type="button" class="ghost" data-l="tekst">Tekst wijzigen</button>${herinnerKnop}
      ${elke !== null && bestaat ? `<select aria-label="Vanzelf weer open">${Object.entries(ELKE).map(([k, n]) => `<option value="${k}" ${k === elke ? "selected" : ""}>${n}</option>`).join("")}</select>` : ""}`
      : `<button type="button" class="ghost" data-l="lijst">${icoon("taken")}${isLijstje(tekst) ? "Lijstje bekijken" : "Afvinklijstje"}</button>${herinnerKnop}`;
    if (html !== balkNu) balk.innerHTML = balkNu = html;
  }
  /** Eén tik haalt soms een halve lijst weg of haalt alle vinkjes eraf: dat moet terug te draaien zijn. */
  function metTerug(na, bericht) {
    const voor = lees(), van = notitie; zet(na);
    melding(bericht, () => {
      if (notitie !== van && (!van?.id || notitie?.id !== van.id)) throw new Error("De notitie is niet meer open. Er is niets teruggedraaid.");
      zet(draaiTerug(voor, na, lees()));
    });
  }
  vak.onclick = (e) => {
    const b = e.target.closest("[data-nr]"); if (!b || !mag) return;
    const nr = b.dataset.nr; zet(zetVinkje(lees(), Number(nr), b.getAttribute("aria-checked") !== "true")); vak.querySelector(`[data-nr="${nr}"]`)?.focus();
  };
  const voegToe = (t) => { const y = vak.scrollTop; zet(erbij(lees(), t)); vak.scrollTop = y; const i = vak.querySelector("input"); if (!i) return; i.value = ""; i.focus(); i.scrollIntoView({ block: "nearest" }); };
  vak.addEventListener("submit", (e) => { e.preventDefault(); const t = e.target.querySelector("input").value; if (t.trim()) voegToe(t); });
  vak.addEventListener("paste", (e) => { const t = e.clipboardData?.getData("text") ?? ""; if (!e.target.matches("input") || !t.trim().includes("\n")) return; e.preventDefault(); voegToe(t); });
  balk.onclick = (e) => {
    const l = e.target.closest("[data-l]")?.dataset.l;
    if (l === "weg") { begin = true; metTerug(zonderAfgevinkt(lees()), "Wat afgevinkt was is uit het lijstje."); } // ook als er niets over is blijft het een lijstje
    if (l === "open") metTerug(allesOpen(lees()), "Alles staat weer open.");
    if (l === "tekst") { alsTekst = true; begin = false; teken(); tekstvak.focus(); }
    if (l === "lijst") { alsTekst = false; begin = true; zet(maakLijstje(lees())); vak.querySelector("input")?.focus(); }
    if (l === "herinner") herinner();
    if (l === "versies") versies();
  };
  balk.onchange = async (e) => { if (!e.target.matches("select")) return; const was = elke; elke = e.target.value; if (!(await herhaal(elke))) { elke = was; balkNu = ""; teken(); } };

  return {
    /** Een andere notitie, of dezelfde na het bewaren. `opnieuw`: weer beginnen met het lijstje in beeld. */
    toon(n, schrijven, opnieuw) {
      notitie = n; mag = schrijven; bestaat = !!n?.id; elke = n && !n.eigenaar && n.herhaal !== undefined ? n.herhaal : null; if (opnieuw) { alsTekst = begin = false; vak.replaceChildren(); }
      teken();
    },
    /** De tekst veranderde terwijl hij open staat, bijvoorbeeld doordat iemand anders iets afvinkt. Waar jij mee bezig was blijft staan. */
    bij() { const nr = vak.contains(document.activeElement) ? document.activeElement.dataset.nr : undefined; teken(); if (nr && !vak.contains(document.activeElement)) vak.querySelector(`[data-nr="${nr}"]`)?.focus({ preventScroll: true }); },
  };
}
