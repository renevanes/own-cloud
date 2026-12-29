/**
 * Zes korte lessen over veilig werken, voor iedereen in de cloud. ISO 27001 vraagt dat mensen weten wat er van ze verwacht wordt (5.10, 6.3), en de
 * Cyberbeveiligingswet noemt het ook. Een les is een paar regels en twee vragen, en kost een minuut.
 *
 * Verandert er iets wezenlijks aan een les, zet `versie` dan hoger: dan vraagt de cloud iedereen opnieuw.
 */
export interface Vraag { vraag: string; antwoorden: [string, string, string]; goed: 0 | 1 | 2; waarom: string }
export interface Les { id: string; versie: number; naam: string; tekst: string[]; vragen: [Vraag, Vraag] }

export const LESSEN: Les[] = [
  { id: "nepmail", versie: 1, naam: "Nepmail herkennen",
    tekst: ["Een nepmail wil dat je snel iets doet: inloggen, betalen of een bijlage openen.", "Kijk altijd naar het adres van de afzender, en niet alleen naar de naam.", "Twijfel je, bel dan de afzender op een nummer dat je al had. Klik nergens op."],
    vragen: [
      { vraag: "Je baas mailt: betaal deze rekening nu meteen, ik zit in een vergadering. Wat doe je?", antwoorden: ["Meteen betalen", "Bellen om het na te vragen", "Terugmailen met de vraag of het klopt"], goed: 1, waarom: "Haast is het teken van een nepmail. Mail je terug, dan komt je vraag bij de oplichter terecht." },
      { vraag: "Je hebt op een foute link geklikt. Wat doe je?", antwoorden: ["Het venster sluiten en doorgaan", "Afwachten of er iets gebeurt", "Het meteen melden"], goed: 2, waarom: "Hoe eerder iemand het weet, hoe kleiner de schade. Niemand is boos op wie iets meldt." },
    ] },
  { id: "inloggen", versie: 1, naam: "Wachtwoorden en inloggen",
    tekst: ["Gebruik voor elk account een ander wachtwoord. Een wachtwoordkluis onthoudt ze voor je.", "Zet overal een tweede inlogstap aan. Dan heeft iemand niets aan alleen je wachtwoord.", "Je wachtwoord geef je aan niemand, ook niet aan een collega of de helpdesk."],
    vragen: [
      { vraag: "Een collega wil even in jouw account, omdat jij vrij bent. Wat doe je?", antwoorden: ["Je wachtwoord geven en het later wijzigen", "Delen wat die collega nodig heeft", "Je computer aan laten staan"], goed: 1, waarom: "Een map, agenda of postvak kun je delen. Dan blijft te zien wie wat deed." },
      { vraag: "Je krijgt een code op je telefoon terwijl je niet aan het inloggen bent. Wat betekent dat?", antwoorden: ["Iemand probeert met jouw wachtwoord in te loggen", "Je telefoon wordt bijgewerkt", "Niets, dat gebeurt vaker"], goed: 0, waarom: "Geef de code nooit door. Wijzig je wachtwoord en meld het." },
    ] },
  { id: "delen", versie: 1, naam: "Delen met de juiste mensen",
    tekst: ["De meeste datalekken beginnen met een mail aan de verkeerde persoon. Lees het adres nog eens voordat je verstuurt.", "Mail je veel mensen tegelijk, zet hun adressen dan bij Bcc.", "Deel een bestand met een link die verloopt, in plaats van met een bijlage. Een link trek je weer in."],
    vragen: [
      { vraag: "Je stuurt een uitnodiging aan vijftig klanten. Waar zet je hun adressen?", antwoorden: ["Bij Aan", "Bij Cc", "Bij Bcc"], goed: 2, waarom: "Bij Aan en Cc ziet iedereen elkaars adres. Dat is een datalek." },
      { vraag: "Je mailde een lijst met klanten naar de verkeerde persoon. Wat doe je eerst?", antwoorden: ["Het melden", "De mail bij jezelf verwijderen", "Hopen dat de ander hem niet opent"], goed: 0, waarom: "Soms moet het binnen 72 uur gemeld worden. Dat lukt alleen als iemand het weet." },
    ] },
  { id: "onderweg", versie: 1, naam: "Onderweg en thuis werken",
    tekst: ["Vergrendel je scherm als je wegloopt, ook thuis.", "Gebruik onderweg je eigen telefoon als hotspot, en liever geen open wifi.", "Werk je toestellen bij zodra dat kan. Updates dichten lekken die anders misbruikt worden."],
    vragen: [
      { vraag: "Je laptop ligt nog in de trein. Wat doe je eerst?", antwoorden: ["De vervoerder bellen en afwachten", "Het melden en het toestel laten afsluiten", "Een nieuwe laptop bestellen"], goed: 1, waarom: "Een toestel is op afstand af te sluiten. Zoeken kan daarna nog." },
      { vraag: "Je telefoon vraagt om een update. Wanneer doe je die?", antwoorden: ["Als hij traag wordt", "Zo snel mogelijk", "Alleen als er iets nieuws in zit"], goed: 1, waarom: "Zodra een lek bekend is, wordt het misbruikt op toestellen die niet bij zijn." },
    ] },
  { id: "mensen", versie: 1, naam: "Gegevens van mensen",
    tekst: ["Bewaar alleen gegevens die je echt nodig hebt, en gooi ze weg als je klaar bent.", "Gezondheid, geloof, afkomst en een kopie van een identiteitsbewijs zijn extra gevoelig. Die horen in de Kluis, niet in een mail.", "Zet geen gegevens van klanten in een gratis AI-dienst. Je weet niet wat die ermee doet."],
    vragen: [
      { vraag: "Een klant vraagt welke gegevens je van hem hebt. Wat doe je?", antwoorden: ["Zeggen dat dat geheim is", "Het doorgeven aan wie de cloud beheert", "Het negeren tot hij terugkomt"], goed: 1, waarom: "Iedereen mag dat vragen, en het antwoord moet binnen een maand komen." },
      { vraag: "Je wilt een brief aan een klant laten verbeteren door een AI. Wat doe je?", antwoorden: ["Naam en adres weghalen, of de assistent van je cloud gebruiken", "De hele brief in een gratis AI-dienst plakken", "Een foto van de brief uploaden"], goed: 0, waarom: "De assistent in je cloud werkt met een eigen model. Een gratis dienst kan bewaren wat je erin zet." },
    ] },
  { id: "mis", versie: 1, naam: "Er gaat iets mis",
    tekst: ["Meld alles wat je niet vertrouwt, ook als je niet zeker bent.", "Verwijder niets en zet niets uit. Dan blijft te zien wat er gebeurde.", "Je krijgt geen verwijt als je iets meldt, ook niet als je zelf een fout maakte."],
    vragen: [
      { vraag: "Je computer doet vreemd en toont een bericht dat je moet betalen. Wat doe je?", antwoorden: ["Betalen, dan is het voorbij", "De computer opnieuw installeren", "De wifi uitzetten en het meteen melden"], goed: 2, waarom: "Zonder verbinding verspreidt het zich niet, en het bewijs blijft staan." },
      { vraag: "Je vindt in Bestanden een map die je niet hoort te zien. Wat doe je?", antwoorden: ["Het melden", "Even kijken wat erin staat", "Niets, het is niet jouw map"], goed: 0, waarom: "Dan kan iemand anders het rechtzetten voordat er iets uitlekt." },
    ] },
];
export const lesVan = (id: string) => LESSEN.find((l) => l.id === id);
