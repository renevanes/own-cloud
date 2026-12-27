import { WEERGAVEN } from "/shared/agendaweergave.js";
import { maakWeergavekiezer } from "/shared/weergavekiezer.js";

/** Hoe dit onderdeel in de app komt: zie index.js. Dag, week, maand, jaar of lijst kiezen, met de knop naast Vandaag. */
export const onderdeel = { maak: () => maakWeergavekiezer({ knop: document.querySelector("#calMode"), id: "agendaWeergaveDlg", weergaven: WEERGAVEN, meer: { href: "#instellingen/agendagedrag", tekst: "Weeknummers en meer" } }) };
