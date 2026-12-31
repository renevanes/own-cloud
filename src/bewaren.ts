/**
 * Bewaartijden en grenzen die je zelf kiest, naast de prullenbak (prullenbak.ts). Ze staan bij Regels. Zolang niemand iets kiest blijft
 * alles zoals het was. Bewaren kan alleen langer dan de standaard, de grenzen op mail kunnen alleen strenger.
 */
import { cloudGeldt, geldt } from "./beleid/index.js";
import { registreerInstelling } from "./beleid/lijst.js";

const langst = (a: number, b: number) => Math.max(a, b), kortst = (a: number, b: number) => Math.min(a, b), DAG = 864e5;

registreerInstelling({ id: "mail-weg-bewaren", naam: "Hoe lang weggegooide mail en spam blijven", icoon: "prullenbak", uitleg: "Daarna wist je cloud ze voorgoed. De tijd begint te lopen als je dit kiest, dus er is nooit meteen iets weg.",
  soort: "getal", vak: "bewaren", standaard: 0, strengst: (a: number, b: number) => (a && b ? Math.max(a, b) : 0), keuzes: [[0, "Tot iemand het leegt"], [365, "Een jaar"], [90, "90 dagen"], [60, "60 dagen"], [30, "30 dagen"]] });
registreerInstelling({ id: "oude-versies", naam: "Hoe lang oude versies blijven", icoon: "klok", uitleg: "Zo haal je terug wat er eerst in een bestand of notitie stond. Is je ruimte bijna op, dan gaan de oudste eerder weg.",
  soort: "getal", vak: "bewaren", standaard: 30, strengst: langst, keuzes: [[30, "30 dagen"], [60, "60 dagen"], [90, "90 dagen"], [180, "Een half jaar"], [365, "Een jaar"]] });
registreerInstelling({ id: "oude-versies-aantal", naam: "Hoeveel oude versies per bestand of notitie", icoon: "lagen", uitleg: "Meer dan dit, dan gaat de oudste weg.",
  soort: "getal", vak: "bewaren", standaard: 50, strengst: langst, keuzes: [[50, "50 versies"], [100, "100 versies"], [200, "200 versies"]] });
registreerInstelling({ id: "meldingen-bewaren", naam: "Hoe lang meldingen in de lijst blijven", icoon: "bel", uitleg: "Daarna verdwijnen ze vanzelf. Alleen de melding, niet waar hij over gaat.",
  soort: "getal", vak: "bewaren", standaard: 30, strengst: langst, keuzes: [[30, "30 dagen"], [60, "60 dagen"], [90, "90 dagen"], [180, "Een half jaar"], [365, "Een jaar"]] });
registreerInstelling({ id: "chat-bewaren", naam: "Hoe lang berichten in Chat blijven", icoon: "gesprek", uitleg: "Daarna gaan ze vanzelf weg, bij iedereen. Iedereen ziet in het gesprek hoe lang dat is.",
  soort: "getal", vak: "bewaren", standaard: 0, alleenCloud: true, keuzes: [[0, "Altijd"], [1825, "Vijf jaar"], [730, "Twee jaar"], [365, "Een jaar"], [90, "90 dagen"], [30, "30 dagen"]] });
registreerInstelling({ id: "buiten-bewaren", naam: "Hoe lang blijft wat anderen bij je invullen", icoon: "schrijf", uitleg: "Antwoorden op je vragenlijsten, afspraken die iemand zelf maakte, aanvragen en vragen van klanten. De tijd telt vanaf dat het voorbij is. Daarna gaat het voorgoed weg, voor het eerst twee weken nadat je dit kiest.",
  soort: "getal", vak: "bewaren", standaard: 0, strengst: (a: number, b: number) => (a && b ? Math.min(a, b) : a || b), keuzes: [[0, "Altijd"], [1095, "Drie jaar"], [730, "Twee jaar"], [365, "Een jaar"], [180, "Een half jaar"], [90, "90 dagen"], [30, "30 dagen"]] });
