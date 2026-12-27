import { createBijhouden } from "./googledrive.js";

/** OneDrive bijhouden: hetzelfde scherm als Google Drive bijhouden, met wat er bij Microsoft anders is. */
const ONEDRIVE = {
  sec: "onedrive", dienst: "onedrive", dlg: "onedriveDlg", titel: "OneDrive bijhouden", koppel: "OneDrive koppelen", uitleg: "Gebruik OneDrive en je cloud naast elkaar. Haal je bestanden vanzelf hierheen, of laat ze in OneDrive staan en open ze hier. Bij Microsoft verandert er niets.",
  alles: "Alles uit Mijn bestanden", kijken: "Bezig met kijken wat er in je OneDrive staat.", weg: "In OneDrive weggegooid", dicht: "Microsoft noemt sommige bestanden onveilig en geeft ze niet door. Bestanden boven 8 GB passen niet in Bestanden.",
  geen: "Notitieblokken van OneNote, en mappen van een ander waar je een snelkoppeling naar hebt, komen niet mee.",
  buiten: ["Niet in Mijn bestanden", "Alleen wat in Mijn bestanden staat komt mee. Maak daar een kopie als je het hier wilt."],
  doel: "Heb je deze bestanden al eens zelf hierheen gekopieerd? Kies dan die map, dan komt er niets dubbel.",
};

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (kern, delen) => createBijhouden(ONEDRIVE, kern, delen), instellingen: (d, naam) => d.show(naam) };
