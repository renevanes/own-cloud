/**
 * Agenda's, contacten en taken lezen bij elke dienst die CalDAV en CardDAV kent: iCloud, Nextcloud, Fastmail, GMX, mailbox.org, Posteo, Yahoo
 * of een eigen server. Iemand vult een adres en een (app-)wachtwoord in; waar alles staat, zoeken we zelf op zoals RFC 6764 dat beschrijft.
 *
 * We sturen alleen PROPFIND en REPORT: vragen wat er staat. Bij de dienst verandert dus niets.
 */
import ICAL from "ical.js";
import { bekendeZone, STANDAARD, tijdstip } from "../calendar/tijdzone.js";
import { utcToWall } from "../calendar/recurrence.js";
import { fotoVan, MAX_FOTO } from "../contacten/foto.js";
import { detailsVan, regelsVan } from "../contacten/kaart.js";
import { DaarWeg } from "../gdrive/lezer.js";
import { heeft, hrefIn, NS, onder, pad, tekst, vraag as stel, wil, xml, type Xml } from "../davvraag.js";
import { fout, registreerKoppeling, type Dienst, type Koppeling, type Velden } from "../koppelingen/basis.js";
import { nextcloudInloggen, nextcloudWeg } from "../koppelingen/nextcloud.js";
import { registreerLezer, type Plek, type Soort, type Stand, type Stuk, type TaakDaar } from "./lezer.js";
import { versieVan } from "./versie.js";

const vraag = (k: Koppeling, methode: "PROPFIND" | "REPORT", adres: string, inhoud: string, diep: 0 | 1) => stel(k, methode, adres, inhoud, diep, "Hier staat geen agenda of adresboek dat we kunnen lezen.");

// ───────── Zoeken waar alles staat ─────────

const WIE = ["d:current-user-principal", "d:resourcetype", "c:calendar-home-set", "a:addressbook-home-set"];
/** De map met agenda's of adresboeken van dit account. Vindt niets als de dienst dit niet heeft. */
async function thuis(k: Koppeling, begin: string[], wat: "calendar" | "addressbook"): Promise<string[]> {
  let laatste: unknown = null;
  for (const b of begin) {
    let adres = b;
    try {
      for (let keer = 0; keer < 3; keer++) {
        const r = await vraag(k, "PROPFIND", adres, wil(...WIE), 0), prop = r.antwoorden[0]?.prop ?? {};
        const huis = onder(prop, `${wat}-home-set`), huizen = ((huis?.href ?? []) as unknown[]).map((h) => tekst(h).trim()).filter(Boolean);
        if (huizen.length) return huizen.map((h) => new URL(h, r.adres).href);
        // Iemand vulde het adres van één agenda of adresboek in.
        if (heeft(prop.resourcetype, wat)) return [r.adres];
        const ik = hrefIn(onder(prop, "current-user-principal")), naar = ik && new URL(ik, r.adres).href; if (!naar || naar === adres) break;
        adres = naar;
      }
    } catch (e) { if (!(e instanceof DaarWeg) && !(e as { geenDav?: boolean }).geenDav && (e as { statusCode?: number }).statusCode !== 400) throw e; laatste = e; }
  }
  if (laatste && !(laatste instanceof DaarWeg) && !(laatste as { geenDav?: boolean }).geenDav) throw laatste;
  return [];
}
const LIJST = ["d:displayname", "d:resourcetype", "c:supported-calendar-component-set", "i:calendar-color", "d:owner"];
async function collecties(k: Koppeling, wat: "calendar" | "addressbook", o: { taken: boolean }): Promise<Plek[]> {
  const uit: Plek[] = [], d = davVan(k);
  for (const huis of await thuis(k, wat === "calendar" ? d.agenda(k.velden) : d.contacten(k.velden), wat)) {
    const r = await vraag(k, "PROPFIND", huis, wil(...LIJST), 1);
    for (const a of r.antwoorden) {
      if (a.status >= 300 || !heeft(a.prop.resourcetype, wat) || heeft(a.prop.resourcetype, "deleted-calendar") || heeft(a.prop.resourcetype, "trash-bin")) continue;
      const adres = new URL(a.href, r.adres).href, extern = pad(a.href, r.adres), slot = extern.split("/").filter(Boolean).at(-1) ?? "", naam = tekst(a.prop.displayname).trim() || slot;
      if (wat === "addressbook") { uit.push({ soort: "contacten", extern, adres, naam, voorstel: !slot.startsWith("z-") }); continue; } // z-: lijsten die Nextcloud zelf maakt
      const kan = ((onder(a.prop, "supported-calendar-component-set")?.comp ?? []) as Xml[]).map((c) => String(c["@name"] ?? "").toUpperCase()), kleur = /^#[0-9a-f]{6}/i.exec(tekst(a.prop["calendar-color"]).trim())?.[0];
      // De verjaardagen uit je contacten maakt je cloud zelf al.
      if (!kan.length || kan.includes("VEVENT")) uit.push({ soort: "agenda", extern, adres, naam, kleur, voorstel: !/birthdays?$/i.test(slot) });
      if (o.taken && kan.includes("VTODO")) uit.push({ soort: "taken", extern, adres, naam, voorstel: !kan.includes("VEVENT") });
    }
  }
  return uit;
}

