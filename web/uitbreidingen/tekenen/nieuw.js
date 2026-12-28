import { icoon } from "/shared/iconen.js";

/** Iets nieuws laten ondertekenen: een contract maken, een pdf van dit toestel of een pdf die al in je cloud staat. */
export function nieuw({ ds, zet, melding, delen, ga }, klant) {
  const rij = (id, ic, naam, uitleg) => `<li><button type="button" class="meer-row" data-bij="${id}">${icoon(ic)}<span class="grow">${naam}<small>${uitleg}</small></span></button></li>`, bij = klant ? { klant } : {};
  ds.venster(`<h3>Iets laten ondertekenen</h3><ul class="files-acts">${rij("contract", "schrijf", "Contract maken", "Van een voorbeeldtekst of je eigen tekst")}${rij("cloud", "map", "Pdf uit Bestanden", "Iets dat al in je cloud staat")}${rij("toestel", "bestand", "Pdf van dit apparaat", "Hij komt dan ook in je cloud")}</ul><p class="muted">Heb je een Word-bestand? Open het in Bestanden met Pdf bewerken en sla het op als pdf.</p>`);
  const met = async (bestand) => ga((await zet("", "POST", { bestand, ...bij })).id);
  async function stuur(f) {
    const { map } = await zet("/map", "POST", bij), fd = new FormData(); fd.append("lastModified", String(f.lastModified)); fd.append("file", f, f.name);
    const r = await fetch(`/api/bestanden/upload?map=${map}`, { method: "POST", body: fd }), uitslag = await r.json().catch(() => ({})); if (!r.ok || uitslag[0]?.fout) throw new Error(uitslag[0]?.fout ?? uitslag.error ?? "Uploaden lukte niet");
    await met(uitslag[0].id);
  }
  ds.dlg.querySelector(".files-acts").onclick = async (e) => {
    const b = e.target.closest("[data-bij]"); if (!b) return;
    try {
      if (b.dataset.bij === "contract") { ds.dlg.close(); ga(klant ? `contract/${klant}` : "contract"); }
      else if (b.dataset.bij === "cloud") { ds.dlg.close(); delen.bijlagen.uitBestanden("Welke pdf?", async (l) => { if (l.length !== 1) throw new Error("Kies één pdf"); await met(l[0].id); }); }
      else { const f = await ds.kiesBestand(".pdf,application/pdf"); if (!f) return; b.disabled = true; await stuur(f); ds.dlg.close(); }
    } catch (err) { b.disabled = false; if (ds.dlg.open) ds.dlg.querySelector(".error").textContent = err.message; else melding(err.message); }
  };
}
