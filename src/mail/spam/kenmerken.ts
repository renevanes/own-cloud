/**
 * Waar het filter naar kijkt in een bericht: de woorden, van wie het komt en waar de links heen gaan. Bij het leren en bij het beoordelen is dat
 * precies hetzelfde. De plek van een woord telt mee: "gratis" in het onderwerp is iets anders dan "gratis" in de tekst.
 */
import { plat } from "../../plat.js";

export interface Bericht { adres: string; naam: string; onderwerp: string; tekst: string; html: string; bijlagen: string[] }

/** Zoveel tekst is genoeg om een bericht te herkennen. Wat daarna komt kost alleen tijd. */
const TEKST = 12_000, HTML = 200_000, HOOGUIT = 1500;
/** Landen waar een gewone naam pas voor het voorlaatste stukje staat (bbc.co.uk). */
const DUBBEL = /^(?:co|com|net|org|gov|ac|edu)\.[a-z]{2}$/;
/** shop.bol.com hoort bij bol.com. */
export function hoofddomein(host: string): string {
  const d = host.toLowerCase().replace(/\.$/, "").split("."), n = DUBBEL.test(d.slice(-2).join(".")) ? 3 : 2;
  return /^[\d.]+$/.test(host) ? host : d.slice(-n).join(".");
}
export const domeinVan = (adres: string) => adres.toLowerCase().split("@").pop() ?? "";

/** `heen`: het hele adres, voor wie de link wil openen of vergelijken. */
export interface Link { host: string; tekst: string; heen: string }
/** Diensten die een link omwikkelen om hem na te kijken: Outlook en Google zetten het echte adres erin, bij de andere is het niet te zien. */
const OMWIKKELD = /(?:^|\.)safelinks\.protection\.outlook\.com$/, DICHT = /(?:^|\.)(?:urldefense(?:\.proofpoint)?\.com|linkprotect\.cudasvc\.com|mimecast\.com|mimecastprotect\.com|fireeye\.com)$/;
export const nietTeZien = (host: string) => DICHT.test(host);
const TEKEN: Record<string, string> = { amp: "&", colon: ":", sol: "/", period: ".", quest: "?", equals: "=", num: "#", commat: "@", hyphen: "-", lowbar: "_", tab: "", newline: "", nbsp: " ", quot: '"', lt: "<", gt: ">" };
/** Een adres kan ook in codes geschreven zijn (&#104;ttps). De browser leest daar gewoon het adres in, dus wij ook. */
const ontcijfer = (s: string) => s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));?/gi, (heel, h, d, naam) => (naam ? TEKEN[naam.toLowerCase()] ?? heel : (() => { const n = h ? parseInt(h, 16) : Number(d); return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ""; })()));
function echtAdres(s: string, basis?: string): URL | null {
  try {
    const u = new URL(ontcijfer(s).replace(/[\t\r\n]/g, "").trim(), basis); if (!/^https?:$/.test(u.protocol) || u.hostname === "-") return null;
    const h = u.hostname.toLowerCase();
    const in_ = OMWIKKELD.test(h) ? u.searchParams.get("url") : /^(?:www\.)?google\.[a-z.]{2,6}$/.test(h) && u.pathname === "/url" ? u.searchParams.get("q") ?? u.searchParams.get("url") : null;
    return in_ && /^https?:/i.test(in_) ? new URL(in_) : u;
  } catch { return null; }
}
/** De links uit de opmaak, met wat erop staat; en uit gewone tekst alleen het adres. */
export function linksUit(b: Pick<Bericht, "html" | "tekst">): Link[] {
  const uit: Link[] = [], html = b.html.slice(0, HTML), HREF = /^[^>]{0,2000}?href\s*=\s*(?:"([^"]{1,3000})"|'([^']{1,3000})'|([^\s"'>]{1,3000}))/i, van = (stuk?: string) => { const m = stuk && HREF.exec(stuk.slice(0, 6000)); return m ? m[1] ?? m[2] ?? m[3] : undefined; };
  const basis = echtAdres(van(/<base[\s/][^>]{0,1000}/i.exec(html)?.[0]) ?? "", "http://-")?.href ?? "http://-";
  for (const stuk of html.split(/<a(?:rea)?[\s/]/i).slice(1, 301)) {
    const adres = van(stuk), u = adres && echtAdres(adres, basis); if (!u) continue;
    const begin = stuk.indexOf(">") + 1, eind = stuk.search(/<\/a/i);
    uit.push({ host: u.hostname.toLowerCase(), heen: u.href, tekst: ontcijfer(stuk.slice(begin, Math.min(eind < 0 ? begin + 200 : eind, begin + 500)).replace(/<[^>]*>/g, " ").replace(/&(?:#8203|#x200b|zwnj|zwj|shy);?/gi, "")).replace(/\s+/g, " ").trim() });
  }
  if (!uit.length) for (const [adres] of b.tekst.slice(0, TEKST).matchAll(/https?:\/\/[^\s<>"')\]]+/gi)) { const u = echtAdres(adres); if (u) uit.push({ host: u.hostname.toLowerCase(), heen: u.href, tekst: "" }); if (uit.length >= 300) break; }
  return uit;
}

const WOORD = /[\p{L}\p{N}€$£%][\p{L}\p{N}€$£%'’-]*/gu;
function woorden(tekst: string, voor: string, uit: Set<string>, paren: boolean) {
  let vorig = "";
  for (const [heel] of plat(tekst).matchAll(WOORD)) {
    const w = heel.replace(/['’-]+$/, "");
    // Een lang nummer of een code is elke keer anders: alleen dát het er staat zegt iets.
    const k = w.length > 24 ? `lang:${Math.min(9, w.length >> 4)}` : /^\d+$/.test(w) ? `getal:${Math.min(12, w.length)}` : w;
    if (k.length < 2 && !/[€$£%]/.test(k)) { vorig = ""; continue; }
    uit.add(voor + k);
    if (paren && vorig) uit.add(`${voor}${vorig} ${k}`);
    vorig = k;
    if (uit.size >= HOOGUIT) return;
  }
}

/** Elk kenmerk één keer, hoe vaak het er ook in staat. */
export function kenmerken(b: Bericht): Set<string> {
  const uit = new Set<string>(), van = b.adres.toLowerCase();
  if (van) { uit.add(`van:${van}`); uit.add(`domein:${hoofddomein(domeinVan(van))}`); }
  woorden(b.naam, "naam:", uit, false);
  woorden(b.onderwerp, "onderwerp:", uit, true);
  for (const l of linksUit(b)) { uit.add(`link:${l.host}`); uit.add(`link:${hoofddomein(l.host)}`); if (uit.size > 400) break; }
  for (const n of b.bijlagen.slice(0, 50)) uit.add(`bijlage:${/\.([a-z0-9]{1,8})$/i.exec(n)?.[1].toLowerCase() ?? "?"}`);
  if (/!{2,}/.test(b.onderwerp)) uit.add("onderwerp:!!");
  if (b.html && !b.tekst.trim()) uit.add("vorm:alleen-beeld");
  woorden(b.tekst.slice(0, TEKST), "", uit, true);
  return uit;
}
