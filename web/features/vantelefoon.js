import { icoon } from "/shared/iconen.js";
import { haal, lees, zet } from "/shared/lade.js";

/**
 * Agenda, Foto's en Contacten laten altijd zien wat in je cloud staat; je kiest daar nooit tussen je cloud en je telefoon. Komt wat op je telefoon
 * staat er nog niet vanzelf bij, dan zegt één regel bovenaan dat, met de weg naar het goede blok bij Instellingen, Telefoon. Die regel is overal
 * hetzelfde. Sluit je hem, dan komt hij op deze telefoon niet terug. Alles wat alleen op de telefoon zelf staat zit achter het tandwiel, bij Op je telefoon.
 */
const BEWAARD = "van-telefoon-weg";

function maak({ klapTelefoon }, delen) {
  const app = window.EigenPhone ?? null, tips = new Map(); let nu = null;
  const SOORT = {
    agenda: { deel: "Agenda", tekst: "De agenda's van je telefoon staan hier nog niet bij.", mist: (i) => delen.telefoonagenda.kan && i.calendarIn?.on === false },
    fotos: { deel: "Foto's en video's", tekst: "De foto's van je telefoon staan hier nog niet bij.", mist: (i) => i.backup?.photos === false },
    contacten: { deel: "Contacten", tekst: "De contacten van je telefoon staan hier nog niet bij.", mist: () => delen.telefooncontacten.aanbod() },
  };
  function maakTip(tab) {
    const { deel, tekst } = SOORT[tab], el = document.createElement("div"), vak = document.querySelector(`#tab-${tab}`), kop = vak.querySelector(":scope > h2");
    el.className = "van-telefoon"; el.hidden = true;
    el.innerHTML = `${icoon("telefoon")}<span class="grow">${tekst}</span><a class="btn ghost" href="#instellingen/telefoon" data-geen-icoon>Ophalen</a><button type="button" class="ghost icoonknop" aria-label="Niet meer tonen">${icoon("sluit")}</button>`;
    el.querySelector("a").onclick = () => klapTelefoon(deel);
    el.querySelector("button").onclick = () => { el.hidden = true; void zet(BEWAARD, [...new Set([...lees(BEWAARD, []), tab])]); };
    if (kop) kop.after(el); else vak.prepend(el);
    return el;
  }
  async function kijk() {
    const tab = nu; if (!app || !SOORT[tab]) return;
    const weg = await haal(BEWAARD, []); if (tab !== nu) return;
    let i; try { i = JSON.parse(app.info()); } catch { return; }
    const toon = !!i && !weg.includes(tab) && !!SOORT[tab].mist(i);
    if (toon && !tips.has(tab)) tips.set(tab, maakTip(tab));
    if (tips.has(tab)) tips.get(tab).hidden = !toon;
  }
  addEventListener("eigenphone", (e) => { if (e.detail?.type === "changed") void kijk(); });
  return { open(tab) { nu = tab; void kijk(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
