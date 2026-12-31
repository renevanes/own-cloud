/**
 * Wat iemand anders koos dan zijn profiel, en hoe dat weer teruggaat (features/profielterug.js). Een profiel is een ingevuld voorbeeld: per criterium staat hier wat
 * er nu geldt en wat het profiel zou kiezen.
 *
 * `later`: een criterium dat er nog niet was toen iemand zijn profiel koos (src/cluster/profiel.ts). Dat paste hij niet zelf aan.
 */
export function verschillen({ voorkeur, profiel, treden, eisen, criteria = [], wegingen = [], later = [], bijwerken, bijwerkenLater, onderhoud }) {
  const uit = treden.map((t) => ({ id: t.id, naam: t.naam, nu: voorkeur[t.id] ?? 0, was: profiel.v[t.id] ?? 0, opties: t.opties, later: later.includes(t.id) })).filter((x) => x.nu !== x.was);
  const bij = bijwerken && profiel.bijwerken ? [["wacht", "Eerst aankijken", { 0: "Meteen", 1: "1 dag", 3: "3 dagen", 7: "1 week", 14: "2 weken" }], ["proef", "Proefdraaien", { 0: "Niet", 10: "10 minuten", 60: "1 uur", 1440: "1 dag" }], ["rust", "Na elke server", { 1: "1 minuut", 5: "5 minuten", 15: "15 minuten" }], ["alleen", "Wachten op een stille server", { 30: "30 minuten", 120: "2 uur", 720: "12 uur", 1440: "1 dag" }]].flatMap(([id, naam, namen]) => bijwerken[id] === profiel.bijwerken[id] ? [] : [{ id, naam, nu: bijwerken[id], was: profiel.bijwerken[id], tekst: namen[bijwerken[id]], wasTekst: namen[profiel.bijwerken[id]], later: !!bijwerkenLater }]) : [];
  const namen = { regel: "Regel het", ingrepen: "Vraag bij ingrepen", alles: "Vraag alles" };
  const ond = onderhoud && profiel.onderhoud && onderhoud.stand !== profiel.onderhoud ? [{ id: "onderhoud", naam: "Vragen bij onderhoud", nu: onderhoud.stand, was: profiel.onderhoud, tekst: namen[onderhoud.stand], wasTekst: namen[profiel.onderhoud], later: false }] : [];
  // Soevereiniteit is dezelfde knop als "Wie de baas is over je servers" (toets/eisen.ts). Samen tellen ze één keer.
  const dubbel = (id) => id === "soevereiniteit" && uit.some((x) => x.id === "eigendom");
  return [...[...uit, ...eisVerschillen({ profiel, eisen, criteria, wegingen }).filter((x) => !dubbel(x.id))].map(({ opties, ...x }) => ({ ...x, tekst: opties[x.nu], wasTekst: opties[x.was] })), ...bij, ...ond];
}
/** Alleen de eisen aan aanbieders. Tijdens het bijwerken kan een server van een vorige versie antwoorden; die kent nog geen eisen. */
export const eisVerschillen = ({ profiel, eisen, criteria = [], wegingen = [] }) => (!eisen || !profiel.eisen ? [] : criteria.filter((c) => c.id in eisen && eisen[c.id] !== profiel.eisen[c.id])
  .map((c) => ({ id: c.id, naam: c.naam, eis: true, nu: eisen[c.id], was: profiel.eisen[c.id], opties: wegingen, later: false })));

/** Hoeveel het er zijn, voor naast de naam van het profiel. Leeg als alles is zoals het profiel zegt. */
export function telVerschil(lijst) {
  const eigen = lijst.filter((x) => !x.later).length, nieuw = lijst.length - eigen;
  return eigen ? `${eigen} aangepast` : nieuw ? `${nieuw} nieuw` : "";
}

/**
 * Wat je zelf aanpaste, om mee te nemen naar een ander profiel. `later` hoort er niet bij: dat koos je niet zelf.
 * `straks` is wat het nieuwe profiel zou invullen.
 */
export function houdLijst({ voorkeur, oud, nieuw, treden, eisen, criteria, wegingen, later }) {
  return verschillen({ voorkeur, profiel: oud, treden, eisen, criteria, wegingen, later }).filter((x) => !x.later).map((x) => ({
    ...x, straks: x.straks ?? (x.eis ? wegingen[nieuw.eisen[x.id]] : x.id === "onderhoud" ? nieuw.onderhoud : nieuw.bijwerken && x.id in nieuw.bijwerken ? String(nieuw.bijwerken[x.id]) : treden.find((t) => t.id === x.id).opties[nieuw.v[x.id]]),
  }));
}

/**
 * Het nieuwe profiel, met de aangevinkte aanpassingen eroverheen. Wat niet is aangevinkt, vult het nieuwe profiel in.
 * Grens en zelf doorvoeren blijven zoals ze waren.
 */
export function metKeuze(voorkeur, nieuw, houden) {
  const eisen = {};
  const basis = { ...voorkeur, profiel: nieuw.id, ...nieuw.v, eisen };
  for (const x of houden) { if (x.eis) eisen[x.id] = x.nu; else basis[x.id] = x.nu; }
  if (houden.some((x) => x.id === "eigendom")) delete eisen.soevereiniteit;
  return basis;
}

/** De voorkeur met deze criteria weer zoals het profiel. In `eisen` staat alleen wat anders is, dus daar gaat de regel weg. */
export function zonder(voorkeur, lijst) {
  const weg = new Set(lijst.flatMap((x) => (x.id === "eigendom" ? ["soevereiniteit"] : x.eis ? [x.id] : [])));
  return { ...voorkeur, ...Object.fromEntries(lijst.filter((x) => !x.eis).map((x) => [x.id, x.was])), eisen: Object.fromEntries(Object.entries(voorkeur.eisen ?? {}).filter(([id]) => !weg.has(id))) };
}
