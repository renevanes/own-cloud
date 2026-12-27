/**
 * Contacten uit een lijst (csv), zoals Outlook, Google en Excel die maken: een rij per persoon met een kop erboven. We herkennen de kolommen
 * aan hun naam, in het Nederlands en Engels. Het is eenmalig: wie er al is vullen we aan (bijhouden.ts), daarna weten we niets meer van de lijst.
 *   https://support.google.com/contacts/answer/15147365 (de kolommen van Google)
 *   https://support.microsoft.com/outlook/create-or-edit-csv-files-to-import-into-outlook (die van Outlook)
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { object } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { runtime } from "../cluster/runtime.js";
import { leesCsv } from "../csv.js";
import { importVCards } from "../dav.js";
import { db } from "../db.js";
import { adem } from "../druk.js";
import { binnenIn } from "../omgevingen/binnen.js";
import { openOmgeving } from "../omgevingen/index.js";
import { plat } from "../zoeken.js";
import { neemOver, type VanBuiten } from "./bijhouden.js";
import type { Adres, Details, Soort } from "./kaart.js";
import { TELEFOONCONTACTEN_FEATURE } from "./telefoon.js";

const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });
/** Excel en Outlook bewaren een lijst vaak niet als utf-8; anders worden letters met een accent onleesbaar. */
export function alsTekst(data: Uint8Array): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(data); } catch { return new TextDecoder("windows-1252").decode(data); }
}

// ───────── De kolommen ─────────

/** Wat er in een kolom staat. `groep` houdt bij elkaar wat bij één adres hoort, `soort` is thuis, werk of mobiel, `type` de kolom die dat per rij zegt. */
type Kolom = { wat: "voor" | "midden" | "achter" | "naam" | "bedrijf" | "notitie" | "dag" | "groepen" | "functie" | "site" | "bijnaam" } | { wat: "mail" | "bel"; soort: Soort; type: string } | { wat: "adres"; groep: string; deel: keyof Adres | "nummer" | "heel"; soort: Soort; type: string } | { wat: "type"; van: string };
const VAST: [Exclude<Kolom, { soort: Soort } | { wat: "type" }>["wat"], RegExp][] = [
  ["voor", /^(?:voornaam|firstname|givenname)$/], ["midden", /^(?:middlename|additionalname|tweedevoornaam|middelstenaam|middennaam|tussenvoegsels?)$/], ["achter", /^(?:achternaam|lastname|familyname|surname)$/],
  ["naam", /^(?:naam|name|fullname|displayname|volledigenaam|weergavenaam|contact|contactpersoon)$/], ["bedrijf", /^(?:bedrijf|bedrijfsnaam|company|companyname|organisatie|organization|organization1?name)$/], ["notitie", /^(?:notes?|notities?|opmerking(?:en)?)$/],
  ["dag", /^(?:birthday|birthdate|dateofbirth|verjaardag|geboortedatum)$/], ["groepen", /^(?:labels|groupmembership|groups?|categor(?:y|ies|ie|ieen)|groep(?:en)?)$/], ["functie", /^(?:jobtitle|functie|functietitel|organization1?title)$/],
  ["site", /^(?:website|webpage|webpagina|homepage|personalwebpage|website\d+value)$/], ["bijnaam", /^(?:nickname|bijnaam|roepnaam)$/],
];
const NIET = /yomi|phonetic|fax|pager|telex|tty|assist|manager|radio|callback|photo|^im|display|weerg|geboorteplaats|birthplace/;
const DELEN: [keyof Adres | "nummer" | "heel", RegExp][] = [["land", /country(?:region)?$|land(?:regio)?$|landofregio$/], ["postcode", /postalcode$|postcode$|zip(?:code)?$/], ["plaats", /city$|plaats$|stad$|town$/], ["regio", /state$|province$|provincie$|regio$|region$/], ["postbus", /pobox$|postbus$/],
  ["nummer", /huisnummer$|huisnr$|housenumber$/], ["extra", /extendedaddress$|street[23]$|straat[23]$|adresregel2$|addressline2$/], ["heel", /^address\d+formatted$/], ["straat", /street1?$|straat(?:naam)?$|^(?:huis|thuis|werk|zakelijk)?adres(?:regel)?1?$|^(?:home|work|business)?address(?:line)?1?$/]];
