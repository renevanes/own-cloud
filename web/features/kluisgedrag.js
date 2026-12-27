import { JA_NEE, kies, maakKeuzes } from "/shared/gedrag.js";
import { icoon } from "/shared/iconen.js";
import { KLUISSOORTEN, KLUISSTANDAARD } from "/shared/kluissoorten.js";
import { foldSections } from "./fold.js";
import { naarKluis } from "./kluisbij.js";
import { melding } from "./melding.js";

const PLEK = [["bestanden", "Bestanden"], ["kluis", "Kluis"]];
const BEWAAR = [["laatst", "Wat ik het laatst koos"], ["vraag", "Niets, ik kies elke keer"], ["bestanden", "Bestanden"], ["kluis", "Kluis"], ["apparaat", "Dit apparaat"]];

/** Bestanden en Kluis: welke mappen en soorten documenten op slot horen, wanneer dat gebeurt, en waar je bewaart wat je in de Kluis maakt. */
function createKluisgedrag({ api, esc, me, section }, delen) {
  const root = section("kluisgedrag", "Bestanden en Kluis"), fold = { open: "Mappen" }; let p = null;
  const kluismap = (m) => `<li><a class="meer-row" href="/kluis/#map-bij/${m.id}">${icoon("slot")}<span class="grow"><b>${esc(m.naam)}</b>${m.in ? `<small>in ${esc(m.in)}</small>` : ""}</span></a><a class="link" href="/kluis/#map-uit/${m.id}" aria-label="${esc(m.naam)} weer een gewone map maken">Weer gewoon</a></li>`;
  const soort = ([id, s]) => kies(id, s.naam, PLEK, id === "eigen" ? "" : p ? `Te herkennen aan: ${esc(p.herken[id].slice(0, 5).join(", "))}` : "");
  function teken(tekst) {
    root.innerHTML = `<header class="sec-head"><h2>Bestanden en Kluis</h2><p class="muted">Wat in Bestanden staat kan je cloud lezen: zoeken, delen en de assistent werken. In de Kluis staat het op slot en kan alleen jij erbij.</p></header>
      <p class="form-msg ok" role="status" data-nofold>${esc(tekst)}</p>${p && !p.bestaat ? `<p data-nofold>Je hebt nog geen Kluis. <a href="/kluis/">Kluis maken</a></p>` : ""}
      <h3>Mappen</h3><p class="muted">Een Kluismap staat gewoon in Bestanden, met een slotje. Wat je erin zet, ook vanaf je computer of met een scan, gaat op slot.</p>
        ${p?.mappen.length ? `<ul class="kluismappen">${p.mappen.map(kluismap).join("")}</ul>` : ""}<p><button type="button" class="ghost" data-map>${icoon("map-erbij")}Map kiezen</button></p>
      <h3>Soorten documenten</h3><p class="muted">Je cloud kijkt naar de soort die je bij Papieren koos, en anders naar woorden in de naam. Voor elk bestand kun je altijd anders kiezen.</p><div class="form">
        ${Object.entries(KLUISSOORTEN).filter(([id]) => id !== "eigen").map(soort).join("")}
        <label>Je eigen woorden<input id="kluiswoorden" maxlength="1000" autocomplete="off" placeholder="Bijvoorbeeld dagboek, erfenis" value="${esc(p?.woorden ?? "")}"><small>Met komma's ertussen. Bestanden met zo'n woord in de naam horen in je Kluis.</small></label></div>
      <h3>Op slot zetten</h3><div class="form">
        ${kies("hoe", "Als je je Kluis opent", [["mappen", "Kluismappen vanzelf, de rest eerst vragen"], ["alles", "Alles vanzelf"], ["vragen", "Altijd eerst vragen"]], "Alleen je eigen toestel kan iets op slot zetten, want alleen daar is de sleutel. Tot je de Kluis opent kan je cloud nieuwe bestanden dus nog lezen.")}
        ${kies("origineel", "Het gewone bestand daarna", [["prullenbak", "Naar de prullenbak van Bestanden"], ["weg", "Meteen definitief weg"]], "In oude back-ups staat het nog tot die verlopen.")}</div>
        ${p?.blijft ? `<p>${p.blijft === 1 ? "Van 1 bestand koos je dat het in Bestanden blijft." : `Van ${p.blijft} bestanden koos je dat ze in Bestanden blijven.`} <button type="button" class="link" data-opnieuw>Opnieuw vragen</button></p>` : ""}
      <h3>Wat je in de Kluis maakt</h3><p class="muted">Bij het bewaren kies je altijd zelf waar het heen gaat. Dit staat dan klaar.</p><div class="form">
        ${kies("formulier", "Een ingevuld formulier", BEWAAR)}${kies("idkopie", "Een kopie van je ID-bewijs", BEWAAR)}</div>
      <h3>Je Kluis in Bestanden</h3><div class="form">${kies("erbij", "Kluis boven je bestanden tonen", JA_NEE, "Kluismappen blijven altijd op hun eigen plek staan.")}</div>
      <h3>Goed om te weten</h3><ul class="muted"><li>De naam van een Kluismap blijft leesbaar voor je cloud. Wat erin zit niet.</li><li>Wat je met anderen deelt gaat nooit vanzelf op slot, en een Kluismap kun je niet delen.</li><li>Voor een polis of contract in de Kluis kan je cloud je niet meer aan de opzegdatum herinneren.</li><li>Houd je een map gelijk met je computer? Wat op slot gaat, komt op die computer in de prullenbak. Die leeg je daar zelf.</li><li>Groter dan 250 MB past niet in de Kluis.</li></ul>
      <p data-nofold><button type="button" class="ghost" data-standaard>Terug naar standaard</button></p>`;
    foldSections(root, fold);
  }
  const { alles, toon } = maakKeuzes({ api, me, root, id: "kluisgedrag", standaard: KLUISSTANDAARD, teken, na: () => {} });
  /** Eerst je keuzes, daarna wat de server over je mappen en woorden weet. */
  async function open(tekst = "") { toon(tekst); try { p = await api("/api/kluis/plek"); } catch (err) { root.querySelector("[role=status]").textContent = err.message; return; } if (!root.contains(document.activeElement) || !document.activeElement.matches("input, select")) toon(tekst); }
  root.addEventListener("change", async (e) => {
    if (e.target.id !== "kluiswoorden") return;
    try { const { woorden } = await api("/api/kluis/plek/woorden", { method: "PUT", body: { woorden: e.target.value } }); if (p) p.woorden = woorden; e.target.value = woorden; root.querySelector("[role=status]").textContent = "Opgeslagen."; } catch (err) { melding(err.message); }
  });
  root.addEventListener("click", async (e) => {
    if (e.target.closest("[data-map]")) return delen.bijlagen.kiesMap({ titel: "Welke map wordt een Kluismap?", knop: "Deze map", klaar: async (map) => { if (!map) throw new Error("Kies een map die in Bestanden staat"); naarKluis(`opslot/${map}`); } });
    if (e.target.closest("[data-opnieuw]")) { try { await api("/api/kluis/plek/blijft", { method: "DELETE" }); await open("Je Kluis vraagt het de volgende keer opnieuw."); } catch (err) { melding(err.message); } }
  });
  return { open, alles };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createKluisgedrag, instellingen: (d, naam) => { if (naam === "kluisgedrag") d.open(); } };
