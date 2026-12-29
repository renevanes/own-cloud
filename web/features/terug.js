import { schermVan } from "/shared/binnen.js";
import { phoneScreen } from "./fold.js";

/**
 * De terugveeg (of terugknop) van de telefoon. De app vraagt hier wat "terug" is (MainActivity, window.__eigenBack), altijd één
 * stap: eerst wat boven het scherm ligt (een venster, het gesprek met de assistent, het mappenmenu, gekozen berichten), dan wat
 * op het scherm open staat (een bericht, een album, een contact), dan het vorige scherm, en als laatste je beginscherm.
 */
export function createTerug({ naarScherm }, delen) {
  const $ = (s) => document.querySelector(s), app = $("#app");
  /** De schermen waarlangs je hier kwam, het huidige als laatste. Een knop in de balk begint opnieuw. */
  const pad = [];
  /** De open vensters in volgorde, en de velden waarin je iets typte sinds hun venster open ging. */
  const vensters = new Set(), getypt = new Set();
  let wacht = false;

  // Een melding of taak in het adres opent iets; terug hoort dan naar de lijst te gaan en niet nog eens te openen.
  const schoon = (h) => h.replace(/^#/, "").replace(/^(meldingen|taken)\/.*/, "$1").replace(/^instellingen\/begin$/, "instellingen").replace(/^(instellingen\/)(\w+)$/, (_, voor, sec) => voor + schermVan(sec));
  function open(hash) {
    const h = schoon(hash), i = pad.lastIndexOf(h);
    if (i < 0) pad.push(h); else pad.length = i + 1;
    menupad(h);
  }
  $(".tabs").addEventListener("click", (e) => { if (e.target.closest("[data-tab]")) pad.length = 0; }, true);
  // Een nieuwe notitie krijgt pas bij het bewaren haar eigen adres: onthoud waar je echt vandaan komt.
  addEventListener("hashchange", (e) => { const oud = schoon(new URL(e.oldURL).hash); if (pad.length && oud.split("/")[0] === pad.at(-1).split("/")[0]) pad[pad.length - 1] = oud; });

  const vergeet = (in_) => { for (const el of getypt) if (!el.isConnected || in_.contains(el)) getypt.delete(el); };
  new MutationObserver((lijst) => {
    for (const { target } of lijst) if (target.tagName === "DIALOG") { vensters.delete(target); if (target.open) { vensters.add(target); vergeet(target); } }
  }).observe(document.body, { subtree: true, attributeFilter: ["open"] });
  document.addEventListener("input", (e) => { if (e.target.matches?.("textarea, select, input:not([type=search], [type=checkbox], [type=radio], [type=file])")) getypt.add(e.target); }, true);
  document.addEventListener("reset", (e) => vergeet(e.target), true);

  // In een gewone browser gaat de terugknop meteen naar het vorige scherm. Een venster van het oude scherm, zoals een foto, gaat dan mee dicht.
  globalThis.navigation?.addEventListener("navigate", (e) => {
    if (e.navigationType !== "traverse" || new URL(e.destination.url).hash === location.hash) return;
    const oud = [...vensters].filter((d) => d.open && ![...getypt].some((el) => d.contains(el) && el.value.trim()));
    addEventListener("hashchange", () => { for (const d of oud) if (d.open) d.close(); }, { once: true });
  });

  /** Een nieuw bericht wordt vanzelf een concept en scannen vraagt het zelf; verder gaat er niets weg wat je typte zonder te vragen. */
  const mag = (deel) => ["composeDlg", "scanDlg"].includes(deel.id) || ![...getypt].some((el) => deel.contains(el) && el.value.trim())
    || confirm("Wat je hebt ingevuld is nog niet bewaard. Toch sluiten?");

  function sluit(dlg) {
    if (!mag(dlg)) return;
    const s = history.state;
    if (s && (s.venster === dlg.id || s.bestand && dlg.id === "fileViewer" || s.scan && dlg.id === "scanDlg")) {
      // Dit venster heeft een eigen stap in de geschiedenis. Tot die terug is telt een tweede veeg niet mee.
      wacht = true; const klaar = () => { wacht = false; };
      addEventListener("popstate", klaar, { once: true }); setTimeout(klaar, 600);
      history.back();
    } else if (dlg.dispatchEvent(new Event("cancel", { cancelable: true }))) dlg.close();
  }

  const zichtbaar = (el) => (el && !el.disabled && el.offsetParent ? el : null);
  /** Wat er op dit scherm zelf open staat, of null. */
  function opScherm() {
    if (!$("#aiPaneel").hidden) return () => $("#aiPaneel .ai-sluit").click();
    if (zichtbaar($("#tab-mail")) && $(".side.open")) return () => $(".side.open").classList.remove("open");
    if (zichtbaar($("#selectieBalk"))) return () => delen.selectie.start();
    if (zichtbaar($("#fotoBalk"))) return () => delen.fotoselectie.stop();
    const contact = phoneScreen() && zichtbaar($("#tab-contacten.bewerken #contactForm [type=reset]"));
    if (contact) return () => { if (mag(contact.form)) contact.click(); };
    const prullenbak = location.hash === "#notities" && zichtbaar($("#notesUp"));
    const knop = zichtbaar($("#tab-mail.reading #reader [data-act=back]")) ?? zichtbaar($("#albumBar [data-album=terug]")) ?? prullenbak;
    return knop ? () => knop.click() : null;
  }
  /** Waar een scherm onder hangt: bij Instellingen de lijst waar het in staat (menu.js), anders het onderdeel zelf. */
  const hoger = (nu) => { const [deel, sec, ding] = nu.split("/"); return !sec ? null : ding && deel === "instellingen" ? `${deel}/${sec}` : deel === "instellingen" ? delen.menu.boven(sec) : deel; };
  function vorigScherm() {
    const nu = schoon(location.hash), deel = nu.split("/")[0], begin = delen.indeling.start(), naar = pad.at(-2) ?? hoger(nu) ?? (nu !== begin ? begin : null);
    return naar === null ? null : () => { pad.pop(); naarScherm(naar); };
  }

  /** true = er gaat één stap terug, false = je bent bij het begin en de app gaat naar de achtergrond, null = nog niet ingelogd. */
  window.__eigenBack = () => {
    if (app.hidden) return null;
    if (wacht) return true;
    const dlg = [...vensters].reverse().find((d) => d.open && d.isConnected), stap = dlg ? () => sluit(dlg) : opScherm() ?? vorigScherm();
    // Eerst antwoorden: een vraag op het scherm houdt de app anders op. Een tweede veeg voor die tijd is er één te veel.
    if (stap) { wacht = true; setTimeout(() => { wacht = false; stap(); }); }
    return !!stap;
  };
  const naam = (adres) => { const [deel, sec] = adres.split("/"); return deel === "instellingen" && sec ? delen.menu.naam(sec) : $(`.tabs [data-tab="${deel === "deel" ? `deel-${sec}` : deel}"] span`)?.textContent ?? ""; };
  /**
   * Kwam je hier niet door het menu maar bijvoorbeeld via zoeken, dan staat bovenaan waar dit scherm in het menu zit. De pijl terug
   * gaat naar waar je vandaan kwam; met een tik op het pad loop je verder in het menu, alsof je er zo gekomen was.
   */
  const strook = document.createElement("nav"); strook.id = "menuPad"; strook.className = "menu-pad"; strook.setAttribute("aria-label", "Plek in het menu"); strook.hidden = true;
  function menupad(nu) {
    const [deel, sec] = nu.split("/"), vorige = pad.at(-2), [vorigDeel, vorigSec] = vorige?.split("/") ?? [];
    const plek = deel === "nodes" ? deel : deel === "instellingen" ? sec : null, ding = deel === "instellingen" && schoon(location.hash).startsWith(`${nu}/`), weg = plek ? [...delen.menu.weg(plek), ...(ding ? [nu] : [])] : [];
    const viaMenu = !vorige || vorige === weg.at(-1) || vorigDeel === "instellingen" && (!vorigSec || delen.menu.isLijst(vorigSec));
    strook.hidden = !plek || viaMenu; strook.classList.toggle("diep", !!ding); if (strook.hidden) return;
    strook.replaceChildren(...weg.map((naar, i) => {
      const a = document.createElement("a"); a.href = `#${naar}`; a.textContent = naam(naar);
      a.onclick = (e) => {
        e.preventDefault(); const stappen = weg.slice(0, i + 1), eerder = pad.slice(0, -1).filter((p) => !stappen.includes(p));
        pad.splice(0, pad.length, ...eerder, ...stappen); naarScherm(naar);
      };
      return a;
    }));
    if (deel === "nodes") $("#tab-nodes").prepend(strook); else $("#secBack").after(strook);
  }
  /** De pijl terug bovenaan een scherm van Instellingen doet hetzelfde als de terugveeg; de tekst op de computer zegt waarheen. */
  function kop(sec) {
    menupad(sec === "begin" ? "instellingen" : `instellingen/${sec}`);
    pijl($("#secBack"), sec === "begin" ? "" : `instellingen/${sec}`);
  }
  /** De pijl terug op een scherm: `link` staat op de computer boven het scherm, op de telefoon staat hij in de kop. Zonder `hier` is dit al het begin. */
  function pijl(link, hier) {
    link.hidden = !hier; if (!hier) return;
    const nu = schoon(location.hash), naar = pad.at(-2) ?? hoger(nu.startsWith(`${hier}/`) ? nu : hier) ?? "instellingen"; link.querySelector("span").textContent = naam(naar);
    for (const a of [$("#kopTerug"), link]) { a.href = `#${naar}`; a.onclick = (e) => { e.preventDefault(); (vorigScherm() ?? (() => naarScherm(naar)))(); }; }
  }
  return { open, kop, pijl };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createTerug };
