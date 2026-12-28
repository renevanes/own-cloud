import { film } from "../film.js";

export default film({
  pagina: "beveiliging", titel: { nl: "Een toestel kwijt? Sluit het af", en: "Lost a device? Remove it" }, plaatje: 1,
  klaar: async ({ toestel }) => { await toestel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"); },
  begin: ({ naar }) => naar("instellingen/toestellen"),
  stappen: [
    { nl: "Laptop of telefoon kwijt? Bij Toestellen zie je waar je bent ingelogd.", en: "Lost a laptop or phone? Devices shows where you are logged in." },
    { nl: "Tik op het toestel dat je kwijt bent, en zet aan dat het kwijt is.", en: "Tap the device you lost, and say that it is lost.", doe: async ({ page, tik }) => { await tik(page.locator("[data-toestel]", { hasText: "Windows" })); await tik(page.locator("#toestelDlg [name=kwijt]")); } },
    { nl: "Tik op Afsluiten. Het is dan meteen uitgelogd.", en: "Tap Remove. It is logged out at once.", doe: async ({ page, schuif, tik }) => { const knop = page.locator("#toestelDlg [data-afsluiten]"); await schuif(knop); await tik(knop); } },
    { nl: "Zodra het weer verbinding heeft, wist het alles wat het van je cloud bewaarde.", en: "As soon as it is online again, it erases everything it kept from your cloud.", doe: ({ page, tik, t }) => tik(page.locator('.settings-sec[data-sec="toestellen"] summary', { hasText: t("Afgesloten", "Removed") })) },
  ],
});
