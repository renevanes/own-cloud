import { film } from "../film.js";
import { afspraken, mails, taken } from "../spullen.js";

export default film({
  pagina: "beginnen", titel: { nl: "De app in een halve minuut", en: "The app in half a minute" }, plaatje: 0,
  klaar: async (k) => { await mails(k); await afspraken(k); await taken(k); },
  begin: ({ naar }) => naar("vandaag"),
  stappen: [
    { nl: "Bij Vandaag staan je afspraken, je taken en je nieuwe mail bij elkaar.", en: "Today brings your appointments, tasks and new mail together." },
    { nl: "Onderin zitten de apps die je het meest gebruikt. Met één tik ben je er.", en: "The apps you use most are at the bottom, one tap away.", doe: ({ page, tik }) => tik(page.locator('.tabs [data-tab="agenda"]')) },
    { nl: "Bij Meer staan al je andere apps, en voeg je er nieuwe aan toe.", en: "More holds all your other apps, and lets you add new ones.", doe: ({ page, tik }) => tik(page.locator('.tabs [data-tab="meer"]')) },
    { nl: "Iets kwijt? Het vergrootglas zoekt in je mail, je bestanden en ook in de instellingen.", en: "Looking for something? The magnifying glass searches your mail, your files and the settings too.", doe: async ({ page, tik, typ, t }) => { await tik(page.locator("#zoekKnop")); await typ(page.locator("#zoekQ"), t("auto", "car")); } },
    { nl: "Tik linksboven op de naam van een app voor zijn instellingen en de uitleg.", en: "Tap the name of an app at the top left for its settings and help.", doe: async ({ page, tik, naar, kijk }) => { await naar("mail"); await kijk(0.7); await tik(page.locator("#appMenuKnop")); } },
    { nl: "Rechtsboven staan altijd zoeken, de assistent, je meldingen en alle instellingen.", en: "Search, the assistant, notifications and all settings are always at the top right.", doe: async ({ page, wijs }) => { await page.touchscreen.tap(180, 480); await wijs(page.locator("#kopTandwiel")); } },
  ],
});
