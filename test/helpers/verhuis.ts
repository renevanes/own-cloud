/** Verzonnen stamgegevens in de vorm waarin René Tools ze bewaart (MasterSchema.java). */
export const JAN = "11111111-1111-4111-8111-111111111111", ANNA = "22222222-2222-4222-8222-222222222222", PAS = "33333333-3333-4333-8333-333333333333";
const nr = (n: number) => `44444444-4444-4444-8444-44444444444${n}`;
export const FOTO = [{ document: PAS, kant: "front", type: "image/jpeg", data: new Uint8Array(5000).fill(7) }, { document: PAS, kant: "back", type: "image/jpeg", data: new Uint8Array(3000).fill(9) }];
export const verhuisInhoud = () => ({
  app: "René Tools", versie: 1, gemaakt: 1_766_000_000_000,
  records: [
    { id: JAN, type: "persoon", label: "Jan Jansen", fields: { voornamen: "Jan", naam: "Jansen", geboortedatum: "1980-02-03", nationaliteit: "Nederlandse", bsn: "111222333" } },
    { id: ANNA, type: "persoon", label: "Mijn meisje", fields: { roepnaam: "Anna", naam: "Jansen", geboortedatum: "2015-06-07", bsn: "123456789", contact: "abc123", woonadres: nr(1) } },
    { id: PAS, type: "identiteit", label: "Paspoort Anna", fields: { persoon: ANNA, documentsoort: "paspoort", document: "SPECI2014", geldig: "2031-03-09" } },
    { id: nr(1), type: "adres", label: "Dorpsstraat 1, Ons Dorp", fields: { adres: "Dorpsstraat 1", postcode: "1234AB", plaats: "Ons Dorp", land: "Nederland" } },
    { id: nr(2), type: "relatie", label: "Anna is kind van Jan", fields: { vanPersoon: JAN, naarPersoon: ANNA, relatie: "kind", status: "gezag" } },
    { id: nr(3), type: "reis", label: "Reis van 1 juli 2026", fields: { van: "2026-07-01", tot: "2026-07-14", accommodatie: "Camping De Zon", land: "Frankrijk" } },
    { id: nr(4), type: "formulier", label: "Reistoestemming Anna", fields: { formulier: "reistoestemming", kind: ANNA, gever1: JAN } },
    { id: nr(5), type: "profiel", label: "Profiel", fields: { persoon: JAN, delen: "ja" } },
  ],
  handtekening: `data:image/png;base64,${"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="}`, verhouding: 3,
  aantallen: { persoon: 2, identiteit: 1, adres: 1, relatie: 1, reis: 1, formulier: 1, organisatie: 0, foto: 2, handtekening: 1 },
});
