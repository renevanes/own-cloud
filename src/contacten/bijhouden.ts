/**
 * Contacten van buiten bijhouden: van een account op je telefoon (telefoon.ts), of van een dienst. Het gaat één kant op, hier verandert
 * nooit iets daar. Per bron staat in `contact_bron` wat die het laatst stuurde. Zo is te zien wat er dáár wijzigde, en komt alleen dat binnen:
 *
 *  - Nieuw daar: staat dezelfde persoon er al (zelfde naam en een gelijk nummer of adres), dan vult het aan. Anders komt er een contact bij.
 *  - Gewijzigd daar: dat gegeven wijzigt ook hier, behalve als je het hier zelf al had aangepast.
 *  - Weg daar: het contact blijft hier, tenzij je koos dat het mee weg moet (`rondAf`).
 *  - Weggegooid hier: komt niet terug, tot je dat vraagt (`opnieuw`).
 */
import crypto from "node:crypto";
import { composeVCard, parseVCard } from "../dav.js";
import { db, getSetting, setSetting } from "../db.js";
import { binnenIn } from "../omgevingen/binnen.js";
import { contactWeg, magWijzigen } from "./boeken.js";
import { belSleutel, mailSleutel, naamSleutel, woorden, type VanTelefoon } from "./bron.js";
import { fotoVan, metFoto } from "./foto.js";
import { dagVan, detailsVan, maakKaart, metDetails, regelsVan, vanzelf, type Adres, type Details, type Waarde } from "./kaart.js";

/** `toestel` is welke telefoon of dienst het stuurt, `rekening` het account daar ("com.google|naam@gmail.com"). */
export interface Bron { toestel: string; rekening: string; /** Waar nieuwe contacten komen; leeg is je vaste omgeving. */ omgeving?: number }
export interface VanBuiten {
  /** Het vaste nummer van dit contact in dat account. */ sleutel: string;
  /** Onder welk nummer het eerder kwam: een contact krijgt bij Google pas later zijn vaste nummer. */ eerder?: string;
  /** Verandert als er iets aan het contact verandert. */ hash: string;
  naam: string; details: Partial<Details>; /** base64 */ foto?: string;
}
export interface Uitkomst { nieuw: number; gekoppeld: number; gewijzigd: number; mislukt: number }
interface Rij { toestel: string; sleutel: string; contact_id: string; nieuw: number; actief: number; hash: string; gegevens: string }

const MAX_KAART = 256 * 1024;
const LEEG: Details = { emails: [], phones: [], adressen: [], verjaardag: "", bedrijf: "", notitie: "", groepen: [] };
const kort = (s: string | Buffer) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
const adresSleutel = (a: Adres) => woorden([a.straat, a.postbus, a.postcode, a.plaats].join(" ")).join("");
const gelijk = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Een kaart zonder echte naam heet naar zijn nummer of adres. */
const naamloos = (naam: string) => /^[\d\s()+-]+$|@/.test(naam);
const fotoHier = (kaart: string) => { const f = fotoVan(kaart); return f ? kort(f.data) : ""; };
const metNaam = (kaart: string, naam: string) => {
  const uit = regelsVan(composeVCard("x", naam)).find((r) => r.naam === "FN")!;
  return maakKaart(regelsVan(kaart).map((r) => (r.naam === "FN" ? uit : r)));
};

/** Altijd dezelfde vorm en volgorde, zodat vergelijken met wat er op een kaart staat klopt. */
function netjes(b: { naam: string; details: Partial<Details>; foto?: string }): VanTelefoon {
  const d = { ...LEEG, ...b.details }, uniek = <T>(l: T[], s: (t: T) => string) => [...new Map(l.filter((x) => s(x)).reverse().map((x) => [s(x), x])).values()].reverse();
  const waarden = (l: Waarde[], s: (w: string) => string) => uniek(l.map((w) => ({ waarde: w.waarde.trim(), soort: w.soort ?? "" })), (w) => s(w.waarde)), t = (s?: string) => (s ?? "").trim();
  return { naam: b.naam.replace(/\s+/g, " ").trim(), foto: b.foto ? kort(b.foto) : "", hier: "", details: {
    emails: waarden(d.emails, mailSleutel), phones: waarden(d.phones, belSleutel),
    adressen: uniek(d.adressen.map((a) => ({ postbus: t(a.postbus), extra: t(a.extra), straat: t(a.straat), plaats: t(a.plaats), regio: t(a.regio), postcode: t(a.postcode), land: t(a.land), soort: a.soort ?? "" })), adresSleutel),
    verjaardag: dagVan(d.verjaardag), bedrijf: d.bedrijf.replace(/\s+/g, " ").trim(), notitie: d.notitie.replace(/\r\n?/g, "\n").trim(),
    groepen: uniek(d.groepen.map((g) => g.replace(/[\s,]+/g, " ").trim()).filter((g) => !vanzelf(g)), (g) => g.toLowerCase()),
  } };
}

