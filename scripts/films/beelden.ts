/** De losse beelden van de app op de openbare site: hetzelfde als een filmpje, maar dan alleen het eerste beeld. Staan in site/beeld/ (Nederlands) en site/beeld/en/. */
import type { Klaarzet, Opname } from "./film.js";
import { mappen, om, dag } from "./spullen.js";

export interface Beeld { klaar?: (k: Klaarzet) => Promise<unknown>; begin: (o: Opname) => Promise<unknown> }
/** Zo groot staan ze op de site, met de verhouding van een echte telefoon. */
export const BEELDHOOG = 1480;

async function post({ t, mail }: Klaarzet) {
  const wie: [string, string, string, string, number][] = [
    [t("Webwinkel Noord", "North Web Shop"), "bezorging@webwinkel.example", t("Je pakket is onderweg", "Your parcel is on its way"), t("Vandaag tussen 14:00 en 18:00.", "Today between 2pm and 6pm."), 172],
    ["Fatima", "fatima@voorbeeld.example", t("Foto's van het weekend", "Photos of the weekend"), t("Die ene bij het strand is echt mooi.", "The one at the beach is really nice."), 121],
    [t("Tandartspraktijk", "Dental practice"), "balie@tandarts.example", t("Afspraak bevestigd", "Appointment confirmed"), t("Tot morgen om 11:00 uur.", "See you tomorrow at 11am."), 84],
    [t("Bouwbedrijf Jansen", "Jansen Builders"), "offerte@bouwbedrijf.example", t("Offerte dakkapel", "Quote for the dormer"), t("De aangepaste offerte zit erbij.", "The updated quote is attached."), 47],
    ["Lotte Bakker", "lotte@bakker.example", t("Etentje vrijdag?", "Dinner on Friday?"), t("Zullen we om zeven uur afspreken?", "Shall we meet at seven?"), 9],
  ];
  for (const [van, adres, onderwerp, tekst, geleden] of wie) await mail({ van, adres, onderwerp, tekst, geleden });
}
async function agenda({ t, doe }: Klaarzet) {
  const wat: [string, number, number, number][] = [[t("Oudergesprek school", "Parents' evening"), 20, 0, 0.5], [t("Bellen met Karim", "Call with Karim"), 21, 0, 0.5], [t("Tandarts", "Dentist"), 11, 1, 0.5], [t("Lunch met Fatima", "Lunch with Fatima"), 12.5, 1, 1],
    [t("Zwemles Bram", "Swimming lesson Bram"), 16, 2, 1], [t("Sporten", "Gym"), 19, -3, 1], [t("Overleg", "Meeting"), 10, -6, 1], [t("Etentje bij Lotte", "Dinner at Lotte's"), 19, 4, 3], [t("Kapper", "Hairdresser"), 9, -9, 1], [t("Sporten", "Gym"), 19, 5, 1]];
  for (const [title, uur, dagen, duur] of wat) await doe("POST", "/api/events", { title, start: om(uur, dagen), end: om(uur, dagen) + duur * 36e5 });
}
const doen = async ({ t, doe }: Klaarzet) => { for (const titel of [t("Paspoort verlengen", "Renew passport"), t("Cadeau voor Lotte kopen", "Buy a present for Lotte")]) await doe("POST", "/api/taken", { titel, datum: dag() }); };
const alles = async (k: Klaarzet) => { await post(k); await agenda(k); await doen(k); await mappen(k); };

export const beelden: Record<string, Beeld> = {
  mail: { klaar: alles, begin: ({ naar }) => naar("mail") },
  vandaag: { klaar: alles, begin: ({ naar }) => naar("vandaag") },
  agenda: { klaar: alles, begin: ({ naar }) => naar("agenda") },
  // Een cloud die maar even draait is nergens aangemeld. De site laat zien hoe het is als dat wel zo is (site/LEESMIJ.md).
  vandaan: { begin: async ({ page, naar }) => {
    await page.context().route("**/api/koppelingen", async (r) => { const antwoord = await r.fetch(), json = await antwoord.json(); for (const d of json.diensten) d.zelfde = true; await r.fulfill({ response: antwoord, json }); });
    await naar("instellingen/vandaan");
  } },
};
