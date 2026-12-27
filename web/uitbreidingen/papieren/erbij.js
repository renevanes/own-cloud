import { icoon } from "/shared/iconen.js";

/** Een papier toevoegen: scannen, een bestand van dit toestel of een bestand dat al in je cloud staat. */
export function erbij({ ds, zet, melding, delen, dlg, klaar, teken }) {
  const rij = (id, ic, naam, uitleg) => `<li><button type="button" class="meer-row" data-bij="${id}">${icoon(ic)}<span class="grow">${naam}<small>${uitleg}</small></span></button></li>`;
  ds.venster(`<h3>Papier toevoegen</h3><ul class="files-acts">${rij("scan", "scan", "Scannen", "Maak een foto van een brief of contract")}${rij("toestel", "bestand", "Bestand van dit apparaat", "Een pdf, een foto of een document")}${rij("cloud", "map", "Uit Bestanden", "Iets dat al in je cloud staat")}</ul>`);
  const map = async () => (await zet("/map", "POST", {})).map, zetErin = async (bestand) => klaar((await zet("", "POST", { bestand })).id);
  async function stuur(f) {
    const naar = await map(), fd = new FormData(); fd.append("lastModified", String(f.lastModified)); fd.append("file", f, f.name);
    const r = await fetch(`/api/bestanden/upload?map=${naar}`, { method: "POST", body: fd }), uitslag = await r.json().catch(() => ({})); if (!r.ok || uitslag[0]?.fout) throw new Error(uitslag[0]?.fout ?? uitslag.error ?? "Uploaden lukte niet");
    await zetErin(uitslag[0].id);
  }
  dlg.querySelector(".files-acts").onclick = async (e) => {
    const b = e.target.closest("[data-bij]"); if (!b) return;
    try {
      if (b.dataset.bij === "toestel") { const f = await ds.kiesBestand(".pdf,.docx,.odt,.txt,image/*"); if (!f) return; b.disabled = true; await stuur(f); dlg.close(); }
      else if (b.dataset.bij === "cloud") { dlg.close(); delen.bijlagen.uitBestanden("Welk papier?", async (l) => { if (l.length === 1) return zetErin(l[0].id); for (const f of l) await zet("", "POST", { bestand: f.id }); melding(`${l.length} papieren staan klaar om na te kijken.`); await teken(); }); }
      else { const m = await map(); dlg.close(); delen.bestanden.scan(m, () => { melding("We lezen hem nu. Hij staat zo klaar om na te kijken."); teken(); }); }
    } catch (err) { b.disabled = false; if (dlg.open) dlg.querySelector(".error").textContent = err.message; else melding(err.message); }
  };
}
