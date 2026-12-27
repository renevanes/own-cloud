/** Onder welk kopje iets van dit moment hoort (mail, meldingen): hoe langer geleden, hoe grover. `start` = de dag waarop je week begint, zoals Date.getDay(). */
export function kopVan(ms, start, nu = new Date()) {
  const begin = (n) => new Date(nu.getFullYear(), nu.getMonth(), nu.getDate() - n).getTime(), week = (nu.getDay() - start + 7) % 7, d = new Date(ms);
  if (ms >= begin(0)) return "Vandaag";
  if (ms >= begin(1)) return "Gisteren";
  if (ms >= begin(week)) return "Eerder deze week";
  if (ms >= begin(week + 7)) return "Vorige week";
  if (d.getFullYear() === nu.getFullYear() && d.getMonth() === nu.getMonth()) return "Eerder deze maand";
  const maand = d.toLocaleDateString("nl-NL", { month: "long", year: "numeric" }); return maand[0].toUpperCase() + maand.slice(1);
}
