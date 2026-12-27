import { createBijhouden } from "./googledrive.js";

/** Dropbox (src/gdrive/dropbox.ts), Nextcloud, STACK en elke andere opslag met WebDAV bijhouden (src/gdrive/webdav.ts): hetzelfde scherm als Google Drive bijhouden, voor meer diensten samen. */
const OPSLAG = {
  kies: true, sec: "opslagdienst", dienst: "opslag-server", dlg: "opslagdienstDlg", titel: "Andere opslag bijhouden", koppel: "Opslag koppelen", uitleg: "Gebruik Dropbox, Nextcloud, STACK of andere opslag en je cloud naast elkaar. Haal je bestanden vanzelf hierheen, of laat ze daar staan en open ze hier. Daar verandert er niets.",
  alles: "Alles wat daar staat", kijken: "Bezig met kijken wat er staat.", weg: "Daar weggegooid", dicht: "Bestanden boven 8 GB passen niet in Bestanden. Ook een naam die niet te lezen is, komt niet mee.",
  geen: "Mappen die alleen met de app van die dienst te lezen zijn, of die we daar niet mogen openen, komen niet mee.",
  buiten: ["Niet te vinden", "De map waar dit in staat is daar niet meer te vinden."],
  doel: "Heb je deze bestanden al eens zelf hierheen gekopieerd? Kies dan die map, dan komt er niets dubbel.",
};

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (kern, delen) => createBijhouden(OPSLAG, kern, delen), instellingen: (d, naam) => d.show(naam) };
