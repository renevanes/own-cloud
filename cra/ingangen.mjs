/**
 * Alle ingangen van Eigen Cloud: waar iemand van buiten bij kan voordat hij is ingelogd, en wat de app op je telefoon mag. Hoort bij eis 2j van
 * bijlage I en is de basis van de risicoanalyse. test/cra.test.ts legt deze lijst naast wat de code echt openzet en faalt bij elk verschil.
 *
 * Komt er een ingang bij, zet hem dan in de groep waar hij past, of maak een nieuwe groep. `risicos` zijn de nummers uit risicos.mjs. Past er geen
 * risico bij, dan is het een nieuw soort gevaar: beschrijf het eerst daar. Een adres telt met alles eronder ("/d/klant/:token" ook "/d/klant/:token/uren").
 */

export const WEB = [
  // De cloud
  { id: "webapp", deel: "server", naam: "De webapp zelf: schermen, opmaak, taal en stijl", slot: "Alleen vaste bestanden, geen gegevens van iemand.", risicos: ["invoer", "uitval"],
    adressen: ["*", "/sw.js", "/features/lijst.js", "/stukken/lijst.js", "/stijlen/:id/:versie/:bestand", "/manifest.webmanifest", "/apple-touch-icon.png", "/huisstijl", "/huisstijl.css", "/huisstijl.json", "/taal/kies/:taal"] },
  { id: "inloggen", deel: "server", naam: "Inloggen, en een uitnodiging aannemen", slot: "Een rem per bezoeker en per account, een tweede stap, en een uitnodiging werkt één keer.", risicos: ["account", "uitval"],
    adressen: ["/api/login", "/api/invite/:code"] },
  { id: "inloggen-elders", deel: "server", naam: "Met je cloud inloggen bij een ander programma", slot: "Alleen programma's die de eigenaar toevoegde.", risicos: ["account", "koppeling"], adressen: ["/.well-known/openid-configuration"] },
  { id: "terugkomen", deel: "server", naam: "Terugkomen na het koppelen van een ander account", slot: "Alleen met de code die de cloud zelf net uitgaf.", risicos: ["koppeling"], adressen: ["/api/koppelingen/terug", "/api/spotify/terug"] },
  { id: "toestel", deel: "server", naam: "Een afgesloten toestel dat hoort dat het zich moet wissen", slot: "Zegt alleen iets tegen het toestel met het juiste nummer.", risicos: ["toestel"], adressen: ["/api/toestel"] },
  { id: "gezond", deel: "server", naam: "Leeft de cloud nog, en waar meld je een lek", slot: "Geeft alleen ja of nee, en een vaste tekst.", risicos: ["uitval"], adressen: ["/healthz", "/.well-known/security.txt"] },
  { id: "koppelvlak", deel: "server", naam: "Voor programma's: uitleg en gegevens", slot: "De uitleg is openbaar. Gegevens alleen met een sleutel die iemand zelf maakte.", risicos: ["koppeling", "invoer"], adressen: ["/api/v1"] },
  { id: "links", deel: "server", naam: "Gedeelde bestanden, mappen en albums, en bestanden laten aanleveren", slot: "Een lange willekeurige link, die verloopt en een wachtwoord kan hebben.", risicos: ["link", "bestand", "invoer"],
    adressen: ["/d/:token", "/d/album/:token", "/d/ontvang/:token"] },
  { id: "geheim", deel: "server", naam: "Een geheim bericht openen", slot: "De sleutel staat alleen in de link, en de cloud kent hem niet.", risicos: ["link", "sleutels"], adressen: ["/d/geheim/:token"] },
  { id: "klanten", deel: "server", naam: "Pagina's voor klanten: offertes, uren, bestellen, vragenlijsten en de klantpagina", slot: "Een lange willekeurige link per klant of formulier, met een grens op wat er binnenkomt.", risicos: ["link", "invoer", "spam"],
    adressen: ["/d/klant/:token", "/d/offerte/:token", "/d/uren/:token", "/d/bestellen/:token", "/d/bestelling/:token", "/d/vragen/:token"] },
  { id: "tickets", deel: "server", naam: "Iets melden bij een loket zonder account, en de eigen pagina van die melding", slot: "Dicht tot de eigenaar het per loket openzet. Een lange willekeurige link, die na het oplossen vanzelf stopt. Grenzen per bezoeker, per dag en op bestanden.",
    risicos: ["link", "invoer", "spam"], adressen: ["/d/melden/:token", "/d/ticket/:token"] },
  { id: "tekenen", deel: "server", naam: "Een stuk ondertekenen en een handtekening nagaan", slot: "Een eigen link per persoon, die verloopt en een wachtwoord kan hebben.", risicos: ["link", "invoer"], adressen: ["/d/tekenen"] },
  { id: "afspraken", deel: "server", naam: "Een afspraak maken of samen een moment kiezen", slot: "Laat alleen vrije tijden zien, en heeft een grens per bezoeker.", risicos: ["link", "spam", "teveel"], adressen: ["/d/afspraak/:token", "/d/boeking/:token", "/d/samen/:token"] },
  { id: "agenda-link", deel: "server", naam: "Een agenda volgen in een ander programma", slot: "Een lange willekeurige link die de gebruiker zelf maakt en kan intrekken.", risicos: ["link"], adressen: ["/ical/:token/agenda.ics"] },
  { id: "ledenmail", deel: "server", naam: "Je afmelden voor nieuws van een vereniging", slot: "Een eigen link per ontvanger. Openen verandert niets; pas na de knop krijgt dat adres geen nieuws meer. De pagina laat verder niets over het lid zien, en heeft een grens per bezoeker.", risicos: ["link"], adressen: ["/d/afmelden/:token"] },
  { id: "keuken", deel: "server", naam: "Het keukenscherm", slot: "Gekoppeld met een code uit de app. Toont alleen wat het gezin koos.", risicos: ["rechten", "toestel"], adressen: ["/d/keuken"] },
  { id: "nabestaanden", deel: "server", naam: "Toegang voor nabestaanden", slot: "Staat uit tot iemand het zelf regelt. Alleen met een code, en pas na een wachttijd waarin die persoon het kan stoppen. De Kluis hoort er niet bij.", risicos: ["account", "rechten"], adressen: ["/d/nabestaanden"] },
  { id: "privacy", deel: "server", naam: "De privacypagina met een formulier voor verzoeken", slot: "Staat uit tot de eigenaar hem aanzet, met een grens per bezoeker.", risicos: ["spam", "invoer"], adressen: ["/d/privacy"] },
  { id: "meekijken", deel: "server", naam: "Een helper laten meekijken", slot: "Alleen met een code die iemand zelf net gaf, voor een paar uur of een dag, en alleen bij wat diegene koos. De helper kan niets veranderen.", risicos: ["aanbieder", "teveel"], adressen: ["/d/meekijken"] },
  { id: "dav", deel: "server", naam: "Agenda, contacten en bestanden voor andere programma's (CalDAV, CardDAV, WebDAV)", slot: "Alleen met een eigen app-wachtwoord. Zonder inloggen zegt de cloud alleen wat hij kan.", risicos: ["account", "invoer"],
    adressen: ["/dav", "/.well-known/caldav", "/.well-known/carddav"] },
  { id: "mailinstellen", deel: "server", naam: "Mailprogramma's stellen zichzelf in", slot: "Geeft alleen de naam van de server en de poorten. Inloggen gaat altijd met een app-wachtwoord.", risicos: ["teveel"],
    adressen: ["/autodiscover", "/mail/config-v1.1.xml", "/mailprogramma/mag", "/.well-known/autoconfig", "/.well-known/client-autoconfig.xml"] },
  { id: "mailbeleid", deel: "server", naam: "Andere mailservers lezen hoe ze mail aan deze cloud bezorgen", slot: "Staat uit tot de eigenaar het klaarzet. Vaste tekst met de naam van de mailserver, en een grens per bezoeker.", risicos: ["teveel", "onderweg"],
    adressen: ["/.well-known/mta-sts.txt"] },
  { id: "andere-cloud", deel: "server", naam: "Delen met een andere cloud", slot: "Staat uit tot iemand het gebruikt. Elke deling heeft een eigen sleutel, en elk verzoek wordt opnieuw nagekeken.", risicos: ["koppeling", "springplank", "invoer"],
    adressen: ["/ocm", "/ocm-provider", "/.well-known/ocm"] },
  { id: "meebeslissen", deel: "server", naam: "Een telefoon die meebeslist bij een storing", slot: "Een eigen sleutel die alleen kan stemmen.", risicos: ["uitval", "sleutels"], adressen: ["/scheids/lijn"] },
  { id: "server-erbij", deel: "server", naam: "Een eigen server die zich bij de cloud aansluit", slot: "Alleen met een code die de eigenaar net maakte. Hij laat één server toe en verloopt na twee uur.", risicos: ["sleutels", "gehackt"], adressen: ["/api/aansluiten"] },
  { id: "kastje-erbij", deel: "server", naam: "Een kastje thuis dat zich aanmeldt, zegt hoe het gaat en de versleutelde kopie ophaalt", slot: "Aanmelden kan alleen met een code die de eigenaar net maakte: voor één kastje, tien minuten geldig. Daarna heeft het kastje een eigen geheim. Bij de kopie mag het pas als de eigenaar dat met zijn wachtwoord kiest, en intrekken werkt meteen. Een grens per bezoeker.", risicos: ["sleutels", "invoer", "schijf"], adressen: ["/api/thuiskastje"] },
  { id: "vangithub", deel: "server", naam: "Onderhoud vanaf GitHub", slot: "Alleen met een verklaring van GitHub zelf of met een bewijs van de hoofdsleutel.", risicos: ["bouwstraat", "sleutels"], adressen: ["/api/onderhoud/github", "/api/beheer/extra-backup"] },

  // Een kastje thuis (kastje/LEESMIJ.md), zolang er nog geen cloud op staat. Daarna gelden de adressen hierboven.
  { id: "kastje-begin", deel: "kastje", naam: "De eerste start van een kastje thuis", slot: "Alleen op je eigen netwerk, en alleen zolang het kastje leeg is. Wie het invult is de eigenaar. Een back-up terugzetten kan alleen met de herstelsleutel. Een leeg kastje neemt hier ook de code aan waarmee het bij een cloud gaat horen die er al is (/kastje/aanmelden): dan belt het die cloud zelf, met een gewoon geldig certificaat, en daarna neemt het niets meer aan.", risicos: ["account", "invoer"],
    adressen: ["*", "/healthz", "/api/kastje", "/taal/kies/:taal"] },

  // De Dienst
  { id: "dienst-pagina", deel: "dienst", naam: "De openbare pagina's van een aanbieder", slot: "Vaste tekst, zonder gegevens van klanten. De wachtlijst en het herroepen hebben een grens per bezoeker.", risicos: ["invoer", "spam"],
    adressen: ["/voorwaarden", "/privacy", "/verwerkersovereenkomst", "/storingen", "/wachtlijst", "/uitnodiging/:code", "/herroepen", "/betaald", "/oordeel/:id/:code", "/taal/kies/:taal", "/.well-known/security.txt", "/v1/info", "/v1/brand", "/v1/juridisch", "/v1/status", "/v1/domains/check", "/v1/invite/:code"] },
  { id: "dienst-inloggen", deel: "dienst", naam: "Inloggen als klant of als medewerker", slot: "Een code per mail, en voor medewerkers altijd een tweede stap.", risicos: ["account", "aanbieder"], adressen: ["/v1/auth", "/v1/admin/auth", "/beheer"] },
  { id: "dienst-cloud", deel: "dienst", naam: "Vragen van de clouds van klanten", slot: "Elke cloud heeft een eigen sleutel, die alleen bij zijn eigen bestelling, servers en domeinnaam kan.", risicos: ["aanbieder", "sleutels"], adressen: ["/v1/orders/:id", "/v1/servers", "/v1/desec"] },
  { id: "dienst-terug", deel: "dienst", naam: "Terugkomen van betalen of van inloggen bij Google of Microsoft", slot: "Een bericht over een betaling wordt nooit geloofd: de Dienst vraagt het zelf na.", risicos: ["koppeling", "aanbieder"], adressen: ["/v1/mollie/webhook", "/google/terug", "/microsoft/terug"] },

  // De gratis-adressendienst
  { id: "adressen", deel: "adressen", naam: "Is een gratis adres nog vrij", slot: "Alleen een aanbieder met een geregistreerde sleutel kan een adres vastleggen.", risicos: ["invoer", "uitval"], adressen: ["/v1/info", "/v1/naam/:label"] },
];

