/** Woorden en kleine hulpjes voor de schermen van Vereniging. */
export const MAG = { "leden-zien": "Leden bekijken", leden: "Leden bijhouden", "geld-zien": "Contributie bekijken", geld: "Contributie innen", mail: "Leden schrijven", bestuur: "Het bestuur en de instellingen regelen" };
export const MIST = { mail: "Geen mailadres", adres: "Geen adres", soort: "Geen soort", leeftijd: "Leeftijd past niet bij de soort", rekening: "Geen rekening voor de incasso", dubbel: "Staat er misschien dubbel in" };
export const MAANDEN = Array.from({ length: 12 }, (_, i) => [i + 1, new Date(2027, i, 1).toLocaleDateString("nl-NL", { month: "long" })]);
export const dag = (d) => new Date(`${d}T12:00:00`).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });
export const moment = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });
/** Wat er gebeurde, als zin. */
export const GEBEURD = {
  gemaakt: () => "De vereniging is gemaakt", "functie-bij": (g) => `${g.naam} werd ${g.functie}`, "functie-af": (g) => `${g.naam} stopte als ${g.functie}`, rekening: () => "De rekening van de vereniging is gewijzigd", ingelezen: (g) => `Lijst ingelezen: ${g.nieuw} nieuw, ${g.bij} bijgewerkt`,
  "lijst-opgehaald": (g) => `De ledenlijst is opgehaald, met ${g.aantal} leden`, "lid-weg": (g) => `Lid ${g.nummer} is weggegooid`, gewist: (g) => (g.aantal === 1 ? "De gegevens van 1 oud-lid zijn gewist" : `De gegevens van ${g.aantal} oud-leden zijn gewist`),
  nieuw: () => "Ingeschreven", gewijzigd: () => "Gegevens gewijzigd", soort: (g) => `Is nu ${g.naam}`, opgezegd: (g) => `Opgezegd, tot en met ${dag(g.tot)}`, blijft: () => "Blijft toch lid", "weer-lid": () => "Is weer lid",
};
