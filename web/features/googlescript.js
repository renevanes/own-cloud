import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";

/** Wat het script in een Google-account kan lezen (ONDERDELEN in src/gdrive/script.ts). */
export const MAG = { drive: "Bestanden in Drive", agenda: "Agenda's", contacten: "Contacten", taken: "Taken" };

/**
 * Google koppelen met een klein script: kiezen wat je cloud mag lezen, de stappen bij Google, en wachten tot het script zich meldt. Google Drive
 * bijhouden en Agenda's, contacten en taken bijhouden gebruiken dit allebei, in hun eigen venster (`dlg`, `open` en `kop`).
 * `gestart` laat het scherm vaker kijken; dat roept dan `kijk` aan. `klaar(mag)` komt als het gelukt is.
 */
export function createGoogleScript({ api, esc, dlg, open, kop, gestart, klaar }) {
  const $ = (s) => dlg.querySelector(s); let wacht = null;
  dlg.addEventListener("close", () => { wacht = null; });
  const mis = (e) => { const p = dlg.open && $(".error"); if (p) p.textContent = e.message; else melding(e.message); };
  const vraag = (id, wat) => api("/api/koppelingen/script", { method: "POST", body: { ...(id ? { id } : {}), ...(wat ? { wat } : {}) } });

  /** Eerst kiezen wat je cloud mag lezen. Bij een account dat er al is staat aan wat nu mag. */
  async function kies(id) {
    let nu = Object.keys(MAG); if (id) try { nu = (await vraag(id)).wat; } catch (e) { return mis(e); }
    open(`${kop("Wat mag je cloud lezen?")}<form class="form"><fieldset><legend>In je Google-account</legend>${Object.entries(MAG).map(([w, naam]) => `<label class="check"><input type="checkbox" name="wat" value="${w}" ${nu.includes(w) ? "checked" : ""}> ${naam}</label>`).join("")}</fieldset>
      <p class="muted">Alleen lezen. In Google verandert er niets. Wat er echt meekomt, kies je daarna.</p><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Verder</button></div></form>`);
    $("form").onsubmit = (e) => { e.preventDefault(); const wat = [...dlg.querySelectorAll("[name=wat]:checked")].map((x) => x.value); if (!wat.length) { $(".error").textContent = "Kies minstens één ding."; return; } void stappen(id, wat); };
  }
  const kopieer = (wat, tekst) => `<button type="button" class="ghost" data-kopieer="${wat}">${icoon("kopieer")}${tekst}</button>`;
  /** Wat iemand bij Google doet. Draait het script al, dan hoeft alleen het tweede stuk opnieuw. */
  async function stappen(id, wat, alles = false) {
    let s; try { s = await vraag(id, wat); } catch (e) { return mis(e); }
    const kort = !alles && s.gelukt && s.mag.length > 0;
    open(`${kop(kort ? "Script aanpassen" : "Koppelen met een script")}<ol class="howto">${kort ? `
      <li>Open op je computer <a href="https://script.google.com/home" target="_blank" rel="noopener noreferrer">je scripts bij Google</a> en open het script dat je eerder maakte.</li>
      <li>Open appsscript.json, vervang alles en sla op. ${kopieer("instellingen", "Instellingen kopiëren")}</li>
      <li>Open Code.gs, klik op Uitvoeren en geef opnieuw toestemming. Laat alle vinkjes aan staan.</li></ol><button type="button" class="link" data-geen-icoon data-alles>Ik heb dat script niet meer</button>` : `
      <li>Open op je computer <a href="https://script.new" target="_blank" rel="noopener noreferrer">een nieuw script bij Google</a>. Let op dat je daar het goede Google-account hebt.</li>
      <li>Haal weg wat er staat, plak het script en sla het op. ${kopieer("script", "Script kopiëren")}</li>
      <li>Klik links op het tandwiel (Projectinstellingen) en zet het vinkje aan bij appsscript.json weergeven.</li>
      <li>Ga terug naar de editor, open appsscript.json, vervang alles en sla op. ${kopieer("instellingen", "Instellingen kopiëren")}</li>
      <li>Open Code.gs, klik op Uitvoeren en geef toestemming. Laat alle vinkjes aan staan. Google waarschuwt dat het de app niet kent. Dat klopt, want het is je eigen script. Kies Geavanceerd en daarna Ga naar.</li></ol>`}
      <p class="note" role="status">Dit scherm gaat vanzelf verder zodra het gelukt is.</p><p class="error" role="alert"></p>`);
    dlg.querySelectorAll("[data-kopieer]").forEach((b) => { b.onclick = async () => { try { await navigator.clipboard.writeText(s[b.dataset.kopieer]); b.lastChild.textContent = "Gekopieerd"; } catch { $(".error").textContent = "Kopiëren lukt hier niet. Open je cloud in een gewone browser op je computer."; } }; });
    const terug = $("[data-alles]"); if (terug) terug.onclick = () => void stappen(id, wat, true);
    wacht = { id: s.id, wat, was: kort ? s.mag.join() : "" }; gestart();
  }
  /** Is het script er al? Geeft true zolang we daarop wachten. */
  async function kijk() {
    if (!wacht) return false;
    const w = wacht, r = await api(`/api/koppelingen/script/${w.id}`); if (w !== wacht) return !!wacht;
    // Wijzigde iemand alleen wat er mag, dan wachten we tot dat ook echt zo is.
    const nog = w.wat.filter((x) => !r.mag.includes(x)); if (!r.gelukt || !r.mag.length || (w.was && w.was === r.mag.join() && w.was !== w.wat.join())) return true;
    dlg.close(); klaar(r.mag); melding(nog.length ? "Gekoppeld, maar Google gaf niet voor alles toestemming. Klik in het script nog eens op Uitvoeren en laat alle vinkjes aan staan." : "Gekoppeld.");
    return false;
  }
  return { kies, stappen, kijk };
}
