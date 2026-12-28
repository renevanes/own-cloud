import { maakWachtwoord, teZwak } from "/shared/wachtwoord.js";
/**
 * Een download met een wachtwoord erop (src/slotzip.ts): de velden, en het ophalen. Het wachtwoord wordt hier gemaakt, net zo sterk als dat van de Kluis. Je
 * cloud gebruikt het voor deze ene download en bewaart het niet. Voor je gegevens meenemen en voor het dossier bij Compliance.
 */
export const slotVelden = (esc) => `<label class="switch"><input type="checkbox" name="slot" checked><span><b>Zet er een slot op</b><small>Wie het bestand vindt, kan er dan niets mee.</small></span></label>
  <div data-metslot class="stack"><label>Wachtwoord van dit bestand<input name="w" maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" value="${esc(maakWachtwoord())}"></label><div><button type="button" class="ghost" data-kopie>Wachtwoord kopiëren</button></div><p class="muted">Bewaar het wachtwoord op een andere plek dan het bestand. Zonder krijgt niemand het open, ook je cloud niet.</p></div>
  <p class="muted" data-zonderslot hidden>Iedereen die het bestand in handen krijgt, kan alles lezen.</p>`;
export const SLOT_UITLEG = `<details class="note" data-metslot><summary>Zo open je het bestand</summary><p>Windows en de Mac openen zo'n bestand niet zelf. Het gratis programma 7-Zip (Windows) of Keka (Mac) kan het wel. Er zit nog een zipbestand in; dat open je daarna gewoon.</p></details>`;

/** `root`: waar het formulier en de uitleg in staan. `adres`: geeft het adres van de download zonder slot. */
export function koppelSlot(root, { api, adres }) {
  const $ = (s) => root.querySelector(s), form = $("form"), zeg = (tekst) => { $("form [role=status]").textContent = tekst; };
  form.slot.onchange = () => { for (const x of root.querySelectorAll("[data-metslot]")) x.hidden = !form.slot.checked; $("[data-zonderslot]").hidden = form.slot.checked; zeg(""); };
  $("[data-kopie]").onclick = async (e) => { const b = e.currentTarget; try { await navigator.clipboard.writeText(form.w.value); } catch { form.w.select(); document.execCommand("copy"); } b.textContent = "Gekopieerd"; };
  form.w.oninput = () => { $("[data-kopie]").textContent = "Wachtwoord kopiëren"; };
  form.onsubmit = async (e) => {
    e.preventDefault(); zeg(""); const slot = form.slot.checked, w = form.w.value.trim(), zwak = slot && teZwak(w); if (zwak) return zeg(zwak);
    try {
      const a = document.createElement("a"), url = new URL(adres(form), location.href); a.download = "";
      if (slot) url.searchParams.set("bon", (await api("/api/export/slot", { method: "POST", body: { wachtwoord: w } })).bon);
      a.href = url.pathname + url.search; a.click(); zeg(slot ? "De download begint. Heb je het wachtwoord bewaard?" : "De download begint.");
    } catch (err) { zeg(err.message); }
  };
}
