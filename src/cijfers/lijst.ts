/**
 * De functies die geteld kunnen worden, met hun naam. Alleen wat hier staat (of een eigen onderdeel van src/gebruik is) wordt ooit
 * bewaard of verstuurd: geen zoekwoorden, adressen of namen van iemand. De Dienst gebruikt dezelfde lijst voor wat er binnenkomt.
 */
export const FUNCTIES: Record<string, string> = {
  vandaag: "Vandaag", meldingen: "Meldingen", mail: "Mail", agenda: "Agenda", fotos: "Foto's", bestanden: "Bestanden", taken: "Taken", notities: "Notities",
  contacten: "Contacten", zoeken: "Zoeken", assistent: "Assistent", nodes: "Servers", meer: "Meer", verbonden: "Andere clouds", delen: "Samen", uitbreidingen: "Uitbreidingen", koppelingen: "Koppelingen",
  apps: "Apps van anderen", sleutels: "Sleutels", seintjes: "Seintjes", automatisch: "Automatisch", tijdmachine: "Tijdmachine", opslaggebruik: "Opslag", archief: "Archief", bewaartermijnen: "Bewaartermijnen", offline: "Offline op dit apparaat",
  gegevens: "Je gegevens meenemen", overzetten: "Wat mist er nog?", importeren: "Importeren", indeling: "Indeling", weergave: "Weergave en regio", thema: "Thema en stijl",
  werk: "Werk", telefoon: "Telefoon", bewaking: "Bewaking", achtergrond: "Op de achtergrond", kosten: "Kosten", mailgemak: "Handtekening en afwezigheid", mailgedrag: "Hoe Mail werkt", agendagedrag: "Hoe Agenda werkt", contactgedrag: "Hoe Contacten werkt", fotogedrag: "Hoe Foto's werkt", bestandengedrag: "Hoe Bestanden werkt", kluisgedrag: "Bestanden en Kluis", takengedrag: "Hoe Taken werkt", notitiegedrag: "Hoe Notities werkt", sneltoetsen: "Sneltoetsen", postvakken: "Postvakken",
  gasten: "Gasten", iedereen: "Ieders veiligheid", inloggen: "Inloggen", klaarzetten: "Klaarzetten", inrichten: "Werkomgeving", bedrijfinrichten: "Je bedrijf inrichten",
};
/** Een onderdeel met een eigen scherm: deel-pdf. */
export const DEEL = /^deel-[a-z][a-z-]{1,24}$/;
export const kent = (id: string) => Object.hasOwn(FUNCTIES, id) || DEEL.test(id);
export const maandVan = (ms: number) => new Date(ms).toISOString().slice(0, 7);
export interface Verslag { maand: string; mensen: number; functies: Record<string, number> }
