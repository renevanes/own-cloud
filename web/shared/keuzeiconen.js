/**
 * Geeft elk kopje, elk uitklapblok en elke keuze op een scherm vanzelf een icoon, naast de tekst. Knoppen hebben hun eigen lijst
 * (knopiconen.js). Bij een nieuw kopje of een nieuwe keuze zet je de tekst hieronder achter het icoon dat erbij past. Zelf kiezen kan
 * altijd: data-teken="naam" op het kopje of het label, of data-geen-icoon als er geen hoort. De teksten vertalen vanzelf mee, dus
 * schrijf ze precies zoals op het scherm; test/keuzeiconen.test.ts zegt het als een tekst nergens meer staat.
 */
import { icoon } from "./iconen.js";
import { icoonBij } from "./knopiconen.js";

export const TEKENS = {
  // Mensen en delen
  persoon: ["Alleen", "Voor jezelf", "Persoon", "Mensen", "Gegevens van mensen", "Wie", "Eigenaar", "Voor wie", "Voor wie?", "Van wie", "Per persoon", "Voor de naam", "Naam tonen als", "Persoonlijk", "Wat je van iemand ziet", "Een taak voor jou", "Lang geen contact met een klant", "Iemand vraagt toegang als nabestaande", "Lang niet gesproken", "Laat mijn naam zien aan de ander"],
  personen: ["Groepen", "Groepen maken", "Team", "Wie erin mag", "Wie erin zit", "Voor je groep", "Voor iedereen in je cloud", "Voor iedereen", "Regels voor iedereen", "Ook groep, rol of ruimte", "Rol, groepen en ruimte", "Wat de groep samen heeft", "Wie mag erin", "Wie kan er?", "Gebruikers zien hun eigen deel", "Wie gebruikt hem", "Ook wie er zijn en het logboek", "Iemand wil een afspraak met je plannen", "Je zit in een nieuwe groep", "Van iedereen die meekomt", "Wie hoort bij welk account", "Dubbele contacten", "Met naam", "Veel mensen tegelijk", "Mensen in andere clouds", "Gasten van buiten", "Wie dit mag zien", "Samen", "Wie schrijft er mee", "Wie zijn je klanten?", "Personen verbergen", "Voor"],
  "persoon-erbij": ["Gebruiker toevoegen", "Gasten uitnodigen", "Elk lid mag iemand toevoegen"],
  huis: ["Gezin", "Op een kastje", "Een kastje erbij", "Zo vind je je kastje", "Huis en verzekeringen", "Gebouw en apparaten", "Gebouwen en apparaten", "Thuis", "Kopie thuis", "Onderweg en thuis werken"],
  werk: ["Zelfstandige", "Werk", "Soort uren"],
  bedrijf: ["Bedrijf", "Bedrijfsaccount", "Organisatie", "Leveranciers en gebouw", "Klant", "Klanten, uren en facturen", "Leveranciers", "Je bedrijf", "Voor welke klant?", "Voor welk bedrijf?"],
  contacten: ["Contacten", "Adresboeken", "Contacten (CardDAV)", "Mijn contacten", "Verjaardag, adres, groepen en notitie", "Contact vastleggen"],
  delen: ["Delen", "Delen en links", "Iets delen", "Wat er gedeeld is", "Met elkaar gedeeld", "Delen met andere clouds", "Ook delen met Nextcloud", "Heeft de ander Nextcloud?", "Delen naar buiten", "Met je gedeeld", "Gedeeld met een ander", "Delen met de juiste mensen", "Delen, mailen en koppelen"],
  link: ["Links naar buiten", "Erbij koppelen", "Je deellink is geopend", "Links die nog niet gebruikt zijn", "Iedereen met de link", "Verdachte links uitzetten"],
  wissel: ["Namens een ander", "Een dienst door een ander laten overnemen", "Kun je niet? Vraag of een ander de dienst overneemt", "Wie wordt de eigenaar?", "Je kreeg de gegevens van een ander", "Wat jij voor een ander doet"],
  oog: ["Laten meekijken", "Wat mag de ander zien?", "Wat mag deze persoon zien?", "Lezen", "Mail tonen", "Wat ziet een medewerker", "De ontvanger ziet wie het stuurde", "Iemand kijkt mee in je cloud", "Wat je klant ziet", "Wat de ander bekeek", "Meekijken", "Laatst geopend", "Blijven kijken", "Iedereen ziet de uitslag", "Iedereen moet op Gelezen tikken", "Hoe vaak kan het open?", "Tekst eerst verbergen, tot de ander tikt", "Waar je cloud op let", "Meekijken en meebeheren"],

  // Mail
  mail: ["Mail", "Mail openen met", "Mail (mailprogramma)", "Nieuwe mail", "Mijn postvak", "Met je mail", "Mailprogramma's vinden je cloud zelf", "Waar komt je mail vandaan", "Een mail openen op de computer", "Rechtstreeks", "Brevo", "Scaleway TEM", "Andere verzenddienst", "Naast Gmail (proefperiode)", "Welk adres", "In een mailprogramma", "Je Gmail-account", "Kopie naar Gmail", "Mails", "Outlook stelt zichzelf in", "Thunderbird stelt zichzelf in"],
  verzonden: ["Mail naar buiten", "Uitgaande mail", "Versturen", "Vraag meteen versturen", "Uitnodigingslink sturen", "Mail naar anderen", "Mail naar en van anderen", "Versturen mag vanaf jouw cloud", "Als je mail wilt openen", "Klaar voor mail naar buiten"],
  antwoord: ["Beantwoorden", "Na je antwoord", "Hoe hij antwoordt", "Antwoord voorlezen als je de vraag insprak", "Antwoord op wat jij deelt", "Antwoord van je ouders", "Antwoord op een offerte", "Antwoord op een urenbriefje"],
  allen: ["Eerste knop bij meer ontvangers"],
  inbox: ["Waar komt de mail?", "Mail ontvangen", "Mail uit Gmail, Outlook en andere postvakken", "Postvak"],
  spam: ["Spamcontrole", "Spam en virussen", "Gemelde nepmail", "Spamfilter", "Nepmail herkennen"],
  handtekening: ["Handtekening", "Onder mijn mail zetten", "Ik teken zelf ook", "Hoe hij eruitziet", "Wat erin staat", "Ondertekening van het bedrijf", "Onder je bericht", "Handtekening onder je mail", "Om te ondertekenen"],
  schrijf: ["Zelf aanpassen", "Zelf een eerste wachtwoord kiezen", "Een ingevuld formulier", "Een antwoord voorstellen bij een mail", "Wat je klant invult", "Teksten", "Naam en grens", "Wijzigingen op dit apparaat", "Naam en land", "Opzeggen, betalen en gegevens", "Teksten voorbereiden", "Naam en uitleg", "Dit vraag je de eigenaar"],
  zon: ["Afwezigheidsbericht", "Licht", "Tijd in de ochtend", "Vandaag"],
  ongelezen: ["Ongelezen", "Een geopende mail op gelezen zetten"],
  ster: ["Met ster", "Nieuwe dingen aanwijzen", "Uitgelicht"],
  bijlage: ["Met bijlage", "Heeft een bijlage", "Waarschuwen als je een bijlage vergeet"],
  archief: ["Oude bestanden", "Bestanden die je lang niet opent", "Na archiveren of verwijderen", "Archief", "In het archief"],
  prullenbak: ["Opruimen", "Weghalen", "Altijd eerst vragen of het weg mag", "Mag nu weg", "Wat er weg ging"],
  terugdraai: ["Versturen nog ongedaan maken", "Ineens veel veranderd", "Er is ineens veel weg", "Er is ineens veel veranderd", "Bezig met terugzetten", "Terug in de tijd", "Na een storing vanzelf terug naar je hoofdcloud", "Terug naar een eerdere versie", "Iets weggegooid of gehackt", "Eerdere keren", "Teruggehaald"],
  wekker: ["Later terugzien en later versturen", "Op tijd terugzien", "Herinnering", "Seintje als je elkaar lang niet sprak", "Mail die je later wilde zien", "Herinnering aan een afspraak", "Herinnering aan een taak"],
  links: ["Naar links vegen"],
  rechts: ["Naar rechts vegen"],
  hand: ["Vegen op de telefoon", "Doe ik zelf", "Dit doe je zelf"],
  wereld: ["Domein", "Domeinen", "Adressen", "Adressen erbij", "Alleen voor je adres", "Afbeeldingen van internet tonen", "Gaan ze naar een land buiten Europa?", "Alleen een deel van de website", "Zet dit bij de beheerder van je domein", "Taal en regio", "Ook van een eigen adres", "Op je website zetten", "Internetadres zelf invullen", "Websites overnemen", "Recept van een website", "Buiten deze cloud", "Taal van de pagina voor de ander", "DNS-regels", "Waar het beleid daarvoor staat"],

  // Agenda, taken en notities
  agenda: ["Agenda", "Agenda's", "Agenda's (CalDAV)", "Agenda openen met", "Agenda op je telefoon", "Agenda, contacten en taken", "Een agenda", "Afspraken", "Afspraken maken en gasten uitnodigen in", "Nieuwe afspraak", "Dag", "Datum", "Jaar", "Rooster", "Wat je ziet", "Maand op een smal scherm", "Eerste dag van de week", "Weeknummers tonen", "Taken met een datum tonen", "Ook in het weekend", "Mijn diensten in mijn agenda zetten", "Eerdere maanden", "Laat anderen in deze cloud zien wanneer je bezet bent", "Je week op vrijdagmiddag", "Ook je agenda en contacten", "Welke agenda's", "Google Agenda volgen", "Agenda in Google zichtbaar houden", "Jouw afspraken", "Dagen", "Een halve dag", "Verlof"],
  klok: ["De dag begint bovenaan bij", "Hoe lang een afspraak duurt", "Duur", "Hoe lang", "Hoe lang?", "Tijd", "Hele dag", "De hele dag", "Tijd van foto's", "Hoe lang iets blijft", "Alleen op vaste tijden", "Hoe vaak nakijken", "Opnieuw nakijken", "Bewaren", "Hoe lang krijg jij de tijd om te reageren?", "Stopwatch afronden", "Bezorgde pakketten bewaren", "Bewaren en weggooien", "Op deze dag", "Je stopwatch loopt nog", "Samen uren schrijven", "Hoe ver terug", "Eerder", "Hele week invullen", "Urenbriefjes", "Oude versies", "De link werkt", "De links werken vanaf vandaag nog", "Je termijnen", "Eerdere teksten"],
  zandloper: ["Hoe lang werkt de link?", "Werk dat nog wacht", "Al lang niet gezien", "Nog te doen", "Een taak van je cloud blijft vastzitten", "Een zware actie wacht even", "Een klantpagina verloopt bijna", "Een project is bijna aan zijn uren", "Wachttijden", "Wacht op antwoord", "Hoelang het blijft", "Tot wanneer, en stoppen"],
  herhaal: ["Herhalen", "Automatisch bijwerken", "Vanzelf doorvoeren", "Heen en terug", "Automatisch", "Vanzelf op de pagina", "Vaste afspraak", "Mijn cloud mag het advies zelf uitvoeren", "De proef die nu loopt"],
  taken: ["Taken", "Takenlijsten", "Mijn taken", "Een takenlijst", "Te doen", "Taken openen met", "Wat je van een taak ziet", "Taken maken, afvinken en verwijderen", "De volgorde van jullie winkel", "Alle klusjes", "Wat moet je zelf nog doen?", "Vragenlijsten met een link", "Onderwerpen"],
  wiki: ["Wiki", "Wikiruimtes", "Wikiruimte"],
  notitie: ["Notities", "Notities openen met", "Notities zetten", "Notities zoeken op betekenis", "Notitie bij gedeelde mail"],

  // Foto's, bestanden en Kluis
  foto: ["Foto's", "Foto's openen met", "Een fotoalbum", "Op de foto", "Kleine voorbeelden van foto's", "Randen", "Wat er op een foto staat", "Foto's zoeken op inhoud", "Zo haal je je foto's uit iCloud", "Nieuwste foto's", "Foto's en video's", "Albums", "Foto's van je telefoon"],
  map: ["Mappen", "Bestanden", "Een map", "Bestanden openen met", "Een map openen", "Wat jij bewaart", "In de map Papieren zetten", "Je Kluis in Bestanden", "Het gewone bestand daarna", "Iemand stuurt je bestanden", "Nieuw in een gedeelde map of adresboek", "Kopie van een bestand van elders", "Zelf een bucket kiezen", "Een netwerkmap", "Alleen één map"],
  bestand: ["Alleen pdf", "Alles wat ik scan", "Soorten documenten", "Wat we lezen", "Dubbele bestanden", "Het bestand een duidelijke naam geven", "Ook wat al in Bestanden staat", "Documenten", "Soorten", "Pdf's lezen", "Papieren"],
  tekst: ["Contracten en polissen in mijn mail", "Akten en testament", "Overzicht voor een spreadsheet", "Dossier voor een auditor"],
  kaartje: ["Paspoort, ID-kaart en rijbewijs", "Een kopie van je ID-bewijs"],
  slot: ["Op slot zetten", "Je Kluis", "Zet er een slot op", "Als je je Kluis opent", "Wat je in de Kluis maakt", "Kluis boven je bestanden tonen", "Je gegevens", "Privacy en contract", "Mail alleen versleuteld versturen", "Kluis", "Een map op slot zetten", "Wie mag wat", "Wat gevoelig is", "Versleuteling", "Slot op de app", "Anoniem", "Vastgezet tot een datum"],
  sleutel: ["Passkeys", "Wachtwoord wijzigen", "Wachtwoorden en sleutels", "Wachtwoorden en codes", "Programma's met een sleutel", "Liever met een app-wachtwoord", "Met een code van zes cijfers", "Je wachtwoord", "Wachtwoorden in de app", "Wachtwoorden van andere postvakken", "Kluis openen met een fysieke sleutel", "Sleutels van koppelingen", "Een programma met een sleutel meldt iets", "Noodhulp bij het beheer", "Controle van je sleutels", "Nieuwe sleutel invullen", "Wachtwoorden en inloggen"],
  hart: ["Medisch", "Iemand is jarig", "Verjaardag", "Jarig binnenkort"],
  bon: ["Loon, belasting en bank", "Vaste kosten", "Uit je facturen", "Van je aanbieders", "Wat deze maand kost", "Kan het goedkoper?", "Nog niet bekend", "Een vaste factuur staat klaar", "Factuur niet in je boekhoudpakket", "Facturen voor je boekhouder", "Een klant betaalt te laat", "Een factuur op tijd betalen", "Btw-aangifte doen", "Uren van vorige maand factureren", "Nieuwe factuur van een leverancier", "Facturen ophalen lukt niet", "Producten en diensten", "Gegevens van de factuur", "Facturen van leveranciers", "Oude facturen inlezen", "Abonnementen", "Een afschrift van je bank", "Op een factuur", "Nummer, btw en betalen", "Offertes", "Nummer, bedrag en map", "Nummer, bedrag en notitie", "Wat er meetelt"],

  // Beeld en indeling
  weergave: ["Weergave", "Onder de naam", "Meer keuzes", "Kies een profiel", "Wat er op je scherm staat", "Opslag tonen in", "Contacten tonen als"],
  palet: ["Thema", "Jouw stijl", "Achtergrond", "Kleur", "Logo en kleur"],
  verloop: ["Kijk naar", "Wat er veranderde", "Wat er veranderd is", "Letten op gebruik en grootte", "Stand en kosten", "Verloop", "Wat er dan verhuist", "Laatst veranderd"],
  hoeken: ["Hoeken"],
  letters: ["Lettertype", "Tekstgrootte", "Letters en bladeren", "Letters naast de lijst", "Rondje met de eerste letter"],
  maan: ["Donker", "Zwart bij donker (AMOLED)", "Stille uren", "Stil in deze uren", "Ook in stille uren", "Stil in de nacht, van 22 tot 7 uur", "Stil in de avond en nacht, van 19 tot 8 uur", "Tijd in de avond", "Samenvatting na stille uren"],
  schemer: ["Licht of donker"],
  taal: ["Taal", "Taal van het gesprek"],
  lijst: ["Lijst", "Lijsten", "Lange lijst op de telefoon", "Berichten per keer laden", "Eisen aan aanbieders", "Jouw eisen", "Harde eisen", "Adressen om in te vullen", "In de lijst achter de bel", "Alleen uit de lijst", "Nodig", "Lijsten laten kloppen", "Lijsten en stukken", "Alle technische gegevens"],
  kopjes: ["Kopjes in de lijst", "Kopjes tussen de berichten", "Kopjes tussen je foto's"],
  sorteer: ["Volgorde", "Sorteren op", "Grootste eerst"],
  opmaak: ["Begin van de tekst tonen", "Het begin van de tekst tonen", "Het begin van de notitie tonen", "Het oude bericht onder je antwoord zetten"],
  compact: ["Ruimte tussen de regels", "Regels", "Kort"],
  heel: ["Uitgebreid"],
  tegels: ["Blokken op Vandaag", "Knoppen in de balk", "Jouw apps", "Pakketten", "Onderdelen", "Andere onderdelen", "Meer", "Zonder app, op je startscherm", "Eigen Cloud op het beginscherm", "Icoon op elk scherm", "Ook proefapps bij Meer", "Back-ups van andere apps", "Apps van anderen", "Widgets", "Opbouw van je schermen"],
  overzicht: ["Dit scherm zie je als eerste", "Het overzicht staat er", "Overzicht op Vandaag", "Beginnen met", "Lijst of tegels", "Overzicht van je dag"],
  toetsen: ["Losse letters als sneltoets"],

  // Telefoon, computer en assistent
  telefoon: ["Android-app", "Telefoons", "iPhone of iPad", "Op je telefoon", "Alleen op dit apparaat", "App verbinden met deze cloud", "Inloggen met je telefoon", "Op je telefoon en computer", "Zo installeer je het profiel", "Knop achter de naam", "Telefoons en computers", "Een ander sloot je toestel af", "Keukenscherm", "App", "Andere apparaten", "Op deze telefoon", "Oproepkracht", "Vergeten toestellen afsluiten"],
  computer: ["Deze computer", "Op je computer", "Meldingen op deze computer", "Toestellen", "Andere programma's", "Al ingesteld", "Instellingen vanzelf vinden", "Op een Raspberry Pi", "Andere mail- en agendaprogramma's", "Een map op je computer", "Apparaten en programma's"],
  offline: ["Op dit apparaat bewaren, om zonder internet te lezen", "Wat je offline bewaart", "Kopieën op je telefoon", "Je cloud is of was niet bereikbaar", "Wat je bewaart", "Als jouw internet uitvalt"],
  assistent: ["Je eigen assistent", "Wat hij klaarzet", "Zwevend icoon", "Laten zien welke mail op je antwoord wacht", "Een voorstel is", "Nieuwer model voor de assistent", "Je eigen AI"],
  boek: ["Wat hij mag lezen", "Wat hij onthoudt", "Luisteren en lezen", "Korte lessen"],
  microfoon: ["Praten", "Doorpraten", "Spraakmodel"],
  bel: ["Meldingen", "Meldingen ontvangen", "Seintjes", "Altijd een seintje", "Stuur een melding bij iets nieuws", "Als er iets verandert bij", "Inhoud van een melding", "Alleen melden", "Bepaalde afzenders", "Directe meldingen", "Seintjes komen niet meer aan", "Mensen herinneren aan de afspraken", "Wat je meldde"],

  // Veiligheid
  beveiligd: ["Beveiliging", "De beheerder beslist ook over de leden", "Zekerheid", "Is dat veilig?", "Tweede inlogstap", "Een tweede inlogstap is voor iedereen verplicht", "Zonder tweede inlogstap", "Wat goed staat", "Afzender controleren", "Beheerder van de groep", "Extra veilig", "Zo werkt afsluiten", "Je tweede inlogstap", "Bericht over je beveiliging", "Bewijs dat het domein van jou is", "Beleid tegen vervalsing", "Instellingen veiliger zetten", "Datalekken voorkomen", "Veilige verbinding eisen", "Mail alleen over een veilige verbinding"],
  "let-op": ["Wat beter kan", "Je bestanden worden onleesbaar gemaakt", "Wat is het risico?", "Wat voor voorval is het?", "Kan het mensen schaden?", "Is er een groot risico voor mensen?", "Risico's", "Voorvallen en datalekken", "Voorvallen", "Er is iets mis met je cloud", "Een regel lukt niet", "Een van je servers valt weg", "Een nummer ontbreekt", "Niet alles ging mee", "Deze ontbreken nog", "Overgeslagen", "Dit ging niet mee", "Wat er nog meer aandacht vraagt", "Staat nog uit", "Nieuws over lekken lezen", "Er gaat iets mis"],
  atoom: ["Bestand tegen quantumcomputers?"],
  inloggen: ["Inloggen en toegang", "Wie erbij kan", "Ook op het inlogscherm en bij gedeelde links", "Inloggen", "Inloggen goedkeuren", "Zelf aanmelden bij Microsoft"],
  gesprek: ["Chat", "Een gesprek voor jou", "Reactie bij een taak", "Vraag van een klant", "Een vraag van je kind", "Je cloud vraagt of iets mag"],
  kaart: ["Ruimtes en spullen"],
  route: ["Onderweg", "Hoe ver", "Tussen jou en je cloud"],
  medaille: ["Normen en wetten", "Hier willen we aan voldoen", "Soevereiniteit en keurmerken", "Certificaten en handtekeningen", "Maatregelen van ISO 27001", "Een aanbieder wordt anders beoordeeld", "Als een aanbieder slechter wordt"],
  hamer: ["Waarom mag het?", "Dit bewust zo laten", "Wetten en contracten"],
  vlag: ["Soevereiniteit", "Doelen", "Waarvoor"],
  gezond: ["Betrouwbaarheid", "Blijven werken", "Zelfherstel", "Na het nakijken", "Zelf nakijken", "Bewaking", "Volledige proeven", "Bereikbaar", "Blijft het werken?", "Ziek"],
  uit: ["Makkelijk weg kunnen", "Weggaan met alles", "Een account wordt gesloten en overgedragen", "Kan ik weg als ik wil?", "Van cloud wisselen", "Zonder ons verder"],

  // Servers, opslag en profiel
  wolk: ["Je cloud", "Je hele cloud", "In je cloud", "Aanbieder", "Aanbieders", "Wat je eist", "Clouds", "Per aanbieder", "Vergelijk aanbieders", "Wat je cloud zelf doet", "Mail, agenda, contacten, foto's en bestanden", "Je clouds", "Van wie hangt het af?", "In een andere cloud of dienst", "In deze cloud"],
  server: ["Servers", "Servers en software", "Je servers", "Je servers en back-ups", "Wat elke machine nodig heeft", "Welke servers", "Drukte en grenzen", "Je server", "Servers en netwerk", "Servers en mail", "Servers en back-ups", "Servers en opslag", "Reserve", "Servertypes en prijzen", "Vraagt het toch om servers?", "Wat wil je hebben?"],
  plek: ["Plekken", "Plek", "Waar", "Waar het terechtkomt", "Waar staat je auto?", "Vervoerder", "Advies over waar je cloud draait", "Waar komt dit terecht?", "Waar komt het", "Waar het bewaard wordt", "Wat gaat waar", "Waar het nu staat", "Waar?", "Locaties"],
  opslag: ["Opslag", "Je opslag", "Andere opslag", "Opslag per persoon", "Ruimte", "Ruimte op je servers", "Schijf per server", "Waar het aan opgaat", "Je opslag raakt vol"],
  koud: ["Diep archief"],
  lagen: ["Slim bewaren", "Werkopslag voor je archief"],
  pakket: ["Inpakken op je server", "Ook inpakken in je back-ups", "Software", "Updates", "Apps"],
  dubbel: ["Dubbele inhoud één keer bewaren"],
  gereedschap: ["Een kapotte server vanzelf vervangen", "Techniek", "Acties", "Je cloud deed zelf onderhoud", "Hoe de software gemaakt wordt", "Onderhoud", "Onderhoud vanuit GitHub", "Onderdeel aanpassen"],
  draai: ["Op de achtergrond", "Vanzelf klaarzetten"],
  stekker: ["Google Drive", "OneDrive", "Andere apps: agenda, contacten en mail", "Iedereen in je cloud mag dit gebruiken", "Ook van afhankelijk", "Een koppeling werkt niet meer", "Google Drive bijhouden", "OneDrive bijhouden", "Andere opslag bijhouden", "Spotify opnieuw koppelen", "Koppelingen met diensten", "De app bij deze dienst", "Programma's en diensten"],
  deur: ["Deze poorten open in je router", "Wat de firewall doorlaat", "Waar Google toestemming voor vraagt"],
  goed: ["Klaar", "Back-up getest", "Back-up testen", "Status", "Is het afgerond?", "Een taak die je uitdeelde is klaar", "Klusje klaar", "Overstappen is klaar", "Goedkeuren", "Terughalen getest"],
  bewaar: ["Back-ups", "Volledige back-up", "Back-ups, servers en Kluis", "Back-up", "Hoe lang back-ups blijven", "Terughalen", "Oude back-ups langer of korter bewaren", "Raak ik niets kwijt?", "Bewaren als eigen voorbeeld", "Bewaren op dit apparaat", "Bewijs bewaren", "Bewijs", "Extra back-up"],
  kopieer: ["Aantal back-ups", "Eén volledige kopie", "Wat kopiëren"],
  paraplu: ["Als er iets uitvalt", "Voordelig met reserve", "Gmail als vangnet", "Vangnet"],
  kroon: ["Wie de baas mag zijn", "Rol", "Hoofdcloud", "Wie de baas is over je servers", "Rollen"],
  verhuis: ["Verhuizen", "Overstappen", "Waar moet het heen", "Omgeving", "Je mail en bestanden zijn overgezet", "Je bedrijf overzetten", "Leveren"],
  meter: ["Snelheid", "Hoe we meten", "Hoe streng"],
  minder: ["Kleinere servers"],
  recht: ["Goede balans", "Wat je profiel invult", "Telt ook mee", "Van punten naar een score", "Scheidsrechter", "Meebeslissen", "Wie beslist mee bij een storing"],
  spaarpot: ["Zuinig", "Oude bestanden meteen goedkoop"],
  munt: ["Allergoedkoopst"],
  altijd: ["Altijd bereikbaar"],
  bliksem: ["Snel", "Nu laten doen", "Dan", "Gaat vanzelf"],

  // Geld en werk
  kosten: ["Kosten", "Kosten en verhuizen", "Budget", "Grens per maand", "Alle prijzen", "Je cloud kijkt vanzelf naar nieuwe prijzen", "Waar je geld heen gaat", "Je grens of budget is bijna bereikt", "Je grens per maand bevestigen", "Tegoed bij een aanbieder raakt op", "Een prijs is veranderd", "Zakgeld erbij", "Prijzen", "Ruimte en kosten"],
  euro: ["Prijs", "Wat kost het je telefoon?"],
  betaal: ["Betaald met", "Een klant heeft online betaald", "Iets met een abonnement", "Facturen", "Eerder uitbetaald"],
  scan: ["Pakketten vinden in mijn mail", "Tekst in een scan niet herkend", "Herkende tekst", "Op papier of in je winkel", "Waar we dit lazen"],

  // Uitleg
  verboden: ["Uit", "Niets", "De eigenaar stopte iets wat jij deelt", "Afgesloten", "Geen AI", "Dit staat voor jou uit"],
  verband: ["Hangt samen met", "Zit vast aan", "Wat delen de plekken nog?"],
  hulp: ["Zo maak je een kastje", "Hoe werkt het?", "Zo gaat het", "Hoe werkt dit?", "Hoe dit werkt", "Zo werkt het", "Wat dit wel en niet is", "Waar gaat het over?", "Wanneer is meer nodig?", "En Google Workspace?", "Zo stel je dit in", "Zo maak je de export bij Google", "Zo maak je die daar aan", "Zo meld je Eigen Cloud daar aan", "Zo open je het bestand", "Vragen van mensen", "Zo stel je René Tools in", "Hoe het werkt", "Hoe dat werkt", "Hoe het werkt en wat je kunt kiezen", "Zo gaat het bij een storing", "Zo gaat een update bij jou", "Zo maak je het", "Waarom vindt een programma het niet?", "Waarom het even duurt", "Wat telt mee?", "Zo staat alles straks", "Wie is jouw noodhulp?", "Gevraagd", "Mis je iets?"],
  info: ["Goed om te weten", "Wat dit betekent", "Meer gegevens", "Soort", "Wat is het", "Waar dit bij hoort", "Gegevens en antwoorden", "Gegevens van dit kenmerk", "Versie", "Gegevens van de offerte", "Wat gaat er over?", "Dit gaat over"],
  lamp: ["Advies", "Verbeterpunten", "Voorstel"],
  regels: ["Regel", "Mag dit", "Waar mag het bij?", "Beleid en taken", "Melding uit een regel", "Als alles klopt wat je invult", "Wat altijd vast staat", "Beleid en afspraken", "Wanneer iets naar het archief mag"],
  instellingen: ["Zelf kiezen", "Jouw keuze", "Gewoon", "Wat geldt er?", "Instellingen", "Beheer van de cloud", "Zelf kiezen per handeling", "Instellen"],
  vink: ["In gebruik", "Nagekeken per aanbieder", "Alles", "Wat je nu gebruikt", "Voor je geregeld", "Eerder beslist", "Ik heb dit gelezen en ik onderteken het", "Meer dan één keuze mag", "Staat klaar, jij keurt goed", "Al nagekeken", "Dit mag je", "Wat er is nagekeken", "Wat je houdt", "Wat je ermee kunt"],
  plus: ["Toevoegen", "Postvak toevoegen", "Ook wat er later bij komt", "Nog niet ingesteld"],
  zoek: ["Ontdekken", "Laat zien", "Kijken", "Recent gezocht", "Vanzelf zoeken naar"],
  logboek: ["Wat er gebeurde", "Bekijk wat erin staat", "Wat er verandert", "Wat je zelf nog doorgeeft", "Register van verwerkingen", "Verwerkingen", "Logboek", "Wie koos wat", "Wat er namens jou gebeurde", "Geblokkeerde bezoekers", "Eerdere updates", "Verslagen van andere mailservers"],
  koop: ["Nieuwe bestelling of aanvraag"],
  ophalen: ["Bijwerken"],
  bord: ["Nieuw op het prikbord"],
  download: ["Een download van al je gegevens", "Alles meenemen"],
  tabel: ["Tel mee welke functies ik open", "Wat er geteld kan worden", "Als tabel", "Tabel"],
};

