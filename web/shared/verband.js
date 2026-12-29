import { schermVan } from "./binnen.js";
import { MENU } from "./menu.js";

/**
 * Welke instellingen met elkaar te maken hebben. Onder elk scherm dat hier staat komt "Hangt samen met" (features/verband.js), zodat je ziet wat een keuze
 * verder verandert en er meteen heen kunt. Alleen gegevens: een relatie erbij is één regel, naast iets over hetzelfde onderwerp.
 *
 *   BEPAALT  [van, naar, zin]  wat je op `van` kiest, verandert iets op `naar`. Allebei de schermen laten hem zien, elk vanaf zijn eigen kant
 *   VOLGT    [eerst, daarna, zin]  ben je klaar op `eerst`, dan is `daarna` de logische volgende stap. Op `daarna` staat dan wat ervoor komt
 *   ERBIJ    [a, b, zin]       twee schermen die je makkelijk verwart of naast elkaar gebruikt; geen van beide bepaalt de ander
 *
 * Laat een scherm een relatie zelf al groot zien, of heeft bijna niemand er daar iets aan, zet dat scherm dan als vierde erachter: daar staat hij dan niet
 * onder. Een lijst waar het andere scherm al als regel in staat, herhaalt dat vanzelf niet.
 *
 * `van` en `naar` zijn namen uit menu.js (een scherm, een blok of een lijst), "nodes" voor Servers of "meer" voor Meer. Wat het belangrijkst is staat vooraan.
 * De zin staat op allebei de schermen: noem dingen dus bij hun naam, nooit "hier". Zet er alleen in wat de cloud ook echt zo doet. Wie ergens niet bij kan, ziet
 * die regel niet. Hoe het nu staat (rechts in de regel) komt uit src/verband.ts.
 */
