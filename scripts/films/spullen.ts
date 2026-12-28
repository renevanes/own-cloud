/** Verzonnen spullen die in meer dan één filmpje voorkomen: van Sanne, met een gezin en een eigen zaak. */
import type { Klaarzet } from "./film.js";

const DAG = 864e5;
/** Zoveel dagen vanaf vandaag, op dit hele of halve uur (15.5 is half vier). */
export const om = (uur: number, dagen = 0) => { const d = new Date(Date.now() + dagen * DAG); d.setHours(Math.floor(uur), (uur % 1) * 60, 0, 0); return d.getTime(); };
export const dag = (dagen = 0) => new Date(Date.now() + dagen * DAG).toLocaleDateString("sv-SE");

export async function mails({ t, mail }: Klaarzet) {
  await mail({ van: t("Bibliotheek", "Library"), adres: "info@bibliotheek.example", onderwerp: t("Je boeken moeten vrijdag terug", "Your books are due on Friday"), tekst: t("Beste Sanne,\n\nJe twee boeken moeten vrijdag terug zijn.", "Dear Sanne,\n\nYour two books are due back on Friday."), geleden: 2600 });
  await mail({ van: t("Webwinkel Noord", "North Web Shop"), adres: "nieuws@webwinkel.example", onderwerp: t("Dit weekend: korting op alles", "This weekend: discounts on everything"), tekst: t("Alleen dit weekend krijg je korting op alles.", "Only this weekend you get a discount on everything."), geleden: 1500, kop: "List-Unsubscribe: <mailto:weg@webwinkel.example>" });
  await mail({ van: t("Garage Vermeer", "Vermeer Garage"), adres: "planning@garage.example", onderwerp: t("Je auto is klaar", "Your car is ready"), tekst: t("Goedemiddag,\n\nJe auto is klaar. Je kunt hem ophalen tot half zes.", "Good afternoon,\n\nYour car is ready. You can collect it until half past five."), geleden: 190 });
  await mail({ van: "Lotte Bakker", adres: "lotte@bakker.example", onderwerp: t("Etentje zaterdag?", "Dinner on Saturday?"), tekst: t("Hoi Sanne,\n\nKom je zaterdag eten? We beginnen om zeven uur.\n\nGroetjes,\nLotte", "Hi Sanne,\n\nWould you like to come to dinner on Saturday? We start at seven.\n\nLove,\nLotte"), geleden: 12 });
}
export async function afspraken({ t, doe }: Klaarzet) {
  for (const [title, uur, dagen, duur] of [[t("Overleg met Karim", "Meeting with Karim"), 20, 0, 1], [t("Zwemles Bram", "Swimming lesson Bram"), 16, 1, 1], [t("Kapper", "Hairdresser"), 11.5, 2, 1]] as [string, number, number, number][])
    await doe("POST", "/api/events", { title, start: om(uur, dagen), end: om(uur, dagen) + duur * 36e5 });
}
export async function taken({ t, doe }: Klaarzet) { for (const titel of [t("Cadeautje voor Lotte kopen", "Buy a present for Lotte"), t("Oud papier wegbrengen", "Take out the paper recycling")]) await doe("POST", "/api/taken", { titel, datum: dag() }); }
/** Een paar mappen met een document erin; geeft het nummer van elke map. */
export async function mappen({ t, doe, bestand }: Klaarzet) {
  const map = async (naam: string) => (await doe<{ id: number }>("POST", "/api/bestanden/map", { naam })).id, uit = { huis: await map(t("Huis", "House")), school: await map(t("School", "School")), vakantie: await map(t("Vakantie", "Holiday")) };
  await bestand(t("Offerte schilder.txt", "Painter quote.txt"), t("Offerte: buitenkant van het huis schilderen.", "Quote: painting the outside of the house."), uit.huis);
  await bestand(t("Paklijst.txt", "Packing list.txt"), t("Tent\nSlaapzakken\nZaklamp\nRegenjassen", "Tent\nSleeping bags\nTorch\nRaincoats"), uit.vakantie);
  await bestand(t("Route.txt", "Route.txt"), t("Dag 1: naar de camping.\nDag 2: wandelen in het bos.", "Day 1: to the campsite.\nDay 2: a walk in the woods."), uit.vakantie);
  return uit;
}
