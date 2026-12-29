/**
 * Iets uit je kluis met een tijdelijke link versturen (src/geheimlink): een login, een notitie of een bestand. Wat je kiest gaat hier opnieuw op slot, met een
 * eigen sleutel die alleen in de link staat. De sleutel van je kluis heeft er niets mee te maken, en je cloud hoort niet uit welk item het kwam.
 */
import { begin, kort, uitVelden, velden } from "/shared/geheimkeuze.js";
import { maakGeheim, vanBestand } from "/shared/geheimlink.js";
import { icoon } from "/shared/iconen.js";

/** Staat het aan? Een cloud van vóór deze functie kent hem niet. */
export const kanVersturen = (slot) => !!slot?.onderdelen?.includes("geheimlink");

/**
 * `wat`: { titel, stukken: [{ id, label, tekst, aan }] } om uit te kiezen, of { titel, bestand: { naam, haal(voortgang) } }. Een stuk zonder keuze (één notitie)
 * gaat altijd mee.
 */
export async function verstuur(k, { titel, stukken = [], bestand }) {
  const { esc, dialoog, icoon } = k, $ = (s) => dialoog.querySelector(s), kies = stukken.length > 1; let klaar = false;
  k.venster(`<h2>Versturen met een link</h2><p class="muted" role="status">Even geduld…</p>`);
  let stand; try { stand = await k.cloud("GET", "/api/kluis/geheimlinks"); } catch (err) { return k.venster(`<h2>Versturen met een link</h2><p class="fout" role="alert">${esc(err.message)}</p><div class="rij"><span class="grow"></span><button type="button" data-dicht>Sluiten</button></div>`); }
  if (!k.isOpen() || !dialoog.open) return;
  if (!stand.linksAan) return k.venster(`<h2>Versturen met een link</h2><p>${stand.linksRegel ? "Een regel van je cloud of je groep staat links naar buiten niet toe." : "Links naar buiten staan in je cloud nog uit. De eigenaar zet ze aan bij de app Geheim versturen."}</p><div class="rij"><span class="grow"></span><button type="button" data-dicht>Sluiten</button></div>`);
  let keuze = begin(stand); const metTekst = !bestand;
  k.venster(`<form class="vs"><h2>Versturen met een link</h2><p class="muted">${esc(titel)}</p>${kies ? `<div>${stukken.map((s) => `<label class="vink"><input type="checkbox" name="stuk" value="${s.id}" ${s.aan ? "checked" : ""}> ${s.label}</label>`).join("")}</div>` : ""}
    <details><summary>${icoon("instellingen", "klein")} <span>${kort(keuze)}</span></summary><div class="vs-velden">${velden(stand, keuze, { tekst: metTekst, naam: false, esc }).replaceAll('class="check"', 'class="vink"')}</div></details>
    <p class="fout" role="alert"></p><div class="rij vs-rij"><button type="button" data-dicht>Annuleren</button><button class="primary grow">Maak de link</button></div></form>`);
  const form = $("form"); form.onchange = () => { keuze = uitVelden(form.elements, keuze); $("summary span").textContent = kort(keuze); };
  k.formulier(form, async () => {
    keuze = uitVelden(form.elements, keuze); const gekozen = kies ? [...form.querySelectorAll("[name=stuk]:checked")].map((x) => stukken.find((s) => s.id === x.value)) : stukken, zeg = (t) => { if (form.isConnected) $(".fout").textContent = t; };
    if (!bestand && !gekozen.length) throw new Error("Kies wat je wilt versturen."); const hier = () => k.isOpen() && form.isConnected && dialoog.open;
    const blob = bestand && await bestand.haal((p) => { k.actief(); zeg(`Openen: ${p}%`); }); if (!hier()) return;
    const tekst = gekozen.map((s) => (kies ? `${s.label}: ${s.tekst}` : s.tekst)).join("\n");
    const r = await maakGeheim({ ...(blob ? { bestand: vanBestand(blob, bestand.naam) } : { tekst, verberg: keuze.verberg }), label: "Uit je kluis", wachtwoord: keuze.wachtwoord, uren: keuze.uren, keer: keuze.keer, toon: keuze.toon },
      { stuur: (method, pad, body) => k.cloud(method, pad, body), gestopt: () => !hier(), voortgang: (d) => { k.actief(); zeg(`Versturen: ${Math.round(d * 100)}%`); } });
    if (!hier() || klaar) return; klaar = true;
    k.venster(`<h2>Je link is klaar</h2><label>Geef deze link zelf door<textarea rows="4" readonly>${esc(r.link)}</textarea></label><p class="muted">Je ziet hem alleen nu. Hij werkt tot ${new Date(r.tot).toLocaleString("nl-NL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}. Stoppen kan bij de app Geheim versturen.</p>${keuze.wachtwoord ? `<p>Geef het wachtwoord apart door, niet in hetzelfde bericht.</p>` : ""}
      <p class="fout" role="status"></p><div class="rij vs-rij"><button type="button" data-dicht>Sluiten</button><button type="button" class="primary grow" data-kopie>${icoon("kopieer")}Kopieer de link</button></div>`);
    $("textarea").onfocus = (e) => e.target.select(); $("[data-kopie]").onclick = async () => { try { await k.kopieer(r.link); zegNa("Gekopieerd."); } catch { zegNa("Kopiëren lukte niet. Selecteer de link hierboven."); } };
    const zegNa = (t) => { $(".fout").textContent = t; };
  });
}
