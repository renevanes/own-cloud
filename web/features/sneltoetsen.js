import { kies, maakKeuzes } from "/shared/gedrag.js";
import { icoon } from "/shared/iconen.js";
import { phoneScreen } from "./fold.js";

/**
 * Sneltoetsen: een losse letter doet iets op het scherm waar je bent, zolang je niet typt en er geen venster openstaat. Voor mail, agenda
 * en foto's zijn het dezelfde letters als bij Gmail en Google Agenda. Wie met zijn stem typt of per ongeluk toetsen raakt, zet ze uit.
 *
 * Een toets erbij is één regel: [toets, wat hij doet, een knop op het scherm of een functie]. Een knop die er nu niet is, doet niets.
 * Het overzicht (?) en het scherm bij Instellingen worden hiervan getekend.
 */
const STANDAARD = { letters: "ja" };
/** Na de g: de letter, een spatie en de naam. In het Engels staan er andere letters voor. */
const NAAR = {
  vandaag: "v Vandaag", mail: "m Mail", agenda: "a Agenda", fotos: "f Foto's", bestanden: "b Bestanden", taken: "t Taken", notities: "n Notities", contacten: "c Contacten",
  "deel/chat": "h Chat", "deel/wiki": "k Wiki", thuis: "g Gezin", werk: "w Werk", assistent: "s Assistent", meldingen: "l Meldingen", meer: "e Meer", instellingen: "i Instellingen",
};
/** Hoe een toets heet in het overzicht. */
const NAAM = { Escape: "Esc", ArrowLeft: "←", ArrowRight: "→" };
/** Zo lang wacht de g op de letter erna. */
const WACHT = 1500;

