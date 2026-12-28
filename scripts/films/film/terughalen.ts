import { film } from "../film.js";
import { mappen } from "../spullen.js";

export default film({
  pagina: "opslag", titel: { nl: "Een weggegooid bestand terughalen", en: "Getting a deleted file back" }, plaatje: 3,
  klaar: mappen, begin: ({ naar }) => naar("bestanden"),
  stappen: [
    { nl: "Oeps, deze map had niet weg gemoeten.", en: "Oops, this folder should not have been deleted.", doe: async ({ page, tik, t }) => { await tik(page.getByLabel(t("Meer voor Vakantie", "More for Holiday"))); await tik(page.locator('.files-dlg [data-act="trash"]')); } },
    { nl: "Wat je weggooit, blijft nog dertig dagen in de prullenbak.", en: "What you delete stays in the trash for another thirty days.", doe: ({ page, tik }) => tik(page.locator("#filesTrash")) },
    { nl: "Tik op de puntjes, en dan op Terugzetten.", en: "Tap the dots, and then Restore.", doe: async ({ page, tik, t }) => { await tik(page.getByLabel(t("Meer voor Vakantie", "More for Holiday"))); await tik(page.locator('.files-dlg [data-act="restore"]')); } },
    { nl: "De map staat weer op zijn plek, met alles erin.", en: "The folder is back in its place, with everything in it.", doe: ({ page, tik }) => tik(page.locator("#filesUp")) },
  ],
});
