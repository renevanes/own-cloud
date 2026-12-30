/** Waarmee een nieuwe pagina kan beginnen. Een eigen sjabloon maak je van elke pagina; die staan per ruimte bij de server. */
export const SJABLONEN = [
  { id: "leeg", naam: "Leeg", icoon: "tekst", regels: [""] },
  { id: "werk", naam: "Zo doe je dat", icoon: "lijst", regels: ["Waar deze uitleg over gaat, en voor wie.", "## Wat je nodig hebt", "- ", "## Stap voor stap", "1. ", "1. ", "1. ", ">! Let op: wat er mis kan gaan.", "## Lukt het niet?", ""] },
  { id: "notulen", naam: "Verslag van een overleg", icoon: "agenda", regels: ["|= Wanneer | Wie waren erbij | Wie schreef |", "|  |  |  |", "## Waar het over ging", "- ", "## Wat we afspraken", "- ", "## Wie doet wat", "- [ ] "] },
  { id: "vragen", naam: "Vragen en antwoorden", icoon: "vraagteken", regels: ["{inhoud}", "## Eerste vraag?", "Het antwoord.", "## Tweede vraag?", "Het antwoord."] },
  { id: "besluit", naam: "Besluit", icoon: "recht", regels: [">v Wat we besloten, in één zin.", "## Waarom", "", "## Wat we ook bekeken", "|= Keuze | Goed | Minder goed |", "|  |  |  |", "|  |  |  |", "## Wat er nu verandert", "- "] },
  { id: "project", naam: "Project", icoon: "vlag", regels: ["Wat er klaar is als dit af is.", "|= Wanneer klaar | Wie | Hoe staat het |", "|  |  |  |", "## Wat er nog moet gebeuren", "- [ ] ", "- [ ] ", "## Goed om te weten", "", "{paginas}"] },
  { id: "inwerken", naam: "Nieuw iemand inwerken", icoon: "persoon-erbij", regels: ["Welkom! Hier staat wat je in je eerste dagen nodig hebt.", "## De eerste dag", "- [ ] ", "- [ ] ", "## De eerste week", "- [ ] ", "## Bij wie kun je terecht", "|= Waarvoor | Wie |", "|  |  |"] },
  { id: "storing", naam: "Storing en oplossing", icoon: "gereedschap", regels: ["## Wat er mis is", "", "## Hoe je het herkent", "- ", "## Zo los je het op", "1. ", "1. ", ">i Hielp dit niet? Schrijf erbij wat wel hielp, dan staat het er de volgende keer."] },
];
