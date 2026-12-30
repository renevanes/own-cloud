/** Wat de jurist moet nakijken of beslissen, en wat de maker nog moet invullen. Het dossier zet dit vooraan. Is iets beantwoord, zet er dan `antwoord` bij. */
export const VRAGEN = [
  { vraag: "Is Eigen Cloud nu al op de markt?", nu: "De code en de versies staan openbaar en gratis op GitHub, en er is nog niets verkocht. Er is wel een betaalde dienst in de maak. We gaan ervan uit dat het product op de markt is vanaf de eerste betalende klant, en dat de meldplicht van artikel 14 vanaf dan zeker geldt." },
  { vraag: "Is het één product of zijn het er meer?", nu: "We zien de cloud, de Android-app, het computerprogramma en Beheer als één product, omdat ze alleen samen werken en samen worden uitgegeven. Het computerprogramma heeft wel een eigen versienummer." },
  { vraag: "Horen de Dienst en de servers die een aanbieder beheert bij het product, of zijn ze een aparte dienst?", nu: "We nemen ze mee als verwerking op afstand waar het product zonder niet werkt. Of de Cyberbeveiligingswet ook geldt, staat los hiervan in BROKER.md." },
  { vraag: "Klopt het dat dit een gewoon product is, ondanks de wachtwoordkluis en het inloggen bij andere programma's?", nu: "We gaan uit van de kern van het product (zie Indeling). Is het toch een belangrijk product van klasse I, dan mag je alleen zelf beoordelen als er een geharmoniseerde norm volledig is toegepast." },
  { vraag: "Is een termijn die elk jaar opschuift goed genoeg als einddatum?", nu: "Bij elke versie hoort een vaste datum: het eind van het vijfde jaar na de uitgave. Een nieuwe versie schuift hem op. Stopt het product, dan blijft de laatste datum staan." },
  { vraag: "Mag een veiligheidsherstel in een gewone versie zitten?", nu: "De wet vraagt om het los te doen als dat technisch kan. Wij hebben één lijn van versies (zie eis II.2)." },
  { vraag: "Is een logboek dat je niet helemaal kunt uitzetten in orde?", nu: "Eis 2l vraagt een uitweg voor de gebruiker. Bij ons is dat een kortere bewaartijd (zie eis 2l)." },
  { vraag: "Welke versies zijn een ingrijpende wijziging?", nu: "We vergelijken elke versie met de vorige op doel, risico's en ingangen, volgens de uitleg van de Europese Commissie van 27-07-2026. Verandert er iets, dan moet de maker een oordeel opschrijven." },
  { vraag: "Wat moet een wederverkoper of een andere aanbieder zelf regelen?", nu: "Brengt iemand Eigen Cloud onder eigen naam uit, of past hij het aan, dan kan hij zelf de maker zijn in de zin van de wet. Dat staat nog niet in de voorbeeldvoorwaarden." },
  { vraag: "In welke talen moeten de verklaring en de informatie voor gebruikers er zijn?", nu: "Dit dossier is in het Nederlands. De app en de site zijn er ook in het Engels." },
];

export const INVULLEN = [
  { wat: "De officiële naam, het adres en het KvK-nummer van de maker", waar: "cra/product.mjs, MAKER" },
  { wat: "Wie de verklaring tekent, in welke functie en waar", waar: "cra/product.mjs, MAKER.tekent" },
];
