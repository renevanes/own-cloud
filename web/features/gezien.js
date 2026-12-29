import { icoon } from "/shared/iconen.js";

/** Wie een gedeeld bestand of een gedeelde map opende (src/bestanden/gezien.ts), in het venster Delen. `kop` maakt de bovenkant van dat venster. */
const PER = 30;
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
const tijd = (ms) => new Date(ms).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
const vaak = (n) => (n === 1 ? "1 keer bekeken" : `${n} keer bekeken`), haal = (n) => (n === 1 ? "1 keer gedownload" : `${n} keer gedownload`);

export async function toonGezien({ api, esc, open, dialog, kop, f }) {
  const r = await api(`/api/bestanden/${f.id}/gezien`); let alles = false;
  const wie = (x) => (x.hoe === "link" ? x.naam ? `Link voor ${esc(x.naam)}` : `Link van ${dag(x.sinds ?? x.laatst)}` : x.hoe === "klant" ? `Klantpagina van ${esc(x.naam)}` : esc(x.naam) || "Iemand die er niet meer is");
  const rij = (x) => `<li class="deel-rij">${icoon(x.hoe === "link" ? "link" : "persoon")}<span class="grow"><b>${wie(x)}</b>${x.ding ? `<small>${esc(x.ding)}</small>` : ""}<small>${[x.keer && vaak(x.keer), x.opgehaald && haal(x.opgehaald)].filter(Boolean).join(", ")}</small><small>Laatst op ${dag(x.laatst)} om ${tijd(x.laatst)}</small></span></li>`;
  const uit = `<p>Je cloud houdt dit nu niet bij. Bij Regels zet je het aan.</p>`;
  const leeg = r.aan ? `<p>Nog niemand opende dit.</p>` : "";
  const teken = () => {
    open(`${kop(f, "Wie heeft dit geopend?")}${r.aan ? "" : uit}${r.items.length ? `<ul class="files-acts">${(alles ? r.items : r.items.slice(0, PER)).map(rij).join("")}</ul>${r.items.length > PER && !alles ? `<p><button type="button" class="ghost" data-alles>Alles tonen</button></p>` : ""}` : leeg}
      <p class="muted">${r.dagen === 365 ? "Het blijft een jaar staan." : `Het blijft ${r.dagen} dagen staan.`} Bij een link zie je niet wie het was, alleen welke link. Mailprogramma's openen een link soms zelf, om te kijken of hij veilig is.</p><p class="error" role="alert"></p>`);
    dialog.querySelector("[data-alles]")?.addEventListener("click", () => { alles = true; teken(); });
  };
  teken();
}