export const BEPAALT = [
  // Waar je cloud draait, en wat dat kost
  ["profiel", "zekerheid", "Je profiel bepaalt hoeveel servers en back-ups je hebt, en in welke steden.", "zekerheid"],
  ["profiel", "nodes", "Je profiel geeft advies over welke servers erbij komen of weg kunnen."],
  ["profiel", "meebeslissen", "Je profiel bepaalt wie er meebeslist bij een storing: een derde server, je opslag of je telefoon."],
  ["meebeslissen", "nodes", "Beslist je opslag of je telefoon mee, dan kan je reserve het overnemen zonder derde server."],
  ["meebeslissen", "zekerheid", "Beslist je opslag of je telefoon mee, dan blijft je cloud werken als je hoofdserver uitvalt."],
  ["toestellen", "meebeslissen", "Sluit je een telefoon af, dan beslist die ook niet meer mee."],
  ["profiel", "kosten", "Een zuiniger of ruimer profiel verandert wat je per maand betaalt."],
  ["profiel", "opslagsoorten", "Je profiel bepaalt wanneer oude bestanden goedkoper bewaard worden, tot je dat per soort zelf kiest."],
  ["profiel", "backuptests", "Je profiel bepaalt hoe vaak je back-up getest wordt, tot je dat zelf kiest."],
  ["beoordeling", "profiel", "Wat jij van aanbieders eist, bepaalt wie er in het advies van je profiel mag staan."],
  ["clouds", "profiel", "Het advies van je profiel kiest alleen uit aanbieders waarvan je cloud een sleutel heeft."],
  ["prijzen", "profiel", "Het advies van je profiel rekent met de prijzen van je aanbieders."],
  ["onderdelen", "profiel", "Maak je een server groter, dan zie je bij Profiel hoe ver het is en kun je het terugdraaien."],
  ["nodes", "zekerheid", "Een server erbij of eraf verandert wat er gebeurt als er iets uitvalt."],
  ["thuiskopie", "zekerheid", "Een kopie thuis telt mee als eigen plek, los van elke cloud."],
  ["telefoon", "thuiskopie", "Bij Telefoon zet je een kopie op je telefoon aan. Bij Kopie thuis zie je op welke telefoons er een staat."],
  ["toestellen", "thuiskopie", "Sluit je een telefoon af, dan gooit de app ook de kopie op die telefoon weg."],
  ["naarapp", "zekerheid", "Staat je cloud in Beheer op je telefoon, dan haal je hem ook terug als al je servers weg zijn."],
  ["clouds", "naarapp", "Een aanbieder die je koppelt, staat daarna met zijn sleutel ook in Beheer op je telefoon."],
  ["eigenserver", "zekerheid", "Een eigen server telt mee als plek waar je cloud draait."],
  ["backuptests", "zekerheid", "Pas na een gelukte test weet je zeker dat je niets kwijtraakt."],
  ["clouds", "nodes", "Een nieuwe server komt bij een aanbieder waarvan je cloud een sleutel heeft."],
  ["clouds", "prijzen", "Je ziet prijzen van aanbieders waarvan je cloud een sleutel heeft."],
  ["clouds", "zekerheid", "Met een aanbieder erbij kan er ook een kopie op een tweede plek staan."],
  ["nodes", "kosten", "Elke server telt mee in wat je per maand betaalt."],
  ["clouds", "onderdelen", "Van een aanbieder met een sleutel zie je alles wat er in je account staat."],
  ["afspraken", "onderdelen", "Een regel bepaalt hoe lang je terugziet wat er aan je servers veranderde."],
  ["prijzen", "kosten", "Je kosten worden geschat met de prijzen van je aanbieders."],
  ["opslagsoorten", "kosten", "Oude bestanden goedkoper bewaren verlaagt wat je voor opslag betaalt."],
  ["archief", "opslaggebruik", "Wat je archiveert gaat van je server af en maakt daar ruimte vrij."],
  ["opslagsoorten", "opslaggebruik", "Bij Soorten opslag kies je wat snel moet blijven en wat goedkoper mag staan."],
  ["gebruikers", "kosten", "Servers worden gelijk verdeeld over iedereen in je cloud, opslag naar wat iemand gebruikt."],
  ["achtergrond", "backuptests", "Zet je de tests stil bij Op de achtergrond, dan wordt je back-up niet meer getest."],
  ["vanzelf", "nodes", "Bij Wat je cloud zelf doet kies je of een kapotte server vanzelf vervangen wordt."],
  ["mail", "bewaking", "Wie een mail krijgt als er iets misgaat, vul je in bij Mailadres en verzenden."],

  // Regels van de cloud
  ["afspraken", "beveiliging", "Een regel kan de tweede inlogstap verplicht maken, en zegt hoe lang iemand ingelogd blijft."],
  ["afspraken", "iedereen", "Met een regel maak je de tweede inlogstap voor iedereen verplicht."],
  ["afspraken", "gasten", "Een regel bepaalt wie gasten mag uitnodigen."],
  ["afspraken", "ieders", "Een regel bepaalt of de eigenaar toestellen van anderen ziet en kan afsluiten."],
  ["afspraken", "verbonden", "Een regel bepaalt of er met andere clouds gedeeld mag worden."],
  ["afspraken", "mail", "Regels bepalen hoeveel mail iemand per uur en per dag naar buiten mag sturen."],
  ["afspraken", "mailgedrag", "Regels bepalen of je cloud een mail naar buiten eerst nakijkt op iets gevoeligs."],
  ["afspraken", "bestandengedrag", "Regels bepalen wat er met een link mag als iets in Bestanden vertrouwelijk is."],
  ["afspraken", "ondertekening", "Een regel bepaalt of iedereen de ondertekening van het bedrijf gebruikt."],
  ["afspraken", "eigenserver", "Een regel bepaalt wat je cloud doet als een eigen server niet meer reageert."],
  ["afspraken", "achtergrond", "Een regel bepaalt of zwaar werk op de achtergrond meteen mag, of alleen 's nachts."],
  ["afspraken", "logboek", "Een regel bepaalt hoe lang het logboek van de cloud blijft."],
  ["afspraken", "centraallog", "Een regel bepaalt hoe lang het centrale logboek blijft."],
  ["afspraken", "backups", "Bij Regels kies je hoe lang wat je weggooit in je back-ups blijft. De rest kies je bij Back-ups."],
  ["afspraken", "opslaggebruik", "Regels bepalen hoe lang de prullenbak en oude versies ruimte blijven gebruiken."],
  ["afspraken", "bewaartermijnen", "Regels bepalen hoe lang iets in de prullenbak ligt, en hoe lang blijft wat anderen bij je invullen."],
  ["bewaartermijnen", "opslaggebruik", "Wat over zijn bewaartermijn heen is en weg mag, maakt ruimte vrij."],
  ["afspraken", "meldingen", "Een regel kan stille uren voor iedereen vooraf invullen of vastzetten."],
  ["afspraken", "thema", "Een regel kan een thema voor iedereen vooraf invullen of vastzetten."],
  ["afspraken", "indeling", "Een regel kan bepalen met welk scherm de app opent."],
  ["afspraken", "samenplannen", "Een regel bepaalt of anderen zien wanneer je bezet bent."],
  ["afspraken", "spam", "Een regel bepaalt hoe lang gemelde nepmail in de lijst blijft."],
  ["afspraken", "namens", "Een regel bepaalt of iemand mail of agenda voor een ander mag doen."],
  ["afspraken", "meekijken", "Een regel bepaalt of iemand een ander mag laten meekijken."],
  ["afspraken", "delen", "Regels bepalen of delen met een link mag, en hoe lang zo'n link werkt."],
  ["afspraken", "tijdmachine", "Een regel bepaalt hoe ver je met de tijdmachine naar elk moment terug kunt."],
  ["afspraken", "telefoon", "Logt een regel je uit, dan bewaart je telefoon geen nieuwe foto's tot je weer inlogt."],
  ["afspraken", "fotozoeken", "Mag zwaar werk alleen 's nachts, dan vind je nieuwe foto's pas de volgende dag op inhoud."],
  ["afspraken", "omgevingen", "Een regel bepaalt hoe lang je verplaatsen naar een andere omgeving kunt terugdraaien."],
  ["afspraken", "blijftbij", "Een regel bepaalt hoe lang een tijdelijke kopie van Google Drive of OneDrive blijft."],
  ["afspraken", "prijzen", "Een regel bepaalt hoe lang je terugziet wat er bij aanbieders veranderde."],
  ["afspraken", "meer", "Een regel bepaalt welke apps van anderen er in je cloud mogen."],

  // Mensen, en wie ergens bij mag
  ["rechten", "gebruikers", "Bij Rechten kies je wat iemand mag. De rol staat ook achter de naam bij Gebruikers."],
  ["rechten", "groepen", "Wat een groep mag geldt voor iedereen die erin zit."],
  ["rechten", "meer", "Rechten bepalen welke apps iemand kan gebruiken."],
  ["rechten", "logboek", "Wie het logboek mag lezen kies je bij Rechten. Elke wijziging van een recht staat erin."],
  ["rechten", "kosten", "Wie alle kosten mag zien kies je bij Rechten."],
  ["gebruikers", "toegang", "Wie je toevoegt en welke rol iemand krijgt, zie je terug bij Wie heeft toegang."],
  ["gasten", "toegang", "Gasten staan met hun einddatum ook bij Wie heeft toegang."],
  ["verbonden", "toegang", "Mensen uit andere clouds staan ook bij Wie heeft toegang."],
  ["namens", "toegang", "Wie namens een ander werkt, staat ook bij Wie heeft toegang."],
  ["meekijken", "toegang", "Wie even mag meekijken, staat ook bij Wie heeft toegang."],
  ["koppelingen", "toegang", "Een koppeling met een andere dienst trek je ook in bij Wie heeft toegang."],
  ["sleutels", "toegang", "Een sleutel voor een ander programma trek je ook in bij Wie heeft toegang."],
  ["gebruikers", "opslag", "Voor één persoon kies je bij Gebruikers een andere limiet dan de standaard."],
  ["gebruikers", "eigenaar", "Een nieuwe eigenaar kies je uit de mensen die al een account hebben."],
  ["opslag", "opslaggebruik", "De limiet per persoon bepaalt hoeveel ruimte iemand nog over heeft."],
  ["appbackups", "opslaggebruik", "Back-ups van andere apps tellen mee voor de ruimte die je gebruikt."],
  ["groepen", "postvakken", "Een groep kan een eigen postvak hebben. Wie erin mag, regel je bij Groepen."],
  ["groepen", "mijnlog", "Kom je in een groep of ga je eruit, dan staat dat bij Voor jou geregeld."],
  ["delen", "mijnlog", "Wat een ander met je deelt of intrekt, lees je terug bij Voor jou geregeld."],
  ["gebruik", "meer", "Je soort gebruik bepaalt welke apps er aanstaan."],
  ["gebruik", "bedrijfinrichten", "Bij Bedrijf krijg je een lijst om je bedrijf stap voor stap in te richten."],
  ["klaarzetten", "samenplannen", "Ruimtes en spullen die je met Klaarzetten maakt, vind je terug bij Samen plannen."],
  ["toestellen", "offline", "Sluit je een toestel af, dan wist het ook wat er offline op staat."],
  ["inloggen", "beveiliging", "Is er een bedrijfsaccount ingesteld, dan koppel je dat bij Beveiliging aan jezelf."],
  ["account", "beveiliging", "Een nieuw wachtwoord logt je andere toestellen uit, en stopt de wachtwoorden van andere apps."],
  ["account", "mailprogramma", "Na een nieuw wachtwoord heeft ook elk mailprogramma een nieuw eigen wachtwoord nodig."],
  ["account", "thuiskopie", "Na een nieuw wachtwoord heeft je NAS ook een nieuw wachtwoord nodig voor de kopie thuis."],
  ["account", "sleutels", "Na een nieuw wachtwoord werken je oude sleutels voor andere programma's niet meer."],
  ["iedereen", "compliance", "Hoeveel mensen een tweede inlogstap hebben, telt mee bij Compliance."],
  ["backuptests", "compliance", "De uitslag van je back-uptests telt mee bij Compliance."],
  ["logboek", "compliance", "Bij een controle laat het logboek zien wie wat wijzigde."],
  ["afspraken", "compliance", "Bewaartijden, een verplichte tweede inlogstap en opletten bij gevoelige gegevens tellen mee bij Compliance."],
  ["ieders", "compliance", "Toestellen die niemand meer gebruikt, maar nog wel zijn ingelogd, tellen mee bij Compliance."],
  ["noodhulp", "compliance", "Of iemand het beheer kan overnemen, telt mee bij Compliance."],
  ["versleuteling", "compliance", "Of de schijven van je servers versleuteld zijn, telt mee bij Compliance."],
  ["zekerheid", "compliance", "Op hoeveel plekken je gegevens staan, telt mee bij Compliance."],

  ["veiligwerken", "compliance", "Wat iemand bij Veilig werken meldt, staat bij Compliance in de lijst Voorvallen."],
  ["toegang", "compliance", "Eens per half jaar loop je bij Compliance na wie erbij kan."],

  // Hoe het eruitziet en wat je hoort
  ["huisstijl", "ondertekening", "De ondertekening gebruikt het logo en de kleur van je huisstijl."],
  ["huisstijl", "thema", "De kleur van je huisstijl geldt tot iemand zelf een thema kiest."],
  ["ondertekening", "mailgemak", "Met de ondertekening van het bedrijf komt je eigen handtekening er niet meer onder."],
  ["weergave", "agendagedrag", "De klok en de eerste dag van de week gelden ook in Agenda."],
  ["omgevingen", "meldingen", "Per omgeving kies je op welke uren er meldingen mogen komen."],
  ["omgevingen", "postvakken", "Met omgevingen hoort elk postvak bij werk of bij privé."],
  ["omgevingen", "assistent", "Heb je een omgeving open, dan kijkt de assistent alleen naar wat daarbij hoort."],
  ["mailgedrag", "mailgemak", "Bij Instellingen van Mail kies je of je handtekening onder elk bericht komt."],
  ["telefoon", "meldingen", "Of er meldingen op je telefoon komen kies je bij Telefoon, waarvan en wanneer bij Meldingen."],
  ["agendagedrag", "meldingen", "Bij Agenda kies je hoe lang vooraf je een herinnering krijgt, bij Meldingen waar die komt."],
  ["automatisch", "meldingen", "Een regel bij Automatisch kan je een melding geven. Waar die komt kies je bij Meldingen."],
  ["kosten", "meldingen", "Is je budget bijna op, dan krijg je een melding. Waar die komt kies je bij Meldingen."],
  ["bewaking", "meldingen", "Is er iets mis met je cloud, dan krijg je een melding. Waar die komt kies je bij Meldingen."],

  // Wat er nog openstaat komt vanzelf bij Wat moet er nog
  ["veiligheid", "doen", "Wat er bij Beveiliging beter kan, staat ook bij Wat moet er nog."],
  ["inrichten", "doen", "Keuzes die nog openstaan bij Werkomgeving, staan ook bij Wat moet er nog."],
  ["overzetten", "doen", "Ben je nog niet klaar met overstappen, dan staat dat ook bij Wat moet er nog."],
  ["bewaking", "doen", "Een probleem met je cloud staat ook bij Wat moet er nog."],
  ["compliance", "doen", "Een open datalek of een afspraak om na te lopen, staat ook bij Wat moet er nog."],
  ["bedrijfinrichten", "doen", "Stappen die nog openstaan voor je bedrijf, staan ook bij Wat moet er nog."],

  // Zoeken, de assistent en wat op slot zit
  ["betekenis", "assistent", "Met zoeken op betekenis vindt de assistent ook notities met andere woorden erin."],
  ["assistent", "indeling", "Wat de assistent klaarzet, zie je in het Ochtendoverzicht. Dat zet je aan of uit bij Indeling."],
  ["kluisgedrag", "assistent", "Wat in je Kluis staat, kan de assistent niet lezen."],
  ["kluisgedrag", "nabestaanden", "Wat in je Kluis staat, gaat nooit naar nabestaanden."],
  ["kluisgedrag", "vertrek", "Wat in je Kluis staat, gaat niet over als je account wordt overgedragen."],
  ["achtergrond", "fotozoeken", "Zet je bij Op de achtergrond het bekijken van foto's stil, dan vind je nieuwe niet op inhoud."],
  ["achtergrond", "betekenis", "Zet je bij Op de achtergrond je notities stil, dan vind je nieuwe niet op betekenis."],

  // Diensten van een ander
  ["koppelingen", "compliance", "Een AI van buiten die je bij Koppelingen aansluit, kan meeschrijven bij Compliance."],
  ["koppelingen", "blijftbij", "Inloggen bij een andere dienst doe je één keer. Je vindt het terug bij Koppelingen."],
  ["gmail", "mail", "Verstuur je via Gmail, dan gelden de instellingen voor uitgaande mail even niet."],
  ["mailkopie", "postvakken", "Mail die je van een ander adres kopieert, kan in een eigen postvak komen."],
  ["achtergrond", "importeren", "Bij Op de achtergrond kun je importeren even stilzetten."],
  ["achtergrond", "blijftbij", "Bij Op de achtergrond kun je het bijhouden van andere diensten even stilzetten, of meteen laten doen."],
  ["achtergrond", "gmail", "Bij Op de achtergrond kun je het ophalen van Gmail even stilzetten, of meteen laten doen."],
  ["achtergrond", "mailkopie", "Bij Op de achtergrond kun je het kopiëren van mail even stilzetten, of meteen laten doen."],
];
export const VOLGT = [
  // Overstappen: kijken wat er kan, ophalen, nagaan of alles er is, en dan pas je domein en het opruimen
  ["vandaan", "mailover", "Bij Waar kom je vandaan zoek je je oude dienst op. Daarna haal je er je mail op."],
  ["vandaan", "blijftbij", "Bij Waar kom je vandaan zie je wat er vanzelf kan bijblijven, zoals Google Drive."],
  ["vandaan", "importeren", "Bij Waar kom je vandaan zie je wat er in één keer mee kan. Dat haal je op bij Importeren."],
  ["importeren", "overzetten", "Na het importeren zie je bij Wat mist er nog wat er nog ontbreekt."],
  ["mailover", "overzetten", "Bij Wat mist er nog zie je per jaar welke oude mail al binnen is."],
  ["gmail", "overzetten", "Bij Wat mist er nog zie je hoeveel mail van Gmail al binnen is."],
  ["mailkopie", "overzetten", "Bij Wat mist er nog zie je hoeveel mail van je andere adressen al binnen is."],
  ["blijftbij", "overzetten", "Bij Wat mist er nog zie je of je agenda's, contacten en taken er al zijn."],
  ["overzetten", "opslaggebruik", "Is alles binnen, dan haal je bij Opslag weg wat er dubbel staat."],
  ["mailover", "adressen", "Neem je je eigen domein mee, laat dat dan pas overgaan als je oude mail binnen is."],
  ["bedrijfover", "gebruikers", "Is alles overgezet, dan geef je iedereen een uitnodiging. Die maak je bij Gebruikers.", "gebruikers"],
  ["bedrijfover", "adressen", "Zet je daarna je domein over, dan komt nieuwe mail op je oude adressen in je eigen cloud.", "adressen"],
  ["adressen", "mail", "Staat je domein goed, dan kies je bij Mailadres en verzenden hoe mail naar buiten gaat."],

  // Een cloud met meer mensen inrichten. Je bedrijf inrichten laat zijn eigen stappen zelf al zien
  ["gebruikers", "groepen", "Staan je mensen erin, dan zet je ze bij elkaar in een groep met een eigen map en agenda."],
  ["gebruikers", "iedereen", "Na het toevoegen zie je bij Ieders veiligheid wie nog geen tweede inlogstap heeft."],
  ["gebruikers", "inloggen", "Staan je mensen erin, dan kun je ze laten inloggen met het account van je bedrijf."],
  ["gebruikers", "noodhulp", "Staat er iemand in die je vertrouwt, laat die dan het beheer overnemen als jij weg bent."],
  ["groepen", "klaarzetten", "Is je groep gemaakt, dan zet je er met Klaarzetten mappen, agenda's en lijsten in."],
  ["gebruik", "klaarzetten", "Weet je waarvoor je je cloud gebruikt, dan geeft Klaarzetten je een begin."],
  ["gebruik", "huisstijl", "Weet je waarvoor je je cloud gebruikt, dan geef je hem een eigen naam, logo en kleur."],
  ["gebruikers", "bedrijfinrichten", "Zijn je mensen toegevoegd, dan staat de volgende stap bij Je bedrijf inrichten.", "bedrijfinrichten"],
  ["bedrijfover", "bedrijfinrichten", "Is alles overgezet, dan staat de volgende stap bij Je bedrijf inrichten.", "bedrijfinrichten"],
  ["groepen", "bedrijfinrichten", "Zijn je teams gemaakt, dan staat de volgende stap bij Je bedrijf inrichten.", "bedrijfinrichten"],
  ["klaarzetten", "bedrijfinrichten", "Staan je mappen en lijsten klaar, dan staat de volgende stap bij Je bedrijf inrichten.", "bedrijfinrichten"],
  ["iedereen", "bedrijfinrichten", "Is de tweede inlogstap geregeld, dan staat de volgende stap bij Je bedrijf inrichten.", "bedrijfinrichten"],
  ["inloggen", "bedrijfinrichten", "Werkt het bedrijfsaccount, dan staat de volgende stap bij Je bedrijf inrichten.", "bedrijfinrichten"],
  ["samenplannen", "bedrijfinrichten", "Staan je ruimtes erin, dan staat de volgende stap bij Je bedrijf inrichten.", "bedrijfinrichten"],

  // Aanbieders en servers
  ["beoordeling", "clouds", "Bij Beoordeling zie je hoe goed een aanbieder is. Daarna stel je hem in bij Aanbieders."],
  ["eigenserver", "nodes", "Doet je eigen server mee, dan staat hij tussen je andere servers."],

  // Weggaan, en als er iets misgaat
  ["gegevens", "vertrek", "Neem eerst mee wat je zelf wilt houden. Daarna geef je akkoord voor het overdragen."],
  ["fouten", "probleem", "Liep de app vast, dan neemt Probleem doorgeven over wat er in het foutlogboek staat."],
  ["centraallog", "probleem", "Ging er iets mis in je cloud, dan neemt Probleem doorgeven dat over uit het centrale logboek."],
  ["probleem", "meekijken", "Kom je er samen niet uit, dan laat je iemand even meekijken."],
];
export const ERBIJ = [
  ["nodes", "onderdelen", "Bij Servers zet je er een bij of verhuis je hem, bij Alle onderdelen zie je er alles van."],
  ["zekerheid", "onderdelen", "Bij Waar alles staat zie je de plekken, bij Alle onderdelen wat er precies draait."],
  ["kosten", "onderdelen", "Bij Alle onderdelen zie je wat misschien onnodig geld kost."],
  ["voortgang", "onderdelen", "Van elke server zie je bij Alle onderdelen welke versie hij heeft."],
  ["archief", "bewaartermijnen", "Een bewaartermijn telt gewoon door voor wat in het archief staat."],
  ["opslagsoorten", "archief", "Bij Soorten opslag staat wat elke soort kost, ook het diepe archief."],
  ["rechten", "afspraken", "Wat je bij Rechten voor iemand kiest, gaat voor op een regel voor iedereen."],
  ["watmag", "mijnlog", "Wat jij mag laat zien hoe het nu is, Voor jou geregeld wat er veranderde."],
  ["watmag", "meer", "Mis je een app bij Meer, dan zie je bij Wat jij mag of hij voor jou uit staat."],
  ["versleuteling", "zekerheid", "Je back-ups staan op slot, waar ze ook staan. Versleuteling laat zien wie de sleutel heeft."],
  ["bewaking", "zekerheid", "Bewaking laat zien wat er uitviel, Waar alles staat wat er dan met je gegevens gebeurt."],
  ["voortgang", "nodes", "Wanneer je cloud bijwerkt kies je bij Servers. Daarna zie je per server hoe ver hij is."],
  ["gegevens", "thuiskopie", "Alles meenemen doe je één keer, een kopie thuis blijft vanzelf bij."],
  ["compliance", "bewaartermijnen", "Bij Compliance staat welke gegevens je bewaart, bij Bewaartermijnen kies je hoe lang ze blijven."],
  ["bewaartermijnen", "logboek", "Haalt iemand een slot of een bewaartermijn weg, dan staat dat in het logboek van de cloud."],
  ["bewaartermijnen", "tijdmachine", "Ging er na een bewaartermijn te veel weg, dan haal je het met de tijdmachine nog een tijd terug."],
  ["opslaggebruik", "tijdmachine", "Te veel opgeruimd? Met de tijdmachine haal je het nog een tijd terug."],
  ["backuptests", "tijdmachine", "De tijdmachine haalt dingen terug uit je back-up. De tests laten zien of dat lukt."],
  ["backups", "tijdmachine", "Zolang een back-up er staat, kun je met de tijdmachine naar dat moment terug."],
  ["backups", "backuptests", "Bij Back-ups kies je wat er blijft. Of terughalen lukt, zie je bij Back-uptests."],
  ["backups", "opslagsoorten", "De soort opslag van een back-up kies je bij Back-ups, die van foto's, mail en bestanden bij Soorten opslag."],
  ["nodes", "backuptests", "Een back-up maken of testen kan ook bij Servers. Of terughalen lukt, zie je bij Back-uptests."],
  ["groepen", "afspraken", "Een regel kan voor iedereen gelden, of alleen voor één groep."],
  ["noodhulp", "nabestaanden", "Noodhulp gaat over het beheer van je cloud, Nabestaanden over je eigen gegevens."],
  ["noodhulp", "eigenaar", "Noodhulp is voor even. De cloud echt overdragen doe je met een nieuwe eigenaar."],
  ["logboek", "centraallog", "Het logboek van de cloud zegt wat mensen deden, het centrale logboek wat servers en taken meldden."],
  ["fouten", "centraallog", "Het foutlogboek gaat over de app, het centrale logboek over je hele cloud."],
  ["meekijken", "noodhulp", "Meekijken is alleen kijken en stopt vanzelf. Met Noodhulp neemt iemand het beheer over."],
  ["delen", "verbonden", "Heeft iemand een eigen cloud, dan deel je via Andere clouds."],
  ["delen", "gasten", "Heeft iemand geen account in je cloud, dan nodig je die uit als gast."],
  ["delen", "groepen", "Deel je vaak met dezelfde mensen, dan is een groep handiger."],
  ["delen", "namens", "Bij Samen deel je één ding, bij Namens jou laat je iemand je mail of agenda doen."],
  ["delen", "toegang", "Samen gaat over wat jij deelt, Wie heeft toegang over iedereen in je cloud."],
  ["gasten", "verbonden", "Een gast werkt mee in jouw cloud. Iemand uit een andere cloud houdt een eigen plek."],
  ["telefoon", "toestellen", "Ben je je telefoon kwijt, dan sluit je hem af bij Beveiliging, Toestellen."],
  ["telefoon", "beveiliging", "De app op slot zet je bij Telefoon, inloggen met je telefoon regel je bij Beveiliging."],
  ["telefoon", "appbackups", "Telefoon doet je foto's, agenda en contacten. Sms en oproepen gaan via Back-ups van andere apps."],
  ["versleuteling", "offline", "Wat je offline bewaart, staat op je apparaat op slot."],
  ["spam", "opslag", "Limieten en spamcontrole geldt voor iedereen, het filter bij Spam en nepmail leert per persoon."],
  ["spam", "compliance", "Gemelde nepmail kan een voorval zijn dat je bij Compliance opschrijft."],
  ["spam", "mailprogramma", "Sleep je in een mailprogramma iets naar Spam, dan leert het filter daar ook van."],
  ["spam", "virusscanner", "Het spamfilter kijkt naar de mail, de virusscanner naar de bijlagen."],
  ["virusscanner", "nodes", "De volledige virusscanner gaat vanzelf aan op een server met 4 GB geheugen of meer."],
  ["virusscanner", "achtergrond", "Bij Op de achtergrond zie je hoeveel bestanden de virusscanner nog nakijkt."],
  ["virusscanner", "delen", "Ook wat iemand je met een link stuurt, gaat langs de virusscanner."],
  ["virusscanner", "compliance", "Of de virusscanner aanstaat, telt mee bij Compliance."],
  ["versleuteling", "kluisgedrag", "Alleen de Kluis gaat open met een sleutel die jij alleen hebt."],
  ["versleuteling", "gegevens", "Op een download van al je gegevens zit een wachtwoord, tenzij je dat uitzet."],
  ["versleuteling", "thuiskopie", "Je kopie thuis gaat alleen open met je herstelsleutel."],
  ["versleuteling", "appbackups", "Bij Versleuteling lees je wie bij de back-up van een andere app kan."],
  ["mailprogramma", "beveiliging", "Elk mailprogramma heeft een eigen wachtwoord. Dat trek je ook in bij Beveiliging."],
  ["mailprogramma", "postvakken", "Ook een extra postvak open je in Outlook of Thunderbird."],
  ["adressen", "postvakken", "Mail naar een extra adres komt in je gewone postvak. Wil je het apart, dan maak je een postvak."],
  ["thema", "weergave", "Kleuren kies je bij Thema en stijl, licht of donker bij Weergave en regio."],
  ["thema", "indeling", "Een stijl kan een scherm ook anders opbouwen. Bij Indeling kies je dat per scherm."],
  ["indeling", "meer", "Welke apps je hebt kies je bij Meer, waar ze staan bij Indeling."],
  ["inrichten", "thema", "Je thema kies je ook bij Werkomgeving, naast je andere belangrijke keuzes.", "inrichten"],
  ["inrichten", "indeling", "Waarmee de app opent, kies je ook bij Werkomgeving.", "inrichten"],
  ["inrichten", "meldingen", "Wanneer het stil blijft, kies je ook bij Werkomgeving.", "inrichten"],
  ["sneltoetsen", "mailgedrag", "Op je telefoon veeg je een mail weg, op de computer doet één toets dat."],
  ["sleutels", "seintjes", "Met een sleutel leest een programma je gegevens, met een seintje hoort het dat er iets verandert."],
  ["automatisch", "seintjes", "Automatisch doet iets in je eigen cloud, een seintje gaat naar een ander programma."],
  ["overgezet", "overzetten", "Je oude werkplek is al voor je overgezet. Wat je zelf nog wilt ophalen, zie je bij Wat mist er nog."],
  ["gmail", "blijftbij", "Met Gmail komt ook je Google-agenda mee. Je contacten en taken gaan via Andere diensten bijhouden."],
];