/** Poorten die op een server open staan. `soort` = welke servers. */
export const POORTEN = [
  { poort: 25, soort: "data", naam: "Mail van andere mailservers", slot: "Alleen voor adressen in deze cloud. Geeft nooit iets door aan een ander.", risicos: ["bestand", "spam", "uitval"] },
  { poort: 80, soort: "data", naam: "Doorsturen naar het beveiligde adres, en certificaten ophalen", slot: "Stuurt alleen door.", risicos: ["onderweg"] },
  { poort: 443, soort: "data", naam: "De app, de webapp en alles van hierboven", slot: "Versleuteld (TLS 1.2 of 1.3).", risicos: ["invoer", "onderweg", "uitval"] },
  { poort: 465, soort: "data", naam: "Versturen met een mailprogramma", slot: "Versleuteld, alleen na inloggen met een app-wachtwoord.", risicos: ["account", "spam"] },
  { poort: 993, soort: "data", naam: "Mail lezen met een mailprogramma", slot: "Versleuteld, alleen na inloggen met een app-wachtwoord.", risicos: ["account", "uitval"] },
  { poort: 7946, soort: "alle", naam: "Verkeer tussen de servers van één cloud, en met Beheer", slot: "Elk bericht is versleuteld met een sleutel van deze cloud. Al het andere wordt niet gelezen.", risicos: ["onderweg", "gehackt"] },
];

