import { icoon } from "/shared/iconen.js";
import { standTekst } from "/shared/papier.js";
import { phoneScreen } from "./fold.js";

/**
 * Papieren buiten zijn eigen scherm: het blok op Vandaag (wat je nog moet nakijken en wat bijna afloopt), en de knop bij een bestand of bijlage. Het scherm
 * zelf staat in web/uitbreidingen/papieren.js en komt pas binnen als je het opent.
 */
function createPapieren({ api, esc, me }, delen) {
  const aan = () => !!me()?.onderdelen?.includes("papieren"), LEEG = { nakijken: 0, items: [], totaal: 0 }; let st = LEEG;
  const rijen = () => st.items.slice(0, phoneScreen() ? 2 - Math.min(1, st.nakijken) : 4);
  return {
    async haal() { try { st = aan() ? await api("/api/papieren/vandaag") : LEEG; } catch { st = LEEG; } }, // oudere cloud, of het staat net uit: dan zonder
    /** Hoeveel ruimte het blok op de telefoon neemt. */
    hoogte: () => (st.nakijken || st.items.length ? 42 + 58 * (Math.min(1, st.nakijken) + rijen().length) : 0),
    /** Vult de lijst op Vandaag; false als er niets te laten zien is. */
    regels(lijst) {
      if (!st.nakijken && !st.items.length) return false;
      const rij = (naar, ic, titel, sub) => `<li><a class="file-row" href="#deel/papieren/${naar}"><span class="tegel">${icoon(ic)}</span><span class="grow"><b>${titel}</b><small>${sub}</small></span></a></li>`, deze = rijen();
      lijst.innerHTML = (st.nakijken ? rij("nakijken", "vink", st.nakijken === 1 ? "Eén papier nakijken" : `${st.nakijken} papieren nakijken`, "Klopt het, dan bergen we het op") : "") + deze.map((p) => rij(p.id, "klok", standTekst(p), [esc(p.titel || p.soortNaam), esc(p.afzender)].filter(Boolean).join(" · "))).join("");
      document.querySelector('[data-meer="papieren"]').textContent = st.totaal > deze.length ? `Nog ${st.totaal - deze.length}` : "Alles"; return true;
    },
    /** De regel in het menu van een bestand of bijlage; leeg als het onderdeel uit staat. */
    actie: (act) => (aan() ? act("papier", "archief", "In Papieren zetten") : ""),
    zetErin: async (wat) => (await delen.uitbreidingen.laad("papieren")).zetErin(wat),
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createPapieren };
