/**
 * De 93 maatregelen uit bijlage A van ISO/IEC 27001:2022, met een eigen korte omschrijving in gewone taal. De tekst van de norm zelf is niet vrij te
 * kopiëren; die koop je bij NEN of ISO. Een auditor vraagt per maatregel of je hem toepast en waarom (de Verklaring van Toepasselijkheid).
 */
export interface Maatregel { nr: string; naam: string }
const LIJST: [nr: string, naam: string][] = [
  ["5.1", "Beleid voor informatiebeveiliging"], ["5.2", "Wie waarvoor verantwoordelijk is"], ["5.3", "Taken scheiden, zodat niemand alles alleen kan"],
  ["5.4", "Wat de leiding van mensen vraagt"], ["5.5", "Contact met de overheid"], ["5.6", "Contact met vakgenoten over beveiliging"],
  ["5.7", "Nieuws over dreigingen volgen"], ["5.8", "Beveiliging bij projecten"], ["5.9", "Lijst van gegevens en apparaten"],
  ["5.10", "Regels voor het gebruik ervan"], ["5.11", "Spullen inleveren bij vertrek"], ["5.12", "Gegevens indelen naar gevoeligheid"],
  ["5.13", "Gevoelige gegevens herkenbaar maken"], ["5.14", "Gegevens versturen en delen"], ["5.15", "Regels voor toegang"],
  ["5.16", "Accounts beheren"], ["5.17", "Wachtwoorden en andere sleutels"], ["5.18", "Rechten geven, nakijken en intrekken"],
  ["5.19", "Beveiliging bij leveranciers"], ["5.20", "Beveiliging in contracten met leveranciers"], ["5.21", "De leveranciers achter je leverancier"],
  ["5.22", "Leveranciers volgen"], ["5.23", "Clouddiensten kiezen, gebruiken en verlaten"], ["5.24", "Voorbereid zijn op een voorval"],
  ["5.25", "Bepalen of iets een voorval is"], ["5.26", "Reageren op een voorval"], ["5.27", "Leren van een voorval"], ["5.28", "Bewijs bewaren"],
  ["5.29", "Veilig blijven tijdens een storing"], ["5.30", "Je systemen klaar voor een storing"], ["5.31", "Wetten en contracten"],
  ["5.32", "Rechten op software en teksten"], ["5.33", "Je administratie beschermen"], ["5.34", "Privacy"],
  ["5.35", "Iemand van buiten laten meekijken"], ["5.36", "Nakijken of iedereen zich eraan houdt"], ["5.37", "Werkwijzen opschrijven"],
  ["6.1", "Mensen vooraf nagaan"], ["6.2", "Beveiliging in het arbeidscontract"], ["6.3", "Uitleg en training"],
  ["6.4", "Wat er gebeurt als iemand zich er niet aan houdt"], ["6.5", "Afspraken die na vertrek blijven gelden"], ["6.6", "Geheimhouding"],
  ["6.7", "Werken op afstand"], ["6.8", "Iets verdachts melden"], ["7.1", "Grenzen van het gebouw"], ["7.2", "Wie het gebouw in mag"],
  ["7.3", "Kantoren en ruimtes"], ["7.4", "Bewaking van het gebouw"], ["7.5", "Brand, water en andere schade"],
  ["7.6", "Werken in een beveiligde ruimte"], ["7.7", "Leeg bureau en scherm op slot"], ["7.8", "Waar apparaten staan"],
  ["7.9", "Apparaten buiten het gebouw"], ["7.10", "Schijven en andere opslag"], ["7.11", "Stroom en andere voorzieningen"], ["7.12", "Kabels"],
  ["7.13", "Onderhoud van apparaten"], ["7.14", "Apparaten veilig wegdoen"], ["8.1", "Laptops en telefoons van mensen"],
  ["8.2", "Accounts die alles mogen"], ["8.3", "Alleen bij gegevens die je nodig hebt"], ["8.4", "Wie bij de broncode kan"],
  ["8.5", "Veilig inloggen"], ["8.6", "Genoeg ruimte en rekenkracht"], ["8.7", "Bescherming tegen schadelijke software"],
  ["8.8", "Lekken in software oplossen"], ["8.9", "Instellingen van systemen beheren"], ["8.10", "Gegevens wissen"],
  ["8.11", "Gegevens onherkenbaar maken"], ["8.12", "Voorkomen dat gegevens weglekken"], ["8.13", "Back-ups"], ["8.14", "Dubbele servers"],
  ["8.15", "Logboeken"], ["8.16", "Bewaking van systemen"], ["8.17", "Klokken gelijk"], ["8.18", "Hulpprogramma's die alles kunnen"],
  ["8.19", "Software op servers zetten"], ["8.20", "Beveiliging van het netwerk"], ["8.21", "Veilige netwerkdiensten"],
  ["8.22", "Netwerken uit elkaar houden"], ["8.23", "Foute websites tegenhouden"], ["8.24", "Versleuteling"], ["8.25", "Veilig software maken"],
  ["8.26", "Beveiligingseisen aan een app"], ["8.27", "Een veilig ontwerp"], ["8.28", "Veilig programmeren"], ["8.29", "Beveiliging testen"],
  ["8.30", "Software laten maken door een ander"], ["8.31", "Ontwikkelen, testen en gebruiken uit elkaar"], ["8.32", "Wijzigingen beheren"],
  ["8.33", "Gegevens om mee te testen"], ["8.34", "Systemen beschermen tijdens een controle"],
];
export const MAATREGELEN: Maatregel[] = LIJST.map(([nr, naam]) => ({ nr, naam }));