const sleutel = (t) => String(t).replace(/\s+/g, " ").trim().split(" · ")[0].replace(/\s*\(\d+\)$/, "").toLowerCase();
let bij = null;
/** De naam van het icoon bij een kopje of keuze, of undefined als de tekst er niet bij staat. */
export function icoonVan(tekst) {
  bij ??= new Map(Object.entries(TEKENS).flatMap(([naam, l]) => l.map((t) => [sleutel(t), naam])));
  return bij.get(sleutel(tekst));
}

/** Een icoon in een gekleurd vakje, voor een rij die je aantikt. */
export const tegel = (naam) => `<span class="tegel">${icoon(naam)}</span>`;

const KOP = "summary, h3, legend", KEUZE = "label.check, .seg label, label.switch", VELD = "label:has(> :is(select, [type=time]))", FEIT = ".pf-gevolg dt, .pf-schuif", LIJST = ".sv-lijst";
const ALLES = [KOP, KEUZE, VELD, FEIT, LIJST].join(", ");
/** Hier hoort niets vanzelf bij te komen: teksten van iemand zelf, een Vandaag met een eigen indeling (die stijl kiest zelf), en wat al een plaatje heeft. */
const NIET = "[data-geen-icoon], [contenteditable], .reader, .kn, .opbouw", VOL = "svg:not(.kk), img, i, .ava, .swatch, .omg-stip, .tegel, .glyph";
const TERZIJDE = "small, .fold-state, .muted, .pill, .sv-merk, svg, button, select, input, textarea, output";
/** In een formulier waar je vooral iets invult (naam, adres) staan geen iconen voor de velden, ook niet voor een keuzelijst ertussen. */
const INVULLEN = "label > :is(input:not([type=checkbox], [type=radio], [type=range], [type=time], [type=date], [type=number], [type=color]), textarea)";

