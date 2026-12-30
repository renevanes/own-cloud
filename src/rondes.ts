/**
 * Wat de cloud vanzelf steeds doet. Eén regel per ronde: hoe vaak, onder welke naam het in het logboek staat als het misgaat, en wat. Elke ronde
 * staat op zichzelf: gaat er een mis, dan lopen de andere door. Zwaar werk gaat via zwaarRonde (druk.ts).
 *
 * Een onderdeel met meer rondes houdt ze bij zichzelf en gebruikt daar `elke`, zoals src/persoonlijk/index.ts.
 */
import type { FastifyInstance } from "fastify";
import { purgeAppbackups } from "./appbackups/routes.js";
import { installAutomatisch } from "./automatisch/gebeurd.js";
import { ineensRonde } from "./ineens/index.js"; import { installIneens } from "./ineens/tellen.js";
import { automatischRonde } from "./automatisch/uitvoeren.js";
import { bedrijfRonde } from "./bedrijfover/index.js";
import { purgeLinks } from "./bestanden/delen.js";
import { ruimGezien } from "./bestanden/gezien.js";
import { buitenRonde } from "./bewaartermijn/buiten.js";
import { bewaarRonde } from "./bewaartermijn/index.js";
import { drainScans } from "./bestanden/scannen.js";
import { purgeTrash } from "./bestanden/store.js";
import { purgeVersies } from "./bestanden/versies.js";
import { bijhoudenRonde } from "./bijhouden/index.js";
import { complianceRonde } from "./compliance/ronde.js";
import { ruimGebeurtenissen, werkRonde } from "./centraallog/werk.js";
import { drainBoekhouden } from "./boekhouden/index.js";
import { volgRonde } from "./calendar/volgen.js";
import { roosterRonde } from "./rooster/index.js";
import { ruimTickets, ticketRonde } from "./tickets/vanzelf.js";
import { machtigRonde } from "./machtigen/index.js";
import { eindeRonde } from "./delen/einde.js";
import { erbijRonde } from "./delen/erbij.js";
import { drainDocumenten } from "./documenttekst.js";
import { startDruk, zwaarRonde } from "./druk.js";
import { elke, MIN, SEC, UUR } from "./elke.js";
import { herhaalRonde } from "./facturen/herhalen.js";
import { klantpaginaRonde } from "./klantpagina/index.js";
import { bestelRonde } from "./bestellen/opslag.js";
import { geheimRonde } from "./geheimlink/opslag.js";
import { tekenRonde } from "./tekenen/klaar.js";
import { startGdrive } from "./gdrive/routes.js";
import { aanleverRonde } from "./geld/aanleveren.js";
import { betaalRonde } from "./geld/betaallink.js";
import { geldRonde } from "./geld/index.js";
import { kindRonde } from "./gezin/kinderen.js";
import { zakgeldRonde } from "./gezin/klusjes.js";
import { drainImports } from "./import/routes.js";
import { abonnementRonde } from "./inkoop/abonnementen.js";
import { drainInkoop } from "./inkoop/index.js";
import { drainPapieren } from "./papieren/index.js";
import { purgeKluis } from "./kluis/routes.js";
import { ruimChat } from "./chat/index.js";
import { houdAangemeld } from "./koppelingen/aanmelden.js";
import { leesNieuwsbrieven } from "./mail/nieuwsbrieven.js";
import { leerRonde } from "./mail/spam/leren.js";
import { ruimNepmail } from "./mail/spam/routes.js";
import { drainOutbox } from "./mail/outbox.js";
import { drainSnoozed } from "./mail/snooze.js";
import { meldRonde } from "./meldingen/rondes.js";
import { nabestaandenRonde } from "./nabestaanden/index.js";
import { ruimVerplaatst } from "./omgevingen/breng.js";
import { regelRonde } from "./opslag/archief/regels.js";
import { beeldRonde, terugRonde } from "./opslag/archief/terug.js";
import { startInpakken } from "./opslag/inpakken.js";
import { drainFaces } from "./photos/faces/index.js";
import { drainFototijd, fototijdKlaar } from "./photos/fototijd.js";
import { drainMedia } from "./photos/tools.js";
import { seintjesRonde } from "./platform/seintjes.js";
import { installSeintjes } from "./platform/veranderd.js";
import { openLijstjes } from "./taken/herhaal.js";
import { stijlRonde } from "./stijlen/index.js";
import { drainReminders, purgeTaken } from "./taken/store.js";
import { zetKlaar } from "./wegwijzer/index.js";
import { verbondenRonde } from "./verbonden/ronde.js";
import { stop as stopScanner } from "./virus/clamav.js";
import { drainVirus, teDoen, virusRonde } from "./virus/ronde.js";
import { ruimVondsten } from "./virus/routes.js";
import { contactRonde } from "./werk/klanten.js";
import { ruimWiki } from "./wiki/index.js";
import { weekRonde } from "./werk/week.js";

