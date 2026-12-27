/**
 * Wat in de kluis staat van een onderdeel dat er niet meer is. Het staat niet tussen je bestanden, en nooit onder de naam die het toen kreeg. Verborgen is
 * het ook niet: onderaan de lijst staat er één regel voor, en daar gooi je het weg als je het niet meer wilt. Uit zichzelf gaat er niets weg.
 */
const GEWOON = ["bestand", "notitie", "map", "kapot"];

/** `k` staat in kluis.js; alles() = alle items, ook die in de prullenbak; kent(soort) = hoort bij een deel dat er is. */
export function maakRest(k, alles, kent) {
  /** Een bestand dat bij een item hoort (`bij`) volgt dat item. */
  const is = (i) => {
    if (i.bij) { const van = alles().get(i.bij); return !van || (!van.bij && is(van)); }
    return !!i.soort && !GEWOON.includes(i.soort) && !kent(i.soort);
  };
  const erin = () => k.items().filter(is);

  function open() {
    k.venster(`<h2>Oude gegevens</h2><p>Dit is van een onderdeel dat niet meer in je kluis zit. Het is nog versleuteld en alleen jij kunt erbij. Mis je een onderdeel? Werk dan eerst de app bij.</p>
      <button type="button" class="keuze danger" id="restweg">${k.icoon("prullenbak")}Naar de prullenbak</button><p class="fout" role="alert"></p><div class="rij"><span class="grow"></span><button type="button" data-dicht>Sluiten</button></div>`);
    k.$("#restweg", k.dialoog).onclick = async (e) => {
      const knop = e.currentTarget; knop.disabled = true;
      // Eerst wat ergens bij hoort: breekt het af, dan staat de regel er nog.
      try { for (const i of erin().sort((a, b) => !!b.bij - !!a.bij)) await k.wis(i); k.sluitVenster(); k.naar(""); }
      catch (err) { knop.disabled = false; k.$(".fout", k.dialoog).textContent = err.message; }
    };
  }
  return {
    is,
    /** De regel onderaan de lijst, alleen als er iets is. */
    regel(lijst) {
      const er = erin(); if (!er.length) return;
      const li = document.createElement("li"); li.innerHTML = `<button type="button" class="regel" id="rest"><span class="tegel">${k.icoon("pakket")}</span><span><b>Oude gegevens</b><small>${k.esc(k.dag(Math.max(...er.map((i) => i.gewijzigd ?? 0))))}</small></span></button>`;
      li.firstChild.onclick = open; lijst.append(li);
    },
  };
}