/** Wat er op het kopje of de keuze staat, zonder de uitleg en de stand ernaast. */
function tekstVan(el) {
  const kaal = el.matches(".pf-schuif"); // het dikke deel is daar de stand
  let uit = "";
  for (const n of el.childNodes) if (n.nodeType === 3) uit += n.data; else if (n.nodeType === 1 && !kaal && !n.matches(TERZIJDE)) uit += ` ${tekstVan(n)}`;
  return uit;
}

function naamVoor(el) {
  if (el.dataset.teken) return el.dataset.teken;
  // De kop van een venster is de titel; daar staat al genoeg.
  if (el.matches("h3") && !el.closest(".settings-sec, .phone-block, .zoek-kop, .meer-kop, .verband")) return undefined;
  if (el.matches(VELD)) {
    const om = el.closest("fieldset, details, form, .form, .settings-sec, dialog");
    if (!om || om.querySelectorAll(INVULLEN).length >= om.querySelectorAll(VELD).length) return undefined;
  }
  // Kies je er één uit een rij, dan heeft elke keuze een icoon, of geen van alle.
  if (el.matches(".seg > label, label.check:has(> [type=radio])") && ![...el.parentElement.children].every((k) => !k.matches("label") || k.dataset.teken || icoonVan(tekstVan(k)))) return undefined;
  const tekst = tekstVan(el);
  return icoonVan(tekst) ?? (el.matches(KOP) && el.closest(".settings-sec") ? icoonBij(tekst) ?? undefined : undefined);
}

