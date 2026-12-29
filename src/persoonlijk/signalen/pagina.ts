/** Een webpagina of nieuwsfeed lezen: welke berichten staan erop, welke passen bij de trefwoorden, en welke datum noemen ze? */
import { XMLParser } from "fast-xml-parser";
import { Parser } from "htmlparser2";
import { veiligAdres } from "../../veiligophalen.js";

export interface Link { adres: string; titel: string; /** Alleen uit een feed: waar het over gaat, zonder opmaak, en wanneer het verscheen. */ tekst?: string; op?: number }
const MAX_LINKS = 800;
/** Kleine letters zonder accenten, om te vergelijken. */
export const vouw = (s: string) => s.normalize("NFD").replace(/\p{Mn}/gu, "").toLowerCase();
export const past = (tekst: string, woorden: string[]) => { const t = vouw(tekst); return !woorden.length || woorden.some((w) => t.includes(vouw(w))); };
const netjes = (s: string) => s.replace(/\s+/g, " ").trim();
const site = (u: URL) => u.hostname.replace(/^www\./, "");

const NIET = new Set(["script", "style", "noscript"]);
/** De links naar andere pagina's van dezelfde site, elk adres één keer (de langste tekst telt), en de gewone tekst van de pagina. */
export function leesHtml(html: string, basis: string): { titel: string; tekst: string; links: Link[] } {
  const thuis = new URL(basis); thuis.hash = "";
  const per = new Map<string, string>(); let open: { adres: string; tekst: string } | null = null, stil = 0, inTitel = false, titel = "", tekst = "";
  const klaar = () => { if (open && (per.has(open.adres) || per.size < MAX_LINKS)) { const t = netjes(open.tekst).slice(0, 300); if (t.length >= (per.get(open.adres)?.length ?? 0)) per.set(open.adres, t); } open = null; };
  const p = new Parser({
    onopentag(naam, a) {
      if (NIET.has(naam)) stil++;
      if (naam === "title") inTitel = true;
      if (naam === "a") {
        klaar();
        try { const u = new URL(a.href ?? "", thuis); u.hash = ""; if (a.href && /^https?:$/.test(u.protocol) && site(u) === site(thuis) && u.href !== thuis.href) open = { adres: veiligAdres(u.href).href, tekst: "" }; } catch { /* geen link */ }
      }
      if (tekst.length < 60_000) tekst += " "; if (open) open.tekst += " ";
    },
    ontext(t) { if (stil) return; if (inTitel) titel += t; else { if (tekst.length < 60_000) tekst += t; if (open && open.tekst.length < 2000) open.tekst += t; } },
    onclosetag(naam) { if (NIET.has(naam)) stil = Math.max(0, stil - 1); if (naam === "title") inTitel = false; if (naam === "a") klaar(); },
  }, { decodeEntities: true });
  p.end(html); klaar();
  return { titel: netjes(titel).slice(0, 200), tekst: netjes(tekst), links: [...per].map(([adres, titel]) => ({ adres, titel })) };
}

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", processEntities: true, htmlEntities: true });
const lijst = (x: unknown): any[] => (Array.isArray(x) ? x : x === undefined || x === null ? [] : [x]);
const woord = (x: any): string => netjes(String(typeof x === "object" && x ? x["#text"] ?? "" : x ?? ""));
/** RSS of Atom; null als het geen feed is. */
export function leesFeed(tekst: string): { titel: string; links: Link[] } | null {
  if (!/<(?:rss|feed|rdf:RDF)[\s>]/i.test(tekst.slice(0, 2000))) return null;
  let d: any; try { d = xml.parse(tekst); } catch { return null; }
  const rss = d.rss?.channel ?? d["rdf:RDF"]?.channel, items = [...lijst(rss?.item), ...lijst(d["rdf:RDF"]?.item), ...lijst(d.feed?.entry)];
  const links = items.slice(0, MAX_LINKS).flatMap((i) => {
    const los = lijst(i.link), adres = typeof los[0] === "string" ? los[0] : (los.find((l) => !l["@rel"] || l["@rel"] === "alternate") ?? los[0])?.["@href"];
    const op = Date.parse(woord(i.pubDate ?? i.published ?? i.updated ?? i["dc:date"])), over = woord(i.description ?? i.summary).replace(/<[^>]*>/g, " ");
    try { return [{ adres: veiligAdres(String(adres)).href, titel: woord(i.title).slice(0, 300), ...(over.trim() ? { tekst: netjes(over).slice(0, 4000) } : {}), ...(op ? { op } : {}) }]; } catch { return []; }
  });
  return { titel: woord(rss?.title ?? d.feed?.title), links };
}