/** Wat er daar bij kwam, wijzigde en wegging, op de lijst van hier. `toen` is null als we deze bron voor het eerst zien: dan komt er alleen bij. */
function lijst<T>(hier: T[], toen: T[] | null, nu: T[], elders: T[], sleutel: (t: T) => string): T[] {
  const uit = [...hier], plek = (l: T[], s: string) => l.findIndex((x) => sleutel(x) === s);
  for (const x of nu) {
    const s = sleutel(x), was = toen?.[plek(toen, s)], i = plek(uit, s);
    if (was === undefined) { if (i < 0) uit.push(x); }
    else if (i >= 0 && !gelijk(was, x) && gelijk(uit[i], was)) uit[i] = x; // anders geschreven, of nu "werk"
  }
  const weg = new Set((toen ?? []).map(sleutel).filter((s) => plek(nu, s) < 0 && plek(elders, s) < 0));
  return uit.filter((x) => !weg.has(sleutel(x)));
}
const tekst = (hier: string, toen: string | null, nu: string) => (toen === null ? hier || nu : nu !== toen && hier === toen ? nu : hier);

/** De kaart van hier, met wat er daar veranderde. */
function voegToe(kaart: string, hierNaam: string, toen: VanTelefoon | null, nu: VanTelefoon, foto: string | undefined, elders: VanTelefoon[]): string {
  const h = detailsVan(kaart), t = toen?.details ?? null, n = nu.details, ook = <K extends "emails" | "phones" | "adressen" | "groepen">(k: K) => elders.flatMap((e) => e.details[k] as Details[K][number][]);
  const samen: Details = {
    emails: lijst<Waarde>(h.emails, t && t.emails, n.emails, ook("emails"), (e) => mailSleutel(e.waarde)),
    phones: lijst<Waarde>(h.phones, t && t.phones, n.phones, ook("phones"), (p) => belSleutel(p.waarde)),
    adressen: lijst<Adres>(h.adressen, t && t.adressen, n.adressen, ook("adressen"), adresSleutel),
    groepen: lijst<string>(h.groepen, t && t.groepen, n.groepen, ook("groepen"), (g) => g.toLowerCase()),
    verjaardag: tekst(h.verjaardag, t && t.verjaardag, n.verjaardag), bedrijf: tekst(h.bedrijf, t && t.bedrijf, n.bedrijf), notitie: tekst(h.notitie, t && t.notitie, n.notitie),
  };
  let uit = gelijk(samen, h) ? kaart : metDetails(kaart, samen);
  const naam = toen === null ? (naamloos(hierNaam) ? nu.naam : hierNaam) : tekst(hierNaam, toen.naam, nu.naam);
  if (naam !== hierNaam) uit = metNaam(uit, naam);
  const f = fotoHier(kaart);
  if (nu.foto && !f && nu.foto !== toen?.foto || toen?.hier && f === toen.hier && nu.foto !== toen.foto) uit = metFoto(uit, foto ?? null);
  return uit;
}

