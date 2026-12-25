import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";

const VRAAG = { mail: "Vat deze mail samen", notities: "Vat deze notitie samen", gesprek: "Vat dit gesprek samen" };
/**
 * Met één tik een mail, notitie of uitgeschreven gesprek laten samenvatten. De assistent komt over het scherm heen en leest alleen dat ene
 * stuk (src/assistent/samenvatten.ts).
 */
function createSamenvatten({ delen }) {
  async function vat(soort, id) {
    try { await delen.zwevend.open(); delen.assistent.samenvat({ soort, id: String(id) }, VRAAG[soort]); } catch (err) { melding(err.message); }
  }
  return {
    vat,
    /** De knop in een geopend bericht, en de tik daarop. */
    knop: () => `<button type="button" data-samenvat>${icoon("samenvatten", "klein")} Samenvatten</button>`,
    tik(e, m) { if (!e.target.closest("[data-samenvat]")) return false; vat("mail", m.id); return true; },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createSamenvatten({ delen }) };
