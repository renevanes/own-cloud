import { bytes } from "/shared/weergave.js";

/** Het venster "Bestanden ontvangen" bij een map: een link waarmee een ander er iets in kan zetten (src/bestanden/ontvangen.ts). */
export function createOntvangen({ api, esc, dialog, open, changed, head, row, day, error, aanzetten, klaar }) {
  const $ = (s) => dialog.querySelector(s);
  return async function ontvangen(f) {
    const r = await api(`/api/bestanden/${f.id}/ontvangen`);
    if (!r.linksAan) return aanzetten(f, ontvangen, "Bestanden ontvangen", r.linksRegel);
    const wat = (l) => (l.aantal ? `${l.aantal === 1 ? "1 bestand" : `${l.aantal} bestanden`} ontvangen, ${bytes(l.grootte)} van ${bytes(l.max)}` : "Nog niets ontvangen");
    const lijst = r.links.map((l) => row(`Tot ${day(l.verloopt)}`, wat(l), l.id, "Intrekken")).join("");
    const dagen = [[1, "1 dag"], [7, "7 dagen"], [30, "30 dagen"], [90, "90 dagen"]].filter(([n]) => n <= (r.hooguit ?? 90)).map(([n, t]) => `<option value="${n}" ${n === r.dagen ? "selected" : ""}>${t}</option>`).join("");
    const uitleg = '<p class="muted">Wie de link heeft, zet bestanden in deze map. Zien wat erin zit, kan die persoon niet.</p>';
    const duur = `<label>Hoe lang werkt de link?<select name="dagen">${dagen}</select></label>`;
    const ruimte = '<label>Hoeveel mag erbij?<select name="gb"><option value="1">1 GB</option><option value="5" selected>5 GB</option><option value="20">20 GB</option></select></label>';
    const maak = '<p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Link maken</button></div>';
    open(`${head(f, "Bestanden ontvangen")}${uitleg}<ul class="files-acts">${lijst}</ul><form><div class="row taak-rij">${duur}${ruimte}</div>${maak}</form>`);
    $("form").onsubmit = async (e) => {
      e.preventDefault(); const el = e.target.elements;
      try { const made = await api(`/api/bestanden/${f.id}/ontvangen`, { method: "POST", body: { dagen: Number(el.dagen.value), gb: Number(el.gb.value) } }); changed(); klaar(f, made, "Kopieer hem nu: later is hij niet meer te zien. Iedereen met deze link kan bestanden in deze map zetten."); } catch (err) { error(err); }
    };
    $("ul").onclick = async (e) => { const id = e.target.closest("[data-weg]")?.dataset.weg; if (id) try { await api(`/api/bestanden/${f.id}/ontvangen/${id}`, { method: "DELETE" }); changed(); await ontvangen(f); } catch (err) { error(err); } };
  };
}