registreerInstelling({ id: "rooster-bewaren", naam: "Hoe lang oude roosters blijven", icoon: "agenda", uitleg: "Daarna gaan de diensten van toen vanzelf weg. Een werkgever moet de uren een jaar kunnen laten zien.",
  soort: "getal", vak: "bewaren", standaard: 730, alleenCloud: true, keuzes: [[0, "Altijd"], [1825, "Vijf jaar"], [730, "Twee jaar"], [365, "Een jaar"]] });
registreerInstelling({ id: "tickets-bewaren", naam: "Hoe lang afgesloten tickets blijven", icoon: "hulp", uitleg: "De tijd telt vanaf dat een ticket dicht is. Daarna gaat het vanzelf weg, met alles wat erbij geschreven is.",
  soort: "getal", vak: "bewaren", standaard: 0, alleenCloud: true, keuzes: [[0, "Altijd"], [1825, "Vijf jaar"], [1095, "Drie jaar"], [730, "Twee jaar"], [365, "Een jaar"]] });
registreerInstelling({ id: "apparaten-bewaren", naam: "Hoe lang apparaten die weg zijn blijven staan", icoon: "computer", uitleg: "De tijd telt vanaf dat je zei dat het apparaat weg is. Daarna gaat het van de lijst, met bij wie het was.",
  soort: "getal", vak: "bewaren", standaard: 0, alleenCloud: true, keuzes: [[0, "Altijd"], [2555, "Zeven jaar"], [1825, "Vijf jaar"], [730, "Twee jaar"], [365, "Een jaar"]] });
registreerInstelling({ id: "cloudlogboek", naam: "Hoe lang het logboek van de cloud blijft", icoon: "logboek", uitleg: "Wie wat wijzigde aan de cloud. Voor een bedrijf kan langer nodig zijn.",
  soort: "getal", vak: "bewaren", standaard: 365, alleenCloud: true, keuzes: [[365, "Een jaar"], [730, "Twee jaar"], [1095, "Drie jaar"], [1825, "Vijf jaar"]] });
registreerInstelling({ id: "centraallog", naam: "Hoe lang het centrale logboek blijft", icoon: "logboek", uitleg: "Wat er met je servers, de achtergrondtaken en de app gebeurde. Uitslagen van back-uptests blijven altijd.",
  soort: "getal", vak: "bewaren", standaard: 90, alleenCloud: true, keuzes: [[30, "30 dagen"], [90, "90 dagen"], [180, "Een half jaar"], [365, "Een jaar"]] });
registreerInstelling({ id: "verplaatst-terug", naam: "Hoe lang verplaatsen naar een andere omgeving terug kan", icoon: "terugdraai", uitleg: "Zo lang staat bij Verplaatsen wat je van werk naar privé bracht, of andersom, met een knop om het terug te zetten.",
  soort: "getal", vak: "bewaren", standaard: 30, strengst: langst, keuzes: [[30, "30 dagen"], [90, "90 dagen"], [180, "Een half jaar"], [365, "Een jaar"]] });
registreerInstelling({ id: "prijzen-bewaren", naam: "Hoe lang je ziet wat er bij aanbieders veranderde", icoon: "verloop", uitleg: "Je cloud onthoudt wanneer een aanbieder een prijs wijzigde of anders beoordeeld werd. Je ziet het bij Prijzen en bij Beoordeling.",
  soort: "getal", vak: "bewaren", standaard: 730, alleenCloud: true, keuzes: [[365, "Een jaar"], [730, "Twee jaar"], [1825, "Vijf jaar"]] });
registreerInstelling({ id: "onderdelen-bewaren", naam: "Hoe lang je ziet wat er aan je servers veranderde", icoon: "verloop", uitleg: "Je cloud onthoudt per server, schijf, adres en opslag wat er wanneer veranderde. Je ziet het bij Alle onderdelen.",
  soort: "getal", vak: "bewaren", standaard: 730, alleenCloud: true, keuzes: [[365, "Een jaar"], [730, "Twee jaar"], [1825, "Vijf jaar"]] });
registreerInstelling({ id: "elders-kopie", naam: "Hoe lang een tijdelijke kopie van elders blijft", icoon: "stekker", uitleg: "Open je iets wat bij Google Drive, OneDrive of andere opslag blijft staan, dan opent het daarna sneller. Het telt niet mee in je ruimte.",
  soort: "getal", vak: "bewaren", standaard: 1, alleenCloud: true, keuzes: [[1, "Een uur"], [24, "Een dag"], [168, "Een week"]] });
