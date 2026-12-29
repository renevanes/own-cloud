/** Een gewone werkdag om een scherm mee te vullen: drie afspraken vandaag en één morgen, twee taken en een mail met een vraag erin. Het is tien uur. */
import { expect, type APIRequestContext, type Page } from "@playwright/test";

/** Een tijdstip zoveel dagen vanaf vandaag, om zo laat: om(1, 15.5) is morgen half vier. */
export const om = (d: number, uur: number) => { const x = new Date(); x.setDate(x.getDate() + d); return x.setHours(Math.floor(uur), (uur % 1) * 60, 0, 0); };
export async function werkdag(request: APIRequestContext, page: Page, skin: string) {
  const kop = { authorization: `Bearer ${(await (await request.post("/__test/reset")).json()).token}` };
  const maak = async (url: string, data: object) => expect((await request.post(url, { headers: kop, data })).ok()).toBe(true), zet = async (wat: string, data: object) => expect((await request.put(`/api/settings/${wat}`, { headers: kop, data })).ok()).toBe(true);
  for (const [title, d, uur, duur, location] of [["Directie", 0, 9, 1, ""], ["Offerte De Vries", 0, 11, 1, "Handelskade 12, Utrecht"], ["Kwartaalcijfers", 0, 15, 1.5, "Kamer 2"], ["Tandarts", 1, 9, 1, ""]] as const) await maak("/api/events", { title, start: om(d, uur), end: om(d, uur + duur), location });
  for (const [titel, d] of [["Declaraties", -1], ["Offerte nakijken", 0]] as const) await maak("/api/taken", { titel, datum: new Date(om(d, 12)).toLocaleDateString("sv") });
  await maak("/__test/mail", { van: "Marit de Boer", subject: "Offerte fase 2", tekst: "Goedemorgen,\n\nKun je de oplevering naar 12 februari zetten?\n\nGroet, Marit", op: om(0, 8) });
  await page.clock.install({ time: om(0, 10) }); await zet("thema", { skin }); return { kop, zet };
}