/** Wat de Android-app van het toestel mag vragen. Zonder ja van de gebruiker doet de app het zonder. */
export const TOESTEMMINGEN = [
  { id: "app-netwerk", naam: "Internet en je eigen netwerk", waarvoor: "Je cloud bereiken, ook als hij thuis staat.", risicos: ["onderweg"], rechten: ["INTERNET", "ACCESS_NETWORK_STATE", "ACCESS_LOCAL_NETWORK"] },
  { id: "app-fotos", naam: "Foto's en video's", waarvoor: "Een kopie in je cloud zetten.", risicos: ["teveel", "toestel"], rechten: ["READ_MEDIA_IMAGES", "READ_MEDIA_VIDEO", "READ_MEDIA_VISUAL_USER_SELECTED", "READ_EXTERNAL_STORAGE", "ACCESS_MEDIA_LOCATION"] },
  { id: "app-agenda", naam: "Agenda en contacten", waarvoor: "Gelijk houden met je cloud.", risicos: ["teveel", "toestel"], rechten: ["READ_CALENDAR", "WRITE_CALENDAR", "READ_CONTACTS", "WRITE_CONTACTS", "READ_SYNC_SETTINGS", "WRITE_SYNC_SETTINGS"] },
  { id: "app-meldingen", naam: "Meldingen, wekkers en werken op de achtergrond", waarvoor: "Herinneringen op tijd, afspelen en foto's versturen terwijl de app dicht is.", risicos: ["teveel"],
    rechten: ["POST_NOTIFICATIONS", "FOREGROUND_SERVICE", "FOREGROUND_SERVICE_MEDIA_PLAYBACK", "FOREGROUND_SERVICE_SPECIAL_USE", "REQUEST_IGNORE_BATTERY_OPTIMIZATIONS", "RECEIVE_BOOT_COMPLETED", "WAKE_LOCK", "VIBRATE", "SCHEDULE_EXACT_ALARM", "USE_EXACT_ALARM"] },
  { id: "app-slot", naam: "Vingerafdruk of gezicht", waarvoor: "De app en de Kluis openen.", risicos: ["toestel", "account"], rechten: ["USE_BIOMETRIC"] },
  { id: "app-geluid", naam: "Microfoon", waarvoor: "Tegen de assistent praten, iets inspreken en bellen met beeld.", risicos: ["teveel"], rechten: ["RECORD_AUDIO", "MODIFY_AUDIO_SETTINGS"] },
  { id: "app-plek", naam: "Waar je bent", waarvoor: "Alleen als je het zelf kiest, bijvoorbeeld voor de kaart.", risicos: ["teveel"], rechten: ["ACCESS_COARSE_LOCATION", "ACCESS_FINE_LOCATION"] },
  { id: "app-bijwerken", naam: "De app bijwerken", waarvoor: "Een nieuwe versie van Eigen Cloud installeren, alleen met onze handtekening.", risicos: ["valse-versie", "updates"], rechten: ["REQUEST_INSTALL_PACKAGES", "UPDATE_PACKAGES_WITHOUT_USER_ACTION"] },
];