const soortVan = (s: string): Soort => (/mobi|cell|gsm/.test(s) ? "cell" : /home|thuis|huis|prive|personal/.test(s) ? "home" : /work|werk|business|zakelijk|kantoor|company|bedrijf/.test(s) ? "work" : "");
function kolomVan(kop: string): Kolom | null {
  const n = plat(kop).replace(/[^a-z0-9]/g, ""), google = /^(e?mail|phone|address)(\d+)(label|type)$/.exec(n);
  if (google) return { wat: "type", van: google[1].replace("email", "mail") + google[2] };
  if (!n || NIET.test(n)) return null;
  const vast = VAST.find(([, r]) => r.test(n)); if (vast) return { wat: vast[0] };
  if (/(?:type|label)$/.test(n)) return null;
  const nr = /\d+/.exec(n)?.[0] ?? "";
  if (/mail/.test(n)) return { wat: "mail", soort: soortVan(n), type: `mail${nr}` };
  if (/phone|telefo|mobiel|mobile|gsm|cell|^tel/.test(n)) return { wat: "bel", soort: soortVan(n), type: `phone${nr}` };
  const deel = DELEN.find(([, r]) => r.test(n))?.[0]; if (!deel) return null;
  const soort = soortVan(n.replace(/huisn(?:umme)?r/, "")), eigen = /^address(\d+)/.exec(n)?.[1];
  return { wat: "adres", groep: eigen ?? (soort || (/^(?:other|overig|ander)/.test(n) ? "ander" : "")), deel, soort, type: `address${eigen ?? ""}` };
}

