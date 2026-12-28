import { film } from "../film.js";
import { mappen } from "../spullen.js";

export default film({
  pagina: "bestanden", titel: { nl: "Een map delen met een link", en: "Sharing a folder with a link" }, plaatje: 2,
  klaar: async (k) => { await mappen(k); await k.stand({ file_links: "on" }); }, begin: ({ naar }) => naar("bestanden"),
  stappen: [
    { nl: "Deze map wil je delen met iemand die geen account heeft. Tik op de puntjes.", en: "You want to share this folder with someone without an account. Tap the dots.", doe: ({ page, tik, t }) => tik(page.getByLabel(t("Meer voor Vakantie", "More for Holiday"))) },
    { nl: "Kies Delen, en dan met een link.", en: "Choose Share, and then with a link.", doe: async ({ page, tik }) => { await tik(page.locator('.files-dlg [data-act="share"]')); await tik(page.locator('dialog:modal [data-wie="link"]')); } },
    { nl: "Je bepaalt zelf hoe lang de link werkt, en of er een wachtwoord op zit.", en: "You decide how long the link works, and whether it needs a password.", doe: ({ kijk }) => kijk(1) },
    { nl: "De link is klaar. Kopieer hem, of stuur hem meteen door.", en: "The link is ready. Copy it, or send it right away.", doe: ({ page, tik }) => tik(page.locator("dialog:modal form button.primary")) },
  ],
});
