import type { Page } from "@playwright/test";
import { film } from "../film.js";
import { mails } from "../spullen.js";

const regel = (page: Page, van: string) => page.locator("#messages li[data-id]", { hasText: van });
export default film({
  pagina: "mail", titel: { nl: "Je inbox opruimen", en: "Clearing your inbox" }, plaatje: 4,
  klaar: mails, begin: ({ naar }) => naar("mail"),
  stappen: [
    { nl: "Je inbox opruimen gaat met je duim.", en: "You can clear your inbox with your thumb." },
    { nl: "Veeg een mail naar rechts als hij klaar is. Dan gaat hij naar je archief.", en: "Swipe a mail to the right when you are done with it. It goes to your archive.", doe: ({ page, veeg }) => veeg(regel(page, "Garage"), 230) },
    { nl: "Naar links vegen gooit hem weg. Vergist? Met Ongedaan maken staat hij er weer.", en: "Swipe left to throw it away. A mistake? Undo puts it back.", doe: async ({ page, veeg, tik, t }) => { await veeg(regel(page, t("Webwinkel", "Web Shop")), -230); await tik(page.locator("#melding button")); } },
    { nl: "Komt een mail nu niet uit? Open hem, en tik op het klokje.", en: "Not a good moment for a mail? Open it and tap the clock.", doe: async ({ page, tik }) => { await tik(regel(page, "Lotte")); await tik(page.locator('[data-act="later"]')); } },
    { nl: "Kies wanneer hij terugkomt. Tot dan is hij uit je inbox.", en: "Choose when it comes back. Until then it stays out of your inbox.", doe: ({ page, tik, t }) => tik(page.locator("dialog:modal button", { hasText: t("Morgen", "Tomorrow") })) },
  ],
});
