// Facturen verhuizen uit René Tools (src/inkoop/overzetten.ts): je kiest de lijst en de pdf's, wij koppelen ze en tellen na wat er mist.
import { icoon } from "/shared/iconen.js";
import { dagTekst } from "./taken.js";

export function createOverzetten({ api, esc, zeg, leeg, rij, venster, dlg, ga, teken, probeer, titel, bedrag, website }) {
  const $ = (s, el = document) => el.querySelector(s);
  let s = null, bezig = "", klok;
  // Een hele map in één keer kiezen kan op een computer; Tools maakt per leverancier een map.
  const metMap = !window.EigenPhone && !matchMedia("(pointer: coarse)").matches && "webkitdirectory" in document.createElement("input");
  const mapKnop = metMap ? '<button type="button" class="ghost" data-overzet="map">Hele map kiezen</button>' : "";
  const kiezers = () => `<input type="file" id="overzetBestand" multiple hidden accept=".csv,.pdf,text/csv,application/pdf">${metMap ? '<input type="file" id="overzetMap" webkitdirectory hidden>' : ""}`;

  async function scherm() {
    s = await api("/api/inkoop-overzetten"); titel.textContent = "Verhuizen"; clearTimeout(klok);
    if (s.lezen && !bezig) klok = setTimeout(() => { if ($("#overzet") && !dlg.open) teken(); }, 3000);
    const stap = `<p class="muted" id="overzetBezig" role="status">${bezig}</p>`;
    if (!s.totaal) return `<div id="overzet">${stap}${leeg("bon", "Neem je facturen uit René Tools mee. Maak daar eerst de lijst: Facturen, Dossier, Meer, Exporteren als CSV. Kies hier daarna die lijst en de pdf's uit de map van Tools.", '<button type="button" class="primary" data-overzet="kies">Bestanden kiezen</button>')}${mapKnop && `<div class="row-actions">${mapKnop}</div>`}</div>${kiezers()}`;
    return `<div id="overzet"><p class="werk-som"><b>${s.klaar} van ${s.totaal}</b><span>facturen verhuisd</span></p>${stap}${s.lezen ? `<p class="muted werk-kort">${s.lezen === 1 ? "Eén factuur wordt nog gelezen." : `${s.lezen} facturen worden nog gelezen.`}</p>` : ""}<ul class="file-list">
      ${s.nakijken ? rij('data-overzet="nakijken"', s.nakijken === 1 ? "Eén factuur nakijken" : `${s.nakijken} facturen nakijken`, "Er mist iets, of het bedrag of rekeningnummer is anders", "", "let-op") : ""}
      ${s.mist.length ? rij('data-overzet="mist"', s.mist.length === 1 ? "Eén pdf ontbreekt nog" : `${s.mist.length} pdf's ontbreken nog`, "Kies ze uit de map van Tools", "", "bestand") : ""}
      ${s.websites.length ? rij('data-overzet="websites"', "Websites overnemen", s.websites.length === 1 ? esc(s.websites[0]) : `${s.websites.length} leveranciers`, "", "download") : ""}
      </ul>${s.mist.length || s.lezen || s.nakijken ? "" : `<p class="note">${icoon("vink")} Alles uit je lijst is hier. In Tools blijft alles staan.</p>`}
      <div class="row-actions">${s.mist.length ? '<button type="button" class="primary" data-overzet="kies">Bestanden kiezen</button>' + mapKnop : ""}<button type="button" class="ghost" data-overzet="klaar">Klaar met verhuizen</button></div></div>${kiezers()}`;
  }

  async function stuur(files) {
    const csv = files.filter((f) => /\.csv$/i.test(f.name)), pdf = files.filter((f) => /\.pdf$/i.test(f.name)); let nieuw = 0, onbekend = 0, mis = 0;
    const meld = (t) => { bezig = t; const el = $("#overzetBezig"); if (el) el.textContent = t; };
    if (!csv.length && !s.totaal) throw new Error("Kies ook de lijst uit Tools: het bestand dossier.csv.");
    try {
      for (const f of csv) { meld("We lezen de lijst."); s = await api("/api/inkoop-overzetten/lijst", { method: "POST", body: { tekst: await f.text() } }); }
      for (const [i, f] of pdf.entries()) {
        meld(`Bezig met ${i + 1} van ${pdf.length}.`); const fd = new FormData(); fd.append("file", f, f.name);
        const r = await fetch("/api/inkoop-overzetten/pdf", { method: "POST", body: fd }).then(async (x) => (x.ok ? (await x.json()).uitslag : "mis"), () => "mis");
        if (r === "nieuw") nieuw++; else if (r === "onbekend") onbekend++; else if (r === "mis") mis++;
      }
    } finally { bezig = ""; }
    await teken();
    if (mis || onbekend) venster(`<h3>Niet alles ging mee</h3>${mis ? `<p>${mis === 1 ? "Eén pdf kwam niet aan. Kies hem nog eens." : `${mis} pdf's kwamen niet aan. Kies ze nog eens.`}</p>` : ""}${onbekend ? `<p>${onbekend === 1 ? "Eén pdf staat niet in de lijst uit Tools." : `${onbekend} pdf's staan niet in de lijst uit Tools.`} Maak in Tools een nieuwe lijst, of voeg ze toe bij Leveranciers met het plusje.</p>` : ""}`);
    else if (nieuw) zeg("Ze zijn binnen. We lezen ze nu.");
  }
  function mist(van = 0) {
    const n = 6, deel = s.mist.slice(van, van + n);
    venster(`<h3>Deze ontbreken nog</h3><ul class="file-list">${deel.map((r) => `<li class="file-row"><span class="grow"><b>${esc(r.leverancier) || "Onbekend"}</b><small>${[r.datum ? dagTekst(r.datum) : "", esc(r.nummer)].filter(Boolean).join(" · ")}</small></span><span class="werk-getal">${r.incl === null ? "" : bedrag(r.incl, "EUR")}</span></li>`).join("")}</ul>${s.mist.length > n ? `<div class="files-pager"><button type="button" class="ghost" data-naar="${van - n}" ${van ? "" : "disabled"}>Vorige</button><span class="muted">${van / n + 1} van ${Math.ceil(s.mist.length / n)}</span><button type="button" class="ghost" data-naar="${van + n}" ${van + n < s.mist.length ? "" : "disabled"}>Volgende</button></div>` : ""}<p class="muted">Tools zet de pdf's in je backup-map, in de map Facturen, of in de map op je telefoon.</p>`);
    for (const b of dlg.querySelectorAll("[data-naar]")) b.onclick = () => mist(Number(b.dataset.naar));
  }
  const DOE = {
    map: () => DOE.kies("#overzetMap"),
    kies: (welke = "#overzetBestand") => { const k = $(welke); k.onchange = () => { const f = [...k.files]; k.value = ""; if (f.length) probeer(() => stuur(f)); }; k.click(); },
    nakijken: async () => { const { items } = await api("/api/inkoop?wat=nieuw&aantal=1"); if (items[0]) ga(`inkoop/${items[0].id}`); },
    mist: () => mist(),
    websites: () => { venster(`<h3>Websites overnemen</h3><p>Hier haalde Tools facturen op. Stel ze opnieuw in; je wachtwoord vul je zelf in op je telefoon.</p><ul class="file-list">${s.websites.slice(0, 20).map((n, i) => rij(`data-site="${i}"`, esc(n), "", "", "download")).join("")}</ul>`, { vol: s.websites.length > 6 }); for (const b of dlg.querySelectorAll("[data-site]")) b.onclick = () => probeer(() => website(s.websites[b.dataset.site])); },
    klaar: () => { venster(`<h3>Klaar met verhuizen?</h3><p>${s.mist.length ? "Er ontbreken nog pdf's. Je kunt later opnieuw beginnen met de lijst uit Tools." : "We halen alleen de lijst uit Tools weg."} De facturen die hier staan, blijven.</p>`, { knop: "Klaar", daarna: async () => {}, bewaar: async () => { await api("/api/inkoop-overzetten", { method: "DELETE" }); return () => ga("inkoop"); } }); },
  };
  return { scherm, tik(d) { if (!d.overzet) return false; probeer(() => DOE[d.overzet]()); return true; } };
}
