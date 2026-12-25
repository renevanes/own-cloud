const TEKENS: Record<string, string> = { nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'", amp: "&", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: "-", mdash: "-", hellip: "...", euro: "€", deg: "°", frac12: "½", frac14: "¼", frac34: "¾", eacute: "é", egrave: "è", ecirc: "ê", euml: "ë", iuml: "ï", ouml: "ö", uuml: "ü", agrave: "à", aacute: "á", auml: "ä", oacute: "ó", ccedil: "ç" };
const teken = (heel: string, naam: string) => {
  if (naam[0] !== "#") return TEKENS[naam] ?? heel;
  const n = /^#x/i.test(naam) ? parseInt(naam.slice(2), 16) : Number(naam.slice(1));
  return n > 31 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : "";
};
const EINDE = new Set(["br", "/p", "/div", "/tr", "/li", "/h1", "/h2", "/h3", "/h4", "/h5", "/h6"]), WEG = new Set(["script", "style", "head"]);
/**
 * Alleen de tekst van opgemaakte tekst, in één keer van voor naar achter gelezen. De uitkomst is gewone tekst waar weer een < in
 * kan staan (van &lt;), dus zet hem alleen met esc() in een pagina.
 */
export function platteTekst(html: string): string {
  const uit: string[] = [], klein = html.toLowerCase(); let i = 0;
  while (i < html.length) {
    const open = html.indexOf("<", i); if (open < 0) { uit.push(html.slice(i)); break; }
    uit.push(html.slice(i, open));
    if (!/[a-z/!?]/i.test(html[open + 1] ?? "")) { uit.push("<"); i = open + 1; continue; } // een los kleiner-dan-teken
    const dicht = html.indexOf(">", open); if (dicht < 0) break;
    const naam = /^\/?[a-z0-9]*/.exec(klein.slice(open + 1, Math.min(dicht, open + 20)))![0];
    if (EINDE.has(naam)) uit.push("\n");
    i = dicht + 1;
    if (WEG.has(naam)) { const eind = klein.indexOf(`</${naam}`, i); if (eind < 0) break; i = eind; }
  }
  return uit.join("").replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z0-9]{2,8});/gi, teken).split("\n").map((r) => r.replace(/[^\S\n]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