/** 4-12-1985 is hier 4 december. Alleen een lijst met schuine strepen en Engelse koppen begint meestal met de maand. */
function dagLezer(alle: string[], engels: boolean) {
  const los = alle.map((s) => /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s.trim())).filter((m) => !!m), maandEerst = los.some((m) => Number(m[2]) > 12) || (engels && los.every((m) => m[0].includes("/")) && !los.some((m) => Number(m[1]) > 12));
  return (s: string) => {
    const t = s.trim(), iso = /^(?:(\d{4})|-)-(\d{1,2})-(\d{1,2})/.exec(t); if (iso) return `${iso[1] ?? "-"}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(t); return m ? `${m[3]}-${m[maandEerst ? 1 : 2].padStart(2, "0")}-${m[maandEerst ? 2 : 1].padStart(2, "0")}` : "";
  };
}

export interface Lijst { mensen: VanBuiten[]; /** Rijen zonder naam, adres of nummer. */ leeg: number; /** Kolommen waar iets in staat dat we niet meenemen. */ over: string[] }
export function leesLijst(tekst: string): Lijst {
  const t = tekst.replace(/^\ufeff/, "").replace(/^sep=.\r?\n/i, ""), kopregel = t.split("\n", 1)[0], tel = (c: string) => kopregel.split(c).length, scheiding = [",", ";", "\t"].sort((a, b) => tel(b) - tel(a))[0];
  const [kop = [], ...rijen] = leesCsv(t, scheiding), kolommen = kop.map(kolomVan), heeft = (...w: Kolom["wat"][]) => kolommen.some((k) => k && w.includes(k.wat));
  if (!heeft("voor", "achter", "naam", "bedrijf") || !heeft("mail", "bel", "adres")) throw fout(400, "In dit bestand vinden we geen contacten. Bovenaan moet een rij met koppen staan, zoals Voornaam, Achternaam, E-mailadres en Telefoon.");
  const dag = dagLezer(rijen.flatMap((r) => kolommen.flatMap((k, i) => (k?.wat === "dag" && r[i] ? [r[i]] : []))), kop.some((k) => /^(?:first name|birthday)$/i.test(k.trim())));
  const mensen: VanBuiten[] = [], gezien = new Set<string>(); let leeg = 0;
  for (const r of rijen) {
    const waar = (i: number) => (r[i] ?? "").replace(/^'(?=[=+\-@])/, "").replace(/\0/g, "").trim(), soorten = new Map(kolommen.flatMap((k, i) => (k?.wat === "type" && waar(i) ? [[k.van, soortVan(plat(waar(i)))] as const] : [])));
    // Google zet meer dan één waarde in een vak, met ::: ertussen.
    const elk = (i: number) => waar(i).split(/\s*:::\s*/).filter(Boolean), van = (w: Kolom["wat"], max = 300) => kolommen.flatMap((k, i) => (k?.wat === w && waar(i) ? [waar(i).replace(/\s+/g, " ").slice(0, max)] : []));
    const lijstVan = (w: "mail" | "bel", ok: RegExp, max: number) => kolommen.flatMap((k, i) => (k?.wat === w ? elk(i).filter((x) => ok.test(x)).map((x) => ({ waarde: x.slice(0, max), soort: soorten.get(k.type) || k.soort })) : [])).slice(0, 50);
    const emails = lijstVan("mail", /^[^\s@]+@[^\s@]+$/, 320), phones = lijstVan("bel", /\d/, 100), bedrijf = van("bedrijf")[0] ?? "";
    const groepen = new Map<string, { a: Adres; nummer: string; heel: string }>();
    kolommen.forEach((k, i) => {
      if (k?.wat !== "adres" || !waar(i)) return;
      const g = groepen.get(k.groep) ?? { a: { straat: "", postcode: "", plaats: "", regio: "", land: "", postbus: "", extra: "", soort: soorten.get(k.type) || k.soort }, nummer: "", heel: "" }, w = waar(i).replace(/\s*\r?\n\s*/g, ", ").slice(0, 300); groepen.set(k.groep, g);
      if (k.deel === "nummer" || k.deel === "heel") g[k.deel] = w; else if (k.deel !== "soort") g.a[k.deel] = [g.a[k.deel], w].filter(Boolean).join(", ").slice(0, 300);
    });
    const adressen = [...groepen.values()].map(({ a, nummer, heel }) => ({ ...a, straat: [a.straat, nummer].filter(Boolean).join(" ") || (a.plaats || a.postcode || a.postbus ? "" : heel) })).filter((a) => a.straat || a.plaats || a.postcode || a.postbus).slice(0, 20);
    const naam = [...van("voor"), ...van("midden"), ...van("achter")].join(" ") || van("naam")[0] || bedrijf || emails[0]?.waarde || phones[0]?.waarde; if (!naam) { if (r.some((x) => x.trim())) leeg++; continue; }
    // Waar geen vak voor is, komt in de notitie.
    const erbij = ([["Functie", "functie"], ["Bijnaam", "bijnaam"], ["Website", "site"]] as const).flatMap(([n, w]) => van(w).flatMap((x) => x.split(/\s*:::\s*/)).map((x) => `${n}: ${x}`)), notitie = kolommen.flatMap((k, i) => (k?.wat === "notitie" && waar(i) ? [waar(i)] : []));
    const details: Partial<Details> = { emails, phones, adressen, bedrijf, verjaardag: dag(van("dag")[0] ?? ""), notitie: [...notitie, ...erbij].join("\n").slice(0, 20_000), groepen: van("groepen", 2000).flatMap((g) => g.split(/\s*:::\s*|[;,]/)).map((g) => g.trim().slice(0, 60)).filter((g) => g && !g.startsWith("*")).slice(0, 20) };
    const s = crypto.createHash("sha256").update(JSON.stringify([naam, details])).digest("hex").slice(0, 16), dubbel = gezien.has(s); gezien.add(s);
    if (!dubbel) mensen.push({ sleutel: s, hash: s, naam: naam.slice(0, 1000), details });
  }
  return { mensen, leeg, over: kop.filter((k, i) => k.trim() && !kolommen[i] && rijen.some((r) => r[i]?.trim())).map((k) => k.trim().slice(0, 60)) };
}

const BESTAND = "bestand";
/** Zet de mensen uit een lijst in het adresboek. Daarna hoort er niets meer bij die lijst: wat je hier wijzigt of weggooit blijft zo. */
export async function neemLijstOver(me: number, mensen: VanBuiten[], omgeving?: number): Promise<{ nieuw: number; bekend: number; mislukt: number }> {
  const uit = { nieuw: 0, bekend: 0, mislukt: 0 }, vergeet = () => db.prepare("DELETE FROM contact_bron WHERE user_id = ? AND toestel = ?").run(me, BESTAND); vergeet();
  try { for (let i = 0; i < mensen.length; i += 100) { const r = neemOver(me, { toestel: BESTAND, rekening: BESTAND, omgeving }, mensen.slice(i, i + 100)); uit.nieuw += r.nieuw; uit.bekend += r.gekoppeld; uit.mislukt += r.mislukt; await adem(); } } finally { vergeet(); }
  return uit;
}
export const lijstDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(TELEFOONCONTACTEN_FEATURE) ? "Je servers worden nog bijgewerkt. Contacten uit een lijst halen kan daarna." : null);

export function contactLijstRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  /** Zonder `bewaar` alleen kijken wat erin staat: er verandert dan niets. Een vCard-bestand mag ook. */
  app.post<{ Body: { tekst: string; bewaar?: boolean } }>("/api/contacts/inlezen", { bodyLimit: 12 * 1024 ** 2, schema: { body: object({ tekst: { type: "string", minLength: 1, maxLength: 6_000_000 }, bewaar: { type: "boolean" } }, ["tekst"]) } }, async (req) => {
    const { tekst, bewaar } = req.body, me = uid(req), kaarten = (tekst.match(/^BEGIN:VCARD\s*$/gim) ?? []).length;
    if (kaarten && !bewaar) return { aantal: kaarten, leeg: 0, over: [], voorbeeld: [...tekst.matchAll(/^(?:[^:;.\r\n]+\.)?FN(?:;[^:\r\n]*)?:(.+)$/gim)].slice(0, 4).map((m) => ({ naam: m[1].trim().replace(/\\([,;\\])/g, "$1"), sub: "" })) };
    if (kaarten) { const binnen = binnenIn(me, openOmgeving(req, me)), r = importVCards(tekst, me, (id) => binnen.contact(id)); return { nieuw: r.added, bekend: r.skipped, mislukt: r.failed }; }
    const l = leesLijst(tekst); if (!l.mensen.length) throw fout(400, "In deze lijst staat niemand.");
    if (!bewaar) return { aantal: l.mensen.length, leeg: l.leeg, over: l.over, voorbeeld: l.mensen.slice(0, 4).map((m) => ({ naam: m.naam, sub: [m.details.emails?.[0]?.waarde, m.details.phones?.[0]?.waarde].filter(Boolean).join(" · ") })) };
    const why = lijstDicht(); if (why) throw fout(503, why);
    return neemLijstOver(me, l.mensen, openOmgeving(req, me));
  });
}
