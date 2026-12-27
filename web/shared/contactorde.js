/**
 * De volgorde en de kopjes van de lijst met contacten, zonder scherm eromheen (getest in test/contactgedrag.test.ts). Hoe iemand het
 * wil zien staat in `g`: de keuzes van Hoe Contacten werkt.
 */
/** Hoe het werkt zolang je niets kiest; hetzelfde als in src/contacten/gedrag.ts. */
export const STANDAARD = { sorteer: "voornaam", kopjes: "letter", letterbalk: "ja", naam: "voor", bladeren: "blad", vorm: "lijst", rondje: "foto", regel: "beide", knop: "verwijderen", ruimte: "ruim" };

/** Tellen niet mee bij het sorteren: Jan van der Berg staat bij de B. */
const TUSSEN = new Set(["van", "de", "der", "den", "het", "'t", "’t", "ter", "ten", "te", "in", "op", "aan", "bij", "tot", "uit", "voor", "von", "zu", "zum", "zur"]);
/** Hier begint de achternaam ook, maar het hoort erbij: Karim El Amrani staat bij de E. */
const HOORT = new Set(["el", "al", "la", "le", "du", "di", "da", "dos", "ben", "bin"]);
const klein = (s) => String(s ?? "").trim().toLowerCase();
const op = new Intl.Collator("nl", { sensitivity: "base", numeric: true });
const vergelijk = (a, b) => op.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
/** Tekens en plaatjes vooraan tellen niet mee. */
const kaal = (s) => s.replace(/^[^\p{L}\p{N}]+/u, "");

/** Een naam in stukken: voor, tussen en achter, en `na` voor wat er tussen haakjes achter staat. Een bedrijf of één woord blijft heel. */
export function naamDelen(c) {
  const [, naam, na] = /^(.*?)((?: \([^()]*\))?)$/s.exec(String(c.name ?? "").trim().replace(/\s+/g, " ")), heel = { voor: "", tussen: "", achter: naam, na };
  if (!naam.includes(" ") || /^\p{N}/u.test(naam) || klein(c.details?.bedrijf) === klein(naam)) return heel;
  const komma = /^([^,]+), ([^,]+)$/.exec(naam);
  let voor, achter;
  if (komma) { voor = komma[2].split(" "); achter = komma[1].split(" "); }
  else {
    const w = naam.split(" "), kaart = klein(c.achternaam); // zoals het op de kaart zelf staat, als dat nog bij de naam past
    let i = kaart && klein(naam).endsWith(` ${kaart}`) ? w.length - kaart.split(/\s+/).length : w.findIndex((x, n) => n > 0 && (TUSSEN.has(klein(x)) || HOORT.has(klein(x))));
    if (i < 1) i = w.length - 1;
    voor = w.slice(0, i); achter = w.slice(i);
  }
  const tussen = [];
  while (achter.length > 1 && TUSSEN.has(klein(achter[0]))) tussen.push(achter.shift());
  if (komma) { const los = []; while (voor.length > 1 && TUSSEN.has(klein(voor.at(-1)))) los.unshift(voor.pop()); tussen.unshift(...los); }
  return { voor: voor.join(" "), tussen: tussen.join(" "), achter: achter.join(" "), na };
}

/** De naam zoals je hem wilt zien: Jan van der Berg, of Berg, Jan van der. */
export function toonNaam(c, g) {
  if (g.naam !== "achter") return c.name;
  const d = naamDelen(c); return d.voor ? `${d.achter}, ${[d.voor, d.tussen].filter(Boolean).join(" ")}${d.na}` : c.name;
}

/** De letter waar iets onder staat, zonder accent. Een cijfer of niets staat onder #. */
export function letterVan(tekst) {
  const t = [...kaal(String(tekst ?? "")).normalize("NFD")][0] ?? "";
  return /\p{L}/u.test(t) ? [...t.toUpperCase()][0] : "#";
}
/** De eerste letter van de voornaam en van de achternaam; bij één woord alleen die ene. */
export const initialen = (c) => { const d = naamDelen(c); return [d.voor, d.achter].map((x) => letterVan(x)).filter((l) => l !== "#").join("") || "#"; };

/**
 * Alle contacten op volgorde: `{ c, kop, letter }`. `kop` is het kopje waar iemand onder staat (leeg = geen kopjes, null = zonder groep of
 * bedrijf), `letter` de letter van de balk. Wie in twee groepen zit, staat onder allebei.
 */
export function opVolgorde(rijen, g) {
  const opNaam = g.sorteer !== "nieuwste";
  const alle = rijen.map((c) => {
    if (!opNaam) return { c, letter: "" };
    const d = g.sorteer === "achternaam" ? naamDelen(c) : null, sleutel = kaal(d ? `${d.achter} ${d.voor}` : String(c.name ?? ""));
    return { c, sleutel, letter: letterVan(sleutel) };
  });
  alle.sort(opNaam ? (a, b) => (a.letter === "#") - (b.letter === "#") || vergelijk(a.letter, b.letter) || vergelijk(a.sleutel, b.sleutel) : (a, b) => (b.c.updated ?? 0) - (a.c.updated ?? 0));
  if (g.kopjes !== "groep" && g.kopjes !== "bedrijf") return alle.map(({ c, letter }) => ({ c, letter, kop: g.kopjes === "letter" ? letter : "" }));
  const vakken = new Map();
  for (const { c } of alle) {
    const namen = g.kopjes === "groep" ? c.details?.groepen ?? [] : [c.details?.bedrijf].filter(Boolean);
    for (const naam of namen.length ? namen : [null]) { const k = naam === null ? null : klein(naam); if (!vakken.has(k)) vakken.set(k, { naam, wie: [] }); vakken.get(k).wie.push(c); }
  }
  return [...vakken.values()].sort((a, b) => (a.naam === null) - (b.naam === null) || vergelijk(a.naam ?? "", b.naam ?? ""))
    .flatMap(({ naam, wie }) => wie.map((c) => ({ c, kop: naam, letter: g.kopjes === "bedrijf" && naam ? letterVan(naam) : "" })));
}

/** De letters voor de balk, in de volgorde van de lijst. */
export const lettersVan = (lijst) => [...new Set(lijst.map((r) => r.letter).filter(Boolean))];

/** Verdeel de lijst in bladzijden die elk in `ruimte` passen. Een rij is `rij(r)` hoog met `per` contacten naast elkaar, een kopje `kop`. */
export function inBladen(lijst, { ruimte, rij, kop, per = 1 }) {
  const uit = [[]]; let hoog = 0, naast = 0;
  for (const r of lijst) {
    const blad = uit.at(-1), nieuw = !blad.length || blad.at(-1).kop !== r.kop, erbij = (nieuw && r.kop !== "" ? kop : 0) + (nieuw || naast === per ? rij(r) : 0);
    if (blad.length && hoog + erbij > ruimte) { uit.push([r]); hoog = (r.kop !== "" ? kop : 0) + rij(r); naast = 1; continue; }
    blad.push(r); hoog += erbij; naast = nieuw || naast === per ? 1 : naast + 1;
  }
  return uit;
}
