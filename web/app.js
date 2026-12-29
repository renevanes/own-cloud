// Eigen Cloud — webclient (geen build-stap nodig). Dit is alleen het begin: de schermen staan in schermen/ en features/.
import { MAP_CSS } from "/shared/europe.js";
import { vulIconen } from "/shared/iconen.js";
import { volgKnoppen } from "/shared/knopiconen.js";
import { geefTekens } from "/shared/keuzeiconen.js";
import { vangSchermfouten } from "./features/fouten.js";
import { startAgenda } from "./schermen/agenda.js";
import { $$ } from "./schermen/basis.js";
import { startFotos } from "./schermen/fotos.js";
import { startGmail } from "./schermen/gmail.js";
import { startImporteren } from "./schermen/importeren.js";
import { boot, showInvite, startInloggen } from "./schermen/inloggen.js";
import { startInstellingen } from "./schermen/instellingen.js";
import { maakOnderdelen } from "./schermen/onderdelen.js";
import { startTabs } from "./schermen/tabs.js";
import { startTelefoon } from "./schermen/telefoon.js";

document.head.insertAdjacentHTML("beforeend", `<style>${MAP_CSS}</style>`);
vulIconen();
volgKnoppen(document.documentElement, geefTekens); // vóór de onderdelen hieronder knoppen gaan toevoegen
vangSchermfouten(); // vóór al het andere: ook een fout bij het starten komt in het foutlogboek

// Annuleren en Sluiten zijn gewone knoppen: Enter in een veld kiest dan altijd de hoofdknop, nooit annuleren of verwijderen.
$$('dialog button[value="cancel"]').forEach((b) => (b.onclick = () => b.closest("dialog").close("cancel")));

maakOnderdelen();
for (const start of [startInloggen, startTabs, startAgenda, startFotos, startInstellingen, startGmail, startImporteren, startTelefoon]) start();

const inviteCode = new URLSearchParams(location.search).get("uitnodiging");
if (inviteCode) showInvite(inviteCode); else boot();
