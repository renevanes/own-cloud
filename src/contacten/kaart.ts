/**
 * Alles op een contactkaart dat het scherm laat zien: meer mailadressen en nummers, adressen, verjaardag, bedrijf en notitie.
 * De kaart zelf (vCard) blijft de bron. Bij opslaan wijzigen alleen de regels die echt anders zijn; wat een telefoon of ander
 * programma er verder op zette, blijft staan.
 */
import { plat } from "../plat.js";

export const SOORTEN = ["", "home", "work", "cell"] as const;
export type Soort = (typeof SOORTEN)[number];
export interface Waarde { waarde: string; soort: Soort }
export interface Adres { straat: string; postcode: string; plaats: string; regio: string; land: string; /** Postbus en toevoeging: staan niet op het scherm, maar gaan niet verloren. */ postbus: string; extra: string; soort: Soort }
export interface Details { emails: Waarde[]; phones: Waarde[]; adressen: Adres[]; /** JJJJ-MM-DD, of --MM-DD zonder jaar. */ verjaardag: string; bedrijf: string; notitie: string; /** Familie, Sportclub: staat als CATEGORIES op de kaart. */ groepen: string[] }

interface Regel { groep: string; naam: string; params: string; waarde: string; rauw: string }
const REGEL = /^(?:([\w-]+)\.)?([\w-]+)((?:;(?:[^":;]|"[^"]*")*)*):(.*)$/;
export function regelsVan(kaart: string): Regel[] {
  return kaart.replace(/\r?\n[ \t]/g, "").split(/\r?\n/).filter((r) => r.trim()).map((rauw) => {
    const m = REGEL.exec(rauw);
    return m ? { groep: m[1] ?? "", naam: m[2].toUpperCase(), params: m[3], waarde: m[4], rauw } : { groep: "", naam: "", params: "", waarde: "", rauw };
  });
}
export const maakKaart = (regels: { rauw: string }[]) => regels.map((r) => r.rauw).join("\r\n") + "\r\n";

const lees = (s: string) => s.replace(/\\([nN,;:\\])/g, (_h, c: string) => (c === "n" || c === "N" ? "\n" : c));
const schrijf = (s: string) => s.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/[,;]/g, (c) => "\\" + c);
/** Knippen op puntkomma's die geen onderdeel van de tekst zelf zijn. */
const velden = (s: string) => (s.match(/(?:\\.|[^;\\]|\\$)*(?:;|$)/g) ?? []).map((v) => lees(v.replace(/;$/, "")).trim());
const soortVan = (params: string): Soort => { const p = params.toLowerCase(); return /\b(?:cell|mobile)\b/.test(p) ? "cell" : /\bwork\b/.test(p) ? "work" : /\bhome\b/.test(p) ? "home" : ""; };
const kaal = (r: Regel) => lees(r.waarde).replace(/^(?:tel|mailto):/i, "").trim();

/** Een bestaande dag, met of zonder jaar; anders leeg. */
export function dagVan(s: string): string {
  const m = /^(?:(\d{4})-?|--)(\d\d)-?(\d\d)(?:T.*)?$/.exec(s.trim());
  if (!m) return "";
  const jaar = m[1] && m[1] !== "1604" ? m[1] : "", d = new Date(Date.UTC(Number(jaar || 2000), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? `${jaar || "-"}-${m[2]}-${m[3]}` : "";
}

/** Groepen die een programma er zelf op zet, zoals "Imported on 12/27/26" na het inlezen van een bestand; die laten we staan en tonen we niet. */
export const vanzelf = (groep: string) => /^(?:mycontacts|starred)$|\b(?:imported|geimporteerd)\b/.test(plat(groep));
const categorieen = (r: Regel) => (r.waarde.match(/(?:\\.|[^,\\]|\\$)*(?:,|$)/g) ?? []).map((v) => lees(v.replace(/,$/, "")).trim()).filter(Boolean);
const adresVan = (r: Regel): Adres => { const v = velden(r.waarde), f = (i: number) => v[i] ?? ""; return { postbus: f(0), extra: f(1), straat: f(2), plaats: f(3), regio: f(4), postcode: f(5), land: f(6), soort: soortVan(r.params) }; };
export function detailsVan(kaart: string): Details {
  const regels = regelsVan(kaart), alle = (naam: string) => regels.filter((r) => r.naam === naam), een = (naam: string) => alle(naam)[0];
  const waarden = (naam: string) => alle(naam).map((r) => ({ waarde: kaal(r), soort: soortVan(r.params) })).filter((w) => w.waarde);
  return {
    emails: waarden("EMAIL"), phones: waarden("TEL"),
    adressen: alle("ADR").map(adresVan).filter((a) => Object.entries(a).some(([k, v]) => k !== "soort" && v)),
    verjaardag: een("BDAY") ? dagVan(een("BDAY").waarde) : "",
    bedrijf: een("ORG") ? velden(een("ORG").waarde).filter(Boolean).join(", ") : "", notitie: een("NOTE") ? lees(een("NOTE").waarde) : "",
    groepen: [...new Set(alle("CATEGORIES").flatMap(categorieen))].filter((g) => !vanzelf(g)),
  };
}

const type = (s: Soort) => (s ? `;TYPE=${s}` : "");
const adresTekst = (a: Adres) => [a.postbus, a.extra, a.straat, a.plaats, a.regio, a.postcode, a.land].map(schrijf).join(";");
const zelfdeAdres = (a: Adres, b: Adres) => (Object.keys(a) as (keyof Adres)[]).every((k) => a[k] === b[k]);

/** Zet deze gegevens op de kaart. Wat niet is meegegeven, blijft zoals het is. */
export function metDetails(kaart: string, d: Partial<Details>): string {
  let regels = regelsVan(kaart);
  const v4 = regels.some((r) => r.naam === "VERSION" && r.waarde.trim() === "4.0"), was = detailsVan(kaart);
  /** De nieuwe regels komen op de plek van de oude; een regel die hetzelfde zegt, blijft letterlijk staan. */
  const vervang = <T>(naam: string, wil: T[], zelfde: (r: Regel, w: T) => boolean, nieuw: (w: T) => string) => {
    const oud = regels.filter((r) => r.naam === naam), plek = oud.length ? regels.indexOf(oud[0]) : regels.findIndex((r) => r.naam === "END");
    const over = [...oud], uit = wil.map((w) => { const i = over.findIndex((r) => zelfde(r, w)); return i < 0 ? { groep: "", naam, params: "", waarde: "", rauw: nieuw(w) } : over.splice(i, 1)[0]; });
    // Een eigen naam bij een nummer dat weggaat (item1.X-ABLabel) gaat mee weg.
    const weg = new Set(over.map((r) => r.groep).filter((g) => g && !uit.some((r) => r.groep === g)));
    regels = [...regels.slice(0, plek).filter((r) => r.naam !== naam), ...uit, ...regels.slice(plek).filter((r) => r.naam !== naam)].filter((r) => !weg.has(r.groep) || r.naam !== "X-ABLABEL" && r.naam !== "X-ABADR");
  };
  const waarden = (naam: string, wil: Waarde[]) => vervang(naam, wil, (r, w) => kaal(r) === w.waarde && soortVan(r.params) === w.soort, (w) => `${naam}${type(w.soort)}:${schrijf(w.waarde)}`);
  if (d.emails) waarden("EMAIL", d.emails);
  if (d.phones) waarden("TEL", d.phones);
  if (d.adressen) vervang("ADR", d.adressen, (r, w) => zelfdeAdres(adresVan(r), w), (w) => `ADR${type(w.soort)}:${adresTekst(w)}`);
  if (d.verjaardag !== undefined && d.verjaardag !== was.verjaardag) vervang("BDAY", d.verjaardag ? [d.verjaardag] : [], () => false,
    // Versie 3 kent geen dag zonder jaar; telefoons spreken dan af dat 1604 "geen jaar" betekent.
    (w) => (w.startsWith("--") ? (v4 ? `BDAY:${w.replace(/(\d\d)-(\d\d)$/, "$1$2")}` : `BDAY;X-APPLE-OMIT-YEAR=1604:1604-${w.slice(2)}`) : `BDAY:${v4 ? w.replace(/-/g, "") : w}`));
  if (d.bedrijf !== undefined && d.bedrijf !== was.bedrijf) vervang("ORG", d.bedrijf ? [d.bedrijf] : [], () => false, (w) => `ORG:${schrijf(w)}`);
  if (d.notitie !== undefined && d.notitie !== was.notitie) vervang("NOTE", d.notitie ? [d.notitie] : [], () => false, (w) => `NOTE:${schrijf(w)}`);
  if (d.groepen && JSON.stringify(d.groepen) !== JSON.stringify(was.groepen)) {
    const alles = [...new Set([...regels.filter((r) => r.naam === "CATEGORIES").flatMap(categorieen).filter(vanzelf), ...d.groepen])];
    vervang("CATEGORIES", alles.length ? [alles] : [], () => false, (w) => `CATEGORIES:${w.map(schrijf).join(",")}`);
  }
  return maakKaart(regels);
}

/** De achternaam zoals die apart op de kaart staat (N), als hij er staat. Niet de hele kaart lezen: dit gebeurt voor de hele lijst. */
export function achternaamVan(kaart: string): string {
  const m = /^(?:[\w-]+\.)?N(?:;[^:\r\n]*)?:((?:[^\r\n]|\r?\n[ \t])*)/im.exec(kaart);
  return m ? velden(m[1].replace(/\r?\n[ \t]/g, ""))[0] ?? "" : "";
}

/** Alles van een kaart waar je op kunt zoeken, een regel per gegeven. Een nummer staat er ook zonder streepjes en spaties in. */
export function kaartTekst(kaart: string): string {
  const d = detailsVan(kaart), naam = regelsVan(kaart).filter((r) => r.naam === "FN").map(kaal);
  return [...naam, ...d.emails.map((e) => e.waarde), ...d.phones.map((p) => { const los = p.waarde.replace(/[^\d+]/g, ""); return los === p.waarde ? los : `${p.waarde} ${los}`; }),
    ...d.adressen.map((a) => [a.straat, a.extra, a.postbus, a.postcode, a.plaats, a.regio, a.land].filter(Boolean).join(" ")), d.bedrijf, ...d.groepen, ...d.notitie.split("\n")].filter(Boolean).join("\n");
}
