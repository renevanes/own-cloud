/** De vraag die klaarstaat als bijwerken eerst gevraagd moet worden. */
export const vraagBijwerken = (versie: string) => ({ sleutel: versie, titel: `Versie ${versie} is klaar. Nu bijwerken?`, tekst: "Je cloud is dan een paar minuten weg. Er gaat niets verloren." });