export function vasteRondes(app: FastifyInstance) {
  installSeintjes(); installAutomatisch(); installIneens();
  for (const start of [startDruk, startGdrive, startInpakken]) { const stop = start(); app.addHook("onClose", async () => stop()); }

  app.addHook("onClose", () => stopScanner());

  elke(app, 5 * SEC, "seintjes", seintjesRonde);
  elke(app, 10 * SEC, "postvak uit", () => drainOutbox());
  elke(app, 10 * SEC, "later terugzien", () => drainSnoozed());
  elke(app, 10 * SEC, "herinneringen", () => drainReminders());
  elke(app, 10 * SEC, "lijstjes", () => openLijstjes());
  elke(app, 10 * SEC, "automatisch", () => automatischRonde());
  elke(app, 10 * SEC, "nieuwsbrieven", () => leesNieuwsbrieven());
  elke(app, 10 * SEC, "spamfilter", () => leerRonde());
  elke(app, 10 * SEC, "virusscanner", async () => { await virusRonde(); if (teDoen()) await zwaarRonde("virusscan", () => drainVirus()); });
  elke(app, 10 * SEC, "import", () => drainImports());
  elke(app, 10 * SEC, "andere clouds", () => verbondenRonde());
  elke(app, 10 * SEC, "fotoverwerking", () => zwaarRonde("fototekst", () => drainMedia()));
  elke(app, 10 * SEC, "scans", () => zwaarRonde("scans", () => drainScans()));
  elke(app, 10 * SEC, "documenten", () => zwaarRonde("documenten", () => drainDocumenten()));
  elke(app, 10 * SEC, "gezichtsherkenning", () => zwaarRonde("gezichten", () => drainFaces()));
  elke(app, 10 * SEC, "tijd van foto's", () => { if (!fototijdKlaar()) return zwaarRonde("fototijd", () => drainFototijd()); });
  elke(app, 15 * SEC, "meldingen", () => meldRonde());
  elke(app, 15 * SEC, "erbij in iets gedeelds", () => erbijRonde());
  elke(app, 15 * SEC, "einde van delen", () => eindeRonde());
  elke(app, 15 * SEC, "namens een ander", () => machtigRonde());
  elke(app, 15 * SEC, "inkoop", () => drainInkoop());
  elke(app, 15 * SEC, "papieren", () => drainPapieren());
  elke(app, 30 * SEC, "bedrijf overzetten", () => bedrijfRonde());
  elke(app, 30 * SEC, "bijhouden", () => bijhoudenRonde());
  elke(app, MIN, "ondertekende pdf's", () => tekenRonde());
  elke(app, MIN, "geheimen met een link", () => geheimRonde()); elke(app, MIN, "ineens veel", () => ineensRonde());
  elke(app, MIN, "archief", async () => { await terugRonde(); await zwaarRonde("kleinefotos", () => beeldRonde()); }); elke(app, UUR, "regels voor het archief", () => regelRonde());
  elke(app, MIN, "agenda volgen", () => volgRonde());
  elke(app, 5 * MIN, "boekhouden", () => drainBoekhouden());
  elke(app, 5 * MIN, "centraal logboek", () => werkRonde());
  elke(app, UUR, "aanmeldingen", () => houdAangemeld());
  elke(app, UUR, "stijlen", () => stijlRonde());
  elke(app, UUR, "prullenbak", () => purgeTrash()); elke(app, UUR, "bewaartermijnen", async () => { await bewaarRonde(); await buitenRonde(); });
  elke(app, UUR, "oude roosters", () => roosterRonde());
  elke(app, 15 * MIN, "tickets op tijd", () => ticketRonde());
  elke(app, UUR, "oude tickets", () => ruimTickets());
  elke(app, UUR, "oude versies", () => purgeVersies());
  elke(app, UUR, "oude nepmail", () => ruimNepmail());
  elke(app, UUR, "oude virusvondsten", () => ruimVondsten());
  elke(app, UUR, "deellinks", () => { purgeLinks(); ruimGezien(); });
  elke(app, UUR, "oude gebeurtenissen", () => ruimGebeurtenissen()); elke(app, UUR, "compliance", () => complianceRonde());
  elke(app, UUR, "taken opruimen", () => purgeTaken());
  elke(app, UUR, "kluis opruimen", () => purgeKluis());
  elke(app, UUR, "chat opruimen", () => ruimChat());
  elke(app, UUR, "wiki opruimen", () => ruimWiki());
  elke(app, UUR, "verplaatst", () => ruimVerplaatst());
  elke(app, UUR, "back-ups van apps", () => purgeAppbackups());
  elke(app, UUR, "nabestaanden", () => nabestaandenRonde());
  elke(app, UUR, "zakgeld", () => zakgeldRonde());
  elke(app, UUR, "contact met klanten", () => contactRonde());
  elke(app, UUR, "geld", () => geldRonde());
  elke(app, UUR, "betaallinks", () => betaalRonde());
  elke(app, UUR, "klantpagina's", () => klantpaginaRonde());
  elke(app, UUR, "bestellingen", () => bestelRonde());
  elke(app, UUR, "aanleveren", () => aanleverRonde());
  elke(app, UUR, "mijn week", () => weekRonde());
  elke(app, UUR, "facturen herhalen", () => herhaalRonde());
  elke(app, UUR, "abonnementen", () => abonnementRonde());
  elke(app, UUR, "kinderen", () => kindRonde());

  // De lijst met schermen en instellingen maken kost even, en in de winkel met stijlen kijken ook: niet pas bij de eerste zoekvraag of op de plank.
  const wijzer = setTimeout(() => { void stijlRonde().catch((e) => console.error("stijlen:", (e as Error).message)); void zetKlaar().catch((e) => console.error("wegwijzer:", (e as Error).message)); }, 20 * SEC);
  wijzer.unref(); app.addHook("onClose", async () => { clearTimeout(wijzer); });
}
