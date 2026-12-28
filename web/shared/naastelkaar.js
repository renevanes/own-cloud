import { maakWeergavekiezer } from "./weergavekiezer.js";
import { weergaveVan } from "./weergavevan.js";

const WEERGAVEN = { naast: { naam: "Naast elkaar", uitleg: "Alles in één keer in beeld", icoon: "kolommen" }, onder: { naam: "Onder elkaar", uitleg: "Eén kolom, zoals op je telefoon", icoon: "opsomming" } };

/**
 * Een scherm dat op een breed scherm blokken of dagen naast elkaar zet, of onder elkaar als iemand dat liever ziet (Vandaag, de week bij Gezin en Werk).
 * `vak` krijgt data-aanzicht; de opmaak staat in overzicht.css en telt alleen vanaf 1100 punten breed, waar ook de knop pas verschijnt.
 * `staat()` zegt of het nu echt naast elkaar staat; `klaar` tekent het scherm opnieuw na een keuze, en als het venster breder of smaller wordt.
 */
export function naastElkaar({ id, knop, vak, meer, klaar }) {
  const beeld = weergaveVan({ id, weergaven: WEERGAVEN, standaard: "naast" }), kiezer = maakWeergavekiezer({ knop, id: `${id}WeergaveDlg`, weergaven: WEERGAVEN, meer });
  const toon = () => { vak.dataset.aanzicht = beeld.nu(); kiezer.toon(beeld.nu()); };
  knop.onclick = () => kiezer.kies(beeld.nu(), (w) => { beeld.kies(w); toon(); klaar?.(); });
  const breed = matchMedia("(min-width: 1100px)"); if (klaar) breed.addEventListener("change", () => { if (knop.closest(".tab").hidden === false) klaar(); });
  toon();
  return { staat: () => breed.matches && beeld.nu() === "naast" };
}

/**
 * Blokken van verschillende lengte netjes onder elkaar schuiven: elk blok telt zoveel rijtjes van 4 punten als het hoog is, dus het volgende blok
 * komt meteen onder het kortste. De volgorde blijft die van iemands eigen indeling. Telt alleen waar overzicht.css er een raster van maakt.
 */
export function metsel(blokken) {
  const meet = new ResizeObserver((alle) => { for (const { target: b } of alle) { const { marginTop: boven, marginBottom: onder } = getComputedStyle(b); b.style.gridRowEnd = b.offsetHeight ? `span ${Math.ceil((b.offsetHeight + parseFloat(boven) + parseFloat(onder)) / 4)}` : ""; } });
  for (const b of blokken) meet.observe(b);
}
