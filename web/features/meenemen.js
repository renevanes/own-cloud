import { maakWachtwoord, teZwak } from "/shared/wachtwoord.js";
/**
 * Je gegevens meenemen: alles in één zipbestand (src/export.ts), standaard met een wachtwoord erop (src/slotzip.ts). Het wachtwoord wordt hier
 * gemaakt, net zo sterk als dat van de Kluis. Je cloud gebruikt het voor deze ene download en bewaart het niet.
 */
export function createMeenemen({ api, esc, section }) {
  const root = section("gegevens", "Je gegevens meenemen"), $ = (s) => root.querySelector(s);
  async function render() {
    try {
      const p = await api("/api/export/preview");
      root.innerHTML = `<h2>Je gegevens meenemen</h2><p>Je krijgt één zipbestand met je mail, agenda's, contacten, notities en taken, en al je foto's en bestanden zoals je ze erin zette. Bewerkte foto's en oude versies zitten er ook in. Wachtwoorden en sleutels niet.</p><p>Mail: ${p.messages} · Afspraken: ${p.events} · Foto's: ${p.photos} · Contacten: ${p.contacts} · Bestanden: ongeveer ${(p.bytes / 1e6).toLocaleString("nl-NL", { maximumFractionDigits: 1 })} MB</p>
        <form class="form narrow-form"><label class="switch"><input type="checkbox" name="slot" checked><span><b>Zet er een slot op</b><small>Wie het bestand vindt, kan er dan niets mee.</small></span></label>
          <div data-metslot class="stack"><label>Wachtwoord van dit bestand<input name="w" maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" value="${esc(maakWachtwoord())}"></label><div><button type="button" class="ghost" data-kopie>Wachtwoord kopiëren</button></div><p class="muted">Bewaar het wachtwoord op een andere plek dan het bestand. Zonder krijgt niemand het open, ook je cloud niet.</p></div>
          <p class="muted" data-zonderslot hidden>Iedereen die het bestand in handen krijgt, kan alles lezen.</p>
          <button class="primary">Alles downloaden</button><p class="error" role="status"></p></form>
        <details class="note" data-metslot><summary>Zo open je het bestand</summary><p>Windows en de Mac openen zo'n bestand niet zelf. Het gratis programma 7-Zip (Windows) of Keka (Mac) kan het wel. Er zit nog een zipbestand in; dat open je daarna gewoon.</p></details>
        <p class="muted">Wat een ander met je deelt, zit er niet in. Je hele cloud verhuizen naar een andere aanbieder doet de eigenaar in de Android-app.</p>`;
      const form = $("form"), zeg = (tekst) => { $("[role=status]").textContent = tekst; };
      form.slot.onchange = () => { for (const x of root.querySelectorAll("[data-metslot]")) x.hidden = !form.slot.checked; $("[data-zonderslot]").hidden = form.slot.checked; zeg(""); };
      $("[data-kopie]").onclick = async (e) => { const b = e.currentTarget; try { await navigator.clipboard.writeText(form.w.value); } catch { form.w.select(); document.execCommand("copy"); } b.textContent = "Gekopieerd"; };
      form.w.oninput = () => { $("[data-kopie]").textContent = "Wachtwoord kopiëren"; };
      form.onsubmit = async (e) => {
        e.preventDefault(); zeg(""); const slot = form.slot.checked, w = form.w.value.trim(), zwak = slot && teZwak(w); if (zwak) return zeg(zwak);
        try {
          const a = document.createElement("a"); a.download = ""; a.href = "/api/export/download";
          if (slot) a.href += `?bon=${encodeURIComponent((await api("/api/export/slot", { method: "POST", body: { wachtwoord: w } })).bon)}`;
          a.click(); zeg(slot ? "De download begint. Heb je het wachtwoord bewaard?" : "De download begint.");
        } catch (err) { zeg(err.message); }
      };
    } catch (err) { root.textContent = err.message; }
  }
  return { show: (naam) => (naam === "gegevens" ? render() : undefined) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createMeenemen, instellingen: (d, naam) => d.show(naam) };
