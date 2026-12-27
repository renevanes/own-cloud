/**
 * Bestanden uit Bestanden op slot zetten, één voor één. Zo gaat het met wat in een Kluismap staat, met een soort document die volgens je keuzes in de
 * Kluis hoort, en met wat je zelf aanwijst (src/kluis/plek.ts). Van elk bestand gaat het origineel pas weg als het versleuteld in de Kluis staat. Breekt
 * het af, dan staat de rest er nog gewoon, en gaat het de volgende keer verder: aan `bron` in de kop is te zien welk bestand al binnen is.
 *
 * Een hele map in één keer, die daarna uit Bestanden verdwijnt: zie mappen.js. Terug naar Bestanden: terug.js.
 */
import { isMap, leesBron } from "./mappen.js";

const levend = (k) => [...k.items().values()].filter((i) => !i.weg);
/** De map in de Kluis die bij map `id` uit Bestanden hoort. */
export const mapBij = (items, id) => [...items.values()].find((i) => isMap(i) && !i.weg && i.bron?.id === id) ?? null;

/** Twee dingen in een map met dezelfde naam zijn niet uit elkaar te houden: "brief.pdf" wordt dan "brief (2).pdf". */
function vrijeNaam(k, map, naam) {
  const bezet = new Set(levend(k).filter((i) => (i.in ?? "") === (map ?? "")).map((i) => i.naam)), punt = naam.lastIndexOf("."), [kaal, ext] = punt > 0 ? [naam.slice(0, punt), naam.slice(punt)] : [naam, ""];
  for (let n = 1; ; n++) { const heet = n === 1 ? naam : `${kaal} (${n})${ext}`; if (!bezet.has(heet)) return heet; }
}
/** De mappen in de Kluis die bij een pad in Bestanden horen; wat er nog niet is wordt gemaakt. Geeft de onderste. */
export async function mappenBij(k, pad) {
  let nu = null;
  for (const m of pad) nu = mapBij(k.items(), m.id) ?? await k.schrijf({ soort: "map", naam: m.naam.slice(0, 240), ...(nu ? { in: nu.id } : {}), bron: { id: m.id }, gewijzigd: Date.now() });
  return nu;
}
async function mapVoor(k, soort) {
  return levend(k).find((i) => isMap(i) && i.voor === soort) ?? await k.schrijf({ soort: "map", naam: k.mapnaam(soort), voor: soort, gewijzigd: Date.now() });
}

/**
 * `k` = { items(), api, schrijf(inhoud), zet(blob, naam, extra), wis(item), mapnaam(soort), stop() }. `lijst` komt uit /api/kluis/wacht of /naast.
 * `doel` = het nummer van een map in de Kluis, "" = bovenaan; laat het weg, dan hangt het van het bestand af. Geeft { aantal, mis }: mis = namen van wat
 * intussen in Bestanden veranderde; dat staat daar dus nog.
 */
export async function zetErbij(k, lijst, { doel, definitief = false, voortgang } = {}) {
  const mis = [], totaal = lijst.reduce((s, f) => s + f.grootte + 1, 0) || 1; let aantal = 0, gedaan = 0;
  for (const f of lijst) {
    if (k.stop()) throw new Error("Gestopt. De rest staat nog in Bestanden.");
    const meld = (p) => voortgang?.(f.naam, Math.min(99, Math.floor(((gedaan + (f.grootte * p) / 100) / totaal) * 100))); meld(0);
    try {
      let i = levend(k).find((x) => x.soort === "bestand" && x.bron?.id === f.id && x.bron.sha === f.sha), nieuw = !i;
      if (nieuw) {
        const map = doel ?? (f.mappen?.length ? await mappenBij(k, f.mappen) : f.soort ? await mapVoor(k, f.soort) : null)?.id ?? "", blob = await leesBron(k, f, meld);
        i = await k.zet(blob, vrijeNaam(k, map, f.naam), { ...(map ? { in: map } : {}), bron: { id: f.id, sha: f.sha }, gewijzigd: f.gewijzigd });
      }
      const r = await k.api("POST", "/api/kluis/bron/weg", { bestanden: [{ id: f.id, sha: f.sha, item: i.id }], definitief });
      if (r.bleef.length) { if (nieuw) await k.wis(i); mis.push(f.naam); } else aantal++;
    } catch (err) {
      // Dit ene bestand is er niet meer of is net gewijzigd. Bij elke andere fout heeft doorgaan geen zin.
      if (![404, 409, 423].includes(err.status)) throw err;
      mis.push(f.naam);
    }
    gedaan += f.grootte + 1;
  }
  return { aantal, mis };
}