/**
 * Wat er allemaal samenhangt met het scherm `scherm`. `kant` is "van" (bepaalt mee), "naar" (verandert mee), "eerst" (komt ervoor), "daarna" (de volgende stap)
 * of "erbij". Blokken op hetzelfde scherm verwijzen niet naar elkaar, en een lijst niet naar wat er al als regel in staat.
 */
export function verbandVan(scherm) {
  const uit = [], hier = (sec) => schermVan(sec) === scherm, regels = MENU[scherm]?.regels ?? [], staatEr = (sec) => regels.some((r) => (r.sec ?? r.naar) === sec);
  const voeg = (sec, kant, zin) => { if (!uit.some((x) => x.sec === sec)) uit.push({ sec, kant, zin }); };
  for (const [kant, lijst, mij, ander] of [["van", BEPAALT, 1, 0], ["naar", BEPAALT, 0, 1], ["eerst", VOLGT, 1, 0], ["daarna", VOLGT, 0, 1], ["erbij", ERBIJ, 0, 1], ["erbij", ERBIJ, 1, 0]]) {
    for (const r of lijst) if (hier(r[mij]) && !hier(r[ander]) && !staatEr(r[ander]) && r[3] !== scherm) voeg(r[ander], kant, r[2]);
  }
  return uit;
}
