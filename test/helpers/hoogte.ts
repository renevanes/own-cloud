import type { Page } from "@playwright/test";
/**
 * Hoeveel telefoonschermen lang het open scherm is; 1 is: alles past zonder schuiven. De app schuift binnen `main` en niet de pagina zelf,
 * dus document.documentElement.scrollHeight is er altijd precies één scherm en zegt niets.
 * Eerst twee beelden wachten: klapt er een blok open, dan gaat het vorige pas een tel later dicht (fold.js), en ertussenin staan ze er allebei.
 */
export const schermen = (page: Page): Promise<number> => page.evaluate(async () => {
  for (let i = 0; i < 2; i++) await new Promise((klaar) => requestAnimationFrame(klaar));
  return 1 + Math.max(...[document.documentElement, ...document.querySelectorAll("main:not([hidden])")].map((e) => e.scrollHeight - e.clientHeight)) / innerHeight;
});