registreerInstelling({ id: "oude-databases", naam: "Oude databases zelf opruimen", icoon: "prullenbak", uitleg: "Neemt een andere server het over, dan blijft de database van daarvoor staan. Je cloud bewaart dan alleen wat er nog niet in de nieuwe staat, en wist de rest.",
  soort: "aan", vak: "bewaren", standaard: true, alleenCloud: true });
registreerInstelling({ id: "weg-uit-back-ups", naam: "Hoe lang blijft wat je weggooit in je back-ups", icoon: "prullenbak", uitleg: "Foto's, mail en bestanden die uit de prullenbak zijn. Zo lang haal je ze nog terug met de tijdmachine, daarna gaan ze ook daar voorgoed weg. Bij Back-ups zie je eerst wat dat is.",
  soort: "getal", vak: "bewaren", standaard: 0, alleenCloud: true, keuzes: [[0, "Altijd"], [730, "Twee jaar"], [365, "Een jaar"], [183, "Een half jaar"]] });
registreerInstelling({ id: "kastje-bewaren", naam: "Hoe lang je kastje thuis bewaart wat weg is", icoon: "huis", uitleg: "Voor een kastje met een kopie van je cloud. Wat je in je cloud weggooit of verandert, blijft daar nog zo lang staan. Kiest iemand later korter, dan geldt dat alleen voor wat daarna weggaat. Minder dan 30 dagen neemt het kastje niet aan.",
  soort: "getal", vak: "bewaren", standaard: 30, alleenCloud: true, keuzes: [[30, "30 dagen"], [60, "60 dagen"], [90, "90 dagen"], [180, "Een half jaar"], [365, "Een jaar"]] });
registreerInstelling({ id: "nepmail-bewaren", naam: "Hoe lang gemelde nepmail in de lijst blijft", icoon: "spam", uitleg: "Zo lang waarschuwt je cloud ook anderen voor dezelfde links. Het gaat om de melding, niet om de mail zelf.",
  soort: "getal", vak: "bewaren", standaard: 365, alleenCloud: true, keuzes: [[90, "90 dagen"], [180, "Een half jaar"], [365, "Een jaar"], [730, "Twee jaar"]] });
registreerInstelling({ id: "mail-verslagen-bewaren", naam: "Hoe lang verslagen van andere mailservers blijven", icoon: "mail", uitleg: "Die zeggen of mail naar jou over een veilige verbinding ging. Er staat niet in wie je mailt. Je ziet ze bij Klaar voor mail naar buiten.",
  soort: "getal", vak: "bewaren", standaard: 90, alleenCloud: true, keuzes: [[30, "30 dagen"], [90, "90 dagen"], [180, "Een half jaar"], [365, "Een jaar"]] });
registreerInstelling({ id: "link-duur", naam: "Hoe lang een nieuwe link werkt", icoon: "link", uitleg: "Dit staat klaar als je iets met een link deelt. Per link kun je iets anders kiezen.",
  soort: "getal", vak: "delen", standaard: 7, strengst: kortst, keuzes: [[1, "1 dag"], [7, "7 dagen"], [30, "30 dagen"], [90, "90 dagen"]] });
registreerInstelling({ id: "mail-per-uur", naam: "Mail naar buiten per uur", icoon: "verzonden", uitleg: "Zoveel ontvangers buiten je cloud mag iemand hooguit per uur mailen. Lager beperkt de schade als een account gestolen wordt.",
  soort: "getal", vak: "server", standaard: 100, alleenCloud: true, keuzes: [[10, "10 ontvangers"], [25, "25 ontvangers"], [50, "50 ontvangers"], [100, "100 ontvangers"]] });
registreerInstelling({ id: "mail-per-dag", naam: "Mail naar buiten per dag", icoon: "verzonden", uitleg: "Zoveel ontvangers buiten je cloud mag iemand hooguit per dag mailen.",
  soort: "getal", vak: "server", standaard: 300, alleenCloud: true, keuzes: [[25, "25 ontvangers"], [50, "50 ontvangers"], [100, "100 ontvangers"], [200, "200 ontvangers"], [300, "300 ontvangers"]] });

