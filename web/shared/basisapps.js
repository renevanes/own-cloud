/**
 * De apps die elke cloud heeft, met wat er op hun eigen pagina bij Meer staat (features/meer.js). Dit is alleen gegevens. Naam en icoon komen uit
 * features/indeling.js; een app die je erbij zet beschrijft zichzelf op de server (registreerOnderdeel in src/gebruik).
 */
export const BASISAPPS = {
  vandaag: { uitleg: "Je dag in één oogopslag: afspraken, taken en nieuwe mail.", kan: ["In één zin een afspraak of taak toevoegen", "Zelf kiezen welke blokken er staan"], gegevens: "Alles blijft in je eigen cloud." },
  mail: { uitleg: "Je mail op je eigen adres, met mappen, labels en regels.", kan: ["Je oude mail van Gmail of een ander meenemen", "Later versturen, en een mail laten terugkomen", "Nieuwsbrieven afmelden en afzenders blokkeren"], gegevens: "Je mail staat in je eigen cloud. Niemand leest mee voor reclame." },
  agenda: { uitleg: "Je afspraken, ook samen met anderen, en in de agenda-app van je telefoon.", kan: ["Agenda's delen, en die van een school of club volgen", "Anderen zelf een moment laten kiezen"], gegevens: "Je afspraken staan in je eigen cloud." },
  fotos: { uitleg: "Al je foto's en video's, vanzelf van je telefoon.", kan: ["Albums maken en delen", "Zoeken op plaats, persoon of wat erop staat", "Terugzien op de kaart"], gegevens: "Je foto's staan in je eigen cloud. Ook herkennen gebeurt daar." },
  bestanden: { uitleg: "Je mappen en documenten, op elk toestel.", kan: ["Word en Excel openen en bewerken", "Delen met een link", "Oude versies terugzetten"], gegevens: "Je bestanden staan in je eigen cloud." },
  taken: { uitleg: "Wat je nog moet doen, met lijsten en herinneringen.", kan: ["Lijsten delen met anderen", "Taken die vanzelf terugkomen"], gegevens: "Alles blijft in je eigen cloud." },
  notities: { uitleg: "Snel iets opschrijven, met lijstjes en foto's erbij.", kan: ["Afvinklijstjes maken", "Samen aan een notitie werken"], gegevens: "Alles blijft in je eigen cloud." },
  assistent: { uitleg: "Stel een vraag over je mail, agenda of bestanden, of laat iets samenvatten.", kan: ["Vragen hoe iets in de app werkt", "Een antwoord laten voorstellen", "Praten in plaats van typen"], gegevens: "Hij draait op je eigen server of telefoon. Er gaat niets naar een AI-dienst van buiten." },
  contacten: { uitleg: "Je adresboek, op je telefoon en computer hetzelfde.", kan: ["Dubbele contacten samenvoegen", "Verjaardagen in je agenda"], gegevens: "Je contacten staan in je eigen cloud." },
  kluis: { uitleg: "Voor papieren en notities die niemand anders mag zien.", kan: ["Een map uit Bestanden op slot zetten", "In de app openen met je vingerafdruk"], gegevens: "Alles gaat op je eigen toestel op slot. Ook wie de cloud beheert kan er niet bij." },
};
