import { defineConfig } from "@playwright/test";
import { ADRES, EERSTE_POORT } from "./test/browser/adres.js";
// De tijd in Nederland. Op een GitHub-machine is het anders UTC: tussen middernacht en één of twee uur 's nachts is het daar nog gisteren.
process.env.TZ = "Europe/Amsterdam";
// Twee tegelijk: met drie was een GitHub-machine zo druk dat er steeds een andere proef te laat was (26-12-2026).
// Elke werker heeft een eigen server met een eigen map, want elke proef maakt de cloud eerst leeg.
const werkers = Number(process.env.BROWSER_WERKERS ?? 2);
// De app rekent in Nederlandse dagen. Een machine in UTC heeft na middernacht hier nog de vorige dag; de server houdt wel UTC, zoals in het echt.
process.env.TZ = "Europe/Amsterdam";
export default defineConfig({
  testDir: "test/browser", workers: werkers, fullyParallel: false, timeout: 60_000,
  expect: { timeout: 15_000 }, // een GitHub-machine is soms druk; wachten op wat komt mag, meteen goed is ook meteen klaar
  use: { baseURL: ADRES, browserName: "chromium", headless: true, locale: "nl-NL", timezoneId: "Europe/Amsterdam" },
  webServer: Array.from({ length: werkers }, (_, i) => ({ command: "npx tsx test/browser/server.ts", env: { TZ: "UTC", BROWSER_POORT: String(EERSTE_POORT + i) }, url: `http://127.0.0.1:${EERSTE_POORT + i}/healthz`, reuseExistingServer: false, timeout: 60_000 })),
});
