/**
 * Feeds van podcasts en nieuwssites (RSS, RDF en Atom), en lijsten met abonnementen (OPML). Overgenomen uit PodcastFeed en NieuwsFeed van
 * René Tools. Leest alleen de velden die nodig zijn met een eigen, lineaire lezer: feeds kloppen vaak net niet, en zo kan een feed
 * ook geen entiteiten laten uitvouwen.
 */
import { kap, platteTekst, regel, tekens } from "./tekst.js";

const mis = (tekst: string) => Object.assign(new Error(tekst), { statusCode: 400 });
const naamRe = (naam: string) => naam.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Een tag met zijn kenmerken: begin van de inhoud, en de kenmerken als tekst. */
interface Tag { kenmerken: string; van: number; leeg: boolean; index: number }
function zoekTag(s: string, naam: string, vanaf = 0): Tag | null {
  const re = new RegExp(`<${naamRe(naam)}(?=[\\s>/])([^<>]*)>`, "gi"); re.lastIndex = vanaf;
  const m = re.exec(s);
  return m && { kenmerken: m[1], van: m.index + m[0].length, leeg: m[1].endsWith("/"), index: m.index };
}
export const kenmerk = (t: string, naam: string) => { const m = new RegExp(`(?:^|\\s)${naamRe(naam)}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(t); return m ? tekens(m[1] ?? m[2]).trim() : ""; };
/** De inhoud van het eerste element met deze naam, met CDATA uitgepakt. Tekens zijn één keer teruggezet: wat overblijft is de html die de maker schreef. */
function veld(s: string, naam: string): string {
  const t = zoekTag(s, naam); if (!t || t.leeg) return "";
  const dicht = new RegExp(`</${naamRe(naam)}\\s*>`, "gi");
  let uit = "", van = t.van;
  for (;;) {
    dicht.lastIndex = van;
    const c = s.indexOf("<![CDATA[", van), e = dicht.exec(s), eind = e?.index ?? s.length;
    if (c < 0 || c > eind) return uit + los(s.slice(van, eind));
    const ce = s.indexOf("]]>", c); uit += los(s.slice(van, c)) + s.slice(c + 9, ce < 0 ? s.length : ce);
    if (ce < 0) return uit;
    van = ce + 3;
  }
}
const los = (s: string) => s.replace(/&(lt|gt|quot|apos|amp|#\d{1,7}|#x[0-9a-f]{1,6});/gi, (h) => (h.toLowerCase() === "&lt;" ? "<" : h.toLowerCase() === "&gt;" ? ">" : h.toLowerCase() === "&amp;" ? "&" : tekens(h)));
const eerste = (s: string, ...namen: string[]) => { for (const n of namen) { const v = veld(s, n); if (v.trim()) return v; } return ""; };
const langste = (s: string, ...namen: string[]) => namen.map((n) => veld(s, n)).reduce((a, b) => (b.length > a.length ? b : a), "");

export const webadres = (u: string, basis?: string): string => {
  if (!u || u.length > 2000) return "";
  try { const x = new URL(u.trim(), basis); if (x.protocol === "http:" && x.hostname !== "127.0.0.1") x.protocol = "https:"; return /^https?:$/.test(x.protocol) && !x.username ? x.href : ""; } catch { return ""; }
};
/** De datum van een feed in ms, 0 = onbekend. Kent ook "Do, 24 dec 2026" en datums zonder tijd. */
export function datum(s: string): number {
  const t = s.replace(/\s+/g, " ").trim(); if (!t) return 0;
  const nl = t.replace(/^[a-z]{2,9}\.?, ?/i, "").replace(/\b(mrt|maa)[a-z]*\b/i, "Mar").replace(/\bmei\b/i, "May").replace(/\bokt[a-z]*\b/i, "Oct").replace(/\bCES?T\b/, (z) => (z === "CEST" ? "+0200" : "+0100"));
  for (const x of [t, nl]) { const d = Date.parse(x); if (Number.isFinite(d) && d > 0) return d; }
  return 0;
}
/** "1:02:03", "62:03" of "3723" naar seconden. */
export function duur(s: string): number {
  const n = s.trim().split(":").map(Number);
  return n.length > 3 || n.some((x) => !Number.isFinite(x) || x < 0) ? 0 : Math.round(n.reduce((a, b) => a * 60 + b, 0));
}

export interface Stuk {
  guid: string; titel: string; link: string; html: string; beeld: string; datum: number; maker: string;
  /** Het geluid, als het een podcast is. */
  geluid: string; type: string; grootte: number; duur: number; hoofdstukken: string;
}
export interface Feed { titel: string; maker: string; beeld: string; tekst: string; link: string; stukken: Stuk[] }

function* delen(s: string, naam: string): Generator<string> {
  const dicht = new RegExp(`</${naam}\\s*>`, "gi");
  for (let t = zoekTag(s, naam); t;) {
    // Een sluittag binnen CDATA telt niet mee.
    let eind = -1; dicht.lastIndex = t.van;
    for (let e; (e = dicht.exec(s));) { const c = s.lastIndexOf("<![CDATA[", e.index); if (c >= t.van && s.indexOf("]]>", c) > e.index) { dicht.lastIndex = s.indexOf("]]>", c); continue; } eind = e.index; break; }
    if (eind < 0) return;
    yield s.slice(t.van, eind);
    t = zoekTag(s, naam, eind);
  }
}
function atomLink(s: string, rel: string): Tag | null {
  for (let t = zoekTag(s, "link"); t; t = zoekTag(s, "link", t.van)) if ((kenmerk(t.kenmerken, "rel") || "alternate") === rel) return t;
  return null;
}
const BEELD = /\.(?:jpe?g|png|webp|gif|avif)(?:\?|$)/i;

/** Zonder wat er tussen <!-- en --> staat: daar kan een oud stuk in zitten. Een begin zonder eind blijft gewone tekst. */
const zonderUitleg = (xml: string) => xml.split("<!--").map((d, i) => (i && d.includes("-->") ? d.slice(d.indexOf("-->") + 3) : d)).join("");
export function leesFeed(xml: string, adres: string, max: number): Feed {
  const s = zonderUitleg(xml), atom = /<feed[\s>]/i.test(s.slice(0, 5000)) && !/<rss[\s>]/i.test(s.slice(0, 5000)), deel = atom ? "entry" : "item";
  if (!atom && !/<(?:rss|rdf:RDF|channel)[\s>]/i.test(s.slice(0, 5000))) throw mis("Op dit adres staat geen feed");
  const eersteStuk = zoekTag(s, deel)?.index ?? s.length;
  // Kopvelden kunnen ook na de stukken staan; die zijn dan toch van ondergeschikt belang.
  const kop = s.slice(0, eersteStuk), plaatje = zoekTag(kop, "itunes:image"), stukken: Stuk[] = [];
  const basis = (t: string) => webadres(t, adres);
  for (const i of delen(s, deel)) {
    const bijlage = atom ? atomLink(i, "enclosure") : zoekTag(i, "enclosure"), inhoud: Tag[] = [];
    for (let t = zoekTag(i, "media:content"); t && inhoud.length < 10; t = zoekTag(i, "media:content", t.van)) inhoud.push(t);
    const type = bijlage ? kenmerk(bijlage.kenmerken, "type") : "", url = bijlage ? basis(kenmerk(bijlage.kenmerken, atom ? "href" : "url")) : "";
    const media = inhoud.find((t) => /^(?:audio|video)/.test(kenmerk(t.kenmerken, "type"))), geluid = url && !/^image/.test(type) && !BEELD.test(url) ? url : media ? basis(kenmerk(media.kenmerken, "url")) : "";
    const html = atom ? langste(i, "content", "summary") : langste(i, "content:encoded", "description", "itunes:summary");
    const mediaBeeld = inhoud.find((t) => kenmerk(t.kenmerken, "medium") === "image" || /^image/.test(kenmerk(t.kenmerken, "type")) || BEELD.test(kenmerk(t.kenmerken, "url"))) ?? zoekTag(i, "media:thumbnail"), eigen = zoekTag(i, "itunes:image");
    const hoofd = zoekTag(i, "podcast:chapters"), link = basis(atom ? kenmerk(atomLink(i, "alternate")?.kenmerken ?? "", "href") : tekens(veld(i, "link")).trim());
    const beeld = eigen ? basis(kenmerk(eigen.kenmerken, "href")) : mediaBeeld ? basis(kenmerk(mediaBeeld.kenmerken, "url")) : /^image/.test(type) || BEELD.test(url) ? url : basis(/<img\b[^<>]{0,2000}?\bsrc\s*=\s*["']([^"'<>\s]{1,1000})["']/i.exec(html)?.[1] ?? "");
    stukken.push({
      guid: kap(tekens(veld(i, atom ? "id" : "guid")).trim(), 500) || geluid || link, titel: regel(veld(i, "title")), link, html, beeld,
      datum: datum(tekens(eerste(i, ...(atom ? ["published", "updated"] : ["pubDate", "dc:date", "published"])))), maker: regel(atom ? veld(veld(i, "author"), "name") : eerste(i, "dc:creator", "itunes:author", "author"), 120).replace(/^\S+@\S+ \((.+)\)$/, "$1"),
      geluid, type: geluid === url ? type : media ? kenmerk(media.kenmerken, "type") : "", grootte: Number(bijlage && kenmerk(bijlage.kenmerken, "length")) || 0, duur: duur(veld(i, "itunes:duration")),
      hoofdstukken: hoofd && /json|^$/i.test(kenmerk(hoofd.kenmerken, "type")) ? basis(kenmerk(hoofd.kenmerken, "url")) : "",
    });
    if (stukken.length >= max * 4) break; // ruim lezen: sommige feeds staan met de oudste bovenaan
  }
  stukken.sort((a, b) => b.datum - a.datum);
  return {
    titel: regel(veld(kop, "title")), maker: regel(eerste(kop, "itunes:author", ...(atom ? ["name"] : ["managingEditor"])), 200), tekst: platteTekst(langste(kop, "description", "itunes:summary", "subtitle"), 3000),
    beeld: plaatje ? basis(kenmerk(plaatje.kenmerken, "href")) : basis(tekens(atom ? eerste(kop, "logo", "icon") : veld(veld(kop, "image"), "url")).trim()),
    link: basis(atom ? kenmerk(atomLink(kop, "alternate")?.kenmerken ?? "", "href") : tekens(veld(kop.replace(/<image[\s>][\s\S]*?<\/image>/gi, ""), "link")).trim()), stukken: stukken.slice(0, max),
  };
}

/** De feeds die een webpagina zelf noemt (link rel=alternate). */
export function feedsOpPagina(html: string, adres: string): string[] {
  const uit: string[] = [];
  for (let t = zoekTag(html, "link"); t && uit.length < 5; t = zoekTag(html, "link", t.van))
    if (/alternate/i.test(kenmerk(t.kenmerken, "rel")) && /^application\/(?:rss|atom|rdf)\+xml/i.test(kenmerk(t.kenmerken, "type")) && !/comment|reactie/i.test(kenmerk(t.kenmerken, "title"))) { const u = webadres(kenmerk(t.kenmerken, "href"), adres); if (u) uit.push(u); }
  return uit;
}

export interface Abonnement { titel: string; feed: string }
export function leesOpml(xml: string): Abonnement[] {
  if (!/<opml[\s>]/i.test(xml.slice(0, 5000))) throw mis("Dit is geen bestand met abonnementen (OPML)");
  const uit = new Map<string, Abonnement>();
  for (let t = zoekTag(xml, "outline"); t && uit.size < 500; t = zoekTag(xml, "outline", t.van)) {
    const feed = webadres(kenmerk(t.kenmerken, "xmlUrl")); if (feed) uit.set(feed, { feed, titel: kap(kenmerk(t.kenmerken, "text") || kenmerk(t.kenmerken, "title"), 300) });
  }
  return [...uit.values()];
}
const xmlTekst = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!).replace(/[\0-\x1f]/g, " ");
export const maakOpml = (titel: string, lijst: Abonnement[]) => `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head><title>${xmlTekst(titel)}</title></head>\n  <body>\n${lijst.map((a) => `    <outline type="rss" text="${xmlTekst(a.titel)}" title="${xmlTekst(a.titel)}" xmlUrl="${xmlTekst(a.feed)}"/>\n`).join("")}  </body>\n</opml>\n`;
