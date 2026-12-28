import type { Page } from "@playwright/test";
/** Een venster dat dichtgaat zet de browser nog een stap terug. Ga je eerder naar een ander scherm, dan brengt die stap je weer naar het oude. */
export const vensterDicht = (page: Page) => page.waitForFunction(() => !history.state?.venster);