// ───────── Lezen ─────────

const datum = (p: InstanceType<typeof ICAL.Property> | null) => { const t = p?.getFirstValue() as InstanceType<typeof ICAL.Time> | null | undefined; return p && t && typeof t === "object" && "isDate" in t ? { p, t } : null; };
export function taakUit(ics: string): TaakDaar | null {
  const root = new ICAL.Component(ICAL.parse(ics) as unknown[]), v = root.getAllSubcomponents("vtodo").find((x) => !x.getFirstProperty("recurrence-id")); if (!v) return null;
  const s = (naam: string) => String(v.getFirstPropertyValue(naam) ?? ""), d = datum(v.getFirstProperty("due")), klaar = datum(v.getFirstProperty("completed")), stand = s("status").toUpperCase();
  const dag = d && (d.t.isDate ? [d.t.year, d.t.month, d.t.day] : (() => { const w = new Date(utcToWall(tijdstip(d.p, d.t), bekendeZone(d.p.getParameter("tzid")) ?? STANDAARD)); return [w.getUTCFullYear(), w.getUTCMonth() + 1, w.getUTCDate()]; })());
  return { titel: s("summary").replace(/\s+/g, " ").trim().slice(0, 500), notitie: s("description").replace(/\r\n/g, "\n").slice(0, 20_000), datum: dag ? dag.map((n, i) => String(n).padStart(i ? 2 : 4, "0")).join("-") : null,
    klaar: klaar ? tijdstip(klaar.p, klaar.t) || 1 : stand === "COMPLETED" || stand === "CANCELLED" ? 1 : null };
}
function contactUit(kaart: string): Stuk["contact"] | null {
  const regels = regelsVan(kaart), een = (n: string) => regels.find((r) => r.naam === n)?.waarde.trim() ?? "";
  if (/group/i.test(een("KIND") || een("X-ADDRESSBOOKSERVER-KIND"))) return null; // een groep, geen mens
  const details = detailsVan(kaart), los = (s: string) => s.replace(/\\([,;:\\])/g, "$1").trim(), delen = een("N").split(/(?<!\\);/).map(los), foto = fotoVan(kaart)?.data.toString("base64");
  return { naam: los(een("FN")) || [delen[1], delen[2], delen[0]].filter(Boolean).join(" ") || details.bedrijf || details.emails[0]?.waarde || details.phones[0]?.waarde || "", details, foto: foto && foto.length <= MAX_FOTO ? foto : undefined };
}

const VRAAG = { agenda: ["calendar", "VEVENT"], taken: ["calendar", "VTODO"], contacten: ["addressbook", ""] } as const;
function stuk(soort: Soort, id: string, versie: string, data: string): Stuk {
  try {
    if (soort === "agenda") return { id, versie, ics: data };
    if (soort === "taken") return { id, versie, taak: taakUit(data) ?? undefined };
    const contact = contactUit(data); return contact ? { id, versie, contact, mis: !contact.naam } : { id, versie };
  } catch { return { id, versie, mis: true }; }
}
async function lees(k: Koppeling, p: { soort: Soort; extern: string; adres: string | null }, merk: string | null): Promise<Stand | null> {
  const adres = p.adres!, [wat, deel] = VRAAG[p.soort], een = wat === "calendar" ? "c" : "a";
  const kop = (await vraag(k, "PROPFIND", adres, wil("s:getctag", "d:sync-token"), 0)).antwoorden[0]?.prop ?? {}, nu = tekst(kop.getctag).trim() || tekst(kop["sync-token"]).trim() || null;
  if (merk && nu === merk) return null;
  const r = wat === "calendar" ? await vraag(k, "REPORT", adres, `<?xml version="1.0" encoding="utf-8"?><c:calendar-query ${NS}><d:prop><d:getetag/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="${deel}"/></c:comp-filter></c:filter></c:calendar-query>`, 1)
    : await vraag(k, "PROPFIND", adres, wil("d:getetag", "d:resourcetype"), 1);
  const alles = new Map<string, string>(), hrefs = new Map<string, string>(), zelf = pad(adres, adres).replace(/\/$/, "");
  for (const a of r.antwoorden) {
    const id = pad(a.href, r.adres); if (a.status >= 300 || id.replace(/\/$/, "") === zelf || heeft(a.prop.resourcetype, "collection")) continue;
    // Zonder versie van de dienst zelf lezen we alles opnieuw zodra er iets veranderde.
    alles.set(id, tekst(a.prop.getetag).trim() || `${nu ?? ""}:${versieVan(id)}`); hrefs.set(id, a.href);
  }
  const data = wat === "calendar" ? "calendar-data" : "address-data";
  return { merk: nu, alles, async *haal(ids) {
    for (let i = 0; i < ids.length; i += 50) {
      const deze = ids.slice(i, i + 50), m = await vraag(k, "REPORT", adres, `<?xml version="1.0" encoding="utf-8"?><${een}:${wat}-multiget ${NS}><d:prop><d:getetag/><${een}:${data}/></d:prop>${deze.map((id) => `<d:href>${xml(hrefs.get(id)!)}</d:href>`).join("")}</${een}:${wat}-multiget>`, 1);
      const er = new Map(m.antwoorden.map((a) => [pad(a.href, m.adres), a]));
      // Intussen weg: de volgende keer zien we dat aan de lijst.
      yield deze.flatMap((id) => { const a = er.get(id), t = a && a.status < 300 ? tekst(a.prop[data]) : ""; return t ? [stuk(p.soort, id, alles.get(id)!, t.trim())] : []; });
    }
  } };
}

