/**
 * Volgcodes van DHL, PostNL, DPD en GLS herkennen in een link of een tekst. Een link van een vervoerder geeft de vervoerder, de code
 * en soms de postcode. Een losse code telt alleen als hij duidelijk van die vervoerder is; een losse reeks cijfers (DPD, GLS) alleen
 * als de naam van de vervoerder er vlak voor staat. Codes bestaan alleen uit letters en cijfers, want ze gaan in een adres.
 */
export const VERVOERDERS = { dhl: "DHL", postnl: "PostNL", dpd: "DPD", gls: "GLS" } as const;
export type Vervoerder = keyof typeof VERVOERDERS;
export interface Gevonden { vervoerder: Vervoerder; code: string; postcode: string; land: string }
const MAX = 20, MAX_TEKST = 200_000;

/** Hoofdletters, zonder spaties of streepjes; leeg als het geen code kan zijn. */
export const code = (s = "") => { const c = s.replace(/[\s-]/g, "").toUpperCase(); return /^[A-Z0-9]{6,40}$/.test(c) ? c : ""; };
/** "1234 ab" wordt "1234AB". Buiten Nederland 3 tot 10 letters of cijfers. */
export const postcode = (s = "") => { const p = s.replace(/\s/g, "").toUpperCase(); return /^[A-Z0-9]{3,10}$/.test(p) ? p : ""; };
export const land = (s = "") => { const l = s.trim().toUpperCase(); return /^[A-Z]{2}$/.test(l) ? l : ""; };

/** Bij welke vervoerder een losse code hoort, of leeg als dat niet zeker is. */
export function raad(s: string): Vervoerder | "" {
  const c = code(s);
  if (/^(?:JVGL\d{14,26}|JJD\d{10,22}|JD\d{16,22}|3SDHL[A-Z0-9]{6,15})$/.test(c)) return "dhl";
  return /^(?:3S[A-Z]{3,4}\d{6,11}|[A-Z]{2}\d{9}NL)$/.test(c) ? "postnl" : "";
}

