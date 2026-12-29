import { schermVan } from "./binnen.js";

/**
 * Welke instellingen met elkaar te maken hebben. Onder elk scherm dat hier staat komt "Hangt samen met" (features/verband.js), zodat je ziet wat een keuze
 * verder verandert en er meteen heen kunt. Alleen gegevens: een relatie erbij is één regel, naast iets over hetzelfde onderwerp.
 *
 *   BEPAALT  [van, naar, zin]  wat je op `van` kiest, verandert iets op `naar`. Allebei de schermen laten hem zien, elk vanaf zijn eigen kant
 *   ERBIJ    [a, b, zin]       twee schermen die je makkelijk verwart of na elkaar nodig hebt; geen van beide bepaalt de ander
 *
 * Laat een scherm een relatie zelf al groot zien, zet dat scherm dan als vierde erachter: daar staat hij dan niet nog eens onder.
 *
 * `van` en `naar` zijn namen uit menu.js (een scherm, een blok of een lijst), "nodes" voor Servers of "meer" voor Meer. Wat het belangrijkst is staat vooraan.
 * De zin staat op allebei de schermen: noem dingen dus bij hun naam, nooit "hier". Zet er alleen in wat de cloud ook echt zo doet. Wie ergens niet bij kan, ziet
 * die regel niet. Hoe het nu staat (rechts in de regel) komt uit src/verband.ts.
 */
