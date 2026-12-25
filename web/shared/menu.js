/**
 * De indeling van het menu: elk scherm onder Meer, in lagen. Wat je dagelijks gebruikt staat vooraan, beheer een laag dieper en
 * een cloud starten daar weer onder. web/features/menu.js tekent dit, en src/wegwijzer leest het om te kunnen zeggen waar iets staat.
 * Dit is alleen gegevens, geen code: een nieuw scherm is één regel bij `regels`, op de plek waar je het zou zoeken.
 *
 *   sec   opent #instellingen/<sec>: een scherm van een onderdeel, of een lijst uit MENU zelf
 *   naar  een ander adres in de app; klik: knop om daar te gebruiken; plek: waar het scherm naartoe schuift
 *   doe   een handeling (features/menu.js)
 *   als   voor wie: eigenaar, lid (juist niet de eigenaar), kosten, logboek (eigenaar en controleur), groep (zit in een groep), noodhulp (aangewezen door de eigenaar), vertrek (gevraagd om over te dragen), gevraagd (om eigenaar te worden), regels (er geldt een regel voor je), bedrijf (eigenaar, met bedrijf als soort gebruik), klant (abonnement bij een aanbieder), cluster (servers in eigen beheer), app, browser, aanbieder, uitbreidbaar (er valt iets te kiezen), deel-<id> (dat onderdeel staat aan, src/gebruik)
 *   deel  welk uitklapblok bij Telefoon open gaat
 *   ook   dit scherm heeft zijn vaste plek ergens anders; dit is een tweede weg erheen
 */
