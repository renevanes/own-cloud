import { vak } from "./vak.js";
/**
 * Iets kleins onthouden op dit toestel, op slot (web/sw-slot.js): je boodschappen voor in de winkel, een route die nog loopt, wat je het laatst zocht.
 * Haal het eerst één keer op met `haal`; daarna lees en zet je het meteen, en loopt het opslaan er achteraan. Uitloggen gooit alles weg; moet je
 * alleen opnieuw inloggen, dan blijft het staan. Wat een vorige versie nog los bewaarde komt vanzelf mee. Kan dit toestel niets bewaren, dan
 * weet deze pagina het tot je hem sluit.
 */
const VAK = "eigen-private-lade", geheugen = new Map(), adres = (naam) => `/lade/${encodeURIComponent(naam)}`;
let rij = Promise.resolve(), teller = 0, vakNu;
/** Eén keer de sleutel vragen per pagina: dan staat iets er al als je de pagina meteen daarna sluit. */
const open = () => (vakNu ??= vak(VAK).catch((e) => { vakNu = undefined; throw e; }));
const los = (naam) => { try { return localStorage.getItem(naam); } catch { return null; } };
const bewaar = async (v, naam, tekst) => { if (tekst === "null") await v.delete(adres(naam)); else await v.put(adres(naam), new Response(tekst)); if (los(naam) !== null) localStorage.removeItem(naam); };

export const lees = (naam, anders = null) => { try { return JSON.parse(geheugen.get(naam) ?? "null") ?? anders; } catch { return anders; } };
export async function haal(naam, anders = null) {
  const voor = teller; await rij; // eerst tellen: wat er tijdens het wachten bij komt is nieuwer dan wat we zo lezen
  try {
    const v = await open(), r = await v.match(adres(naam)), tekst = r ? await r.text() : los(naam) ?? "null";
    if (!r && tekst !== "null") await bewaar(v, naam, tekst); if (voor === teller) geheugen.set(naam, tekst); // intussen gezet: dat is nieuwer
  } catch { if (!geheugen.has(naam)) geheugen.set(naam, los(naam) ?? "null"); }
  return lees(naam, anders);
}
/** `null` = weg ermee. */
export function zet(naam, waarde) {
  const tekst = JSON.stringify(waarde ?? null); geheugen.set(naam, tekst); teller++;
  return (rij = rij.then(async () => { if (geheugen.get(naam) === tekst) await bewaar(await open(), naam, tekst); }).catch(() => { /* geen plek: dan alleen tot je deze pagina sluit */ }));
}