/** Neemt een stapel contacten over. Een contact dat niet te lezen is, houdt de rest niet tegen. */
export function neemOver(me: number, bron: Bron, stapel: VanBuiten[]): Uitkomst {
  const uit: Uitkomst = { nieuw: 0, gekoppeld: 0, gewijzigd: 0, mislukt: 0 }, binnen = binnenIn(me, bron.omgeving);
  const rijen = (waar: string, ...w: unknown[]) => db.prepare(`SELECT toestel, sleutel, contact_id, nieuw, actief, hash, gegevens FROM contact_bron WHERE user_id=? AND ${waar}`).all(me, ...w) as Rij[];
  const hier = (sleutel: string) => rijen("toestel=? AND rekening=? AND sleutel=?", bron.toestel, bron.rekening, sleutel)[0];
  /** Niet als het in een adresboek van een ander staat dat je alleen mag bekijken. */
  const lees = (id: string) => {
    try { if (magWijzigen(id, me) === null) return undefined; } catch { return undefined; }
    return db.prepare("SELECT id, user_id, name, vcard FROM contacts WHERE id=?").get(id) as { id: string; user_id: number; name: string; vcard: string };
  };
  const bestaat = (id: string) => !!db.prepare("SELECT 1 FROM contacts WHERE id=?").get(id);
  const bewaar = (id: string, van: number, kaart: string) => {
    if (kaart.length > MAX_KAART) throw new Error();
    const c = parseVCard(kaart);
    db.prepare("UPDATE contacts SET name=?,email=?,phone=?,vcard=?,revision=revision+1,updated=? WHERE id=? AND user_id=?").run(c.name, c.email, c.phone, c.data, Date.now(), id, van);
  };
  /** Mijn contacten op naam. Pas gemaakt als er iets onbekends bij zit. */
  let opNaam: Map<string, string[]> | undefined;
  const sleutelVan = (naam: string) => (naamloos(naam) ? `# ${mailSleutel(naam).includes("@") ? mailSleutel(naam) : belSleutel(naam)}` : naamSleutel(naam));
  const zoek = (nu: VanTelefoon): string | undefined => {
    opNaam ??= (db.prepare("SELECT id, name FROM contacts WHERE user_id=?").all(me) as { id: string; name: string }[]).reduce((m, c) => m.set(sleutelVan(c.name), [...(m.get(sleutelVan(c.name)) ?? []), c.id]), new Map<string, string[]>());
    const los = nu.details.emails.map((e) => mailSleutel(e.waarde)), bel = nu.details.phones.map((p) => belSleutel(p.waarde));
    // Ook een contact dat hier alleen een nummer als naam heeft. Twee mensen met dezelfde naam in één account blijven twee mensen.
    const kan = [sleutelVan(nu.naam), ...los.map((e) => `# ${e}`), ...bel.map((p) => `# ${p}`)].flatMap((s) => opNaam!.get(s) ?? []);
    return kan.find((id) => {
      const c = lees(id); if (!c || rijen("toestel=? AND rekening=? AND contact_id=?", bron.toestel, bron.rekening, id).length) return false;
      const d = detailsVan(c.vcard), leeg = !d.emails.length && !d.phones.length || !los.length && !bel.length;
      if (d.verjaardag && nu.details.verjaardag && d.verjaardag.slice(-5) !== nu.details.verjaardag.slice(-5)) return false;
      return leeg || d.emails.some((e) => los.includes(mailSleutel(e.waarde))) || d.phones.some((p) => bel.includes(belSleutel(p.waarde)));
    });
  };
  /** Een telefoon die gewist werd begint opnieuw te tellen: nummer 5 is dan iemand anders. */
  const zelfdeMens = (r: Rij, nu: VanTelefoon) => {
    if (!r.sleutel.startsWith("r:")) return true;
    const t = JSON.parse(r.gegevens) as VanTelefoon;
    return naamSleutel(t.naam) === naamSleutel(nu.naam) || t.details.phones.some((p) => nu.details.phones.some((q) => belSleutel(p.waarde) === belSleutel(q.waarde))) || t.details.emails.some((e) => nu.details.emails.some((f) => mailSleutel(e.waarde) === mailSleutel(f.waarde)));
  };
  const weg = db.prepare("DELETE FROM contact_bron WHERE user_id=? AND toestel=? AND rekening=? AND sleutel=?");

  const een = (b: VanBuiten) => {
    const nu = netjes(b); if (!nu.naam) throw new Error();
    let rij: Rij | undefined = hier(b.sleutel) ?? (b.eerder && b.eerder !== b.sleutel ? hier(b.eerder) : undefined);
    if (rij && !zelfdeMens(rij, nu)) { weg.run(me, bron.toestel, bron.rekening, rij.sleutel); rij = undefined; }
    if (rij && rij.sleutel !== b.sleutel) weg.run(me, bron.toestel, bron.rekening, rij.sleutel);
    const zet = (id: string, nieuw: boolean, kaart: string | undefined) => {
      nu.hier = kaart && nu.foto ? fotoHier(kaart) : "";
      db.prepare(`INSERT INTO contact_bron (user_id,toestel,rekening,sleutel,contact_id,nieuw,actief,hash,gegevens,bijgewerkt) VALUES (?,?,?,?,?,?,1,?,?,?)
        ON CONFLICT(user_id,toestel,rekening,sleutel) DO UPDATE SET contact_id=excluded.contact_id,actief=1,hash=excluded.hash,gegevens=excluded.gegevens,bijgewerkt=excluded.bijgewerkt`)
        .run(me, bron.toestel, bron.rekening, b.sleutel, id, nieuw ? 1 : 0, b.hash, JSON.stringify(nu), Date.now());
    };
    // Een andere telefoon met hetzelfde account kent dit contact al onder hetzelfde nummer.
    const elders = rij || !b.sleutel.startsWith("s:") ? undefined : rijen("rekening=? AND sleutel=? AND toestel<>? ORDER BY actief DESC, bijgewerkt DESC LIMIT 1", bron.rekening, b.sleutel, bron.toestel)[0];
    const bekend = rij?.contact_id ?? elders?.contact_id, nieuw = !!(rij ?? elders)?.nieuw;
    // Hier weggegooid: onthouden wat er daar staat, maar niets terughalen.
    if (bekend && !bestaat(bekend)) return zet(bekend, nieuw, undefined);
    const id = bekend ?? zoek(nu);
    if (!id) {
      const nr = crypto.randomUUID(), c = parseVCard(metDetails(metFoto(composeVCard(nr, nu.naam), b.foto), nu.details), nr);
      if (c.data.length > MAX_KAART) throw new Error();
      db.prepare("INSERT INTO contacts VALUES (?,?,?,?,?,?,1,?)").run(nr, me, c.name, c.email, c.phone, c.data, Date.now()); binnen.contact(nr);
      const s = sleutelVan(c.name); opNaam?.set(s, [...(opNaam.get(s) ?? []), nr]);
      zet(nr, true, c.data); uit.nieuw++; return;
    }
    let kaart: string | undefined;
    const c = lees(id);
    if (c) {
      const toen = rij?.hash ? JSON.parse(rij.gegevens) as VanTelefoon : null;
      const ook = rijen("contact_id=? AND actief=1 AND NOT (toestel=? AND rekening=? AND sleutel IN (?,?))", id, bron.toestel, bron.rekening, b.sleutel, rij?.sleutel ?? b.sleutel).map((r) => JSON.parse(r.gegevens) as VanTelefoon);
      kaart = voegToe(c.vcard, c.name, toen, nu, b.foto, ook);
      if (kaart !== c.vcard) { bewaar(id, c.user_id, kaart); if (rij) uit.gewijzigd++; }
      if (!rij) uit.gekoppeld++;
      // Een foto die je hier zelf koos is niet van daar: die vervangen we dus ook later niet.
      const f = fotoHier(kaart); if (f !== fotoHier(c.vcard) || f === toen?.hier) { zet(id, nieuw, kaart); return; }
    }
    zet(id, nieuw, undefined);
  };
  db.transaction(() => {
    for (const b of stapel) {
      if (hier(b.sleutel)?.hash === b.hash && hier(b.sleutel)?.actief) continue;
      try { db.transaction(() => een(b))(); } catch (e) { if ((e as { code?: string }).code?.startsWith("SQLITE")) throw e; uit.mislukt++; }
    }
  })();
  return uit;
}