export const BEPAALT = [
  // Waar je cloud draait, en wat dat kost
  ["profiel", "zekerheid", "Je profiel bepaalt hoeveel servers en back-ups je hebt, en in welke steden.", "zekerheid"],
  ["profiel", "nodes", "Je profiel geeft advies over welke servers erbij komen of weg kunnen."],
  ["profiel", "kosten", "Een zuiniger of ruimer profiel verandert wat je per maand betaalt."],
  ["profiel", "opslagsoorten", "Je profiel bepaalt wanneer oude bestanden goedkoper bewaard worden, tot je dat per soort zelf kiest."],
  ["profiel", "backuptests", "Je profiel bepaalt hoe vaak je back-up getest wordt, tot je dat zelf kiest."],
  ["beoordeling", "profiel", "Wat jij van aanbieders eist, bepaalt wie er in het advies van je profiel mag staan."],
  ["clouds", "profiel", "Het advies van je profiel kiest alleen uit aanbieders waarvan je cloud een sleutel heeft."],
  ["prijzen", "profiel", "Het advies van je profiel rekent met de prijzen van je aanbieders."],
  ["nodes", "zekerheid", "Een server erbij of eraf verandert wat er gebeurt als er iets uitvalt."],
  ["thuiskopie", "zekerheid", "Een kopie thuis telt mee als eigen plek, los van elke cloud."],
  ["eigenserver", "zekerheid", "Een eigen server telt mee als plek waar je cloud draait."],
  ["backuptests", "zekerheid", "Pas na een gelukte test weet je zeker dat je niets kwijtraakt."],
  ["clouds", "nodes", "Een nieuwe server komt bij een aanbieder waarvan je cloud een sleutel heeft."],
  ["clouds", "prijzen", "Je ziet prijzen van aanbieders waarvan je cloud een sleutel heeft."],
  ["nodes", "kosten", "Elke server telt mee in wat je per maand betaalt."],
  ["prijzen", "kosten", "Je kosten worden geschat met de prijzen van je aanbieders."],
  ["opslagsoorten", "kosten", "Oude bestanden goedkoper bewaren verlaagt wat je voor opslag betaalt."],
  ["gebruikers", "kosten", "Servers worden gelijk verdeeld over iedereen in je cloud, opslag naar wat iemand gebruikt."],
  ["achtergrond", "backuptests", "Zet je de tests stil bij Op de achtergrond, dan wordt je back-up niet meer getest."],

  // Regels van de cloud
  ["afspraken", "beveiliging", "Een regel kan de tweede inlogstap verplicht maken, en zegt hoe lang iemand ingelogd blijft."],
  ["afspraken", "iedereen", "Met een regel maak je de tweede inlogstap voor iedereen verplicht."],
  ["afspraken", "gasten", "Een regel bepaalt wie gasten mag uitnodigen."],
  ["afspraken", "ieders", "Een regel bepaalt of de eigenaar toestellen van anderen ziet en kan afsluiten."],
  ["afspraken", "verbonden", "Een regel bepaalt of er met andere clouds gedeeld mag worden."],
  ["afspraken", "mail", "Regels bepalen hoeveel mail iemand per uur en per dag naar buiten mag sturen."],
  ["afspraken", "ondertekening", "Een regel bepaalt of iedereen de ondertekening van het bedrijf gebruikt."],
  ["afspraken", "eigenserver", "Een regel bepaalt wat je cloud doet als een eigen server niet meer reageert."],
  ["afspraken", "achtergrond", "Een regel bepaalt of zwaar werk op de achtergrond meteen mag, of alleen 's nachts."],
  ["afspraken", "logboek", "Een regel bepaalt hoe lang het logboek van de cloud blijft."],
  ["afspraken", "centraallog", "Een regel bepaalt hoe lang het centrale logboek blijft."],
  ["afspraken", "backuptests", "Een regel bepaalt hoe lang elke back-up blijft."],
  ["afspraken", "opslaggebruik", "Regels bepalen hoe lang de prullenbak en oude versies ruimte blijven gebruiken."],
  ["afspraken", "bewaartermijnen", "Regels bepalen hoe lang iets na zijn bewaartermijn nog in de prullenbak ligt."],
  ["bewaartermijnen", "opslaggebruik", "Wat over zijn bewaartermijn heen is en weg mag, maakt ruimte vrij."],
  ["afspraken", "meldingen", "Een regel kan stille uren voor iedereen vooraf invullen of vastzetten."],
  ["afspraken", "thema", "Een regel kan een thema voor iedereen vooraf invullen of vastzetten."],
  ["afspraken", "indeling", "Een regel kan bepalen met welk scherm de app opent."],
  ["afspraken", "samenplannen", "Een regel bepaalt of anderen zien wanneer je bezet bent."],
  ["afspraken", "namens", "Een regel bepaalt of iemand mail of agenda voor een ander mag doen."],
  ["afspraken", "meekijken", "Een regel bepaalt of iemand een ander mag laten meekijken."],

  // Mensen, en wie ergens bij mag
  ["gebruikers", "toegang", "Wie je toevoegt en welke rol iemand krijgt, zie je terug bij Wie heeft toegang."],
  ["gasten", "toegang", "Gasten staan met hun einddatum ook bij Wie heeft toegang."],
  ["verbonden", "toegang", "Mensen uit andere clouds staan ook bij Wie heeft toegang."],
  ["namens", "toegang", "Wie namens een ander werkt, staat ook bij Wie heeft toegang."],
  ["meekijken", "toegang", "Wie even mag meekijken, staat ook bij Wie heeft toegang."],
  ["koppelingen", "toegang", "Een koppeling met een andere dienst trek je ook in bij Wie heeft toegang."],
  ["sleutels", "toegang", "Een sleutel voor een ander programma trek je ook in bij Wie heeft toegang."],
  ["gebruikers", "opslag", "Voor één persoon kies je bij Gebruikers een andere limiet dan de standaard."],
  ["opslag", "opslaggebruik", "De limiet per persoon bepaalt hoeveel ruimte iemand nog over heeft."],
  ["gebruik", "meer", "Je soort gebruik bepaalt welke apps er aanstaan."],
  ["gebruik", "bedrijfinrichten", "Bij Bedrijf krijg je een lijst om je bedrijf stap voor stap in te richten."],
  ["toestellen", "offline", "Sluit je een toestel af, dan wist het ook wat er offline op staat."],
  ["iedereen", "compliance", "Hoeveel mensen een tweede inlogstap hebben, telt mee bij Compliance."],
  ["backuptests", "compliance", "De uitslag van je back-uptests telt mee bij Compliance."],
  ["logboek", "compliance", "Bij een controle laat het logboek zien wie wat wijzigde."],

  // Hoe het eruitziet en wat je hoort
  ["huisstijl", "ondertekening", "De ondertekening gebruikt het logo en de kleur van je huisstijl."],
  ["huisstijl", "thema", "De kleur van je huisstijl geldt tot iemand zelf een thema kiest."],
  ["ondertekening", "mailgemak", "Met de ondertekening van het bedrijf komt je eigen handtekening er niet meer onder."],
  ["weergave", "agendagedrag", "De klok en de eerste dag van de week gelden ook in Agenda."],
  ["omgevingen", "meldingen", "Per omgeving kies je op welke uren er meldingen mogen komen."],

  // Diensten van een ander
  ["koppelingen", "blijftbij", "Inloggen bij een andere dienst doe je één keer. Je vindt het terug bij Koppelingen."],
];
export const ERBIJ = [
  ["versleuteling", "zekerheid", "Je back-ups staan op slot, waar ze ook staan. Versleuteling laat zien wie de sleutel heeft."],
  ["bewaking", "zekerheid", "Bewaking laat zien wat er uitviel, Waar alles staat wat er dan met je gegevens gebeurt."],
  ["voortgang", "nodes", "Wanneer je cloud bijwerkt kies je bij Servers. Daarna zie je per server hoe ver hij is."],
  ["gegevens", "thuiskopie", "Alles meenemen doe je één keer, een kopie thuis blijft vanzelf bij."],
  ["bewaartermijnen", "logboek", "Haalt iemand een slot of een bewaartermijn weg, dan staat dat in het logboek van de cloud."],
  ["bewaartermijnen", "tijdmachine", "Ging er na een bewaartermijn te veel weg, dan haal je het met de tijdmachine nog een tijd terug."],
  ["opslaggebruik", "tijdmachine", "Te veel opgeruimd? Met de tijdmachine haal je het nog een tijd terug."],
  ["groepen", "afspraken", "Een regel kan voor iedereen gelden, of alleen voor één groep."],
  ["noodhulp", "nabestaanden", "Noodhulp gaat over het beheer van je cloud, Nabestaanden over je eigen gegevens."],
  ["noodhulp", "eigenaar", "Noodhulp is voor even. De cloud echt overdragen doe je met een nieuwe eigenaar."],
  ["logboek", "centraallog", "Het logboek van de cloud zegt wat mensen deden, het centrale logboek wat servers en taken meldden."],
  ["versleuteling", "offline", "Wat je offline bewaart, staat op je apparaat op slot."],
  ["mailprogramma", "beveiliging", "Elk mailprogramma heeft een eigen wachtwoord. Dat trek je ook in bij Beveiliging."],
  ["mailprogramma", "postvakken", "Ook een extra postvak open je in Outlook of Thunderbird."],
  ["adressen", "postvakken", "Mail naar een extra adres komt in je gewone postvak. Wil je het apart, dan maak je een postvak."],
  ["thema", "weergave", "Kleuren kies je bij Thema en stijl, licht of donker bij Weergave en regio."],
  ["indeling", "meer", "Welke apps je hebt kies je bij Meer, waar ze staan bij Indeling."],
  ["sleutels", "seintjes", "Met een sleutel leest een programma je gegevens, met een seintje hoort het dat er iets verandert."],
  ["automatisch", "seintjes", "Automatisch doet iets in je eigen cloud, een seintje gaat naar een ander programma."],
  ["overzetten", "importeren", "Mist er nog iets van je oude dienst, dan haal je het op bij Importeren."],
  ["overzetten", "mailover", "Bij Wat mist er nog zie je per jaar welke oude mail al binnen is."],
  ["bedrijfover", "adressen", "Zet je domein over, dan komt nieuwe mail op je oude adressen voortaan in je eigen cloud."],
];

/** Wat er allemaal samenhangt met het scherm `scherm`: `kant` is "van" (bepaalt mee), "naar" (verandert mee) of "erbij". Blokken op hetzelfde scherm verwijzen niet naar elkaar. */
export function verbandVan(scherm) {
  const uit = [], hier = (sec) => schermVan(sec) === scherm;
  const voeg = (sec, kant, zin) => { if (!uit.some((x) => x.sec === sec)) uit.push({ sec, kant, zin }); };
  for (const [kant, lijst, mij, ander] of [["van", BEPAALT, 1, 0], ["naar", BEPAALT, 0, 1], ["erbij", ERBIJ, 0, 1], ["erbij", ERBIJ, 1, 0]]) for (const r of lijst) if (hier(r[mij]) && !hier(r[ander]) && r[3] !== scherm) voeg(r[ander], kant, r[2]);
  return uit;
}
