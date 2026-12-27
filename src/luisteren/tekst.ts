/** Tekst uit webpagina's halen: tekens terugzetten, opmaak eruit, en een artikel in leesbare stukken. Zonder netwerk of database. */

const NAMEN = new Map<string, string>(Object.entries({
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„",
  laquo: "«", raquo: "»", euro: "€", copy: "©", reg: "®", trade: "™", deg: "°", middot: "·", bull: "•", times: "×", shy: "", zwnj: "", zwj: "", ccedil: "ç", Ccedil: "Ç", ntilde: "ñ",
  szlig: "ß", oslash: "ø", Oslash: "Ø", aring: "å", Aring: "Å", aelig: "æ", oelig: "œ", pound: "£", sect: "§", para: "¶", frac12: "½", frac14: "¼", frac34: "¾", iexcl: "¡", iquest: "¿",
}));
// aeiouy met accent, klein en groot: é, Ë, ï …
for (const [naam, accent] of Object.entries({ acute: "\u0301", grave: "\u0300", circ: "\u0302", uml: "\u0308", tilde: "\u0303" }))
  for (const l of "aeiouyAEIOUYnNoO") { const t = (l + accent).normalize("NFC"); if (t.length === 1) NAMEN.set(l + naam, t); }

const ENT = /&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,10});/gi;
const keer = (s: string) => s.replace(ENT, (heel, e: string) => {
  if (e[0] !== "#") return NAMEN.get(e) ?? heel;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n >= 0x20 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) || n === 10 || n === 9 ? String.fromCodePoint(n) : "";
});
/** `&amp;eacute;` wordt é, ook als de feed het twee of drie keer codeerde; `&amp;amp;` wordt gewoon &amp; en niet meer. */
export function tekens(s: string): string {
  let r = keer(s);
  for (let i = 0; i < 3 && /&(?:amp;)*(?!(?:amp|lt|gt|quot|apos);)(?:#x?[0-9a-f]{1,7}|[a-z][a-z0-9]{1,10});/i.test(r); i++) { const v = keer(r); if (v === r) break; r = v; }
  return r.replace(/\u00a0/g, " ");
}

export const kap = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…`);
export const regel = (s: string, max = 300) => kap(tekens(s.replace(/<\/?(?:p|br|b|i|u|em|strong|span|a|div|sup|sub|small|font)(?:\s[^<>]{0,2000}|\/)?>/gi, " ")).replace(/\s+/g, " ").trim(), max);

/** Een stuk van een artikel: alinea, kopje, punt van een lijst of citaat. Alleen tekst, dus er kan geen code in zitten. */
export interface Blok { s: "p" | "h" | "li" | "q"; t: string }
/** Alles van <naam> tot </naam> weg. Lineair, ook bij een pagina die niet klopt. */
export function zonder(html: string, naam: string): string {
  const begin = new RegExp(`<${naam}(?=[\\s>/])`, "gi"), eind = new RegExp(`</${naam}\\s*>`, "gi"); let uit = "", van = 0;
  for (let m; (m = begin.exec(html));) {
    if (m.index < van) continue;
    uit += html.slice(van, m.index); eind.lastIndex = m.index;
    const e = eind.exec(html); van = e ? e.index + e[0].length : naam === "script" || naam === "style" ? html.length : m.index + m[0].length;
    begin.lastIndex = van;
  }
  return uit + html.slice(van);
}
const WEG = ["script", "style", "noscript", "iframe", "object", "svg", "template", "button", "form", "figure", "nav", "aside", "footer"];
const BLOKKEN = /<(\/?)(p|div|ul|ol|li|blockquote|section|article|table|tr|h[1-6]|dl|dd|dt|hr|pre|br|header|main)(?=[\s>/])[^<>]{0,2000}>/gi;
export function blokken(html: string, max = 400): Blok[] {
  let s = html.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  for (const n of WEG) s = zonder(s, n);
  const uit: Blok[] = []; let soort = "p" as Blok["s"], citaat = 0, van = 0;
  const klaar = (tot: number) => {
    const t = tekens(s.slice(van, tot).replace(/<[^<>]{0,2000}>/g, "")).replace(/\s+/g, " ").trim();
    if (t && uit.length < max) uit.push({ s: soort === "p" && citaat ? "q" : soort, t });
  };
  for (const m of s.matchAll(BLOKKEN)) {
    klaar(m.index); van = m.index + m[0].length;
    const naam = m[2].toLowerCase(), dicht = !!m[1];
    if (naam === "blockquote") citaat = Math.max(0, citaat + (dicht ? -1 : 1));
    if (naam === "br") continue;
    soort = dicht ? "p" : naam === "li" ? "li" : /^h[1-6]$/.test(naam) ? "h" : naam === "p" && soort === "li" ? "li" : "p";
  }
  klaar(s.length);
  return uit;
}
/** De tekenset uit de kop van de server, een BOM of de eerste regel van de xml. Onbekend is UTF-8. */
export function lees(data: Buffer, type: string): string {
  const begin = data.subarray(0, 1024).toString("latin1");
  const set = data[0] === 0xfe && data[1] === 0xff ? "utf-16be" : data[0] === 0xff && data[1] === 0xfe ? "utf-16le" : data[0] === 0xef && data[1] === 0xbb ? "utf-8"
    : /charset=\s*["']?([\w.-]+)/i.exec(type)?.[1] ?? /<\?xml[^>]*encoding=["']([\w.-]+)["']/i.exec(begin)?.[1] ?? /<meta[^>]*charset=["']?([\w.-]+)/i.exec(begin)?.[1] ?? "utf-8";
  try { return new TextDecoder(set).decode(data); } catch { return data.toString("utf8"); }
}

/** De waarde van een kenmerk uit het binnenste van een tag. `naam` is een vaste naam uit de code. */
export const kenmerk = (t: string, naam: string) => { const m = new RegExp(`(?:^|\\s)${naam}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(t); return m ? tekens(m[1] ?? m[2]).trim() : ""; };
/** Een link op een pagina als volledig adres, of leeg als het geen gewoon webadres is. */
export const webadres = (u: string, basis?: string): string => {
  if (!u || u.length > 2000) return "";
  try { const x = new URL(u.trim(), basis); if (x.protocol === "http:" && x.hostname !== "127.0.0.1") x.protocol = "https:"; return /^https?:$/.test(x.protocol) && !x.username ? x.href : ""; } catch { return ""; }
};