/** Het laatste stuk van een adres als woorden: "/nieuws/vrijlating-zeehond/" wordt "vrijlating zeehond". */
export const slak = (adres: string) => { try { return decodeURIComponent(new URL(adres).pathname.split("/").filter(Boolean).at(-1) ?? "").replace(/[-_]/g, " "); } catch { return ""; } };

/** Een stuk van de tekst rond het eerste trefwoord, afgebroken op hele woorden. */
export function stukje(tekst: string, woorden: string[], max = 220): string {
  const t = vouw(tekst), plek = Math.min(...woorden.map((w) => t.indexOf(vouw(w))).filter((i) => i >= 0), Infinity);
  let van = plek === Infinity ? 0 : Math.max(0, Math.min(plek, tekst.length) - Math.floor(max / 4));
  if (van) { const spatie = tekst.indexOf(" ", van); van = spatie < 0 ? 0 : spatie + 1; }
  let tot = Math.min(tekst.length, van + max);
  if (tot < tekst.length) { const spatie = tekst.lastIndexOf(" ", tot); if (spatie > van + max / 2) tot = spatie; }
  return `${van ? "… " : ""}${tekst.slice(van, tot).trim()}${tot < tekst.length ? " …" : ""}`;
}

const MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
const WOORD = /(?<!\d)([0-3]?\d) (januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december|jan|feb|mrt|apr|jun|jul|aug|sept|sep|okt|nov|dec)\b\.?(?: ((?:19|20)\d{2})(?!\d))?/g;
const CIJFER = /(?<!\d)([0-3]?\d)[-/]([01]?\d)[-/]((?:19|20)\d{2})(?!\d)/g;
const dagVan = (j: number, m: number, d: number) => { const t = new Date(Date.UTC(j, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : ""; };
const maandVan = (s: string) => (s === "mrt" ? 3 : s === "sept" ? 9 : MAANDEN.findIndex((m) => m.startsWith(s)) + 1);
/** Zonder jaar: het jaar waarin de datum het dichtst bij vandaag ligt, bij gelijk de komende. */
function dichtstbij(m: number, d: number, vandaag: string): string {
  const nu = Date.parse(vandaag), jaar = Number(vandaag.slice(0, 4));
  return [jaar + 1, jaar, jaar - 1].map((j) => dagVan(j, m, d)).filter(Boolean).sort((a, b) => Math.abs(Date.parse(a) - nu) - Math.abs(Date.parse(b) - nu))[0] ?? "";
}
const uurIn = (t: string) => {
  // "14.30" zonder "uur" kan ook een bedrag zijn.
  for (const m of t.matchAll(/(?<![\d:.])([01]?\d|2[0-3])([:.])([0-5]\d)( ?uur\b)?(?!\d)/g)) if (m[4] || m[2] === ":") return `${m[1].padStart(2, "0")}:${m[3]}`;
  const heel = /(?<![\d:.,])([01]?\d|2[0-3]) uur\b/.exec(t);
  return heel ? `${heel[1].padStart(2, "0")}:00` : "";
};
/** De eerste datum in een Nederlandse tekst, met de tijd die erna staat. Een datum vanaf vandaag gaat voor op een eerdere. */
export function datumUit(tekst: string, vandaag: string): { dag: string; tijd: string } {
  const t = vouw(tekst.slice(0, 6000)).replace(/\s/g, " ");
  const alle = [...[...t.matchAll(WOORD)].map((m) => ({ m, dag: m[3] ? dagVan(+m[3], maandVan(m[2]), +m[1]) : dichtstbij(maandVan(m[2]), +m[1], vandaag) })),
    ...[...t.matchAll(CIJFER)].map((m) => ({ m, dag: dagVan(+m[3], +m[2], +m[1]) }))].filter((x) => x.dag).sort((a, b) => a.m.index - b.m.index);
  const beste = alle.find((x) => x.dag >= vandaag) ?? alle[0];
  return beste ? { dag: beste.dag, tijd: uurIn(t.slice(beste.m.index + beste.m[0].length, beste.m.index + beste.m[0].length + 80)) } : { dag: "", tijd: "" };
}