export const MENU = {
  meer: { naam: "Meer", regels: [
    { sec: "delen", naam: "Samen", sub: "Wat je deelt en met wie", icoon: "personen" },
    { sec: "uitbreidingen", naam: "Uitbreidingen", sub: "Extra onderdelen aan- of uitzetten", icoon: "pakket", als: ["uitbreidbaar"] },
    { sec: "zekerheid", naam: "Waar alles staat", sub: "Je gegevens, en wat er bij een storing gebeurt", icoon: "kaart" },
    { sec: "voorkeuren", naam: "Instellingen", sub: "Meldingen, telefoon en weergave", icoon: "instellingen" },
    { sec: "mijncloud", naam: "Mijn cloud", sub: "Kosten, mensen, servers en back-ups", icoon: "wolk", als: ["eigenaar"] },
    { doe: "dienst", naam: "Mijn dienst", sub: "Klanten, hulpvragen en geld", icoon: "bedrijf", als: ["app", "aanbieder"] },
    { sec: "hulp", naam: "Hulp", sub: "Uitleg en vragen", icoon: "hulp" },
  ] },
  ik: { naam: "Jouw account", onder: "meer", regels: [
    { sec: "account", naam: "Account", sub: "Je naam en wachtwoord", icoon: "persoon" },
    { sec: "beveiliging", naam: "Beveiliging", sub: "Telefoon, passkeys, tweede stap", icoon: "slot" },
    { sec: "veiligheid", naam: "Veiligheidscheck", sub: "Wat goed staat en wat er gebeurde", icoon: "beveiligd" },
    { sec: "meekijken", naam: "Laten meekijken", sub: "Even hulp van iemand, zolang jij wilt", icoon: "oog" },
    { sec: "nabestaanden", naam: "Nabestaanden", sub: "Wie erbij mag als jij er niet meer bent", icoon: "sleutel" },
    { sec: "groepen", naam: "Mijn groepen", sub: "Wie erin zit en wat je samen hebt", icoon: "personen", als: ["lid", "groep"], ook: true },
    { sec: "kosten", naam: "Kosten", sub: "Jouw deel van de cloud", icoon: "kosten", als: ["lid", "kosten"], ook: true },
    { sec: "gasten", naam: "Gasten", sub: "Iemand van buiten laten meewerken", icoon: "contacten", als: ["lid", "gasten"], ook: true },
    { sec: "toegang", naam: "Wie heeft toegang", sub: "Rollen, delen en links in deze cloud", icoon: "sleutel", als: ["lid", "logboek"], ook: true },
    { sec: "logboek", naam: "Logboek van de cloud", sub: "Wat er gebeurde en door wie", icoon: "klok", als: ["lid", "logboek"], ook: true },
    { sec: "mijnlog", naam: "Voor jou geregeld", sub: "Je rol, groepen en wat met je gedeeld is", icoon: "klok", als: ["lid"] },
    { sec: "afspraken", naam: "Regels voor jou", sub: "Wat je cloud of groep voor je regelt", icoon: "beveiligd", als: ["lid", "regels"], ook: true },
    { sec: "vertrek", naam: "Je account overdragen", sub: "Wat er naar een ander gaat als je weggaat", icoon: "wissel", als: ["lid", "vertrek"] },
    { sec: "eigenaar", naam: "Eigenaar worden", sub: "Je bent gevraagd de cloud over te nemen", icoon: "wissel", als: ["lid", "gevraagd"], ook: true },
    { sec: "iedereen", naam: "Ieders veiligheid", sub: "Wie nog geen tweede inlogstap heeft", icoon: "beveiligd", als: ["lid", "logboek"], ook: true },
    { sec: "noodhulp", naam: "Noodhulp", sub: "Helpen met het beheer van deze cloud", icoon: "hulp", als: ["lid", "noodhulp"], ook: true },
    { doe: "uit", naam: "Uitloggen", icoon: "uit" },
  ] },
  voorkeuren: { naam: "Instellingen", onder: "meer", uitleg: "Zoek je iets van Mail, Agenda of Foto's? Tik daar op het tandwiel.", regels: [
    { sec: "inrichten", naam: "Werkomgeving", sub: "De belangrijkste keuzes op een rij", icoon: "taken" },
    { sec: "meldingen", naam: "Meldingen", sub: "Waarvan, waar en wanneer", icoon: "bel" },
    { sec: "telefoon", naam: "Telefoon", sub: "Back-up, agenda, widgets en de app", icoon: "telefoon" },
    { sec: "weergave", naam: "Weergave en regio", sub: "Taal, kleuren en tijden", icoon: "weergave" },
    { sec: "indeling", naam: "Indeling", sub: "Knoppen, Vandaag en beginscherm", icoon: "overzicht" },
    { sec: "automatisch", naam: "Automatisch", sub: "Als dit gebeurt, doe dan dat", icoon: "herhaal" },
    { sec: "verbinden", naam: "Koppelen en uitbreiden", sub: "Andere diensten en programma's", icoon: "stekker" },
    { sec: "bewaren", naam: "Opslag en gegevens", sub: "Opruimen, terughalen en meenemen", icoon: "opslag" },
    { sec: "overstap", naam: "Overstappen", sub: "Alles van Google of een ander hierheen", icoon: "verhuis" },
  ] },
  verbinden: { naam: "Koppelen en uitbreiden", onder: "voorkeuren", regels: [
    { sec: "koppelingen", naam: "Koppelingen", sub: "Boekhouden, betalen en videobellen", icoon: "stekker" },
    { sec: "apps", naam: "Apps van anderen", sub: "Kleine apps die anderen maakten", icoon: "pakket" },
    { sec: "sleutels", naam: "Sleutels", sub: "Laat een ander programma bij je gegevens", icoon: "sleutel" },
    { sec: "seintjes", naam: "Seintjes", sub: "Een ander programma hoort wat er verandert", icoon: "wissel" },
  ] },
  bewaren: { naam: "Opslag en gegevens", onder: "voorkeuren", regels: [
    { sec: "opslaggebruik", naam: "Opslag", sub: "Waar de ruimte aan opgaat, en opruimen", icoon: "opslag" },
    { sec: "tijdmachine", naam: "Tijdmachine", sub: "Terughalen wat je kwijt bent", icoon: "klok" },
    { sec: "appbackups", naam: "Back-ups van andere apps", sub: "Zoals sms en oproepen uit René Tools", icoon: "telefoon" },
    { sec: "offline", naam: "Offline op dit apparaat", sub: "Ook zonder internet lezen", icoon: "offline" },
    { sec: "gegevens", naam: "Je gegevens meenemen", sub: "Alles downloaden in één bestand", icoon: "pakket" },
  ] },
  overstap: { naam: "Overstappen", onder: "voorkeuren", regels: [
    { sec: "overzetten", naam: "Wat mist er nog?", sub: "Wat er binnen is en wat je nog kunt doen", icoon: "taken" },
    { sec: "importeren", naam: "Overstappen van Google", sub: "Mail, agenda, contacten en foto's ophalen", icoon: "ophalen" },
    { sec: "mailstart", naam: "Mail starten of verhuizen", sub: "Nieuw adres, oude mail erbij of overstappen", icoon: "verhuis" },
    { sec: "gmail", naam: "Gmail koppelen", icoon: "wissel", als: ["eigenaar"] },
    { sec: "mailkopie", naam: "Andere mail kopiëren", sub: "Microsoft, iCloud, KPN, Ziggo en meer", icoon: "mail", als: ["eigenaar"] },
    { doe: "google", naam: "Google-agenda en foto's op deze telefoon", icoon: "telefoon", als: ["app"] },
    { doe: "gmail", naam: "Gmail op deze telefoon", icoon: "mail", als: ["app"] },
  ] },
  mijncloud: { naam: "Mijn cloud", onder: "meer", als: ["eigenaar"], stand: true, voet: { sec: "nieuw", naam: "Nog een cloud, of zelf aanbieder worden" }, regels: [
    { sec: "kosten", naam: "Kosten", sub: "Wat je cloud kost, met een budget", icoon: "kosten" },
    { doe: "abonnement", naam: "Abonnement", sub: "Bundel, betalingen en opzeggen", icoon: "bedrijf", als: ["app", "klant"] },
    { sec: "mensen", naam: "Mensen", sub: "Wie erin mag en hoeveel ruimte", icoon: "personen" },
    { sec: "gebruik", naam: "Soort gebruik", sub: "Alleen, gezin, zelfstandige of bedrijf", icoon: "aanuit" },
    { sec: "bedrijfinrichten", naam: "Je bedrijf inrichten", sub: "Wat er nog te doen is, stap voor stap", icoon: "taken", als: ["bedrijf"] },
    { sec: "klaarzetten", naam: "Klaarzetten", sub: "Mappen, lijsten en ruimtes voor jouw bedrijf of club", icoon: "pakket" },
    { sec: "plekken", naam: "Servers en aanbieders", sub: "Waar je cloud draait", icoon: "server" },
    { sec: "onderhoud", naam: "Back-ups en updates", sub: "Testen, bijwerken en laten slapen", icoon: "herhaal" },
    { sec: "mail", naam: "Mailadres en verzenden", sub: "Afzender, relay en meldadres", icoon: "mail" },
    { sec: "bewaking", naam: "Bewaking", sub: "Drukte, onderbrekingen en onderhoud", icoon: "gezond" },
  ] },
  mensen: { naam: "Mensen", onder: "mijncloud", als: ["eigenaar"], regels: [
    { sec: "gebruikers", naam: "Gebruikers", sub: "Iemand toevoegen of verwijderen", icoon: "personen" },
    { sec: "adressen", naam: "Domeinen en adressen", sub: "Nog een domein, en meer adressen per persoon", icoon: "mail" },
    { sec: "groepen", naam: "Groepen", sub: "Een gezin of team met eigen map en agenda", icoon: "personen" },
    { sec: "afspraken", naam: "Regels", sub: "Wat iedereen mag of moet", icoon: "beveiligd" },
    { sec: "gasten", naam: "Gasten", sub: "Iemand van buiten laten meewerken", icoon: "contacten" },
    { sec: "toegang", naam: "Wie heeft toegang", sub: "Rollen, delen en links, en intrekken", icoon: "sleutel" },
    { sec: "noodhulp", naam: "Noodhulp", sub: "Wie het beheer overneemt als jij er niet bent", icoon: "hulp" },
    { sec: "iedereen", naam: "Ieders veiligheid", sub: "Wie nog geen tweede inlogstap heeft", icoon: "beveiligd" },
    { sec: "logboek", naam: "Logboek van de cloud", sub: "Wat er gebeurde en door wie", icoon: "klok" },
    { sec: "inloggen", naam: "Inloggen", sub: "Bedrijfsaccount en andere programma's", icoon: "sleutel" },
    { sec: "eigenaar", naam: "Nieuwe eigenaar", sub: "De hele cloud aan iemand overdragen", icoon: "wissel" },
    { sec: "opslag", naam: "Limieten en spamcontrole", sub: "Ruimte per persoon", icoon: "opslag" },
  ] },
  plekken: { naam: "Servers en aanbieders", onder: "mijncloud", als: ["eigenaar"], regels: [
    { naar: "nodes", naam: "Waar draait je cloud", sub: "De kaart met je servers", icoon: "kaart", als: ["cluster"] },
    { sec: "clouds", naam: "Mijn clouds", sub: "Welke je gebruikt en hoe je er een instelt", icoon: "server" },
    { sec: "profiel", naam: "Profiel", sub: "Zuinig, snel of extra veilig", icoon: "weergave" },
    { sec: "soevereiniteit", naam: "Soevereiniteit", sub: "Wie macht heeft over je cloud", icoon: "wereld" },
  ] },
  onderhoud: { naam: "Back-ups en updates", onder: "mijncloud", als: ["eigenaar"], regels: [
    { naar: "nodes", plek: "#runDrill", naam: "Back-up maken of testen", icoon: "herhaal", als: ["cluster"] },
    { sec: "thuiskopie", naam: "Kopie thuis", sub: "Je NAS haalt zelf alles op", icoon: "bewaar" },
    { naar: "nodes", plek: "#software", naam: "Je cloud bijwerken", sub: "Vanzelf, of wanneer jij het wilt", icoon: "download", als: ["cluster"] },
    { doe: "beheer", naam: "Beheer: servers en back-ups", sub: "Starten, laten slapen en wakker maken", icoon: "server", als: ["app"] },
    { sec: "telefoon", naam: "Beheer staat in de app", sub: "Starten, laten slapen en sleutels doe je op je telefoon", icoon: "telefoon", als: ["browser"], ook: true },
  ] },
  nieuw: { naam: "Nog een cloud", onder: "mijncloud", uitleg: "Dit heb je maar zelden nodig. Je cloud van nu blijft gewoon werken.", regels: [
    { doe: "andere", naam: "Een andere cloud openen", sub: "Erbij in deze app, met een adres of een uitnodiging", icoon: "wissel", als: ["app"] },
    { doe: "starten", naam: "Zelf een cloud starten", sub: "In vier stappen, vanaf deze telefoon", icoon: "plus", als: ["app"] },
    { doe: "aanbieder", naam: "Aanbieder worden", sub: "Clouds aanbieden aan klanten", icoon: "bedrijf", als: ["app"] },
    { sec: "telefoon", naam: "Dit doe je in de app", sub: "Zet de app op je telefoon om te beginnen", icoon: "telefoon", als: ["browser"], ook: true },
  ] },
  hulp: { naam: "Hulp", onder: "meer", regels: [
    { sec: "doen", naam: "Wat moet er nog", sub: "Alles wat openstaat in één lijst", icoon: "taken" },
    { naar: "zoeken", naam: "Hoe doe ik dat?", sub: "Zoek op wat je wilt doen", icoon: "zoek" },
    { naar: "assistent", naam: "Vraag het de assistent", sub: "Die kent de weg in de app", icoon: "assistent" },
    { doe: "vraag", naam: "Vraag de eigenaar", sub: "Een berichtje naar wie de cloud beheert", icoon: "schrijf", als: ["lid"] },
    { doe: "hulpvraag", naam: "Vraag je aanbieder", sub: "Stel een vraag of lees het antwoord", icoon: "schrijf", als: ["app", "klant"] },
    { doe: "nieuws", naam: "Wat is er nieuw", icoon: "ster", als: ["app"] },
    { sec: "fouten", naam: "Foutlogboek", sub: "Wanneer de app vastliep", icoon: "fout" },
    { sec: "cijfers", naam: "Meehelpen", sub: "Kies of er geteld wordt wat je gebruikt", icoon: "gezond" },
    { sec: "nieuw", naam: "Zelf een cloud starten", sub: "Los van deze cloud", icoon: "wolk", als: ["lid"], ook: true },
  ] },
  mailkeuzes: { naam: "Instellingen van Mail", tab: "mail", regels: [
    { sec: "mailgemak", naam: "Handtekening en afwezigheid", icoon: "schrijf" },
    { sec: "postvakken", naam: "Postvakken", sub: "Extra adressen, ook samen te gebruiken", icoon: "mail" },
    { naar: "mail", klik: "[data-kind=rules]", naam: "Mailregels", sub: "Nieuwe mail vanzelf sorteren", icoon: "regels" },
    { naar: "mail", klik: "[data-kind=nieuws]", naam: "Nieuwsbrieven", sub: "Afmelden en afzenders blokkeren", icoon: "verboden" },
    { naar: "mail", klik: "[data-kind=wegwerp]", naam: "Wegwerpadressen", sub: "Een eigen adres per winkel of site", icoon: "label" },
    { sec: "mailstart", naam: "Oude mail ophalen", sub: "Van je vorige mailadres", icoon: "ophalen", ook: true },
  ] },
  agendakeuzes: { naam: "Instellingen van Agenda", tab: "agenda", regels: [
    { naar: "agenda", klik: "#calList", naam: "Agenda's", sub: "Delen, volgen en je boekingspagina", icoon: "agenda" },
    { sec: "samenplannen", naam: "Samen plannen", sub: "Vrij of bezet, ruimtes en spullen", icoon: "deur" },
    { sec: "telefoon", deel: "Agenda", naam: "In de agenda-app van je telefoon", icoon: "telefoon", ook: true },
    { sec: "weergave", naam: "Klok en eerste dag van de week", icoon: "klok", ook: true },
  ] },
  fotokeuzes: { naam: "Instellingen van Foto's", tab: "fotos", regels: [
    { sec: "telefoon", deel: "Foto's en video's", naam: "Foto's van je telefoon", sub: "Vanzelf in je cloud zetten", icoon: "telefoon", ook: true },
    { sec: "fotozoeken", naam: "Foto's zoeken op inhoud", sub: "Zoeken op wat je op een foto ziet", icoon: "zoek" },
    { naar: "fotos", klik: "#facesButton", naam: "Personen", sub: "Gezichten herkennen", icoon: "personen" },
  ] },
  notitiekeuzes: { naam: "Instellingen van Notities", tab: "notities", regels: [
    { sec: "betekenis", naam: "Notities zoeken op betekenis", sub: "Ook als je andere woorden gebruikt", icoon: "zoek" },
    { sec: "assistent", naam: "Assistent", sub: "Welke gegevens hij mag gebruiken", icoon: "assistent", ook: true },
  ] },
};
