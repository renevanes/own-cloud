import { film } from "../film.js";
import { afspraken, mails, taken } from "../spullen.js";

export default film({
  pagina: "agenda", titel: { nl: "Een afspraak in één zin", en: "An appointment in one sentence" }, plaatje: 1,
  klaar: async (k) => { await mails(k); await afspraken(k); await taken(k); }, begin: ({ naar }) => naar("vandaag"),
  stappen: [
    { nl: "Een afspraak maken doe je in één zin, boven aan Vandaag.", en: "You add an appointment in one sentence, at the top of Today." },
    { nl: "Typ wat, welke dag en hoe laat. De app leest mee en laat zien wat het wordt.", en: "Type what, which day and what time. The app reads along and shows what it will be.", doe: ({ page, typ, t }) => typ(page.locator("#snelForm [name=zin]"), t("Tandarts morgen om 15 uur", "Dentist tomorrow at 3pm")) },
    { nl: "Eén tik, en hij staat in je agenda.", en: "One tap, and it is in your calendar.", doe: ({ page, tik }) => tik(page.locator("#snelForm button.primary")) },
    { nl: "In je agenda staat hij op de goede dag. Tik op de dag om alles te zien.", en: "Your calendar has it on the right day. Tap the day to see everything.", doe: async ({ page, tik, rust, t }) => { await rust(); await tik(page.locator('.tabs [data-tab="agenda"]')); await tik(page.locator("#tab-agenda").getByText(t("Tandarts", "Dentist")).first()); } },
  ],
});
