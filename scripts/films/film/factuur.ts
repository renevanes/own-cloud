import { film } from "../film.js";
import { dag } from "../spullen.js";

export default film({
  pagina: "werk", titel: { nl: "Van je uren naar een factuur", en: "From your hours to an invoice" }, plaatje: 2,
  klaar: async ({ t, doe }) => {
    await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
    const k = await doe<{ id: string }>("POST", "/api/klanten", { naam: t("Bakkerij Jansen", "Jansen Bakery"), adressen: ["jan@bakkerij.example"], tarief: 7500 });
    await doe("PUT", `/api/klanten/${k.id}/factuur`, { straat: "Dorpsstraat 1", postcode: "1234 AB", plaats: "Zeist", taal: t("nl", "en") });
    await doe("PUT", "/api/facturen/bedrijf", { naam: "Studio Sanne", straat: "Kerkstraat 5", postcode: "3511 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91 ABNA 0417 1643 00" });
    for (const [d, minuten, tekst] of [[0, 180, t("Ontwerp website", "Website design")], [0, 150, t("Teksten en foto's", "Texts and photos")], [0, 60, t("Overleg", "Meeting")]] as [number, number, string][]) await doe("POST", "/api/uren", { klant: k.id, dag: dag(d), minuten, tekst });
  },
  begin: ({ naar }) => naar("werk/uren"),
  stappen: [
    { nl: "Bij Werk hou je je uren bij, per klant.", en: "Work keeps track of your hours, per customer." },
    { nl: "Kies Facturen, en maak een nieuwe voor je klant. Je open uren staan er al in.", en: "Choose Invoices, and make a new one for your customer. Your open hours are already in it.", doe: async ({ page, tik, naar, kijk }) => { await naar("werk/facturen"); await kijk(0.8); await tik(page.locator('[data-fdoe="nieuw"]')); await tik(page.locator("[data-voor]").first()); } },
    { nl: "Klopt het? Maak hem definitief. Hij krijgt vanzelf het volgende nummer.", en: "All correct? Make it final. It gets the next number by itself.", doe: async ({ page, schuif, tik }) => { await tik(page.locator("#werkDlg button.primary")); const klaar = page.locator('[data-fdoe="definitief"]'); await schuif(klaar); await tik(klaar); await tik(page.locator("#werkDlg button.primary")); } },
    { nl: "Je verstuurt hem vanuit je eigen mail, met de pdf er al bij.", en: "You send it from your own mail, with the PDF already attached.", doe: async ({ page, schuif, tik }) => { const mail = page.locator('[data-fdoe="mail"]'); await schuif(mail); await tik(mail); } },
  ],
});