const DAG = 864e5, STIL = 30 * DAG;
/**
 * Een telefoon die je niet meer gebruikt meldt zich niet af. Hoort de cloud er een maand niets van, dan telt wat daar stond niet meer mee: anders
 * zou een contact of nummer dat je op je nieuwe telefoon weghaalt voor altijd blijven staan. Komt de oude terug, dan doet hij gewoon weer mee.
 */
function gezien(me: number, toestel: string) {
  const plek = `contacten_telefoons:${me}`, nu = Date.now(), wie = { ...(JSON.parse(getSetting(plek) ?? "{}") as Record<string, number>), [toestel]: Math.floor(nu / DAG) * DAG };
  for (const [t, laatst] of Object.entries(wie)) if (nu - laatst > STIL) { db.prepare("UPDATE contact_bron SET actief=0 WHERE user_id=? AND toestel=? AND actief=1").run(me, t); delete wie[t]; }
  setSetting(plek, JSON.stringify(wie));
}
/** Zoveel mogen er in één keer verdwijnen. Meer is eerder een account dat leeg raakte dan iemand die opruimt. */
const veelWeg = (weg: number, alle: number) => weg > Math.max(5, alle / 10);
/**
 * Na de laatste stapel: wat er nu daar staat. De rest staat er niet meer, of het account doet niet meer mee. Die contacten blijven hier. Met
 * `wissen` gaan ze ook hier weg, als ze van daar kwamen, je er hier niets aan wijzigde en geen andere telefoon ze nog heeft.
 */
