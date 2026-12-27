/**
 * Een vraag aan een server die WebDAV praat, en het antwoord lezen. Gebruikt voor agenda's en contacten (bijhouden/dav.ts) en voor bestanden
 * (gdrive/webdav.ts) van een andere dienst. Alleen PROPFIND en REPORT: vragen wat er staat. Bij de dienst verandert dus niets.
 */
import { XMLParser } from "fast-xml-parser";
import { adem } from "./druk.js";
import { DaarWeg, Later, netwerk, wachttijd } from "./gdrive/lezer.js";
import { fout, type Koppeling } from "./koppelingen/basis.js";

const MB = 1024 ** 2;
const lijstjes = new Set(["response", "propstat", "comp", "href"]);
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, processEntities: false, parseTagValue: false, parseAttributeValue: false, trimValues: false, cdataPropName: "cdata", isArray: (naam) => lijstjes.has(naam) });
const TEKENS: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const ontsleutel = (s: string) => s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(lt|gt|amp|quot|apos));/gi, (heel, hex?: string, dec?: string, naam?: string) => { const n = hex ? parseInt(hex, 16) : Number(dec); return naam ? TEKENS[naam.toLowerCase()] : n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : heel; });
export type Xml = { [naam: string]: Xml | Xml[] | string | undefined };
/** De tekst in een veld; gewoon, of als CDATA (dan staan er geen codes in). */
export function tekst(v: unknown): string {
  if (typeof v === "string") return ontsleutel(v);
  if (Array.isArray(v)) return tekst(v[0]);
  if (!v || typeof v !== "object") return "";
  const o = v as { "#text"?: string; cdata?: string | string[] };
  return o.cdata !== undefined ? [o.cdata].flat().join("") : ontsleutel(o["#text"] ?? "");
}
export const onder = (v: unknown, naam: string): Xml | undefined => { const o = Array.isArray(v) ? v[0] as Xml : v as Xml | undefined; return o && typeof o === "object" ? (Array.isArray(o[naam]) ? (o[naam] as Xml[])[0] : o[naam] as Xml | undefined) : undefined; };
export const heeft = (v: unknown, naam: string) => !!v && typeof v === "object" && naam in (Array.isArray(v) ? v[0] as object : v);
export interface Antwoord { href: string; /** Wat er gevonden is; leeg als dit adres er niet is. */ prop: Xml; status: number }

export const NS = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="urn:ietf:params:xml:ns:carddav" xmlns:s="http://calendarserver.org/ns/" xmlns:i="http://apple.com/ns/ical/" xmlns:oc="http://owncloud.org/ns" xmlns:nc="http://nextcloud.org/ns"';
export const xml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export const wil = (...namen: string[]) => `<?xml version="1.0" encoding="utf-8"?><d:propfind ${NS}><d:prop>${namen.map((n) => `<${n}/>`).join("")}</d:prop></d:propfind>`;
const nummer = (status: string) => Number(/\s(\d{3})\b/.exec(status)?.[1] ?? 0);
/** Een adres als vast nummer: het pad, zonder verschil tussen %40 en @. iCloud kan een account naar een andere server verhuizen. */
export const pad = (href: string, basis: string) => { const p = new URL(href, basis).pathname; try { return decodeURIComponent(p); } catch { return p; } };
export const hrefIn = (v: unknown) => tekst(onder(v, "href")).trim();

/** Wat de server zelf antwoordde; bij een fout van `vraag`. 413 = het antwoord is te groot voor ons. */
export const davStatus = (e: unknown) => (e as { dav?: number }).dav ?? 0;

/** In stapels, want een map met tienduizenden bestanden geeft een heel lang antwoord en daar mag de rest niet op wachten. */
async function lees(heel: string, wie: string): Promise<Antwoord[]> {
  const mis = () => fout(`${wie} gaf geen leesbaar antwoord`), begin = heel.slice(0, 4000); if (/<!DOCTYPE|<!ENTITY/i.test(begin)) throw mis();
  if (!/<(?:[\w.-]+:)?multistatus[\s/>]/.test(begin)) return [];
  // Een half antwoord is gevaarlijk: wat ontbreekt lijkt dan weggegooid.
  if (!/(?:<\/(?:[\w.-]+:)?multistatus\s*>|<(?:[\w.-]+:)?multistatus[^<>]*\/>)\s*$/.test(heel.slice(-300))) throw mis();
  const eerste = heel.search(/<(?:[\w.-]+:)?response[\s>]/); if (eerste < 0) return [];
  const uit: Antwoord[] = [], einde = /<\/(?:[\w.-]+:)?response\s*>/g; einde.lastIndex = eerste; let van = eerste, n = 0, eind = eerste;
  const neem = (tot: number) => {
    let bron: Xml; try { bron = parser.parse(`<x>${heel.slice(van, tot)}</x>`) as Xml; } catch { throw mis(); }
    for (const a of (onder(bron, "x")?.response ?? []) as Xml[]) {
      const goed = ((a.propstat ?? []) as Xml[]).filter((p) => { const s = nummer(tekst(p.status)); return !s || s < 300; }), status = nummer(tekst(a.status));
      uit.push({ href: tekst(a.href).trim(), prop: Object.assign({}, ...goed.map((p) => (typeof p.prop === "object" ? p.prop : {}))) as Xml, status: status || (a.propstat && !goed.length ? 404 : 200) });
    }
    van = tot; n = 0;
  };
  for (let m = einde.exec(heel); m; m = einde.exec(heel)) { eind = einde.lastIndex; if (++n === 250) { neem(eind); await adem(); } }
  if (n) neem(eind);
  return uit;
}

/** Eén vraag. Een doorverwijzing volgen we alleen naar een adres dat bij deze dienst hoort; koppelingen/index.ts bewaakt dat. `niets` = de zin als hier geen WebDAV is. */
export async function vraag(k: Koppeling, methode: "PROPFIND" | "REPORT", adres: string, inhoud: string, diep: 0 | 1, niets: string): Promise<{ adres: string; antwoorden: Antwoord[] }> {
  const wie = k.dienst.zin ?? k.dienst.naam; let u = new URL(adres);
  for (let keer = 0; ; keer++) {
    let r; try { r = await k.haal(u.href, { methode, inhoud, kop: { Depth: String(diep), "Content-Type": "application/xml; charset=utf-8", Accept: "application/xml, text/xml;q=0.9, */*;q=0.1" }, max: 64 * MB, tijd: 90_000 }); } catch (e) {
      if ((e as Error).message === "Dit is te groot om op te halen") throw Object.assign(fout("Hier staat te veel in één map."), { dav: 413 });
      throw keer && !(e as { statusCode?: number }).statusCode ? fout("Dit adres stuurt door naar een andere server. Vul het adres van die server in.") : netwerk(e, wie);
    }
    if (r.status >= 300 && r.status < 400 && r.kop.location && keer < 5) { u = new URL(r.kop.location, u); continue; }
    if (r.status === 401) throw fout("Het adres of wachtwoord klopt niet. Gebruik je inloggen in twee stappen, maak dan een app-wachtwoord.", 401);
    if (r.status === 429 || r.status >= 500) throw Object.assign(new Later(wachttijd(r.kop), wie), { dav: r.status });
    if (r.status === 404 || r.status === 410) throw new DaarWeg();
    if (r.status !== 207) throw Object.assign(fout(r.status === 403 ? `${wie} laat dit niet toe.` : niets), { geenDav: true, dav: r.status });
    return { adres: u.href, antwoorden: await lees(r.tekst, wie) };
  }
}
