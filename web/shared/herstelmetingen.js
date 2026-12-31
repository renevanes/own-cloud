/** Vergelijk alleen dezelfde soort proef. Lege opslag bewijst geen herstel. */
export function herstelmetingen(tests) {
  const groepen = new Map();
  for (const t of tests) for (const p of t.plekken) {
    const soort = t.oefening ? "oefening" : t.buiten ? "buiten" : "hier";
    const sleutel = JSON.stringify([p.naam, p.land, !!p.weg, soort]);
    if (!groepen.has(sleutel)) groepen.set(sleutel, { naam: p.naam, land: p.land, weg: !!p.weg, soort, laatste: t.at, goed: 0, mislukt: 0, leeg: 0, tijden: [], achterstand: [], kosten: [] });
    const rij = groepen.get(sleutel);
    rij.laatste = Math.max(rij.laatste, t.at);
    if (t.plekken.length === 1 && t.oefening?.kosten != null) rij.kosten.push(t.oefening.kosten);
    if (!p.ok) { rij.mislukt++; continue; }
    if (p.leeg) { rij.leeg++; continue; }
    rij.goed++;
    if (p.duur > 0) rij.tijden.push(p.duur);
    if (p.tot > 0 && p.tot <= t.at) rij.achterstand.push(t.at - p.tot);
  }
  return [...groepen.values()];
}