export function createSneltoetsen({ api, esc, me, section, agenda, post, naarScherm }, delen) {
  const $ = (s) => document.querySelector(s), root = section("sneltoetsen", "Sneltoetsen");
  const dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "sneltoetsenDlg"; document.body.append(dlg);

  /** De knop of het veld waarmee je op een scherm iets nieuws maakt. */
  const NIEUW = {
    mail: () => [$("#compose"), $("#composeFab")], agenda: () => [$("#newEvent")], bestanden: () => [$("#filesNew")], notities: () => [$("#notesNew")],
    contacten: () => [$("#contactForm [type=reset]")], werk: () => [$("#werkNieuw")], taken: () => [$("#taskForm [name=titel]")], vandaag: () => [$("#snelForm [name=zin]")],
  };
  const OVERAL = [
    ["?", "Dit overzicht", toonOverzicht],
    ["/", "Zoeken; in Mail alleen in je mail", () => (hier() === "mail" && zie($("#mailQ")) ? $("#mailQ").select() : zoeken())],
    ["c", "Iets nieuws maken: een bericht, afspraak, taak of notitie", () => druk(NIEUW[hier()]?.() ?? [])],
  ];
  /** Per scherm. */
  const HIER = {
    mail: [
      ["j", "Volgend bericht", () => post.stap(1)], ["k", "Vorig bericht", () => post.stap(-1)],
      ["r", "Beantwoorden", () => post.toets("reply")], ["a", "Allen beantwoorden", () => post.toets("replyAll")], ["f", "Doorsturen", () => post.toets("forward")],
      ["e", "Archiveren", () => post.toets("archive")], ["#", "Naar de prullenbak", () => post.toets("delete"), "Delete"],
      ["b", "Later terugzien", () => post.toets("later")], ["s", "Ster geven of weghalen", () => post.toets("star")], ["u", "Op ongelezen zetten", () => post.toets("unread")],
      ["l", "Label geven", () => post.toets("label")], ["x", "Bericht kiezen", () => post.kies()], ["Escape", "Terug naar de lijst", () => post.lijst()],
    ],
    agenda: [
      ["t", "Naar vandaag", "#calToday"], ["j", "Verder", "#calNext"], ["k", "Terug", "#calPrev"],
      ["d", "Dag", () => agenda.toonAls("dag")], ["w", "Week", () => agenda.toonAls("week")], ["m", "Maand", () => agenda.toonAls("maand")], ["y", "Jaar", () => agenda.toonAls("jaar")], ["a", "Lijst", () => agenda.toonAls("lijst")],
    ],
  };
  /** In een foto die openstaat; de pijltjes doet schermen/fotos.js zelf, want die werken ook als de letters uit staan. */
  const FOTO = [["ArrowLeft", "Vorige foto"], ["ArrowRight", "Volgende foto"], ["s", "Favoriet", "#pvFav"], ["i", "Gegevens van de foto", "#pvGegevens"], ["#", "Naar de prullenbak", "#pvDelete", "Delete"]];

  const hier = () => $("main.tab:not([hidden])")?.id.slice(4) ?? "";
  const zie = (el) => !!el && el.getClientRects().length > 0;
  const zoeken = () => { if (delen.doebalk.open()) return; if ($("#tab-zoeken").hidden) location.hash = "zoeken"; $("#zoekQ").select(); };
  /** De eerste van deze knoppen die er nu staat; een veld krijgt de cursor. */
  function druk(knoppen) {
    const el = knoppen.find((e) => zie(e) && !e.disabled); if (!el) return false;
    if (el.matches("input:not([type=button])")) el.focus(); else el.click();
    return true;
  }
  const heeft = (id) => (id.startsWith("deel/") ? !!me()?.onderdelen?.includes(id.slice(5)) : !$(`.tabs [data-tab="${id}"]`)?.hidden);
  const plekken = () => Object.entries(NAAR).filter(([id]) => heeft(id)).map(([id, t]) => [t[0], t.slice(2), id]);

  // ───────── Het overzicht ─────────

  const toets = (t) => `<kbd>${esc(NAAM[t] ?? t)}</kbd>`;
  const blok = (kop, regels) => `<section><h4>${esc(kop)}</h4><dl>${regels.map(([t, naam, , ook]) => `<div><dt>${(Array.isArray(t) ? t : [t]).map(toets).join(" ")}${ook ? ` of ${toets(ook)}` : ""}</dt><dd>${esc(naam)}</dd></div>`).join("")}</dl></section>`;
  const overzicht = () => `<div class="toetsen">${blok("Overal", [[["Ctrl", "K"], "Zoeken in alles"], ...OVERAL])}${blok("Mail", HIER.mail)}${blok("Agenda", HIER.agenda)}${blok("Een foto bekijken", FOTO)}${blok("Naar een ander scherm", plekken().map(([t, naam]) => [["g", t], naam]))}
    ${blok("In een lijst of raster", [[["↑", "↓"], "Naar een andere regel"], ["Enter", "Openen"], [["Home", "End"], "Naar het begin of eind"]])}</div>`;
  function toonOverzicht() {
    dlg.innerHTML = `<div class="row"><h3 class="grow">Sneltoetsen</h3><button type="button" class="ghost" data-uit data-geen-icoon>Uitzetten</button><button type="button" class="ghost icoonknop" data-dicht autofocus aria-label="Sluiten">${icoon("sluit")}</button></div>${overzicht()}`;
    if (!dlg.open) dlg.showModal();
  }
  dlg.addEventListener("click", (e) => { if (e.target.closest("[data-dicht]")) dlg.close(); else if (e.target.closest("[data-uit]")) { dlg.close(); naarScherm("instellingen/sneltoetsen"); } });

  // ───────── Instellen ─────────

  function teken(tekst) {
    root.innerHTML = `<header class="sec-head"><h2>Sneltoetsen</h2><p class="muted">Voor wie met een toetsenbord werkt. Druk op <kbd>?</kbd> om ze overal te zien.</p></header><p class="form-msg ok" role="status">${esc(tekst)}</p>
      <div class="form">${kies("letters", "Losse letters als sneltoets", [["ja", "Aan"], ["nee", "Uit"]], "Bijvoorbeeld r om te antwoorden. Ze doen niets zolang je typt. Tab, de pijltjes en Ctrl+K werken altijd.")}</div>
      ${phoneScreen() ? '<p><button type="button" class="ghost" data-toon>Alle sneltoetsen bekijken</button></p>' : overzicht()}`;
    const knop = root.querySelector("[data-toon]"); if (knop) knop.onclick = toonOverzicht;
  }
  const { toon, is } = maakKeuzes({ api, me, root, id: "sneltoetsen", standaard: STANDAARD, teken, na: () => {} });

  // ───────── Luisteren ─────────

  let na = 0; // tot wanneer een letter bij de g hoort
  /** Wat deze toets hier doet, of null. */
  function vind(e) {
    const t = e.key, open = document.querySelector("dialog:modal"), past = (l) => l?.find(([toets, , , ook]) => t === toets || t === ook)?.[2] ?? null;
    if (open) return open.id === "photoDlg" ? past(FOTO) : null;
    if (Date.now() < na) { na = 0; const naar = plekken().find(([letter]) => letter === t); return naar ? () => { location.hash = naar[2]; } : null; }
    if (t === "g") { na = Date.now() + WACHT; return () => {}; }
    return past(HIER[hier()]) ?? past(OVERAL);
  }
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || $("#app").hidden || !is("letters", "ja")) return;
    if (e.target.closest?.("input, textarea, select, [contenteditable], video, audio")) return;
    if (e.repeat && !["j", "k"].includes(e.key)) return;
    const doe = vind(e); if (!doe) return;
    if (typeof doe === "string" ? druk([$(doe)]) : doe() !== false) e.preventDefault();
  });
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k" && !$("#app").hidden && !$("dialog[open]")) { e.preventDefault(); zoeken(); }
  });
  return { toon };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createSneltoetsen, instellingen: (d, naam) => { if (naam === "sneltoetsen") d.toon(); } };