// ───────── De diensten ─────────

interface Dav { id: string; naam: string; /** Zo heet het in een zin, als dat anders is. */ zin?: string; /** Kan ook met bestanden (gdrive/webdav.ts). */ bestanden?: boolean; /** Inloggen in de browser in plaats van een app-wachtwoord maken. */ inloggen?: Dienst["inloggen"]; uitleg?: string; site?: string; stappen: string[]; /** Iemand vult zelf een adres in. */ zelf?: { naam: string; voorbeeld: string; uitleg: string }; hosts?: string[]; agenda: (v: Velden) => string[]; contacten: (v: Velden) => string[]; /** Taken staan bij de agenda's. */ taken?: boolean; gebruiker?: string }
const kaal = (v: Velden) => { try { return new URL(v.adres); } catch { return new URL("https://cloud.voorbeeld.nl/"); } };
/** Eerst wat iemand invulde, dan de vaste plek waar een server zegt waar het staat, en dan waar Nextcloud en Eigen Cloud het hebben. */
const zoek = (v: Velden, wat: string) => { const u = kaal(v); return [...new Set([u.pathname === "/" ? "" : u.href, new URL(`/.well-known/${wat}`, u).href, new URL(u.pathname.replace(/\/(?:index\.php|apps|login|settings|remote\.php)(?:\/.*)?$/, "/").replace(/\/?$/, "/remote.php/dav/"), u).href, new URL("/remote.php/dav/", u).href, new URL("/dav/", u).href, u.href].filter(Boolean))]; };
const WACHTWOORD = "Kopieer het wachtwoord en plak het hieronder.";
/** Alleen de test zet hier een nagebootste server neer. */
export const DAV: Dav[] = [
  { id: "icloud", naam: "iCloud", site: "https://account.apple.com/", hosts: ["*.icloud.com"], agenda: () => ["https://caldav.icloud.com/"], contacten: () => ["https://contacts.icloud.com/"], gebruiker: "Je Apple-account, meestal je mailadres.",
    stappen: ["Log in op account.apple.com.", "Open Inloggen en beveiliging, en kies App-specifieke wachtwoorden.", "Maak er een met de naam Eigen Cloud.", WACHTWOORD] },
  { id: "nextcloud", naam: "Nextcloud", taken: true, bestanden: true, inloggen: { velden: ["adres"], begin: nextcloudInloggen, weg: nextcloudWeg }, agenda: (v) => zoek(v, "caldav"), contacten: (v) => zoek(v, "carddav"), zelf: { naam: "Adres van je Nextcloud", voorbeeld: "https://cloud.voorbeeld.nl", uitleg: "Het adres dat je ook in je browser gebruikt." },
    stappen: ["Open je Nextcloud in de browser en ga naar Persoonlijke instellingen, Beveiliging.", "Vul onderaan bij Apparaten en sessies de naam Eigen Cloud in en maak een app-wachtwoord.", WACHTWOORD] },
  { id: "fastmail", naam: "Fastmail", site: "https://app.fastmail.com/settings/security", hosts: ["*.fastmail.com"], agenda: () => ["https://caldav.fastmail.com/"], contacten: () => ["https://carddav.fastmail.com/"],
    stappen: ["Open bij Fastmail de instellingen, en dan Privacy en beveiliging.", "Maak bij App-wachtwoorden een nieuw wachtwoord met toegang tot agenda's en contacten.", WACHTWOORD] },
  { id: "gmx", naam: "GMX", hosts: ["*.gmx.net"], agenda: () => ["https://caldav.gmx.net/"], contacten: () => ["https://carddav.gmx.net/"],
    stappen: ["Gebruik je inloggen in twee stappen? Maak dan bij GMX een app-wachtwoord.", "Anders gebruik je je gewone wachtwoord."] },
  { id: "mailbox-org", naam: "mailbox.org", taken: true, bestanden: true, hosts: ["dav.mailbox.org"], agenda: () => ["https://dav.mailbox.org/caldav/", "https://dav.mailbox.org/"], contacten: () => ["https://dav.mailbox.org/carddav/", "https://dav.mailbox.org/"],
    stappen: ["Gebruik het mailadres en wachtwoord van je account.", "Heb je bij mailbox.org app-wachtwoorden aanstaan, maak er dan een voor Eigen Cloud."] },
  { id: "posteo", naam: "Posteo", taken: true, hosts: ["posteo.de"], agenda: () => ["https://posteo.de:8443/"], contacten: () => ["https://posteo.de:8443/"],
    stappen: ["Gebruik het mailadres en wachtwoord van je account."] },
  { id: "yahoo", naam: "Yahoo", site: "https://login.yahoo.com/account/security", hosts: ["*.yahoo.com"], uitleg: "De agenda's uit Yahoo komen vanzelf in je cloud. Contacten geeft Yahoo zo niet door; exporteer die daar als bestand en importeer dat hier.", agenda: () => ["https://caldav.calendar.yahoo.com/"], contacten: () => [],
    stappen: ["Open bij Yahoo de beveiliging van je account.", "Maak daar een app-wachtwoord met de naam Eigen Cloud.", WACHTWOORD] },
  { id: "server", naam: "Andere dienst of eigen server", zin: "De server", taken: true, agenda: (v) => zoek(v, "caldav"), contacten: (v) => zoek(v, "carddav"), zelf: { naam: "Adres van de server", voorbeeld: "https://dav.voorbeeld.nl", uitleg: "Zoek bij je aanbieder naar het adres voor CalDAV of CardDAV. Vaak is het adres van de site genoeg." },
    stappen: ["Werkt met alles wat CalDAV en CardDAV kent, zoals Synology, Zoho, SOGo, Baïkal en Radicale.", "Heeft de dienst app-wachtwoorden, maak er dan een voor Eigen Cloud."] },
];
const davVan = (k: Koppeling) => DAV.find((d) => `dav-${d.id}` === k.dienst.id)!;
async function plekken(k: Koppeling): Promise<Plek[]> {
  const d = davVan(k);
  return [...await collecties(k, "calendar", { taken: !!d.taken }), ...await collecties(k, "addressbook", { taken: false })];
}

