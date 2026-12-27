/**
 * Stopt de app net terwijl Playwright met een webweergave praat, dan valt die verbinding weg. Playwright luistert zelf niet naar die fout (AndroidBrowser in
 * playwright-core), waardoor de hele proef omviel. Het merkt daarna wel dat de verbinding dicht is, dus opschrijven is genoeg: een onderdeel dat de
 * verbinding nog nodig had, mislukt vanzelf. Elke andere fout stopt de proef, zoals altijd.
 */
process.on("uncaughtException", (e: NodeJS.ErrnoException) => {
  if (["EPIPE", "ECONNRESET"].includes(e.code ?? "") && ["read", "write"].includes(e.syscall ?? "")) return console.log(`  verbinding met een gestopte app weg (${e.code})`);
  console.error(e); process.exit(1);
});