/** Delen van de Android-app die een andere app op het toestel kan aanroepen. */
export const APPDELEN = [
  { id: "app-openen", naam: "De app openen, of iets openen met de app", slot: "Een link van buiten kan een scherm openen, maar niets doen zonder dat je het zelf bevestigt.", risicos: ["bestand", "invoer"], delen: ["MainActivity", "OpenActivity"] },
  { id: "app-delen", naam: "Iets naar de app delen", slot: "Je ziet eerst wat er gedeeld wordt en waar het heen gaat.", risicos: ["bestand"], delen: ["ShareActivity", "ShareFiles", "ShareLink"] },
  { id: "app-bewaarplek", naam: "Een plek waar andere apps hun back-up neerzetten", slot: "Staat uit tot je het aanzet. Een app ziet alleen de map die jij hem geeft.", risicos: ["koppeling", "teveel"], delen: ["Bewaarplek"] },
  { id: "app-push", naam: "Meldingen ontvangen via een andere app", slot: "De inhoud is versleuteld voor dit toestel.", risicos: ["teveel", "invoer"], delen: ["PushReceiver", "PushRaiseService"] },
  { id: "app-systeem", naam: "Widgets, en contacten en agenda in het account van Android", slot: "Gemaakt voor Android en het beginscherm, en alleen voor onze eigen widgets en ons eigen account.", risicos: ["toestel"], delen: ["WidgetKeuze", "AccountService", "ContactsSyncService"] },
];
