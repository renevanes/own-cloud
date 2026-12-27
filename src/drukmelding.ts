/** De eigenaar hoort het als een zware actie na een onverwachte stop even wacht (druk.ts). */
import { drukBron, geremd, TAKEN, type Taak } from "./druk.js";
import { meld } from "./meldingen/index.js";
import { registreerSoort, type Rij } from "./meldingen/soorten.js";
import { OWNER_ID } from "./users.js";

/** De sleutel is zwaar:<actie>:<wanneer>. */
const zwaarNu = ({ sleutel }: Rij) => { const taak = sleutel?.split(":")[1] ?? ""; return !(taak in TAKEN) ? null : geremd(taak as Taak) ? { klaar: false, tekst: "De actie wacht nog even." } : { klaar: true, tekst: "De actie mag weer verder." }; };
registreerSoort({ id: "cloud.zwaar", onderdeel: "cloud", naam: "Een zware actie wacht even", uitleg: "Je cloud stopte onverwacht terwijl die actie bezig was. Hij gaat later vanzelf verder.", eigenaar: true,
  doen: ["Je hoeft niets te doen. De actie gaat vanzelf verder.", "Komt dit steeds terug? Zet de actie dan stil bij Op de achtergrond, of neem een grotere server."], knop: "Naar Op de achtergrond", nu: zwaarNu });
drukBron.meld = (b, nu) => { meld(OWNER_ID, "cloud.zwaar", { ...b, link: "instellingen/achtergrond" }, nu); };
