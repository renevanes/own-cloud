/**
 * Bestelformulieren en wat ermee binnenkomt: wat er bewaard wordt, en wanneer een formulier werkt.
 *
 * Het adres van een formulier staat op iemands website en is dus openbaar. Het adres van de pagina waarop een klant zijn eigen bestelling
 * ziet is wel geheim: we bewaren alleen de hash, en rekenen het zelf uit met de sleutel van deze cloud. Er gaat nooit een mail uit, ook
 * niet als mail naar buiten openstaat: anders kon iedereen met het formulier jouw cloud naar een adres naar keuze laten mailen.
 */
import crypto from "node:crypto";
import { linksVan, sha } from "../bestanden/linkslot.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { geldt } from "../beleid/index.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { config } from "../config.js";
import { db, getSetting, setSetting } from "../db.js";
import { bedrijfVan } from "../facturen/index.js";
import { onderdeelAan } from "../gebruik/index.js";
import { makerVoor } from "../omgevingen/zaken.js";
import type { Bedrijf, Totaal } from "../facturen/rekenen.js";
import { getUser } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { fail } from "../werk/basis.js";
import type { Vraag } from "../vragenlijsten/vragen.js";
import type { BestelRegel, Bestelling, Inhoud } from "./formulier.js";

export const BESTELLEN_FEATURE = "bestellen-v1";
FEATURES.push(BESTELLEN_FEATURE);
registreerVertrek({ id: "bestellen", naam: "Bestelformulieren en bestellingen", tabellen: ["bestelformulieren", "bestellingen"], wissen: (wie) => { db.prepare("DELETE FROM settings WHERE key LIKE 'bestelnummer:' || ? || ':%'").run(String(wie)); } });
registreerInstelling({ id: "bestellingen-bewaren", naam: "Hoe lang bestellingen blijven die niet doorgaan", icoon: "koop", uitleg: "Wat je afwees, wat een klant introk en wat op spam leek. Daarna gaan ze vanzelf weg. Alles wat wel doorging, blijft.",
  soort: "getal", vak: "bewaren", standaard: 90, keuzes: [[30, "30 dagen"], [90, "90 dagen"], [180, "Een half jaar"], [365, "Een jaar"]] });
const dagen = (userId: number) => geldt("bestellingen-bewaren", userId).waarde as number;

export const STATUS = ["verdacht", "nieuw", "bezig", "klaar", "nee", "herroepen", "terug"] as const;
export type Status = (typeof STATUS)[number];
export interface Formulier { id: string; user_id: number; maker: number; token: string; titel: string; aan: number; inhoud: string; gemaakt: number; gewijzigd: number }
/** Zoals het was toen iemand bestelde; wijzig je het formulier later, dan verandert dit niet mee. */
export interface Vast extends Omit<Bestelling, "aantallen" | "lever" | "naam" | "mail"> {
  regels: BestelRegel[]; totaal: Totaal; open: boolean; kor: boolean; lever: string; adres: boolean; vragen: Vraag[]; wie: Inhoud["wie"]; bedenktijd: boolean; voorwaarden: string; daarna: string; taal: "nl" | "en";
}
export interface Rij {
  id: string; user_id: number; maker: number; formulier_id: string; titel: string; soort: Inhoud["soort"]; nummer: string; status: Status; naam: string; mail: string; inhoud: string; excl: number; btw: number; incl: number;
  klant_id: string | null; offerte_id: string | null; factuur_id: string | null; toon: number; bericht: string; token_hash: string; klaar_op: number | null; herroepen: number | null; herroep_tekst: string; gemaakt: number; gewijzigd: number;
}
export const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(BESTELLEN_FEATURE) ? "Je servers worden nog bijgewerkt. Een bestelformulier kan zodra alle dataservers de nieuwste versie draaien." : null);
export const inhoudVan = (f: Formulier) => JSON.parse(f.inhoud) as Inhoud;
export const vastVan = (r: Rij) => JSON.parse(r.inhoud) as Vast;
export const formulierVan = (me: number, id: string): Formulier => { const f = db.prepare("SELECT * FROM bestelformulieren WHERE id = ? AND user_id = ?").get(id, me) as Formulier | undefined; if (!f) throw fail(404, "Dit formulier bestaat niet meer"); return f; };
export const bestellingVan = (me: number, id: string): Rij => { const r = db.prepare("SELECT * FROM bestellingen WHERE id = ? AND user_id = ?").get(id, me) as Rij | undefined; if (!r) throw fail(404, "Deze bestelling bestaat niet meer"); return r; };
export const nieuwToken = () => crypto.randomBytes(16).toString("base64url");

// ───────── Van wie, en werkt het ─────────

