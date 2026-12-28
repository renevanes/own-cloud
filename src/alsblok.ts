// taal: niet vertalen (code voor de browser, geen zinnen)
/**
 * Een gewoon bestand van de pagina's als blok in de service worker, die geen import kent: alleen wat het naar buiten geeft is daar te zien. Heeft het
 * zelf een ander bestand nodig, zet dat er dan voor (`code` is dan beide achter elkaar).
 */
export function alsBlok(code: string) {
  const namen: string[] = [];
  const kaal = code.replace(/^import .*\n/gm, "").replace(/^export ((?:const|async function|function) (\w+))/gm, (_, rest: string, naam: string) => { namen.push(naam); return rest; });
  return `const { ${namen.join(", ")} } = (() => {\n${kaal}\nreturn { ${namen.join(", ")} };\n})();`;
}
