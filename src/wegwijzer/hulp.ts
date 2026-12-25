// taal: niet vertalen (elke regel staat hier al in beide talen, met zoekwoorden)
/**
 * Wat je in de app kunt doen zonder dat er een eigen instelling voor is: een knop in een bericht of een venster. Instellingen en
 * schermen staan hier niet: die leest lezen.ts uit de schermen zelf. Zet hier een regel bij als iets een eigen naam heeft en
 * iemand kan vragen "hoe doe ik dat?". Elke regel heeft een titel, waar je het vindt, en andere woorden ervoor.
 */
export interface Hulp { naar: string; nl: [titel: string, uitleg: string]; en: [titel: string, uitleg: string]; woorden?: string }

export const HULP: Hulp[] = [
  { naar: "#mail", nl: ["Mail later versturen", "Open een nieuw bericht en tik op het klokje naast Versturen."], en: ["Send mail later", "Open a new message and tap the clock next to Send."], woorden: "inplannen uitstellen schedule" },
  { naar: "#mail", nl: ["Mail later terugzien", "Open het bericht en tik op het klokje. Het verdwijnt uit je inbox en komt dan bovenaan terug."], en: ["Snooze mail", "Open the message and tap the clock. It leaves your inbox and comes back on top later."], woorden: "snoozen uitstellen sluimeren" },
  { naar: "#mail", nl: ["Mailregels", "Kies in Mail onder de mappen voor Mailregels. Zo sorteer je nieuwe mail vanzelf."], en: ["Mail rules", "In Mail, choose Mail rules below the folders. They sort new mail for you."], woorden: "filter filteren sorteren blokkeren automatisch map" },
  { naar: "#mail", nl: ["Vaste antwoorden", "Open een nieuw bericht en kies Vaste antwoorden."], en: ["Saved replies", "Open a new message and choose Saved replies."], woorden: "sjabloon sjablonen template templates standaardtekst" },
  { naar: "#mail", nl: ["Concepten en Postvak uit", "Kies in Mail onder de mappen voor Concepten of Postvak uit."], en: ["Drafts and Outbox", "In Mail, choose Drafts or Outbox below the folders."], woorden: "niet verstuurd bewaard bericht" },
  { naar: "#mail", nl: ["Labels voor je mail", "Open een bericht en kies Label. Met Beheren naast Labels wijzig of verwijder je ze."], en: ["Labels for your mail", "Open a message and choose Label. Use Manage next to Labels to change or delete them."], woorden: "etiket kleur categorie" },
  { naar: "#agenda", nl: ["Gasten uitnodigen voor een afspraak", "Open de afspraak en vul bij Gasten de mailadressen in."], en: ["Invite guests to an event", "Open the event and enter the email addresses under Guests."], woorden: "uitnodiging uitnodigen vergadering deelnemers" },
  { naar: "#mail", nl: ["Nieuwsbrieven afmelden", "Open Mail, dan het menu en Nieuwsbrieven. Of tik op Afmelden boven een geopende nieuwsbrief."], en: ["Unsubscribe from newsletters", "Open Mail, then the menu and Newsletters. Or tap Unsubscribe above an open newsletter."], woorden: "uitschrijven unsubscribe reclame opruimen" },
  { naar: "#mail", nl: ["Een wegwerpadres maken", "Open Mail, dan het menu en Wegwerpadressen. Je krijgt een eigen adres per winkel of site, dat je los kunt uitzetten."], en: ["Create a disposable address", "Open Mail, then the menu and Disposable addresses. You get a separate address per shop or site that you can turn off."], woorden: "alias hide my email tijdelijk mailadres masker" },
  { naar: "#mail", nl: ["Zoeken in mail met filters", "Tik in Mail naast de zoekbalk op Zoeken met filters: op afzender, periode, bijlage of ongelezen."], en: ["Search mail with filters", "In Mail, tap Search with filters next to the search bar: by sender, period, attachment or unread."] },
  { naar: "#mail", nl: ["Een mail afdrukken", "Open het bericht, open de gegevens van de afzender en kies Afdrukken. Je kunt hem ook als pdf bewaren."], en: ["Print an email", "Open the message, open the sender details and choose Print. You can also save it as a PDF."] },
  { naar: "#contacten", nl: ["Een groep mensen in één keer mailen", "Zet bij een contact een groep, zoals Familie. Tik in Contacten op die groep en dan op Groep mailen, of typ de naam van de groep bij Aan."], en: ["Email a group of people at once", "Give a contact a group, such as Family. In Contacts, tap that group and then Email group, or type the group name in To."], woorden: "distributielijst mailinglijst" },
  { naar: "#contacten", nl: ["Contacten delen met je gezin of collega's", "Kies in Contacten Adresboek en geef het een naam, zoals Gezin. Kies daarna Delen en wijzigen. Wie het aanneemt, ziet dezelfde contacten, ook op de telefoon."], en: ["Share contacts with your family or colleagues", "In Contacts, choose Address book and give it a name, such as Family. Then choose Share and edit. Anyone who accepts sees the same contacts, also on their phone."], woorden: "adresboek gezamenlijk familie samen" },
  { naar: "#agenda", nl: ["Eén keer uit een reeks wijzigen", "Open die ene afspraak, wijzig hem en kies bij Opslaan voor Alleen deze keer."], en: ["Change one occurrence of a series", "Open that one event, change it and choose Only this one when saving."] },
  { naar: "#mail", nl: ["Een afzender blokkeren", "Open een bericht, tik op de naam van de afzender en kies Afzender blokkeren."], en: ["Block a sender", "Open a message, tap the sender's name and choose Block sender."], woorden: "geblokkeerd blokkade lastig ongewenst" },
  { naar: "#agenda", nl: ["Anderen zelf een afspraak laten kiezen", "Open Agenda, kies Agenda's en dan Anderen een moment laten kiezen. Je krijgt een link die je kunt doorsturen."], en: ["Let others pick an appointment", "Open Calendar, choose Calendars and then Let others pick a time. You get a link you can pass on."], woorden: "boeken boekingspagina calendly planner datum prikken bookings" },
  { naar: "#agenda", nl: ["Een agenda volgen", "Open Agenda, kies Agenda's en dan Agenda volgen. Je kunt schoolvakanties, feestdagen en de agenda van een club of school toevoegen."], en: ["Follow a calendar", "Open Calendar, choose Calendars and then Follow a calendar. You can add school holidays, public holidays and the calendar of a club or school."], woorden: "abonneren ical ics webcal schoolvakantie feestdag verjaardag sportclub" },
  { naar: "#agenda", nl: ["Een agenda delen", "Open Agenda, kies Agenda's en dan de drie puntjes bij de agenda."], en: ["Share a calendar", "Open Calendar, choose Calendars and then the three dots next to the calendar."], woorden: "gezin familie samen" },
  { naar: "#fotos", nl: ["Een album delen", "Open Foto's, kies Albums, open het album en kies Delen."], en: ["Share an album", "Open Photos, choose Albums, open the album and choose Share."], woorden: "gezin familie samen foto" },
  { naar: "#fotos", nl: ["Een album delen met een link", "Open Foto's, kies Albums, open het album, kies Delen en dan Met een link. Zo kan ook iemand zonder account kijken."], en: ["Share an album with a link", "Open Photos, choose Albums, open the album, choose Share and then With a link. That way someone without an account can look too."], woorden: "deellink link sturen openbaar foto's" },
  { naar: "#fotos", nl: ["Een foto bewerken", "Open de foto en tik op de schuifjes bovenin. Bijsnijden, draaien, spiegelen en lichter maken kan; met Origineel zet je alles terug."], en: ["Edit a photo", "Open the photo and tap the sliders at the top. You can crop, rotate, mirror and brighten it; Original puts everything back."], woorden: "bijsnijden croppen draaien roteren spiegelen licht helderheid contrast kleur filter crop rotate" },
  { naar: "#instellingen/telefoon", nl: ["Mappen kiezen voor de back-up van je foto's", "Open de app op je telefoon, ga naar Telefoon bij Instellingen en kies Mappen en ruimte. Bij Mappen kiezen haal je het vinkje weg bij wat niet mee hoeft, zoals schermafdrukken."], en: ["Choose folders for your photo backup", "Open the app on your phone, go to Phone under Settings and choose Folders and space. Under Choose folders, untick what doesn't need to be backed up, such as screenshots."], woorden: "whatsapp screenshots schermafdrukken map overslaan folder exclude" },
  { naar: "#instellingen/telefoon", nl: ["Foto's van je telefoon halen die al in je cloud staan", "Open de app op je telefoon, ga naar Telefoon bij Instellingen en kies Mappen en ruimte. Ruimte vrijmaken controleert eerst of je foto's echt in je cloud staan en vraagt het je daarna."], en: ["Remove photos from your phone that are already in your cloud", "Open the app on your phone, go to Phone under Settings and choose Folders and space. Free up space first checks that your photos are really in your cloud and then asks you."], woorden: "telefoon vol opruimen ruimte vrijmaken free up space verwijderen" },
  { naar: "#fotos", nl: ["Personen in je foto's herkennen", "Open Foto's en kies Personen. Daar zet je het aan of uit en geef je gezichten een naam."], en: ["Recognise people in your photos", "Open Photos and choose People. There you turn it on or off and name faces."], woorden: "gezicht gezichten gezichtsherkenning faces" },
  { naar: "#fotos", nl: ["Foto's zoeken op wat erop staat", "Typ bij Foto's in het zoekveld wat je zoekt, zoals strand of taart. De eigenaar zet dit eerst aan met het tandwiel bij Foto's."], en: ["Search photos by what they show", "In Photos, type what you're looking for in the search field, such as beach or cake. The owner turns this on first with the gear in Photos."], woorden: "zoeken inhoud herkennen strand hond" },
  { naar: "#fotos", nl: ["Foto's op de kaart", "Open Foto's en kies Kaart."], en: ["Photos on the map", "Open Photos and choose Map."], woorden: "locatie plaats" },
  { naar: "#bestanden", nl: ["Een bestand of map delen", "Open Bestanden en kies de drie puntjes. Delen kan met iemand in je cloud, of met een link voor iemand daarbuiten."], en: ["Share a file or folder", "Open Files and choose the three dots. Share with someone in your cloud, or with a link for someone outside it."], woorden: "deellink link sturen" },
  { naar: "#bestanden", nl: ["Bestanden ontvangen van een ander", "Open Bestanden, kies de drie puntjes bij een map, dan Delen en Bestanden ontvangen. Je krijgt een link waarmee een ander, ook zonder account, bestanden in die map zet."], en: ["Receive files from someone else", "Open Files, choose the three dots next to a folder, then Share and Receive files. You get a link someone else can use to put files in that folder, even without an account."], woorden: "uploadlink aanleveren opsturen toesturen verzoek inzamelen file request upload" },
  { naar: "#bestanden/prullenbak", nl: ["Verwijderde bestanden terughalen", "Open Bestanden en tik op de prullenbak. Bestanden blijven daar 30 dagen."], en: ["Get back deleted files", "Open Files and tap the trash. Files stay there for 30 days."], woorden: "prullenbak herstellen weg kwijt undelete" },
  { naar: "#bestanden", nl: ["Een Word- of Excel-bestand bewerken", "Open het bestand bij Bestanden en tik op Bewerken. Je wijzigingen staan er pas in als je op Opslaan tikt."], en: ["Edit a Word or Excel file", "Open the file in Files and tap Edit. Your changes are only stored once you tap Save."], woorden: "docx xlsx document rekenblad spreadsheet tekst wijzigen office" },
  { naar: "#bestanden", nl: ["Een nieuw document maken", "Open Bestanden en tik op Nieuw. Kies een map, document, rekenblad of tekst."], en: ["Create a new document", "Open Files and tap New. Choose a folder, document, spreadsheet or text."], woorden: "word excel brief rekenblad map aanmaken" },
  { naar: "#bestanden", nl: ["Een oude versie van een bestand terugzetten", "Open Bestanden, kies de drie puntjes bij het bestand en dan Oude versies. Daar upload je ook een nieuwe versie. Oude versies blijven 30 dagen."], en: ["Restore an old version of a file", "Open Files, choose the three dots next to the file and then Old versions. You can also upload a new version there. Old versions stay for 30 days."], woorden: "vorige versie versiegeschiedenis overschreven vervangen history previous" },
  { naar: "#bestanden", nl: ["Papier scannen", "Open Bestanden en kies Scannen. Je krijgt een pdf waarin je kunt zoeken."], en: ["Scan paper", "Open Files and choose Scan. You get a pdf you can search."], woorden: "scan scanner document pdf bon brief inscannen" },
  { naar: "#vandaag", nl: ["Widgets op je beginscherm", "Houd op je Android-telefoon een lege plek van het beginscherm ingedrukt, kies Widgets en dan Eigen Cloud. Er is er een voor je agenda en een voor je taken."], en: ["Widgets on your home screen", "On your Android phone, press and hold an empty spot on the home screen, choose Widgets and then Eigen Cloud. There is one for your calendar and one for your tasks."], woorden: "widget" },
  { naar: "#vandaag", nl: ["Snel een afspraak of taak toevoegen", "Typ op Vandaag een gewone zin, zoals: morgen 15 uur tandarts."], en: ["Quickly add an event or task", "On Today, type a plain sentence such as: dentist tomorrow at 3pm."], woorden: "nieuw invoeren" },
  { naar: "#taken", nl: ["Een taak met herinnering", "Open de taak. Daar kies je de datum, de herinnering en of hij terugkomt."], en: ["A task with a reminder", "Open the task. There you choose the date, the reminder and whether it repeats."], woorden: "herhalen wekker alarm" },
  { naar: "#taken", nl: ["Een taak aan iemand geven", "Deel eerst de lijst, met wijzigen erbij. Open dan de taak en kies bij Voor wie hem doet. Diegene krijgt een melding."], en: ["Give a task to someone", "Share the list first, with permission to edit. Then open the task and choose who does it under For. That person gets a notification."], woorden: "toewijzen verdelen delegeren collega assign delegate" },
  { naar: "#taken", nl: ["Taken als bord", "Kies in Taken een lijst en tik op het bord naast de naam. Je schuift een taak met de pijltjes van Te doen naar Klaar."], en: ["Tasks as a board", "In Tasks, choose a list and tap the board next to its name. Use the arrows to move a task from To do to Done."], woorden: "kanban kolommen project trello planning board" },
  { naar: "#taken", nl: ["Een takenlijst delen", "Open Taken, kies de lijst, tik op het potlood en kies Delen. Samen afvinken kan dan, bijvoorbeeld voor boodschappen."], en: ["Share a task list", "Open Tasks, choose the list, tap the pencil and choose Share. You can then tick things off together, for example groceries."], woorden: "gezin familie samen boodschappen boodschappenlijst lijstje huisgenoot" },
  { naar: "#notities", nl: ["Een notitie delen", "Open de notitie en tik op Delen. Je kiest of de ander alleen kijkt of mee schrijft."], en: ["Share a note", "Open the note and tap Share. You choose whether the other person only views it or writes along."], woorden: "gezin familie samen schrijven" },
  { naar: "#vandaag", nl: ["Vegen in de app", "Veeg vanaf de rand van je telefoon om één stap terug te gaan. Trek een lijst omlaag om te verversen, veeg opzij door foto's en door de maanden in Agenda, en veeg een foto omlaag om hem te sluiten."], en: ["Swiping in the app", "Swipe from the edge of your phone to go back one step. Pull a list down to refresh, swipe sideways through photos and through the months in Calendar, and swipe a photo down to close it."], woorden: "swipen swipe gebaren gestures terug terugknop back refresh verversen" },
  { naar: "#instellingen/indeling", nl: ["De knoppen in de balk zelf kiezen", "Houd de balk ingedrukt (op de computer: klik met de rechtermuisknop), of open Indeling bij Instellingen. Sleep, haal weg of voeg toe."], en: ["Choose the buttons in the bar yourself", "Press and hold the bar (on a computer: right-click it), or open Layout in Settings. Drag, remove or add."], woorden: "indeling aanpassen personaliseren menu volgorde verplaatsen verbergen interface layout customise customize personalise reorder" },
  { naar: "#instellingen/indeling", nl: ["Vandaag zelf indelen", "Tik op het potlood bovenaan Vandaag. Kies welke blokken er staan en in welke volgorde, ook je notities en nieuwste foto's."], en: ["Arrange Today yourself", "Tap the pencil at the top of Today. Choose which blocks are there and in what order, including your notes and latest photos."], woorden: "blokken dashboard beginscherm startscherm aanpassen personaliseren home customise" },
  { naar: "#instellingen/uitbreidingen", nl: ["Een extra onderdeel aanzetten", "Open Meer, Uitbreidingen. Zet aan wat je wilt gebruiken; wat uit staat neemt geen ruimte in en je gegevens blijven bewaard."], en: [
    "Turn on an extra part", "Open More, Extensions. Turn on what you want to use; what is off takes no room and your data is kept."] },
  { naar: "#instellingen/opslaggebruik", nl: ["Ruimte vrijmaken", "Open Meer, Instellingen, Opslag en gegevens, Opslag. Daar leeg je prullenbakken, gooi je dubbele bestanden weg en zie je de grootste mail, foto's en bestanden."], en: ["Free up space", "Open More, Settings, Storage and data, Storage. There you empty the trash, remove duplicate files and see the largest mail, photos and files."], woorden: "opschonen opruimen vol schijf duplicaten dubbel cleanup comprimeren compressie inpakken kleiner" },
  { naar: "/kluis/", nl: ["Kluis", "Bestanden en notities die alleen jij kunt openen. Ze zijn op je eigen toestel versleuteld. Zoeken en de assistent kunnen er daarom niet in kijken."], en: ["Vault", "Files and notes only you can open. They are encrypted on your own device, so search and the assistant can't look inside."], woorden: "geheim versleuteld wachtwoorden pincode gevoelig" },
  { naar: "#instellingen/uitbreidingen", nl: ["Pakketten volgen", "Zet Pakketten aan bij Uitbreidingen. Je cloud vindt ze dan in je mail en meldt wanneer ze komen."], en: ["Track parcels", "Turn on Parcels under Extensions. Your cloud then finds them in your mail and tells you when they arrive."], woorden: "postnl dhl dpd gls bezorging track trace zending" },
  { naar: "#instellingen/uitbreidingen", nl: ["Onthouden waar je auto staat", "Zet Mijn auto aan bij Uitbreidingen. Je krijgt ook een melding voordat je parkeertijd om is."], en: ["Remember where you parked", "Turn on My car under Extensions. You also get a notification before your parking time runs out."], woorden: "parkeren parkeerplek garage parking" },
  { naar: "#instellingen/uitbreidingen", nl: ["Een link nakijken voordat je hem opent", "Zet Veilig openen aan bij Uitbreidingen en plak daar de link of het bericht."], en: ["Check a link before you open it", "Turn on Safe opening under Extensions and paste the link or message there."], woorden: "phishing oplichting nep verdacht scam" },
  { naar: "#instellingen/uitbreidingen", nl: ["Tekst van je telefoon naar je computer", "Zet Klembord delen aan bij Uitbreidingen. Wat je op het ene toestel klaarzet, plak je op het andere."], en: ["Text from your phone to your computer", "Turn on Share clipboard under Extensions. What you put ready on one device you paste on the other."], woorden: "kopieren plakken clipboard overzetten" },
  { naar: "#instellingen/uitbreidingen", nl: ["Een gesprek laten uitschrijven", "Zet Gesprekken uitschrijven aan bij Uitbreidingen. Neem daarna een gesprek op of kies een opname."], en: ["Have a conversation transcribed", "Turn on Transcribe conversations under Extensions. Then record a conversation or choose a recording."], woorden: "transcriptie transcriberen opname spraak naar tekst memo transcript speech to text voice" },
];