export const zaakGegevens = (x: Pick<Formulier, "user_id" | "maker">): Bedrijf => bedrijfVan(x.user_id, makerVoor(x.user_id, x.maker));
/** Wat er nog moet gebeuren voor het formulier kan werken. Bij verkoop via internet moet een klant kunnen zien bij wie hij koopt. */
export function mist(f: Formulier): { waar: "bedrijf" | "dingen"; tekst: string }[] {
  const i = inhoudVan(f), b = zaakGegevens(f), uit: { waar: "bedrijf" | "dingen"; tekst: string }[] = [], koop = i.soort === "bestelling";
  if (koop && !i.dingen.length) uit.push({ waar: "dingen", tekst: "Zet er minstens één product of dienst op." });
  if (koop && i.dingen.some((d) => d.prijs === null)) uit.push({ waar: "dingen", tekst: "Een product heeft nog geen prijs." });
  if (!b.naam || (koop && (!b.straat || !b.postcode || !b.plaats || !b.mail))) uit.push({ waar: "bedrijf", tekst: koop ? "Vul de naam, het adres en het mailadres van je bedrijf in. Je klant moet kunnen zien bij wie hij koopt." : "Vul de naam van je bedrijf in." });
  else if (koop && b.land === "NL" && !b.kvk) uit.push({ waar: "bedrijf", tekst: "Vul je KVK-nummer in. Dat moet erbij staan als je via internet verkoopt." });
  return uit;
}
/** Mag deze persoon een openbare pagina hebben? */
export const mag = (userId: number) => linksVan(userId) && getUser(userId)?.status === "active" && onderdeelAan("werk", userId);
export const werkt = (f: Formulier) => !!f.aan && mag(f.user_id) && !mist(f).length;

// ───────── Bestellingen ─────────

const sleutel = () => crypto.createHash("sha256").update(`bestellen:${config.sessionSecret}`).digest();
/** Een korte handtekening onder wat we een bezoeker meegeven en straks terug willen zien. */
export const teken = (...delen: unknown[]) => crypto.createHmac("sha256", sleutel()).update(JSON.stringify(delen)).digest("base64url");
/** Het geheime deel van de pagina van één bestelling. Klopt het niet meer met de hash, dan is de sleutel van de cloud vernieuwd. */
export const tokenBij = (id: string) => teken("bestelling", id);
export const tokenVan = (r: Pick<Rij, "id" | "token_hash">) => { const t = tokenBij(r.id); return sha(t) === r.token_hash ? t : null; };

const MAX_OPEN = 1000;
/** Elk nummer komt maar één keer voor, ook als je een bestelling weggooit. */
function volgendNummer(me: number, maker: number, jaar: string) {
  const wat = `bestelnummer:${me}:${maker}:${jaar}`, n = (Number(getSetting(wat)) || 0) + 1; setSetting(wat, String(n)); return `B${jaar}-${String(n).padStart(4, "0")}`;
}
/** Zet een bestelling erin. Staat hij er al (twee keer op de knop), dan gebeurt er niets. */
export function plaats(f: Formulier, id: string, b: Pick<Bestelling, "naam" | "mail">, v: Vast, soort: Inhoud["soort"], perDag: number, spam: boolean, nu = Date.now()): Rij {
  return db.transaction(() => {
    const er = db.prepare("SELECT * FROM bestellingen WHERE id = ?").get(id) as Rij | undefined; if (er) return er;
    const vol = () => fail(429, "Er is vandaag al veel binnengekomen. Probeer het morgen nog eens, of neem contact op.");
    if ((db.prepare("SELECT COUNT(*) FROM bestellingen WHERE formulier_id = ? AND gemaakt > ?").pluck().get(f.id, nu - 864e5) as number) >= perDag) throw vol();
    if ((db.prepare("SELECT COUNT(*) FROM bestellingen WHERE user_id = ? AND status IN ('nieuw','verdacht')").pluck().get(f.user_id) as number) >= MAX_OPEN) throw vol();
    const jaar = new Date(nu).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }).slice(0, 4), maker = makerVoor(f.user_id, f.maker);
    db.prepare("INSERT INTO bestellingen (id,user_id,maker,formulier_id,titel,soort,nummer,status,naam,mail,inhoud,excl,btw,incl,token_hash,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, f.user_id, maker, f.id, f.titel, soort, volgendNummer(f.user_id, maker, jaar), spam ? "verdacht" : "nieuw", b.naam, b.mail, JSON.stringify(v), v.totaal.excl, v.totaal.btw, v.totaal.incl, sha(tokenBij(id)), nu, nu);
    return db.prepare("SELECT * FROM bestellingen WHERE id = ?").get(id) as Rij;
  })();
}
const DAG = 864e5;
/**
 * Kan je klant er nog vanaf? Een aanvraag kan altijd weg zolang jij er niet mee klaar bent. Een consument mag een aankoop herroepen tot veertien
 * dagen nadat hij alles heeft; omdat wij dat moment niet kennen, tellen we vanaf dat jij hem op klaar zette, met een paar dagen voor de post.
 */
export function magStoppen(r: Rij, bedenktijd: number, nu = Date.now()): boolean {
  const v = vastVan(r); if (!["verdacht", "nieuw", "bezig", "klaar"].includes(r.status)) return false;
  if (r.soort === "aanvraag") return r.status !== "klaar";
  return v.wie === "iedereen" && v.bedenktijd && (r.status !== "klaar" || nu < (r.klaar_op ?? r.gewijzigd) + (bedenktijd + 7) * DAG);
}

/** Elk uur: wat niet doorging, gaat na een tijd vanzelf weg. Hoort er een factuur bij, dan blijft het. */
export function bestelRonde(nu = Date.now()) {
  if (!runtime.isLeader() || dicht()) return;
  for (const me of db.prepare("SELECT DISTINCT user_id FROM bestellingen WHERE status IN ('verdacht','nee','terug')").pluck().all() as number[])
    db.prepare("DELETE FROM bestellingen WHERE user_id = ? AND status IN ('verdacht','nee','terug') AND factuur_id IS NULL AND gewijzigd < ?").run(me, nu - dagen(me) * DAG);
}