/** 0 = tot iemand de prullenbak zelf leegt. */
export const mailWegDagen = (userId: number) => geldt("mail-weg-bewaren", userId).waarde as number;
export const versieDagen = (userId: number) => geldt("oude-versies", userId).waarde as number;
export const versieAantal = (userId: number) => geldt("oude-versies-aantal", userId).waarde as number;
export const meldingenGrens = (userId: number, nu: number) => nu - (geldt("meldingen-bewaren", userId).waarde as number) * DAG;
export const verhuisDagen = (userId: number) => geldt("verplaatst-terug", userId).waarde as number;
export const eldersUren = () => cloudGeldt("elders-kopie") as number;
export const linkDuur = (userId: number) => geldt("link-duur", userId).waarde as number;
/** 0 = altijd. */
export const chatDagen = () => cloudGeldt("chat-bewaren") as number;
/** 0 = altijd. */
export const buitenDagen = (userId: number) => geldt("buiten-bewaren", userId).waarde as number;
export const roosterDagen = () => cloudGeldt("rooster-bewaren") as number;
registreerInstelling({ id: "oudleden-bewaren", naam: "Hoe lang gegevens van oud-leden blijven", icoon: "personen", uitleg: "De tijd telt vanaf de laatste dag als lid van je vereniging. Daarna wist je cloud naam, adres en rekening. Wat iemand betaalde blijft langer, voor de boekhouding.",
  soort: "getal", vak: "bewaren", standaard: 730, alleenCloud: true, keuzes: [[365, "Een jaar"], [730, "Twee jaar"], [1825, "Vijf jaar"], [0, "Altijd"]] });
/** 0 = altijd. */
export const oudledenDagen = () => cloudGeldt("oudleden-bewaren") as number;
registreerInstelling({ id: "contributie-bewaren", naam: "Hoe lang de contributie van je vereniging blijft", icoon: "betaal", uitleg: "De tijd telt vanaf het einde van het boekjaar. De Belastingdienst vraagt een administratie zeven jaar te bewaren.",
  soort: "getal", vak: "bewaren", standaard: 2557, alleenCloud: true, keuzes: [[2557, "Zeven jaar"], [3653, "Tien jaar"], [0, "Altijd"]] });
/** 0 = altijd. */
export const contributieDagen = () => cloudGeldt("contributie-bewaren") as number;
registreerInstelling({ id: "ledenpost-bewaren", naam: "Hoe lang berichten aan leden van je vereniging blijven", icoon: "mail", uitleg: "Met de lijst van wie ze kreeg. De tijd telt vanaf het versturen.",
  soort: "getal", vak: "bewaren", standaard: 730, alleenCloud: true, keuzes: [[365, "Een jaar"], [730, "Twee jaar"], [2557, "Zeven jaar"], [0, "Altijd"]] });
/** 0 = altijd. */
export const ledenpostDagen = () => cloudGeldt("ledenpost-bewaren") as number;
/** 0 = altijd. */
export const apparaatDagen = () => cloudGeldt("apparaten-bewaren") as number;
export const ticketDagen = () => cloudGeldt("tickets-bewaren") as number;
export const logboekDagen = () => cloudGeldt("cloudlogboek") as number;
export const centraallogDagen = () => cloudGeldt("centraallog") as number;
export const oudeDatabasesWeg = () => cloudGeldt("oude-databases") as boolean;
/** Hoe lang wat je weggooide in je back-ups blijft; 0 = altijd. */
export const wegDagen = () => cloudGeldt("weg-uit-back-ups") as number;
/** Hoe lang een kastje thuis bewaart wat in de cloud weg is. Het kastje zelf houdt altijd minstens dertig dagen aan (kastje/host/kopie.py). */
export const kopieThuisDagen = () => cloudGeldt("kastje-bewaren") as number;
export const prijzenDagen = () => cloudGeldt("prijzen-bewaren") as number;
export const onderdelenDagen = () => cloudGeldt("onderdelen-bewaren") as number;
export const verslagDagen = () => cloudGeldt("mail-verslagen-bewaren") as number;
export const mailGrens = () => ({ uur: cloudGeldt("mail-per-uur") as number, dag: cloudGeldt("mail-per-dag") as number });
