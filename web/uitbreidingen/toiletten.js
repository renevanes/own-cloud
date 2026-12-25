import { icoon } from "/shared/iconen.js";
import { afstandTekst, kaart, maakBasis, plek } from "/shared/persoonlijk.js";

const SOORT = { toilet: "Openbaar toilet", douche: "Douche", camping: "Camping", tank: "Tankstation", haven: "Haven", horeca: "Café of restaurant", biblio: "Bibliotheek", verzorg: "Verzorgingsplaats", winkel: "Winkel", zorg: "Ziekenhuis of zorg", rust: "Rustpunt", overig: "Andere plek" };
const FILTER = { douche: "Met douche", gratis: "Gratis", rolstoel: "Rolstoel", verschoon: "Verschonen", altijd: "Altijd open" };

/** Toiletten en douches in de buurt (src/persoonlijk/toiletten.ts). De plek gaat alleen naar je eigen cloud. */
function maakToiletten({ root, api, esc }) {
  const b = maakBasis({ root, esc }); let items = null, hier = null, aan = new Set(), klanten = true, fout = "", bezig = false;
  // De openingstijden zijn die van OpenStreetMap (Mo-Fr 08:00-18:00); alleen de namen van de dagen zijn Engels.
  const DAG = { Mo: "ma", Tu: "di", We: "wo", Th: "do", Fr: "vr", Sa: "za", Su: "zo" };
  const uren = (x) => (x.altijd ? "Altijd open" : x.uren.replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su)\b/g, (d) => DAG[d]).replace(/\bPH\b/g, "feestdagen").replace(/\boff\b/g, "dicht"));
  const weetjes = (x) => [x.gratis ? "Gratis" : x.betaald ? "Betaald" : "", x.douche ? "Douche" : "", x.rolstoel ? "Geschikt voor een rolstoel" : x.beperkt ? "Beperkt geschikt voor een rolstoel" : "", x.verschoon ? "Verschoonplek" : "", x.urinoir ? "Alleen een urinoir" : "", x.klanten ? "Alleen voor klanten" : "", x.meestal ? "Meestal aanwezig, niet zeker" : ""].filter(Boolean);
  const naam = (x) => x.naam || SOORT[x.soort] || SOORT.overig;

  function teken() {
    b.teken(`${b.kop("Toiletten en douches", { doe: "zoek", icoon: "ververs", naam: "Opnieuw zoeken", uit: bezig })}
      <nav class="ps-delen" data-geen-icoon>${Object.entries(FILTER).map(([f, n]) => `<button type="button" data-doe="filter" data-id="${f}" aria-pressed="${aan.has(f)}">${n}</button>`).join("")}<button type="button" data-doe="klanten" aria-pressed="${!klanten}">Voor iedereen</button></nav>
      ${fout ? `<p class="error" role="alert">${esc(fout)}</p>` : ""}${items ? b.bladen(items, (x) => b.rij({ id: x.id, icoon: "plek", titel: naam(x), sub: esc([x.naam ? SOORT[x.soort] : "", ...weetjes(x).slice(0, 2), x.altijd ? "Altijd open" : ""].filter(Boolean).join(" · ")), rechts: afstandTekst(x.meter) }), { bij: `${[...aan]}${klanten}`, boven: 300, leeg: b.leeg("plek", "Niets gevonden. Zet een keuze hierboven uit om meer te zien.") })
        : bezig ? `<p class="muted">Bezig met zoeken…</p>` : `<section class="ps-kaart"><p>Wat is er bij jou in de buurt? Daarvoor is je plek nodig. Die gaat alleen naar je eigen cloud en wordt niet bewaard.</p><div class="row-actions">${b.knop({ doe: "zoek", icoon: "plek", tekst: "Zoek in de buurt", vol: true })}</div></section>`}
      <p class="ps-bron">Gegevens: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap-bijdragers</a></p>`,
    { zoek: () => zoek(true), filter: (f) => { aan.has(f) ? aan.delete(f) : aan.add(f); wissel(); }, klanten: () => { klanten = !klanten; wissel(); }, open, _opnieuw: teken });
  }
  const wissel = () => (hier ? zoek(false) : teken());
  async function zoek(opnieuw) {
    fout = ""; bezig = true; teken();
    try { if (opnieuw || !hier) hier = await plek(); items = (await api("/api/toiletten", { method: "POST", body: { lat: hier.lat, lon: hier.lon, filters: [...aan], klanten } })).items; } catch (e) { fout = e.message; }
    bezig = false; teken();
  }
  function open(id) {
    const x = items.find((y) => y.id === id);
    b.venster({ titel: esc(naam(x)), html: `<p>${esc([SOORT[x.soort] ?? SOORT.overig, afstandTekst(x.meter)].join(" · "))}</p>${weetjes(x).length ? `<ul class="ps-stappen">${weetjes(x).map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}<p>${uren(x) ? esc(uren(x)) : `<span class="muted">Openingstijden onbekend</span>`}</p><div class="row-actions"><a class="btn ghost" href="${kaart(x.lat, x.lon)}" target="_blank" rel="noopener noreferrer">${icoon("kaart")}<span>Breng me erheen</span></a></div>` });
  }
  return { show: () => teken() };
}
export const onderdeel = { maak: maakToiletten };
