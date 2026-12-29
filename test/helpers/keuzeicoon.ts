/**
 * Zoekt in de pagina naar kopjes en keuzes op een scherm met instellingen waar alleen tekst staat (web/shared/keuzeiconen.js). Gaat vanzelf mee
 * met `meet` (kaders.ts), dus in elke taal en op elk scherm dat daar langskomt. Bij een voorstel tellen alleen teksten die het zelf wijzigt (ditvoorstel.ts).
 */
export function zonderIcoon(teltMee: (tekst: string) => boolean): string[] {
  const top = [...document.querySelectorAll("dialog:modal")].at(-1) ?? document.querySelector("main:not([hidden])") ?? document.body, uit = new Set<string>();
  // De kop van een venster is de titel; één letter is een kopje in een lijst met namen.
  const kopjes = top.matches("dialog") ? "summary, legend" : ".settings-sec :is(summary, h3, legend)";
  for (const e of top.querySelectorAll(`${kopjes}, .seg:has(.kk) > label, label.check:has(> [type=radio])`)) {
    const tekst = e.textContent!.replace(/\s+/g, " ").trim();
    if (tekst.length < 2 || !(e as any).checkVisibility() || e.closest("[data-geen-icoon], [contenteditable]") || e.querySelector("svg, img, .glyph, .ava, .swatch, .tegel")) continue;
    if (e.matches("label") && ![...e.parentElement!.children].some((k) => k.querySelector(".kk"))) continue; // geen van alle mag ook
    if (teltMee(tekst)) uit.add(`geen icoon bij "${tekst.slice(0, 80)}": zet de tekst in web/shared/keuzeiconen.js`);
  }
  return [...uit];
}
