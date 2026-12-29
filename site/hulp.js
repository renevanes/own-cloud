// De indeling van de hulp op de site (scripts/hulp.ts): welke pagina's er zijn, in welke groep, en waar ze over gaan. Uitleg: site/LEESMIJ.md.
// Een app die je bij Meer kunt toevoegen hoeft hier niet bij: die krijgt vanzelf een pagina, met de tekst waarmee hij zich op de server aanmeldt. Zijn
// naam in `apps` zet hem in een andere groep dan "Nog meer apps". Heeft een pagina geen `intro`, dan komt die van de app zelf (web/shared/basisapps.js).
export default {
  groepen: [
    { naam: "Beginnen", over: "De eerste keer, en je spullen meenemen", paginas: [
      { id: "beginnen", naam: "De eerste stappen", intro: "Van je uitnodiging tot een cloud waar alles in staat." },
      { id: "inloggen", naam: "Inloggen", intro: "Lukt inloggen niet, of wil je het sneller of veiliger? Dit zijn de manieren." },
      { id: "overstappen", naam: "Overstappen", intro: "Haal je mail, foto's, agenda en bestanden van een andere dienst hierheen. Bij de oude dienst blijft alles staan." },
      { id: "telefoon", naam: "De app op je telefoon", intro: "De app zet je foto's vanzelf in je cloud en houdt je agenda en contacten bij." },
      { id: "apps", naam: "Apps toevoegen", intro: "Bij Meer staan al je apps. Je voegt toe wat je gebruikt, de rest blijft uit beeld." },
      { id: "zoeken", naam: "Zoeken", intro: "Eén zoekbalk voor alles: mail, foto's, bestanden, afspraken en ook elke instelling." },
      { id: "woorden", naam: "Moeilijke woorden", intro: "Woorden die je in de app tegenkomt, in één of twee zinnen uitgelegd." },
    ] },
    { naam: "Elke dag", over: "Mail, agenda, foto's en bestanden", paginas: [
      { id: "vandaag", naam: "Vandaag" }, { id: "mail", naam: "Mail" }, { id: "agenda", naam: "Agenda" }, { id: "fotos", naam: "Foto's" }, { id: "bestanden", naam: "Bestanden" }, { id: "taken", naam: "Taken" },
      { id: "notities", naam: "Notities" }, { id: "contacten", naam: "Contacten" }, { id: "assistent", naam: "Assistent" },
    ] },
    { naam: "Op slot", over: "Papieren en wachtwoorden die niemand anders mag zien", paginas: [{ id: "kluis", naam: "Kluis" }], apps: ["wachtwoorden", "authenticator", "stamgegevens", "formulieren", "id-kopie"] },
    { naam: "Thuis en werk", over: "Voor je gezin, je klanten en je team", paginas: [
      { id: "delen", naam: "Delen en samenwerken", intro: "Met huisgenoten, met iemand zonder account of met een andere cloud: jij kiest wat iemand mag en hoe lang." },
      { id: "omgevingen", naam: "Werk en privé apart", intro: "Met omgevingen hou je werk en privé uit elkaar in één cloud. Je wisselt met één tik." },
    ], apps: ["thuis", "werk", "team", "chat", "rooster", "onkosten", "tekenen", "vragenlijsten", "papieren"] },
    { naam: "Zoals jij het wilt", over: "Weergave, meldingen en koppelingen", paginas: [
      { id: "account", naam: "Je account", intro: "Je naam en wachtwoord, en wie iets namens jou mag doen." },
      { id: "weergave", naam: "Weergave en indeling", intro: "Kleuren, letters, knoppen en het scherm waarmee je begint." },
      { id: "meldingen", naam: "Meldingen", intro: "Per soort kies je of je iets hoort, waar en wanneer." },
      { id: "koppelen", naam: "Koppelen en automatiseren", intro: "Laat vaste dingen vanzelf gebeuren en verbind je cloud met andere programma's." },
      { id: "opslag", naam: "Opslag en terughalen", intro: "Iets kwijt? Vaak staat het er nog. Hier lees je waar, en hoe je ruimte maakt." },
    ] },
    { naam: "Veilig", over: "Je account, je toestellen en je gegevens", paginas: [
      { id: "beveiliging", naam: "Beveiliging", intro: "Met een tweede inlogstap is alleen je wachtwoord niet genoeg. Een kwijtgeraakt toestel sluit je zelf af." },
      { id: "zekerheid", naam: "Waar alles staat", intro: "Een tekening van je servers en back-ups, met wat er gebeurt als er een uitvalt." },
      { id: "problemen", naam: "Als er iets niet werkt", intro: "Kijk eerst of het aan je verbinding ligt. Daarna help je jezelf of een ander met één knop op weg." },
    ] },
    { naam: "Je cloud beheren", over: "Mensen, servers, kosten en onderhoud", beheer: true, paginas: [
      { id: "cloud", naam: "Mijn cloud", intro: "Alles voor wie de cloud beheert staat bij elkaar: kosten, mensen, servers en back-ups." },
      { id: "mensen", naam: "Mensen in je cloud", intro: "Voeg huisgenoten, collega's of gasten toe. Ieder heeft een eigen account dat de anderen niet zien." },
      { id: "regels", naam: "Regels en toegang", intro: "Leg vast wat iedereen mag of moet, en zie wie waar bij kan." },
      { id: "inrichten", naam: "Inrichten en huisstijl", intro: "Kies waarvoor je de cloud gebruikt en geef hem je eigen naam, logo en kleur." },
      { id: "domein", naam: "Domein en mail", intro: "Mail op je eigen adres, met je eigen domeinnaam." },
      { id: "servers", naam: "Servers en aanbieders", intro: "Waar je cloud draait, op hoeveel servers en bij welk bedrijf. Je past het aan terwijl alles doorwerkt." },
      { id: "onderhoud", naam: "Onderhoud en back-ups", intro: "Je cloud werkt zichzelf bij, maakt back-ups en test of ze werken. Jij kijkt mee en grijpt in als je wilt." },
      { id: "kosten", naam: "Kosten", intro: "Wat je cloud per maand kost, per aanbieder, met een budget dat je zelf kiest." },
    ] },
    { naam: "Nog meer apps", over: "Van pdf's bewerken tot lezen", rest: true, paginas: [] },
    { naam: "Extra's voor je eigen cloud", over: "Kleine apps in een cloud die je zelf beheert", rest: "prive", paginas: [] },
  ],
  /** Kopjes in een lange lijst, per deel van het adres in de app ("#werk/klanten"). Wat nergens bij hoort staat onder Algemeen. */
  kopjes: {
    werk: [["Klanten en opdrachten", ["klanten"]], ["Uren en ritten", ["uren", "week", "ritten"]], ["Offertes en facturen", ["offertes", "facturen", "herhalen", "bank"]], ["Bestellen via je website", ["bestelformulieren", "bestellingen"]], ["Kosten en inkoop", ["inkoop", "abonnementen"]], ["Boekhouder en btw", ["geld", "btw", "jaar"]]],
  },
  /** Losse zinnen op de pagina's. */
  zin: {
    titel: "Hulp bij Eigen Cloud", inleiding: "Uitleg per app en per onderwerp. Zoek op wat je wilt doen, of kies hieronder.",
    zoek: "Waar zoek je hulp bij?", voorbeeld: "Bijvoorbeeld foto terughalen", niets: "Niets gevonden. Probeer een ander woord, of kies hieronder een onderwerp.",
    gevonden: "Gevonden", hoe: "Hoe doe ik dat?", instellen: "Wat je kunt instellen", gegevens: "Waar staan je gegevens?", kan: "Wat je ermee doet", ook: "Ook in dit deel",
    beheer: "Voor wie de cloud beheert", app: "In de app", hulp: "Hulp", instellingen: "Instellingen van {0}", filmpjes: "Korte filmpjes", filmpjes_uitleg: "Elk filmpje laat één ding zien, stap voor stap. Ze zijn gemaakt met verzonnen gegevens.",
    toevoegen: "Staat deze app nog niet in je cloud? Open Meer, zoek hem op en kies Toevoegen.", toevoegen_niet: "Vind je hem niet, vraag het dan aan wie je cloud beheert.",
    niet_gevonden: "Deze pagina is er niet", niet_gevonden_uitleg: "Misschien is hij verhuisd. In de hulp vind je alle onderwerpen.", naar_hulp: "Naar de hulp",
    stappen: "Stap voor stap", overig: "Algemeen",
  },
};
