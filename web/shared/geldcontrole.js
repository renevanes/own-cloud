import { plat } from "./plat.js";

const naam = (s) => plat(s).replace(/[^\p{L}\d]+/gu, " ").trim();

/** Alleen een voorstel. Een gelijke afzender zegt niets over het contractnummer. */
export function controleerGeld(rekeningen, abonnementen, papieren, vandaag) {
  const dubbelen = new Map(), laat = [];
  for (const r of rekeningen) {
    if (r.betalen === "zelf" && !r.betaald && r.vervalt && r.vervalt < vandaag) laat.push(r);
    const leverancier = naam(r.leverancier), nr = plat(r.nummer).trim();
    if (!leverancier || !nr || r.incl == null) continue;
    const sleutel = JSON.stringify([leverancier, nr, r.valuta, r.incl]);
    if (!dubbelen.has(sleutel)) dubbelen.set(sleutel, []);
    dubbelen.get(sleutel).push(r);
  }
  const kosten = abonnementen.map((a) => ({ ...a, documenten: papieren.filter((p) => !p.opgezegd && !p.vervangen && naam(a.naam) && naam(a.naam) === naam(p.afzender)) }));
  return { dubbel: [...dubbelen.values()].filter((r) => r.length > 1), laat, kosten: kosten.sort((a, b) => Number(b.duurder) - Number(a.duurder)) };
}
