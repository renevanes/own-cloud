/** Elke werker van Playwright heeft een eigen server (playwright.config.ts). Gebruik in een proef `ADRES`, nooit een vaste poort. */
export const EERSTE_POORT = 4137;
export const POORT = EERSTE_POORT + Number(process.env.TEST_PARALLEL_INDEX ?? 0);
export const ADRES = `http://127.0.0.1:${POORT}`;
