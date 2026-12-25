import { kenmerk } from "./feed.js";
import { regel } from "./tekst.js";

/** Het bestand waarmee elke browser bladwijzers uitwisselt (Netscape Bookmark File). Zonder netwerk of database. */
export interface Bladwijzer { url: string; titel: string; map: string; datum: number }
/** Mappen die elke browser zelf heeft: die zeggen niets. */
const VAST = /^(?:bookmarks? ?(?:bar|menu|toolbar)?|bladwijzers?|bladwijzer(?:balk|menu|werkbalk)|favorieten(?:balk)?|favorites(?: bar)?|other bookmarks|andere bladwijzers|mobile bookmarks|mobiele bladwijzers)$/i;
export function leesBladwijzers(html: string, max = 20_000): Bladwijzer[] {
  const uit: Bladwijzer[] = [], mappen: string[] = []; let volgende = "";
  // Elk stukje begint bij "<", dus dit blijft lineair, ook bij een bestand dat niet klopt.
  for (const deel of html.split("<")) {
    const e = deel.indexOf(">"); if (e < 0) continue;
    const tag = deel.slice(0, e), naam = /^\/?[a-z\d]+/i.exec(tag)?.[0].toLowerCase(), tekst = deel.slice(e + 1);
    if (naam === "h3") volgende = regel(tekst, 80);
    else if (naam === "dl") { mappen.push(volgende); volgende = ""; }
    else if (naam === "/dl") mappen.pop();
    else if (naam === "a" && uit.length < max) {
      const url = kenmerk(tag, "href"), op = Number(kenmerk(tag, "add_date")) || 0;
      if (/^https?:\/\//i.test(url)) uit.push({ url, titel: regel(tekst), map: [...mappen].reverse().find((m) => m && !VAST.test(m)) ?? "", datum: op > 1e14 ? op / 1000 : op > 1e11 ? op : op * 1000 });
    }
  }
  return uit;
}
const net = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export function maakBladwijzers(lijst: Bladwijzer[]): string {
  const mappen = new Map<string, Bladwijzer[]>(); for (const b of lijst) mappen.set(b.map, [...(mappen.get(b.map) ?? []), b]);
  const rij = (l: Bladwijzer[]) => l.map((b) => `<DT><A HREF="${net(b.url)}" ADD_DATE="${Math.floor(b.datum / 1000)}">${net(b.titel)}</A>`).join("\n");
  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n${[...mappen].map(([map, l]) => (map ? `<DT><H3>${net(map)}</H3>\n<DL><p>\n${rij(l)}\n</DL><p>` : rij(l))).join("\n")}\n</DL><p>\n`;
}