for (const d of DAV) {
  registreerKoppeling({
    id: `dav-${d.id}`, soort: "agenda", naam: d.naam, zin: d.zin, alleenJij: true, deels: true, site: d.site, stappen: d.stappen, inloggen: d.inloggen,
    uitleg: d.uitleg ?? (d.bestanden ? "Je agenda's, contacten en taken komen vanzelf in je cloud, en als je wilt ook je bestanden. Bij de dienst verandert er niets." : d.taken ? "Je agenda's, contacten en taken komen vanzelf in je cloud. Bij de dienst verandert er niets." : "Je agenda's en contacten komen vanzelf in je cloud. Bij de dienst verandert er niets."),
    velden: [...(d.zelf ? [{ id: "adres", adres: true, ...d.zelf }] : []), { id: "gebruiker", naam: "Gebruikersnaam", uitleg: d.gebruiker ?? "Meestal je hele mailadres." }, { id: "wachtwoord", naam: "Wachtwoord of app-wachtwoord", geheim: true }],
    hosts: (v) => (d.zelf ? [kaal(v).hostname] : d.hosts!), kop: (v) => ({ Authorization: `Basic ${Buffer.from(`${v.gebruiker}:${v.wachtwoord}`).toString("base64")}` }),
    async test(k) {
      if (!(await plekken(k)).length) throw fout(d.zelf ? "We vonden hier geen agenda's of contacten. Klopt het adres?" : `We vonden geen agenda's of contacten bij ${d.naam}.`);
      return `${d.zelf && d.id === "server" ? kaal(k.velden).hostname : d.naam}, ${k.velden.gebruiker}`;
    },
  });
  registreerLezer(`dav-${d.id}`, { naam: d.naam, plekken, lees });
}
