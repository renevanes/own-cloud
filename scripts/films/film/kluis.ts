import { film } from "../film.js";

const WACHTWOORD = "paarse-olifant-fietst-42";
export default film({
  pagina: "kluis", titel: { nl: "Iets op slot in je Kluis", en: "Locking something in your Vault" }, plaatje: 2,
  // De Kluis gaat op het toestel zelf op slot, dus opzetten kan alleen in de browser.
  begin: async ({ page, naar }) => {
    const verder = page.locator("form button.primary, .knoppen button.primary, button.primary").first(); await page.goto(new URL("/kluis/", page.url()).href);
    await page.locator("[name=w]").fill(WACHTWOORD); await verder.tap(); const code = (await page.locator("#code").textContent())!; await page.locator("[name=c]").fill(code.slice(-4)); await verder.tap();
    await page.locator("#nieuw").waitFor(); await page.goto(new URL("/", page.url()).href); await page.locator("#app").waitFor(); await naar("meer");
  },
  stappen: [
    { nl: "Papieren die niemand anders mag zien, zet je in de Kluis.", en: "Papers no one else should see go in the Vault.", doe: ({ page, tik }) => tik(page.locator('#meerList .menu-apps a[href="/kluis/"]')) },
    { nl: "Je opent hem met een eigen wachtwoord, dat alleen jij kent.", en: "You open it with a password of its own, that only you know.", doe: async ({ page, typ, tik }) => { await typ(page.locator("[name=w]"), WACHTWOORD); await tik(page.locator("form button.primary")); } },
    { nl: "Maak een notitie, of zet er een bestand in. Het gaat op je eigen toestel al op slot.", en: "Write a note, or add a file. It is locked on your own device before it leaves.", doe: async ({ page, typ, tik, t }) => { await tik(page.locator("#nieuw")); await typ(page.locator("#n"), t("Code van de kluis thuis", "Code of the safe at home")); await typ(page.locator("#t"), t("Links 3, rechts 7", "Left 3, right 7")); } },
    { nl: "Klaar? Met het slotje gaat alles meteen weer dicht.", en: "Done? The padlock closes everything right away.", doe: async ({ page, tik }) => { await tik(page.locator("#terug")); await tik(page.locator("#slot")); } },
  ],
});
