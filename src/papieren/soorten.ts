/** Welke soorten papieren er zijn, met de naam van hun map. Los bestand zonder import: ook de Kluis kijkt hiernaar (soort-van.ts). */
export const SOORTEN = {
  contract: { naam: "Contract", map: "Contracten" },
  abonnement: { naam: "Abonnement", map: "Abonnementen" },
  verzekering: { naam: "Verzekering", map: "Verzekeringen" },
  garantie: { naam: "Garantie", map: "Garantie" },
  rekening: { naam: "Rekening", map: "Rekeningen" },
  belasting: { naam: "Belasting", map: "Belasting" },
  wonen: { naam: "Wonen", map: "Wonen" },
  auto: { naam: "Auto en vervoer", map: "Auto en vervoer" },
  werk: { naam: "Werk en inkomen", map: "Werk en inkomen" },
  zorg: { naam: "Zorg", map: "Zorg" },
  bank: { naam: "Bank", map: "Bank" },
  overheid: { naam: "Overheid", map: "Overheid" },
  akte: { naam: "Akte", map: "Akten" },
  opleiding: { naam: "School en opleiding", map: "School en opleiding" },
  anders: { naam: "Iets anders", map: "Overig" },
} as const;
export type Soort = keyof typeof SOORTEN;
export const SOORT_IDS = Object.keys(SOORTEN) as Soort[];
