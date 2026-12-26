/** De eigenaar hoort het als een zware actie na een onverwachte stop even wacht (druk.ts). */
import { drukBron } from "./druk.js";
import { meld } from "./meldingen/index.js";
import { registreerSoort } from "./meldingen/soorten.js";
import { OWNER_ID } from "./users.js";

registreerSoort({ id: "cloud.zwaar", onderdeel: "cloud", naam: "Een zware actie wacht even", uitleg: "Je cloud stopte onverwacht terwijl die actie bezig was. Hij gaat later vanzelf verder.", eigenaar: true });
drukBron.meld = (b, nu) => { meld(OWNER_ID, "cloud.zwaar", { ...b, link: "instellingen/achtergrond" }, nu); };