/** Woorden die in de app hetzelfde betekenen, in beide talen. Zoeken op het ene woord vindt ook het andere. */
export const ZELFDE: string[][] = `
melding meldingen notificatie notificaties notification pushbericht push seintje waarschuwing
geluid stil stilte niet-storen dnd mute dempen nachtstand
wachtwoord password pincode toegangscode
inloggen aanmelden login signin sessie
uitloggen afmelden logout signout
tweestapsverificatie tweede-inlogstap 2fa mfa authenticator otp inlogcode herstelcode
passkey vingerafdruk gezichtsherkenning biometrie fingerprint
slot ontgrendelen vergrendelen vergrendeling schermslot unlock lock applock
beveiliging veiligheid security veilig privacy
donker dark nachtmodus darkmode zwart thema theme licht kleur kleuren uiterlijk weergave
tekstgrootte lettergrootte lettertype font letters groter
taal language engels nederlands english dutch vertalen
back-up backup reservekopie veiligheidskopie
herstellen terugzetten terughalen restore tijdmachine
opslag ruimte schijfruimte geheugen limiet quota storage
gebruiker gebruikers gezinslid familielid lid user account
gezin familie family
ontbreekt mist missen ontbrekend missing
verhuizen overstappen migreren overzetten importeren import overhalen
exporteren export downloaden meenemen
handtekening signature ondertekening
afwezigheid vakantie out-of-office afwezig vacation autoreply
postvak mailbox inbox postbus
adres e-mailadres mailadres alias
spam ongewenst junk reclame phishing
kosten geld prijs budget betalen factuur abonnement
server hosting aanbieder provider datacenter cloud clouds hetzner scaleway upcloud
storing uitval onbereikbaar bewaking monitoring downtime
fout fouten foutmelding crash vastgelopen error logboek
bijwerken update updates versie upgrade
synchroniseren sync koppelen verbinden caldav carddav
iphone ipad ios apple
thunderbird outlook imap smtp mailprogramma
widget beginscherm startscherm homescreen
wifi mobiel data
assistent ai chatbot taalmodel model
adresboek contacten contactpersonen contacts
agenda kalender calendar
foto afbeelding afbeeldingen plaatjes photos
bestanden documenten drive files
verwijderen wissen weggooien opheffen delete
klok tijd uurnotatie 24-uurs
`.trim().split("\n").map((r) => r.split(" "));