export function rondAf(me: number, toestel: string, rekeningen: { rekening: string; sleutels: string[] }[], wissen = false): { gewist: number; gebleven: number } {
  const uit = { gewist: 0, gebleven: 0 }, nu = new Map(rekeningen.map((r) => [r.rekening, new Set(r.sleutels)]));
  db.transaction(() => {
    gezien(me, toestel);
    const alle = db.prepare("SELECT rekening, sleutel, contact_id, nieuw, gegevens FROM contact_bron WHERE user_id=? AND toestel=? AND actief=1").all(me, toestel) as (Pick<Rij, "sleutel" | "contact_id" | "nieuw" | "gegevens"> & { rekening: string })[];
    for (const rekening of new Set(alle.map((r) => r.rekening))) {
      const van = alle.filter((r) => r.rekening === rekening), er = nu.get(rekening), weg = van.filter((r) => !er?.has(r.sleutel)), mag = wissen && !!er?.size && !veelWeg(weg.length, van.length);
      for (const r of weg) {
        db.prepare("UPDATE contact_bron SET actief=0 WHERE user_id=? AND toestel=? AND rekening=? AND sleutel=?").run(me, toestel, rekening, r.sleutel);
        if (!wissen || !er) continue;
        const c = db.prepare("SELECT name, vcard FROM contacts WHERE id=? AND user_id=?").get(r.contact_id, me) as { name: string; vcard: string } | undefined, t = JSON.parse(r.gegevens) as VanTelefoon;
        if (!c) continue;
        // Het kan langs een andere weg zijn binnengekomen (de telefoon) dan waar het nu als laatste weggaat (rechtstreeks bij Google).
        const vanBuiten = !!r.nieuw || !!db.prepare("SELECT 1 FROM contact_bron WHERE user_id=? AND contact_id=? AND nieuw=1").get(me, r.contact_id);
        const nogErgens = !!db.prepare("SELECT 1 FROM contact_bron WHERE user_id=? AND contact_id=? AND actief=1").get(me, r.contact_id);
        if (!mag || !vanBuiten || nogErgens || c.name !== t.naam || !gelijk(netjes({ naam: c.name, details: detailsVan(c.vcard) }).details, t.details)) { uit.gebleven++; continue; }
        // Ook de koppeling weg: komt het contact daar terug, dan komt het hier ook terug.
        contactWeg(r.contact_id); db.prepare("DELETE FROM contact_bron WHERE user_id=? AND contact_id=?").run(me, r.contact_id); uit.gewist++;
      }
    }
  })();
  return uit;
}

const HIER_WEG = "user_id=? AND toestel=? AND actief=1 AND NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id=contact_bron.contact_id)";
/** Wat we van deze bron al hebben, en hoeveel daarvan je hier hebt weggegooid. */
export function standVanBron(me: number, toestel: string) {
  const rijen = db.prepare("SELECT rekening, sleutel, hash FROM contact_bron WHERE user_id=? AND toestel=? AND actief=1").all(me, toestel) as { rekening: string; sleutel: string; hash: string }[];
  return { rijen, hierWeg: db.prepare(`SELECT COUNT(*) FROM contact_bron WHERE ${HIER_WEG}`).pluck().get(me, toestel) as number };
}
/** Wat je hier weggooide toch weer ophalen: vergeten dat we het kenden, op elke telefoon met dat account. */
export function opnieuw(me: number, toestel: string): number {
  return db.transaction(() => {
    const weg = db.prepare(`SELECT DISTINCT contact_id FROM contact_bron WHERE ${HIER_WEG}`).pluck().all(me, toestel) as string[];
    for (const id of weg) db.prepare("DELETE FROM contact_bron WHERE user_id=? AND contact_id=?").run(me, id);
    return weg.length;
  })();
}
