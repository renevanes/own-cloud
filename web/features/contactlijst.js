import { icoon } from "/shared/iconen.js";
import { leesTekst } from "../shared/leestekst.js";
import { melding } from "./melding.js";

const MAX = 5e6;
/** Contacten uit een bestand halen: een lijst (csv) uit Outlook, Google of Excel, of een .vcf (src/contacten/lijst.ts). Eerst kijken, dan pas bewaren. */
export function createContactlijst({ api, esc, metTerugknop }) {
  const dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "contactlijstDlg"; document.body.append(dlg);
  const mensen = (n) => (n === 1 ? "1 contact" : `${n} contacten`), kop = (titel) => `<div class="row"><h2 class="grow">${esc(titel)}</h2><button type="button" class="ghost icoonknop" data-sluit aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  let klaar = null;
  const venster = (titel, inhoud, knop, doe) => {
    dlg.innerHTML = `${kop(titel)}<form class="form">${inhoud}<p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">${knop}</button></div></form>`;
    dlg.querySelector("[data-sluit]").onclick = () => dlg.close();
    dlg.querySelector("form").onsubmit = async (e) => {
      e.preventDefault(); const b = e.target.querySelector("button.primary"), mis = e.target.querySelector(".error"); b.disabled = true; mis.textContent = "";
      try { await doe(e.target.elements); } catch (err) { mis.textContent = err.message; } finally { b.disabled = false; }
    };
    if (!dlg.open) { dlg.showModal(); metTerugknop(dlg); }
  };
  /** `na` = wat er gebeurt als ze erbij staan. */
  function open(na) {
    klaar = na ?? null;
    venster("Contacten uit een bestand", `<p>Bewaar je contacten in het andere programma als csv of vcf, en kies dat bestand hier.</p>
      <ul class="howto"><li><b>Outlook</b>: open <a href="https://outlook.live.com/people/" target="_blank" rel="noopener">Personen</a> en kies Contacten beheren, Contacten exporteren.</li><li><b>Google</b>: open <a href="https://contacts.google.com" target="_blank" rel="noopener">Contacten</a> en kies Exporteren.</li><li><b>Excel</b>: zet een kop boven elke kolom en bewaar als csv.</li></ul>
      <label>Bestand<input type="file" name="lijst" required accept=".csv,.vcf,.txt,text/csv,text/vcard"></label>`, "Bekijken", async (f) => {
      const bestand = f.lijst.files[0]; if (/\.xlsx?$/i.test(bestand.name)) throw new Error("Dit is een Excel-bestand. Bewaar het in Excel eerst als csv.");
      if (bestand.size > MAX) throw new Error("Dit bestand is te groot. Zet het bij Overstappen, Importeren.");
      const tekst = await leesTekst(bestand); bekijk(tekst, await api("/api/contacts/inlezen", { method: "POST", body: { tekst } }));
    });
  }
  function bekijk(tekst, r) {
    venster(`${mensen(r.aantal)} gevonden`, `<ul class="file-list">${r.voorbeeld.map((c) => `<li class="file-row"><span class="grow"><b>${esc(c.naam)}</b><small>${esc(c.sub)}</small></span></li>`).join("")}</ul>
      <p>Wie je al hebt, vullen we alleen aan.${r.leeg ? ` ${r.leeg === 1 ? "Eén regel zonder naam slaan we over." : `${r.leeg} regels zonder naam slaan we over.`}` : ""}</p>${r.over.length ? `<p class="muted">Deze kolommen nemen we niet mee: ${esc(r.over.slice(0, 6).join(", "))}</p>` : ""}`, "Overnemen", async () => {
      const u = await api("/api/contacts/inlezen", { method: "POST", body: { tekst, bewaar: true } });
      // Het venster sluiten is een stap terug; pas daarna verder.
      addEventListener("popstate", () => setTimeout(() => klaar?.()), { once: true }); dlg.close();
      melding([`${mensen(u.nieuw)} toegevoegd.`, u.bekend ? (u.bekend === 1 ? "1 had je al." : `${u.bekend} had je al.`) : "", u.mislukt ? (u.mislukt === 1 ? "1 was niet te lezen." : `${u.mislukt} waren niet te lezen.`) : ""].filter(Boolean).join(" "));
    });
  }
  return { open };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createContactlijst };
