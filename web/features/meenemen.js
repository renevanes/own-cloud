import { koppelSlot, SLOT_UITLEG, slotVelden } from "/shared/slotvelden.js";
/**
 * Je gegevens meenemen: alles in één zipbestand (src/export.ts), standaard met een wachtwoord erop (shared/slotvelden.js).
 */
export function createMeenemen({ api, esc, section }) {
  const root = section("gegevens", "Je gegevens meenemen");
  async function render() {
    try {
      const p = await api("/api/export/preview");
      root.innerHTML = `<h2>Je gegevens meenemen</h2><p>Je krijgt één zipbestand met je mail, agenda's, contacten, notities en taken, en al je foto's en bestanden zoals je ze erin zette. Bewerkte foto's en oude versies zitten er ook in. Wachtwoorden en sleutels niet.</p><p>Mail: ${p.messages} · Afspraken: ${p.events} · Foto's: ${p.photos} · Contacten: ${p.contacts} · Bestanden: ongeveer ${(p.bytes / 1e6).toLocaleString("nl-NL", { maximumFractionDigits: 1 })} MB</p>
        <form class="form narrow-form">${slotVelden(esc)}<button class="primary">Alles downloaden</button><p class="error" role="status"></p></form>${SLOT_UITLEG}
        <p class="muted">Wat een ander met je deelt, zit er niet in. Je hele cloud verhuizen naar een andere aanbieder doet de eigenaar in de Android-app.</p>`;
      koppelSlot(root, { api, adres: () => "/api/export/download" });
    } catch (err) { root.textContent = err.message; }
  }
  return { show: (naam) => (naam === "gegevens" ? render() : undefined) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createMeenemen, instellingen: (d, naam) => d.show(naam) };