const LINK = /https?:\/\/[^\s"'<>()[\]{}]{4,2000}/gi;
const LOS = /(?<![A-Z0-9])(JVGL\d{14,26}|JJD\d{10,22}|3SDHL[A-Z0-9]{6,15}|3S[A-Z]{3,4}\d{6,11}|[A-Z]{2}\d{9}NL)(?![A-Z0-9])/g;
const CIJFERS = /(?<![0-9A-Za-z])(\d{8,14})(?![0-9A-Za-z])/g;
/** Woorden vlak voor een getal die zeggen dat het iets anders is. */
const GEEN_CODE = /(?:kvk|k\.v\.k|order|bestel|factuur|klant|btw|tel|telefoon|iban|referentie|ref|artikel)[^0-9]{0,15}$/;

/** Alle volgcodes in een tekst, links eerst, zonder dubbele. `losseCijfers`: ook codes van alleen cijfers. */
export function codesUit(tekst: string, losseCijfers = true): Gevonden[] {
  const t = tekst.slice(0, MAX_TEKST), uit = new Map<string, Gevonden>();
  const erbij = (g: Gevonden) => { const k = `${g.vervoerder}:${g.code}`, oud = uit.get(k); if (!oud ? uit.size < MAX : !oud.postcode && g.postcode) uit.set(k, g); };
  for (const m of t.matchAll(LINK)) { const g = uitLink(m[0].replaceAll("&amp;", "&")); if (g) erbij(g); }
  for (const m of t.toUpperCase().matchAll(LOS)) { const v = raad(m[1]); if (v) erbij({ vervoerder: v, code: m[1], postcode: "", land: "NL" }); }
  const laag = t.toLowerCase();
  if (losseCijfers) for (const m of t.matchAll(CIJFERS)) {
    const c = m[1], voor = laag.slice(Math.max(0, m.index - 150), m.index);
    if (GEEN_CODE.test(voor.slice(-30))) continue;
    if (c.length === 14 && c.startsWith("0") && /\bdpd\b/.test(voor)) erbij({ vervoerder: "dpd", code: c, postcode: "", land: "NL" });
    else if ([8, 11, 12].includes(c.length) && /\bgls\b/.test(voor)) erbij({ vervoerder: "gls", code: c, postcode: "", land: "NL" });
  }
  return [...uit.values()];
}

const onder = (host: string, ...domeinen: string[]) => domeinen.some((d) => host === d || host.endsWith(`.${d}`));

/** Eén link van een vervoerder, of null. `diepte` begrenst links die in een andere link verpakt zitten. */
export function uitLink(adres: string, diepte = 0): Gevonden | null {
  let u: URL; try { u = new URL(adres.trim()); } catch { return null; }
  const host = u.hostname.toLowerCase(), delen = u.pathname.split("/");
  if (!/^https?:$/.test(u.protocol) || host.length > 253) return null;
  const p = new Map([...u.searchParams].map(([k, v]) => [k.toLowerCase(), v.trim()]));
  const eerste = (...namen: string[]) => namen.map((n) => p.get(n)).find(Boolean) ?? "";
  const inPad = (v: Vervoerder) => delen.map(code).find((c) => c && raad(c) === v) ?? "";
  if (onder(host, "dhlecommerce.nl", "dhlparcel.nl", "dhl.nl", "dhl.com", "dhl.de")) {
    // Een plus in een adres wordt als spatie gelezen: "code+postcode".
    let [key, pc = ""] = eerste("tc", "tt", "trackingcode", "tracking-id", "tracking_id", "trackingnumber", "trackingnumbers", "barcode", "key", "code", "id").split(/[+ ]/);
    pc = eerste("pc", "postcode", "postalcode", "zip", "zipcode") || pc; key = code(key) || inPad("dhl");
    return key ? { vervoerder: "dhl", code: key, postcode: postcode(pc), land: "NL" } : diepte < 2 ? verpakt(delen, diepte) : null;
  }
  if (onder(host, "postnl.nl", "postnl.com", "postnl.post")) {
    let c = code(eerste("b", "barcode", "code", "trackingcode")), pc = eerste("p", "postcode", "postalcode"), l = land(eerste("d", "country", "land"));
    const z = c ? null : /([A-Za-z0-9]{8,40})-([A-Za-z]{2})-([A-Za-z0-9]{3,10})/.exec(u.pathname);
    if (z) { c = code(z[1]); l = land(z[2]); pc = z[3]; }
    c ||= inPad("postnl");
    return c ? { vervoerder: "postnl", code: c, postcode: postcode(pc), land: l || "NL" } : null;
  }
  if (/^(?:.*\.)?dpd(?:group)?\.[a-z.]+$/.test(host)) {
    const c = code(eerste("parcelnumber", "parcelno", "parcelnr", "pknr", "query", "parcel", "parcelid")) || (delen.find((d) => /^\d{10,28}$/.test(d)) ?? "");
    return c ? { vervoerder: "dpd", code: c, postcode: postcode(eerste("postcode", "zip", "zipcode", "postalcode")), land: "NL" } : null;
  }
  if (/^(?:.*\.)?gls(?:-info|-group|-pakete)?\.[a-z.]+$/.test(host)) {
    let c = code(eerste("match", "parcelno", "parcelnumber", "parcelnr", "trackid", "tracking", "trackingnumber", "parcel")), pc = eerste("postalcode", "postcode", "zip", "zipcode", "pc");
    const i = c ? -1 : delen.findIndex((d) => /^\d{8,14}$/.test(d));
    if (i >= 0) { c = delen[i]; pc ||= postcode(delen[i + 1]); }
    return c ? { vervoerder: "gls", code: c, postcode: postcode(pc), land: "NL" } : null;
  }
  return null;
}

/** De mail van DHL verpakt het echte adres in een stuk van het pad. */
function verpakt(delen: string[], diepte: number): Gevonden | null {
  for (const d of delen) {
    if (d.length < 24 || d.length > 3000 || !/^[A-Za-z0-9_=-]+$/.test(d)) continue;
    const s = Buffer.from(d, "base64url").toString("utf8"), g = /^https?:\/\//i.test(s) ? uitLink(s, diepte + 1) : null;
    if (g) return g;
  }
  return null;
}

/** De volgpagina van de vervoerder zelf. */
export function webadres(v: Vervoerder, c: string, pc: string, l: string): string {
  if (v === "dhl") return `https://www.dhlparcel.nl/nl/volg-uw-zending-0?tt=${c}${pc ? `&pc=${pc}` : ""}`;
  if (v === "postnl") return `https://jouw.postnl.nl/track-and-trace/${c}-${l || "NL"}${pc ? `-${pc}` : ""}`;
  return v === "dpd" ? `https://www.dpdgroup.com/nl/mydpd/my-parcels/search?lang=nl&parcelNumber=${c}` : "https://www.gls-info.nl/";
}
/** PostNL en GLS geven zonder postcode niets. */
export const postcodeNodig = (v: Vervoerder) => v === "postnl" || v === "gls";
/** Codes van alleen cijfers geloven we alleen in een mail van de vervoerder zelf; anders is het vaak een ordernummer. */
export const vanVervoerder = (adres: string) => { const d = adres.slice(adres.lastIndexOf("@") + 1).toLowerCase(); return adres.includes("@") && d.length <= 253 && /^(?:[a-z0-9.-]*\.)?(?:dpd|gls|gls-info|gls-group|dhl|dhlparcel|dhlecommerce|postnl)\.[a-z]{2,4}$/.test(d); };
