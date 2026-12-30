import { cloudAdres } from "/shared/cloudadres.js";
import { icoon } from "/shared/iconen.js";

// Meer clouds in één app (Clouds.java): een tik op je naam bij Instellingen laat zien welke er zijn. Elke cloud houdt zijn eigen keuzes bij
// Telefoon en Meldingen, en ze lopen op de achtergrond allemaal door. In een browser, of met een oudere app, is er niets te wisselen.
const app = window.EigenPhone ?? null, KEUZES = "https://appassets.androidplatform.net/start.html#keuzes";
const kan = () => typeof app?.clouds === "function";
const lijst = () => { try { return kan() ? JSON.parse(app.clouds()) : []; } catch { return []; } };

function maak({ esc, me }) {
  const dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "wisselDlg"; dlg.setAttribute("aria-labelledby", "wisselTitel"); document.body.append(dlg);
  const hier = () => lijst().find((c) => c.open)?.naam ?? cloudAdres().replace(/^https?:\/\//, "");

  function open() {
    app.wie?.(me()?.name || me()?.address || "");
    const rij = (c) => {
      const onder = c.open ? "Deze is nu open" : c.ingelogd ? c.wie : "Hier moet je opnieuw inloggen";
      return `<li><button type="button" class="meer-row" data-cloud="${Number(c.nr)}"${c.open ? ' aria-current="true"' : ""}><span class="tegel">${icoon("wolk")}</span><span class="grow">${esc(c.naam)}${onder ? `<small>${esc(onder)}</small>` : ""}</span>${icoon(c.open ? "vink" : "rechts", "chev")}</button></li>`;
    };
    dlg.innerHTML = `<h3 id="wisselTitel">Je clouds</h3><ul class="meer-group">${lijst().map(rij).join("")}
      <li><a class="meer-row" href="${KEUZES}"><span class="tegel">${icoon("plus")}</span><span class="grow">Cloud toevoegen</span>${icoon("rechts", "chev")}</a></li></ul>
      <ul class="meer-group"><li><a class="meer-row" href="#instellingen/ik"><span class="tegel">${icoon("persoon")}</span><span class="grow">Account en beveiliging</span>${icoon("rechts", "chev")}</a></li></ul>
      <menu><button type="button" class="ghost" data-dicht>Sluiten</button></menu>`;
    dlg.showModal();
  }
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg || e.target.closest("[data-dicht], a, [aria-current]")) return dlg.close();
    const knop = e.target.closest("[data-cloud]"); if (!knop) return;
    dlg.close(); app.wissel(Number(knop.dataset.cloud));
  });

  return {
    kan, open,
    /** Onder je naam bij Instellingen. */
    onder: () => (!kan() ? "Account en beveiliging" : lijst().length > 1 ? hier() : "Account en je clouds"),
    /** Bovenaan Telefoon, zodat je ziet over welke cloud het gaat. */
    uitleg: () => (lijst().length > 1 ? `<p class="note">Dit zijn je keuzes voor <b>${esc(hier())}</b>. Je andere clouds hebben hun eigen keuzes; die lopen gewoon door.</p>` : ""),
    loskoppelen: () => confirm(lijst().length > 1 ? `Deze telefoon loskoppelen van ${hier()}?\n\nDe app vergeet het adres en je inlog, en haalt de agenda en contacten van deze cloud van je telefoon. Van de kopie die je hier bewaart gaat de sleutel weg; versleuteld blijft hij nog dertig dagen staan. De cloud zelf en je andere clouds blijven zoals ze zijn.`
      : "Deze telefoon loskoppelen?\n\nDe app vergeet het adres en je inlog. Staat er een kopie van je cloud op deze telefoon, dan gaat de sleutel daarvan weg; versleuteld blijft hij nog dertig dagen staan. Je cloud zelf blijft gewoon bestaan."),
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
