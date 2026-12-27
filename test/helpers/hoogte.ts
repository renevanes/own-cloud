import type { Page } from "@playwright/test";
/**
 * Hoeveel telefoonschermen lang het open scherm is; 1 is: alles past zonder schuiven. De app schuift binnen `main` en niet de pagina zelf,
 * dus document.documentElement.scrollHeight is er altijd precies één scherm en zegt niets.
 */
export const schermen = (page: Page): Promise<number> => page.evaluate(() =>
  1 + Math.max(...[document.documentElement, ...document.querySelectorAll("main:not([hidden])")].map((e) => e.scrollHeight - e.clientHeight)) / innerHeight);