/** Een lijst met rijen: allemaal een icoon in een vakje, of geen van alle. */
function geefLijst(ul) {
  const rijen = [...ul.children].filter((li) => !li.querySelector(".tegel")).map((li) => [li.firstElementChild, li.dataset.teken || icoonVan(li.querySelector("b")?.textContent ?? "")]);
  if (rijen.every(([rij, naam]) => rij && naam && !rij.firstElementChild?.matches(VOL))) for (const [rij, naam] of rijen) rij.insertAdjacentHTML("afterbegin", tegel(naam));
}

function geef(el) {
  const oud = el.querySelector(":scope > .kk"), niet = el.closest(NIET); // een blok van Vandaag verhuist soms naar een eigen indeling, met icoon en al
  if (niet && !oud) return;
  if (!niet && el.matches(LIJST)) return geefLijst(el);
  if (!niet && el.querySelector(VOL)) return;
  const naam = niet ? undefined : naamVoor(el);
  if (oud?.dataset.naam === naam) return;
  oud?.remove(); el.classList.toggle("met-kk", !!naam);
  if (!naam) return;
  const vakje = el.matches("label.check") && el.querySelector(":scope > input"), plek = vakje || el;
  plek.insertAdjacentHTML(vakje ? "afterend" : "afterbegin", icoon(naam, "kk"));
  el.querySelector(":scope > .kk").dataset.naam = naam;
}

/** Voor `volgKnoppen` (knopiconen.js): geeft wat er in `n` staat een icoon, ook als het later op het scherm komt of een andere tekst krijgt. */
export function geefTekens(n) {
  const om = (n.nodeType === 1 ? n : n.parentElement)?.closest(ALLES); if (om) geef(om);
  n.querySelectorAll?.(ALLES).forEach(geef);
}
