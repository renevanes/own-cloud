import { icoon } from "/shared/iconen.js";

const FOTO = /^image\//;
/** Iets indienen: een foto van de bon, een bestand, kilometers, of iets waar je geen bon van hebt. */
export function erbij({ ds, zet, melding, delen, dlg, ga, teken }) {
  const rij = (id, ic, naam, uitleg) => `<li><button type="button" class="meer-row" data-bij="${id}">${icoon(ic)}<span class="grow">${naam}<small>${uitleg}</small></span></button></li>`;
  ds.venster(`<h3>Onkosten indienen</h3><ul class="files-acts">${rij("scan", "camera", "Foto van de bon", "We lezen het bedrag en de datum voor je")}${rij("toestel", "bestand", "Bestand van dit apparaat", "Een pdf of een foto die je al hebt")}${rij("cloud", "map", "Uit Bestanden", "Iets dat al in je cloud staat")}${rij("km", "kaart", "Kilometers", "Een rit met je eigen auto of fiets")}${rij("zonder", "schrijf", "Zonder bon", "Bijvoorbeeld als je de bon kwijt bent")}</ul>`);
  dlg.querySelector(".files-acts").onclick = async (e) => {
    const b = e.target.closest("[data-bij]"); if (!b) return; const wat = b.dataset.bij;
    try {
      if (wat === "km" || wat === "zonder") { b.disabled = true; const { id } = await zet("", "POST", { soort: wat }); dlg.close(); ga(id); }
      else await kiesBon({ ds, zet, delen, dlg, melding }, wat, async (...bonnen) => {
        const ids = []; for (const bestand of bonnen) ids.push((await zet("", "POST", { bestand })).id);
        if (ids.length === 1) return ga(ids[0]); melding(`${ids.length} bonnetjes klaargezet. Kijk ze na en dien ze in.`); await teken();
      });
    } catch (err) { b.disabled = false; if (dlg.open) dlg.querySelector(".error").textContent = err.message; else melding(err.message); }
  };
}
/** Een bon kiezen: scannen, van dit apparaat of uit Bestanden. `klaar` krijgt het nummer van het bestand; uit Bestanden kunnen het er meer zijn. */
export async function kiesBon({ ds, zet, delen, dlg, melding }, wat, klaar) {
  const map = async () => (await zet("/map", "POST", {})).map, zeker = (doe) => async (x) => { try { await doe(x); } catch (e) { melding(e.message); } };
  if (wat === "cloud") { dlg.close(); return delen.bijlagen.uitBestanden("Welke bon?", zeker((l) => klaar(...l.map((f) => f.id)))); }
  if (wat === "scan") { const m = await map(); dlg.close(); return delen.bestanden.scan(m, zeker((f) => klaar(f.id))); }
  const f = await ds.kiesBestand(".pdf,image/*"); if (!f) return; const rij = dlg.querySelector(`[data-bij=${wat}]`); if (rij) rij.disabled = true;
  const id = await stuur(f, await map()); dlg.close(); await klaar(id);
}
/** Een foto wordt een pdf waar de tekst in te vinden is; dan kunnen we hem lezen. Lukt dat niet, dan blijft het gewoon de foto. */
async function stuur(f, map) {
  if (FOTO.test(f.type)) {
    const fd = new FormData(); fd.append("kleur", f, f.name); const naam = f.name.replace(/\.[^.]*$/, "") || "Bon", r = await fetch(`/api/bestanden/scan?${new URLSearchParams({ naam, map })}`, { method: "POST", body: fd });
    if (r.ok) return (await r.json()).id;
  }
  const fd = new FormData(); fd.append("lastModified", String(f.lastModified)); fd.append("file", f, f.name);
  const r = await fetch(`/api/bestanden/upload?map=${map}`, { method: "POST", body: fd }), uit = await r.json().catch(() => ({})); if (!r.ok || uit[0]?.fout) throw new Error(uit[0]?.fout ?? uit.error ?? "Uploaden lukte niet");
  return uit[0].id;
}
