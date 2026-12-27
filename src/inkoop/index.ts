/**
 * Inkomende facturen en bonnen: verzamelen, nakijken en bewaren.
 *
 * Ze komen uit bijlagen in je mail en uit de map Administratie/Binnen in Bestanden (daar komen ook je scans en uploads). Wij lezen de
 * gegevens; jij kijkt ze na. Pas na jouw akkoord staat de factuur in Administratie/<jaar>/<kwartaal>/Inkoop en ligt hij vast
 * (src/bestanden/bewaard.ts). Je eigen definitieve facturen komen er vanzelf bij, in Verkoop. Er wordt nooit iets betaald of verstuurd.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { bewaar, bewaarTot, INKOOP_FEATURE, JAREN, JAREN_PAND, laatVrij } from "../bestanden/bewaard.js";
import { addFile, change, childByName, cleanName, createFolder, freeName, restore, trash, uploadDir } from "../bestanden/store.js";
import { ensureLocal } from "../blobs.js";
import { runtime } from "../cluster/runtime.js";
import { config } from "../config.js";
import { db, getSetting, setSetting } from "../db.js";
import { bedrijfVan, pdfVoor, xmlVoor } from "../facturen/index.js";
import { btwSchoon, ibanGoed, ibanSchoon } from "../facturen/rekenen.js";
import { onderdeelAan } from "../gebruik/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { postvakkenVan } from "../postvakken/toegang.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { hier, mapNummer, mapSleutel, meerZaken, openZaak, zaakVan, zaakVanMaker, zaken, zetZaak, type Zaak } from "../omgevingen/zaken.js";
import { plekVan, zetPlek } from "../omgevingen/index.js";
import { parseDay } from "../taken/store.js";
import { getUser, listUsers, OWNER_ID, type User } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { csv, fail, werkSetup } from "../werk/basis.js";
import { reserveSpace } from "../work.js";
import { plat, zoekbron } from "../zoeken.js";
import { afzenderNaam, beoordeel, domeinVan, GEDEELD, herken, labelVan, leerLabel, leerSoort, leesUbl, VELDEN, type Gelezen, type Leer, type Veld } from "./herkennen.js";
import { sendContent } from "../bestanden/stuur.js";
import { blocked as bestandenDicht, getFile, type FileRow } from "../bestanden/basis.js";

export { INKOOP_FEATURE };
registreerVertrek({ id: "inkoop", naam: "Inkomende facturen", tabellen: ["inkoop", "inkoop_gezien", "leveranciers", "bewaard"] });
registreerVertrek({ id: "inkoop-eigen", naam: "Wat geleerd is over inkomende facturen", eigen: true, tabellen: ["inkoop_leer"], wissen: (wie) => { db.prepare("DELETE FROM settings WHERE key = ?").run(`inkoop:${wie}`); } });
registreerSoort({ id: "werk.inkoop", onderdeel: "werk", naam: "Nieuwe factuur van een leverancier", uitleg: "Als er in je mail of in de map Binnen een factuur staat om na te kijken.", standaard: { telefoon: false, belang: "stil" }, direct: true });

export interface Rij {
  id: string; user_id: number; soort: "mail" | "bestand"; ding: number; message_id: number | null; xml: number | null; file_id: number | null; naam: string; status: "nieuw" | "goed" | "geen" | "over"; leverancier_id: string | null; leverancier: string;
  nummer: string; datum: string | null; vervalt: string | null; incl: number | null; btw: number | null; valuta: string; iban: string; categorie: string; notitie: string; betaald: string | null; betalen: "zelf" | "vanzelf"; gelezen: string; gemaakt: number; gewijzigd: number;
}
interface Leverancier { id: string; user_id: number; naam: string; kenmerken: string; categorie: string; betalen: "" | "zelf" | "vanzelf" }
export const CATEGORIEEN = ["inkoop", "kantoor", "software", "telefoon", "vervoer", "reizen", "eten", "opleiding", "reclame", "verzekering", "huur", "pand", "advies", "anders"] as const;
interface Keuzes { mail: boolean; vanaf: string }
/** Bij de eigenaar kijken we vanaf het begin van dit jaar in de mail (tot en met maart ook nog het vorige); een ander zet dat zelf aan. */
const keuzesVan = (me: number): Keuzes => { let k = {}; try { k = JSON.parse(getSetting(`inkoop:${me}`) ?? "{}"); } catch { /* dan de gewone */ } return { mail: me === OWNER_ID, vanaf: `${new Date(Date.now() - 90 * 864e5).getUTCFullYear()}-01-01`, ...k }; };

// ───────── Van wie is hij? ─────────

export interface Afzender { adres: string; naam: string }
/** Jouw eigen nummers, naam en domeinen: die zeggen nooit wie de leverancier is. */
export function eigenVan(me: number): Set<string> {
  const l = meerZaken(me); if (l.length > 0) return new Set(l.flatMap((z) => [...eigenBij(me, z.maker)]));
  return eigenBij(me, me);
}
function eigenBij(me: number, maker: number): Set<string> {
  const b = bedrijfVan(me, maker), mail = [getUser(me)?.address ?? "", b.mail].map((a) => domeinVan(a.split("@")[1] ?? "")).filter((d) => d && !GEDEELD.has(d)), site = domeinVan(b.site.replace(/^https?:\/\//, "").split("/")[0]);
  return new Set([ibanSchoon(b.iban), btwSchoon(b.btw), b.kvk, b.naam.toLowerCase(), ...mail, site, ...config.mailDomains.map(domeinVan)].filter(Boolean));
}
/** Waaraan we hem herkennen, het sterkste eerst: btw, KVK, domein, adres, rekening, naam. */
export function sleutels(g: Gelezen, van: Afzender | null, eigen: Set<string>): string[] {
  const d = domeinVan(van?.adres.split("@")[1] ?? ""), echt = d && !GEDEELD.has(d) && !eigen.has(d) ? d : "", naam = afzenderNaam(van?.naam ?? "") || g.naam;
  return [...g.btwNummers.map((x) => `b:${x}`), ...g.kvks.map((x) => `k:${x}`), echt ? `d:${echt}` : !van && g.domein ? `d:${g.domein}` : "", d && !echt && !eigen.has(d) ? `a:${van!.adres.toLowerCase()}|${naam.toLowerCase()}` : "", ...g.ibans.map((x) => `i:${x}`), naam ? `n:${plat(naam)}` : ""].filter(Boolean);
}
const lijstVan = (l: Leverancier) => JSON.parse(l.kenmerken) as string[];
function zoekLeverancier(me: number, s: string[]): Leverancier | undefined {
  const alle = db.prepare("SELECT * FROM leveranciers WHERE user_id = ?").all(me) as Leverancier[];
  for (const x of s) { const l = alle.find((y) => lijstVan(y).includes(x)); if (l) return l; }
}
function leerVan(me: number, s: string[]): Leer {
  for (const x of s) { const l = db.prepare("SELECT leer FROM inkoop_leer WHERE user_id = ? AND sleutel = ?").pluck().get(me, x) as string | undefined; if (l) return JSON.parse(l); }
  return {};
}
function zetLeer(me: number, s: string[], leer: Leer) {
  if (!leer.labels && !leer.wel && !leer.geen) return;
  for (const x of s.filter((y) => !y.startsWith("i:"))) db.prepare("INSERT INTO inkoop_leer (user_id, sleutel, leer) VALUES (?,?,?) ON CONFLICT(user_id, sleutel) DO UPDATE SET leer = excluded.leer").run(me, x, JSON.stringify(leer));
}
interface Bewaard { sleutels: string[]; velden: Partial<Record<Veld, string | number>>; onderwerp: string; score: number; hoe: Gelezen["hoe"]; /** Het rekeningnummer was nieuw toen je hem goedkeurde. */ anderIban?: boolean }

// ───────── Een nieuw stuk ─────────

export const kaal = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
interface Stuk { /** Van welk bedrijf, als er meer zijn. */ zaak?: Zaak; soort: "mail" | "bestand"; ding: number; naam: string; tekst: string; ubl: Gelezen | null; bericht: { id: number; onderwerp: string; dag: string; van: Afzender | null } | null; dag: string; /** Opgehaald bij de website van een leverancier (websites.ts). */ site?: { naam: string; domein: string; vanaf: string } }
/** Leest één bijlage of bestand en zet hem in de lijst. Geeft of er iets na te kijken valt. */
function verwerk(me: number, s: Stuk, eigen: Set<string>): boolean {
  const nu = Date.now(), tekst = s.tekst.slice(0, 60_000), van = s.bericht?.van ?? null, onderwerp = s.bericht?.onderwerp ?? "", isXml = /\.xml$/i.test(s.naam);
  db.prepare("INSERT OR IGNORE INTO inkoop_gezien (soort, ding, user_id) VALUES (?,?,?)").run(s.soort, s.ding, me);
  if (isXml && !s.ubl) return false;
  const lijstBij = (x: Gelezen) => { const l = sleutels(x, van, eigen), d = s.site && !eigen.has(s.site.domein) ? `d:${s.site.domein}` : ""; return d && !l.includes(d) ? [...l, d] : l; };
  const eerst = s.ubl ?? herken(tekst, {}, eigen), leer = leerVan(me, lijstBij(eerst)), g = s.ubl ?? herken(tekst, leer, eigen), oordeel = s.ubl ? { factuur: true, score: 9 } : beoordeel(tekst, g, s.naam, onderwerp, leer);
  // Een factuur die je zelf maakte, kan ook in je mail zitten.
  if (g.nummer && db.prepare("SELECT 1 FROM facturen WHERE user_id = ? AND nummer = ?").get(me, g.nummer)) return false;
  if (s.bericht) {
    // Dezelfde factuur zit vaak als pdf én als e-factuur in de mail: dat wordt er één, met de gegevens uit de e-factuur.
    const maat = (db.prepare("SELECT * FROM inkoop WHERE user_id = ? AND message_id = ? AND status IN ('nieuw','over')").all(me, s.bericht.id) as Rij[]).find((r) => isXml ? !r.xml && !/\.xml$/i.test(r.naam) && (!r.nummer || kaal(r.nummer) === kaal(g.nummer ?? "")) : /\.xml$/i.test(r.naam) && (!g.nummer || kaal(r.nummer) === kaal(g.nummer)));
    if (maat && isXml) { db.prepare("UPDATE inkoop SET xml=?, status='nieuw', nummer=?, datum=?, vervalt=?, incl=?, btw=?, valuta=?, iban=?, gewijzigd=? WHERE id=?").run(s.ding, g.nummer ?? maat.nummer, g.datum ?? maat.datum, g.vervalt ?? maat.vervalt, g.incl ?? maat.incl, g.btw ?? maat.btw, g.valuta, g.ibans[0] ?? maat.iban, nu, maat.id); return maat.status === "over"; }
    if (maat && !isXml) { db.prepare("UPDATE inkoop SET xml=ding, ding=?, naam=?, gewijzigd=? WHERE id=?").run(s.ding, s.naam, nu, maat.id); return false; }
  }
  const zelf = s.soort === "bestand"; // opgehaald of zelf in de map gezet: dan is het er één
  if (!oordeel.factuur && !zelf && oordeel.score < 1) return false;
  const lijst = lijstBij(g), l = zoekLeverancier(me, lijst), naam = l?.naam || s.site?.naam || afzenderNaam(van?.naam ?? "") || g.naam || lijst.find((x) => x.startsWith("d:"))?.slice(2) || "";
  let status: Rij["status"] = zelf || (oordeel.factuur && (tekst.length >= 40 || !!s.ubl || oordeel.score > 0)) ? "nieuw" : "over";
  // Een herinnering met dezelfde factuur eraan hoef je niet nog eens na te kijken.
  if (status === "nieuw" && (!zelf || s.site) && g.nummer && g.incl !== undefined && dubbelen(me, { id: "", leverancier: naam, leverancier_id: l?.id ?? null, nummer: g.nummer, datum: g.datum ?? null, incl: g.incl }).some((d) => d.nummer && d.incl === g.incl)) status = "over";
  if (s.site && g.datum && g.datum < s.site.vanaf) status = "over"; // van voor de datum die je koos
  const vast: Bewaard = { sleutels: lijst, velden: Object.fromEntries(VELDEN.filter((v) => g[v] !== undefined).map((v) => [v, g[v]])), onderwerp, score: oordeel.score, hoe: { ...g.hoe, ...(g.datum ? {} : { datum: "bericht" }) } };
  const iban = (l && lijstVan(l).filter((x) => x.startsWith("i:")).map((x) => x.slice(2)).find((x) => g.ibans.includes(x))) ?? g.ibans[0] ?? "";
  const id = crypto.randomUUID(); if (s.zaak) zetZaak(me, "inkoop", id, s.zaak.id);
  db.prepare("INSERT OR IGNORE INTO inkoop (id,user_id,soort,ding,message_id,file_id,naam,status,leverancier_id,leverancier,nummer,datum,vervalt,incl,btw,valuta,iban,categorie,betalen,gelezen,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(id, me, s.soort, s.ding, s.bericht?.id ?? null, zelf ? s.ding : null, s.naam, status, l?.id ?? null, naam, g.nummer ?? "", g.datum ?? s.dag, g.vervalt ?? null, g.incl ?? null, g.btw ?? null, g.valuta, iban, l?.categorie ?? "", hoeBetaald(l, g, tekst, g.datum ?? s.dag, iban), JSON.stringify(vast), nu, nu);
  return status === "nieuw";
}
/** Moet je hem nog overmaken? Niet bij een incasso, een kassabon, of een factuur die allang verlopen is: die is vast al betaald. */
function hoeBetaald(l: Leverancier | undefined, g: Gelezen, tekst: string, datum: string, iban: string): Rij["betalen"] {
  const grens = dagVan(Date.now() - 30 * 864e5), voor = g.vervalt ?? dagVan(Date.parse(`${datum}T00:00:00Z`) + 30 * 864e5);
  if (voor < grens || !iban) return "vanzelf"; if (l?.betalen) return l.betalen;
  return /automatisch(?:e)? (?:incasso|afgeschreven|geïncasseerd)|\bincasso\b|incasseren|schrijven .{0,60}\baf\b|reeds (?:voldaan|betaald)|al (?:voldaan|betaald)|betaald met|direct debit|\balready paid\b|\bpaid (?:by|with|on)\b/i.test(tekst) ? "vanzelf" : "zelf";
}
/** Dezelfde factuur in de lijst: hetzelfde nummer van dezelfde leverancier, of zonder nummer dezelfde dag en hetzelfde bedrag. */
export function dubbelen(me: number, r: Pick<Rij, "id" | "leverancier" | "leverancier_id" | "nummer" | "datum" | "incl">) {
  return (db.prepare("SELECT id, leverancier, leverancier_id, nummer, datum, incl FROM inkoop WHERE user_id = ? AND id <> ? AND status IN ('nieuw','goed') AND (nummer <> '' OR (datum = ? AND incl = ?))").all(me, r.id, r.datum, r.incl) as Pick<Rij, "id" | "leverancier" | "leverancier_id" | "nummer" | "datum" | "incl">[])
    .filter((x) => (x.leverancier_id && x.leverancier_id === r.leverancier_id) || plat(x.leverancier) === plat(r.leverancier) ? (r.nummer && x.nummer ? kaal(x.nummer) === kaal(r.nummer) : x.datum === r.datum && x.incl === r.incl) : false);
}

// ───────── Op de achtergrond ─────────

const dicht = () => runtime.featuresBlocked() || runtime.featureMissing(INKOOP_FEATURE) || bestandenDicht();
const dagVan = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const binnen = (me: number, z = openZaak(me)) => { const a = z && z.maker !== me ? mapVanZaak(me, z) : childByName(me, null, "Administratie"), b = a?.is_folder ? childByName(me, a.id, "Binnen") : undefined; return b?.is_folder ? b.id : null; };
const LEESBAAR = "substr(lower(f.name),-4)IN('.pdf','.xml','.jpg','jpeg','.png')";
/** In de map Binnen, nog niet gezien. `klaar`: de tekst is gelezen, of dat gaat bij dit soort bestand niet. */
const inBinnen = (me: number, map: number) => db.prepare(`SELECT f.*, t.text, (t.status IN ('done','leeg','failed') AND t.sha256 = f.sha256) OR lower(f.name) NOT LIKE '%.pdf' AS klaar FROM files f LEFT JOIN file_text t ON t.file_id = f.id
  WHERE f.user_id = ? AND f.parent_id = ? AND f.is_folder = 0 AND f.deleted_at IS NULL AND f.sha256 IS NOT NULL AND ${LEESBAAR} AND NOT EXISTS (SELECT 1 FROM inkoop_gezien g WHERE g.soort = 'bestand' AND g.ding = f.id) ORDER BY f.id LIMIT 50`).all(me, map) as (FileRow & { text: string | null; klaar: number })[];
const xmlUit = async (pad: string | null) => { const f = pad ? await ensureLocal(pad, { stil: true }) : null; return f && fs.statSync(f).size < 20_000_000 ? leesUbl(fs.readFileSync(f, "utf8")) : null; };
export const postvakkenAlleen = (me: number) => [me, ...postvakkenVan(me).map((p) => p.id).filter((id) => (db.prepare("SELECT COUNT(*) FROM postvak_leden WHERE postvak_id = ?").pluck().get(id) as number) === 1)];

/** Bij welke website dit bestand is opgehaald. */
function siteVan(file: number): Stuk["site"] {
  const r = db.prepare("SELECT w.naam, w.vanaf, w.opzet FROM inkoop_opgehaald o JOIN inkoop_websites w ON w.id = o.website_id WHERE o.file_id = ?").get(file) as { naam: string; vanaf: string; opzet: string } | undefined;
  return r && { naam: r.naam, vanaf: r.vanaf, domein: domeinVan(new URL((JSON.parse(r.opzet) as { adres: string }).adres).hostname) };
}
/** Wat er na het lezen nog met de nieuwe facturen moet gebeuren (overzetten.ts). */
export const naLezen: ((me: number, eind: number) => Promise<void>)[] = [];
/** Alles van één persoon: zijn mail, zijn map Binnen en zijn eigen facturen. */
async function ronde(u: User, eind: number) {
  const me = u.id, k = keuzesVan(me), eigen = eigenVan(me), eerder = db.prepare("SELECT 1 FROM inkoop WHERE user_id = ? LIMIT 1").get(me); let nieuw = 0;
  if (k.mail) {
    const vakken = postvakkenAlleen(me), rijen = db.prepare(`SELECT t.id, t.naam, t.text, a.path, m.id AS bericht, m.user_id AS vak, m.subject, m.date, m.from_addr, m.from_name FROM bijlage_tekst t JOIN messages m ON m.id = t.message_id JOIN attachments a ON a.id = t.id
      WHERE m.user_id IN (${vakken.map(() => "?").join(",")}) AND m.date >= ? AND m.folder IN ('inbox','archive') AND (lower(t.naam) LIKE '%.pdf' OR lower(t.naam) LIKE '%.xml') AND NOT EXISTS (SELECT 1 FROM inkoop_gezien g WHERE g.soort = 'mail' AND g.ding = t.id) ORDER BY t.id LIMIT 200`)
      .all(...vakken, Date.parse(`${k.vanaf}T00:00:00Z`)) as { id: number; naam: string; text: string; path: string; bericht: number; vak: number; subject: string | null; date: number; from_addr: string | null; from_name: string | null }[];
    // In welk postvak hij kwam, zegt bij welk bedrijf hij hoort; komt hij in je privépostvak, dan bij je eerste.
    const l = meerZaken(me), bijVak = (vak: number) => l.length ? l.find((z) => z.id === plekVan(me, "postvak", vak, vak)?.id) ?? l[0] : undefined;
    for (const r of rijen) {
      if (Date.now() > eind || !runtime.isLeader()) break;
      const ubl = /\.xml$/i.test(r.naam) ? await xmlUit(r.path) : null, adres = r.from_addr ?? "", zelf = eigen.has(domeinVan(adres.split("@")[1] ?? "")) || adres.toLowerCase() === u.address.toLowerCase();
      if (db.transaction(() => verwerk(me, { zaak: bijVak(r.vak), soort: "mail", ding: r.id, naam: r.naam, tekst: r.text, ubl, dag: dagVan(r.date), bericht: { id: r.bericht, onderwerp: r.subject ?? "", dag: dagVan(r.date), van: zelf ? null : { adres, naam: r.from_name ?? "" } } }, eigen))()) nieuw++;
    }
  }
  for (const zaak of [undefined, ...meerZaken(me).slice(1)]) { const map = binnen(me, zaak); if (map) for (const f of inBinnen(me, map)) {
    if (Date.now() > eind || !runtime.isLeader()) break; if (!f.klaar) continue;
    const ubl = /\.xml$/i.test(f.name) ? await xmlUit(f.path) : null;
    if (db.transaction(() => verwerk(me, { zaak: zaak ?? meerZaken(me)[0], soort: "bestand", ding: f.id, naam: f.name, tekst: f.text ?? "", ubl, dag: dagVan(f.created), bericht: null, site: siteVan(f.id) }, eigen))()) nieuw++;
  } }
  for (const f of naLezen) await f(me, eind);
  const n = nieuw && eerder ? db.prepare("SELECT COUNT(*) FROM inkoop WHERE user_id = ? AND status = 'nieuw'").pluck().get(me) as number : 0;
  if (n) { const taal = taalVoor(me); meld(me, "werk.inkoop", { titel: vertaalBericht(taal, n === 1 ? "Een factuur om na te kijken" : `${n} facturen om na te kijken`, { los: true }), tekst: vertaalBericht(taal, "Kijk even of de gegevens kloppen. Daarna bewaren we ze voor je administratie.", { los: true }), vertaald: true, link: "werk/inkoop", sleutel: "inkoop:nieuw" }); }
  await eigenFacturen(me, eind);
}

let bezig = false;
/** Leest nieuwe bijlagen en bestanden, en zet je eigen definitieve facturen in de bewaarmap. */
export async function drainInkoop(budget = 2000): Promise<void> {
  if (bezig || !runtime.isLeader() || dicht() || !onderdeelAan("werk")) return;
  bezig = true;
  const eind = Date.now() + budget;
  try {
    for (const u of listUsers().filter((x) => x.status === "active" && onderdeelAan("werk", x.id))) {
      // Loopt het bij één iemand vast (geen ruimte meer), dan gaat het bij de anderen gewoon door.
      try { await ronde(u, eind); } catch (e) { console.error("inkoop:", (e as Error).message); }
    }
    db.prepare("DELETE FROM bewaard WHERE NOT EXISTS (SELECT 1 FROM files f WHERE f.id = file_id)").run();
  } finally { bezig = false; }
}

// ───────── De bewaarmap ─────────

export function mapVoor(me: number, delen: string[], in_: number | null = null): number {
  let op = in_;
  for (const d of delen) { const f = childByName(me, op, d); op = f?.is_folder ? f.id : createFolder(me, op, freeName(me, op, d, true)).id; }
  return op!;
}
const mapVanZaak = (me: number, z: Zaak) => { const n = mapNummer(me, z), f = n ? getFile(n) : undefined; return f && f.user_id === me && f.is_folder && !f.deleted_at ? f : undefined; };
/** In Administratie. Een tweede bedrijf heeft een eigen map, die blijft werken als jij hem of het bedrijf een andere naam geeft. */
export function adminMap(me: number, delen: string[], z = openZaak(me)): number {
  if (!z || z.maker === me) {
    const er = childByName(me, null, "Administratie"), top = mapVoor(me, ["Administratie"]), eerste = zaken(me)[0]; if (!er && eerste) zetPlek(me, "bestand", top, eerste.id);
    return mapVoor(me, delen, top);
  }
  let top = mapVanZaak(me, z)?.id;
  if (!top) { top = createFolder(me, null, freeName(me, null, bestandsnaam(["Administratie", z.naam], ""), true)).id; setSetting(mapSleutel(me, z), String(top)); zetPlek(me, "bestand", top, z.id); }
  return mapVoor(me, delen, top);
}
export const kwartaalMap = (me: number, dag: string, soort: "Inkoop" | "Verkoop", z = openZaak(me)) => adminMap(me, [dag.slice(0, 4), `Kwartaal ${Math.ceil(Number(dag.slice(5, 7)) / 3)}`, soort], z);
export const bestandsnaam = (delen: string[], ext: string) => cleanName(`${[...delen.join(" ").replace(/[/\\\p{C}]/gu, "-").replace(/\s+/g, " ").trim()].slice(0, 110).join("")}${ext}`);
/** Zet een kopie van iets op schijf in de bewaarmap. `vervang`: een bestand met die naam krijgt de nieuwe inhoud. */
export async function legNeer(me: number, inhoud: Buffer, map: number, naam: string, vervang = false): Promise<FileRow> {
  const dir = uploadDir(), tmp = path.join(dir, "0"), plek = reserveSpace(me, inhoud.length);
  try { fs.writeFileSync(tmp, inhoud); return addFile(tmp, { owner: me, parent: map, name: naam, size: inhoud.length, sha256: crypto.createHash("sha256").update(inhoud).digest("hex") }, vervang).file; }
  finally { plek(); fs.rmSync(dir, { recursive: true, force: true }); }
}
const extVan = (naam: string) => (/\.(pdf|xml|jpe?g|png)$/i.exec(naam)?.[0] ?? "").toLowerCase();
/** Naar Administratie/<jaar>/<kwartaal>/Inkoop, en vast tot de termijn om is. Ligt hij er al, dan verhuist hij zo nodig mee met de datum. */
async function berg(r: Rij): Promise<void> {
  const me = r.user_id, map = kwartaalMap(me, r.datum!, "Inkoop", zaakVan(me, "inkoop", r.id)), naam = bestandsnaam([r.datum!, r.leverancier, r.nummer], extVan(r.naam)), tot = bewaarTot(r.datum!, r.categorie === "pand" ? JAREN_PAND : JAREN), wat = `inkoop:${r.id}`;
  let f = r.file_id ? getFile(r.file_id) : undefined;
  if (f?.deleted_at) f = f.trash_root === f.id ? restore(f) : undefined;
  if (f) { if (f.parent_id !== map || f.name !== naam) f = change(f, { parent: map, name: freeName(me, map, naam, false, f.id) }); }
  else {
    const pad = db.prepare("SELECT path FROM attachments WHERE id = ?").pluck().get(r.ding) as string | undefined, local = r.soort === "mail" && pad ? await ensureLocal(pad, { stil: true }) : null;
    if (!local) throw fail(404, "Het bestand is er niet meer. Waarschijnlijk is de mail weggegooid.");
    f = await legNeer(me, fs.readFileSync(local), map, naam);
    const xml = r.xml ? db.prepare("SELECT path FROM attachments WHERE id = ?").pluck().get(r.xml) as string | undefined : undefined, xmlLocal = xml ? await ensureLocal(xml, { stil: true }) : null;
    if (xmlLocal) bewaar((await legNeer(me, fs.readFileSync(xmlLocal), map, bestandsnaam([r.datum!, r.leverancier, r.nummer], ".xml"))).id, me, wat, tot);
  }
  db.transaction(() => { db.prepare("UPDATE inkoop SET file_id = ? WHERE id = ?").run(f!.id, r.id); db.prepare("UPDATE bewaard SET tot = ? WHERE wat = ?").run(tot, wat); bewaar(f!.id, me, wat, tot); })();
}
/** Je eigen definitieve facturen: pdf en e-factuur. */
export async function eigenFacturen(me: number, eind: number) {
  const rijen = db.prepare("SELECT f.id, f.maker, f.nummer, f.datum, f.kop FROM facturen f WHERE f.user_id = ? AND f.definitief IS NOT NULL AND NOT EXISTS (SELECT 1 FROM bewaard b WHERE b.wat = 'factuur:' || f.id) AND NOT EXISTS (SELECT 1 FROM factuur_oud o WHERE o.factuur_id = f.id) ORDER BY f.definitief LIMIT 50").all(me) as { id: string; maker: number; nummer: string; datum: string; kop: string }[];
  for (const r of rijen) {
    if (Date.now() > eind || !runtime.isLeader()) return;
    const map = kwartaalMap(me, r.datum, "Verkoop", zaakVanMaker(me, r.maker)), delen = [r.datum, (JSON.parse(r.kop) as { aan: { naam: string } }).aan.naam, r.nummer], tot = bewaarTot(r.datum);
    // Eerst de e-factuur: valt de stroom ertussen uit, dan komt de pdf (en daarmee het slot) er de volgende ronde alsnog bij.
    const xml = await legNeer(me, xmlVoor(me, r.id), map, bestandsnaam(delen, ".xml")), pdf = await legNeer(me, pdfVoor(me, r.id), map, bestandsnaam(delen, ".pdf"));
    db.transaction(() => { for (const f of [xml, pdf]) bewaar(f.id, me, `factuur:${r.id}`, tot); })();
  }
}

// ───────── De app ─────────

export const rijVan = (me: number, id: string): Rij => { const r = db.prepare("SELECT * FROM inkoop WHERE id = ? AND user_id = ?").get(id, me) as Rij | undefined; if (!r) throw fail(404, "Deze factuur bestaat niet meer"); return r; };
/** Het rekeningnummer op deze factuur, als dat anders is dan we van deze leverancier kennen. */
export const anderIban = (r: Rij) => { const l = r.iban && r.leverancier_id ? db.prepare("SELECT * FROM leveranciers WHERE id = ? AND user_id = ?").get(r.leverancier_id, r.user_id) as Leverancier | undefined : undefined, i = l ? lijstVan(l).filter((x) => x.startsWith("i:")) : []; return i.length > 0 && !i.includes(`i:${r.iban}`); };
const kort = (r: Rij) => ({ ...(meerZaken(r.user_id).length ? { bedrijf: zaakVan(r.user_id, "inkoop", r.id)!.id } : {}), id: r.id, status: r.status, leverancier: r.leverancier, nummer: r.nummer, datum: r.datum, vervalt: r.vervalt, incl: r.incl, btw: r.btw, valuta: r.valuta, categorie: r.categorie, betaald: r.betaald, betalen: r.betalen, gewijzigd: r.gewijzigd });
function lang(me: number, id: string) {
  const r = rijVan(me, id), g = JSON.parse(r.gelezen) as Bewaard, open = r.status === "nieuw" || r.status === "over";
  return { ...kort(r), iban: r.iban, notitie: r.notitie, naam: r.naam, soort: r.soort, efactuur: !!r.xml || /\.xml$/i.test(r.naam), bericht: r.message_id && db.prepare("SELECT 1 FROM messages WHERE id = ? AND user_id = ?").get(r.message_id, me) ? r.message_id : null, bestand: r.file_id && getFile(r.file_id) && !getFile(r.file_id)!.deleted_at ? r.file_id : null,
    tot: db.prepare("SELECT MAX(tot) FROM bewaard WHERE wat = ?").pluck().get(`inkoop:${r.id}`) ?? null, geschat: open && g.hoe?.datum === "bericht", anderIban: open && anderIban(r), dubbel: open ? dubbelen(me, r).slice(0, 1).map((d) => ({ id: d.id, nummer: d.nummer, datum: d.datum }))[0] ?? null : null,
    door: db.prepare("SELECT d.klant_id AS klant, d.bedrag, d.tekst, b.factuur_id AS factuur FROM inkoop_door d LEFT JOIN factuur_bron b ON b.soort = 'bon' AND b.ding = d.inkoop_id WHERE d.inkoop_id = ?").get(r.id) ?? null,
    volgende: open ? db.prepare(`SELECT id FROM inkoop WHERE user_id = ? AND status = 'nieuw' AND id <> ?${hier(me, "inkoop", "inkoop.id")} ORDER BY gemaakt, id LIMIT 1`).pluck().get(me, id) ?? null : null };
}
async function tekstVan(r: Rij): Promise<string> {
  const t = (r.soort === "mail" ? db.prepare("SELECT text FROM bijlage_tekst WHERE id = ?").pluck().get(r.ding) : db.prepare("SELECT text FROM file_text WHERE file_id = ?").pluck().get(r.ding)) as string | undefined; return t ?? "";
}

const dag = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, dagLeeg = { ...dag, type: ["string", "null"] }, bedragLeeg = { ...integer(-1e11, 1e11), type: ["integer", "null"] };
const velden = { leverancier: string(200), nummer: string(60), datum: dagLeeg, vervalt: dagLeeg, incl: bedragLeeg, btw: bedragLeeg, valuta: { type: "string", pattern: "^[A-Z]{3}$" }, iban: string(50), categorie: { enum: ["", ...CATEGORIEEN] }, notitie: string(5000), betaald: dagLeeg, betalen: { enum: ["zelf", "vanzelf"] } };
export type Velden = Partial<Pick<Rij, "leverancier" | "nummer" | "datum" | "vervalt" | "incl" | "btw" | "valuta" | "iban" | "categorie" | "notitie" | "betaald" | "betalen">>;

/** Alleen de gegevens. Staat hij al in de bewaarmap, dan gaat het bestand mee naar het juiste kwartaal. */
export const wijzig = (r: Rij, b: Velden): Rij => {
  for (const d of [b.datum, b.vervalt, b.betaald]) if (d) parseDay(d);
  const n = { ...r, ...Object.fromEntries(Object.entries(b).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v])) } as Rij; n.iban = ibanSchoon(n.iban);
  if (b.iban && !ibanGoed(n.iban)) throw fail(400, "Dit IBAN klopt niet. Kijk het nog eens na.");
  if (n.incl !== null && n.btw !== null && Math.abs(n.btw) > Math.abs(n.incl)) throw fail(400, "De btw is hoger dan het totaal. Kijk de bedragen nog eens na.");
  return n;
};
export const opslaan = (r: Rij) => db.prepare("UPDATE inkoop SET status=?, leverancier_id=?, leverancier=?, nummer=?, datum=?, vervalt=?, incl=?, btw=?, valuta=?, iban=?, categorie=?, notitie=?, betaald=?, betalen=?, gelezen=?, gewijzigd=? WHERE id=?").run(r.status, r.leverancier_id, r.leverancier, r.nummer, r.datum, r.vervalt, r.incl, r.btw, r.valuta, r.iban, r.categorie, r.notitie, r.betaald, r.betalen, r.gelezen, Date.now(), r.id);
const compleet = (r: Rij) => { if (!r.leverancier) throw fail(400, "Vul in van wie de factuur is."); if (!r.datum) throw fail(400, "Vul de factuurdatum in."); if (r.incl === null) throw fail(400, "Vul het totaalbedrag in."); };
/** Nagekeken: bewaren, en onthouden wat er bij deze leverancier hoort. */
export async function keurGoed(me: number, id: string, b: Velden): Promise<void> {
  const oud = rijVan(me, id); if (oud.status === "goed") throw fail(409, "Deze factuur is al nagekeken");
  const r = wijzig(oud, b), g = JSON.parse(r.gelezen) as Bewaard, tekst = await tekstVan(r); compleet(r);
  await berg(r);
  db.transaction(() => {
    // De naam die jij invult telt: een bekende leverancier met die naam, anders degene die we herkenden, anders een nieuwe.
    const alle = db.prepare("SELECT * FROM leveranciers WHERE user_id = ?").all(me) as Leverancier[], l = alle.find((x) => plat(x.naam) === plat(r.leverancier)) ?? (plat(oud.leverancier) === plat(r.leverancier) ? alle.find((x) => x.id === r.leverancier_id) : undefined);
    const bij = [...(g.sleutels ?? []).filter((x) => !x.startsWith("i:")), ...(r.iban ? [`i:${r.iban}`] : []), `n:${plat(r.leverancier)}`], lid = l?.id ?? crypto.randomUUID();
    // Hoorde een kenmerk eerst bij een ander, dan hoort het nu bij deze.
    for (const x of alle) if (x.id !== lid) { const k = lijstVan(x), over = k.filter((y) => !bij.includes(y) || y === `n:${plat(x.naam)}`); if (over.length !== k.length) db.prepare("UPDATE leveranciers SET kenmerken = ? WHERE id = ?").run(JSON.stringify(over), x.id); }
    const kenmerken = JSON.stringify([...new Set([...(l ? lijstVan(l) : []), ...bij])].slice(-40));
    // Een keuze die jij veranderde geldt ook voor de volgende; wat wij raadden (zoals bij een oude factuur) niet.
    const bet = b.betalen && b.betalen !== oud.betalen ? b.betalen : "";
    if (l) db.prepare("UPDATE leveranciers SET kenmerken = ?, categorie = ?, betalen = ? WHERE id = ?").run(kenmerken, r.categorie || l.categorie, bet || l.betalen, lid);
    else db.prepare("INSERT INTO leveranciers (id, user_id, naam, kenmerken, categorie, betalen, gemaakt) VALUES (?,?,?,?,?,?,?)").run(lid, me, r.leverancier, kenmerken, r.categorie, bet, Date.now());
    let leer = leerVan(me, g.sleutels ?? []);
    if (!/\.xml$/i.test(r.naam) && !r.xml) for (const v of VELDEN) { const w = r[v]; if (w !== null && w !== "" && w !== g.velden[v]) leer = leerLabel(leer, v, labelVan(tekst, v, w)); }
    if (oud.status !== "nieuw" || g.score < 3) leer = leerSoort(leer, true, r.naam, g.onderwerp);
    zetLeer(me, [...new Set([...(g.sleutels ?? []), `n:${plat(r.leverancier)}`])], leer);
    // Van wie we nu weten wie het is, hoef je bij de volgende de naam niet nog eens te kiezen.
    if (!l) for (const x of db.prepare("SELECT * FROM inkoop WHERE user_id = ? AND status = 'nieuw' AND leverancier_id IS NULL AND id <> ?").all(me, r.id) as Rij[]) if ((JSON.parse(x.gelezen) as Bewaard).sleutels?.some((s) => bij.includes(s) && !s.startsWith("i:"))) db.prepare("UPDATE inkoop SET leverancier_id = ?, leverancier = ?, categorie = ? WHERE id = ?").run(lid, r.leverancier, x.categorie || r.categorie, x.id);
    opslaan({ ...r, status: "goed", leverancier_id: lid, gelezen: JSON.stringify({ ...g, ...(anderIban(oud) && r.iban === oud.iban ? { anderIban: true } : {}) }) });
  })();
}

export function inkoopRoutes(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (req, reply) => {
    if (!["GET", "HEAD"].includes(req.method) && dicht()) return reply.code(503).header("Retry-After", "30").send({ error: "Je servers worden nog bijgewerkt. Facturen bewaren kan zodra alle dataservers de nieuwste versie draaien." });
  });
  type Id = { Params: { id: string } };
  type Vraag = { wat?: "nieuw" | "goed" | "over"; vanaf?: number; aantal?: number; jaar?: string; kwartaal?: number };

  /** Elke lijst zijn eigen vaste vraag aan de database. */
  const LIJSTEN = (hier: string) => new Map([
    ["nieuw", `SELECT * FROM inkoop WHERE user_id = ? AND status = 'nieuw'${hier} ORDER BY gemaakt, id LIMIT ? OFFSET ?`],
    ["goed", `SELECT * FROM inkoop WHERE user_id = ? AND status = 'goed'${hier} ORDER BY datum DESC, gemaakt DESC LIMIT ? OFFSET ?`],
    ["over", `SELECT * FROM inkoop WHERE user_id = ? AND status IN ('over','geen')${hier} ORDER BY gewijzigd DESC, id LIMIT ? OFFSET ?`],
  ]);
  app.get<{ Querystring: Vraag }>("/api/inkoop", { schema: { querystring: object({ wat: { enum: ["nieuw", "goed", "over"] }, vanaf: integer(0), aantal: integer(1, 200) }) } }, async (req) => {
    const me = uid(req), q = req.query, wat = q.wat ?? "nieuw", map = binnen(me), lezen = map ? inBinnen(me, map).length : 0;
    if (lezen) void drainInkoop().catch(() => {}); // je staat te wachten: niet op de volgende ronde
    const waar = hier(me, "inkoop", "inkoop.id"), l = LIJSTEN(waar).get(wat)!, tel = Object.fromEntries((db.prepare(`SELECT status, COUNT(*) AS n FROM inkoop WHERE user_id = ?${waar} GROUP BY status`).all(me) as { status: string; n: number }[]).map((r) => [r.status, r.n]));
    return { items: (db.prepare(l).all(me, q.aantal ?? 50, q.vanaf ?? 0) as Rij[]).map(kort),
      stand: { nieuw: tel.nieuw ?? 0, goed: tel.goed ?? 0, over: (tel.over ?? 0) + (tel.geen ?? 0), lezen, ditJaar: db.prepare(`SELECT COALESCE(SUM(incl),0) FROM inkoop WHERE user_id = ? AND status = 'goed' AND valuta = 'EUR' AND datum >= ?${waar}`).pluck().get(me, `${new Date().getFullYear()}-01-01`) }, keuzes: keuzesVan(me) };
  });
  app.put<{ Body: Partial<Keuzes> }>("/api/inkoop/keuzes", { schema: { body: object({ mail: { type: "boolean" }, vanaf: dag }) } }, async (req) => {
    const me = uid(req); if (req.body.vanaf) parseDay(req.body.vanaf); setSetting(`inkoop:${me}`, JSON.stringify({ ...keuzesVan(me), ...req.body })); return keuzesVan(me);
  });
  /** De map waar je scans, uploads en alles wat je er zelf in zet binnenkomen. */
  app.post("/api/inkoop/binnen", async (req) => ({ map: adminMap(uid(req), ["Binnen"]) }));
  app.get("/api/inkoop/leveranciers", async (req) => ({ items: db.prepare(`SELECT l.id, l.naam, l.categorie, COUNT(i.id) AS facturen, COALESCE(SUM(CASE WHEN i.valuta = 'EUR' THEN i.incl END),0) AS incl FROM leveranciers l LEFT JOIN inkoop i ON i.leverancier_id = l.id AND i.status = 'goed'${hier(uid(req), "inkoop", "i.id")} WHERE l.user_id = ? GROUP BY l.id ORDER BY l.naam COLLATE NOCASE`).all(uid(req)) }));
  app.get<{ Querystring: Vraag }>("/api/inkoop/export.csv", { schema: { querystring: object({ jaar: { type: "string", pattern: "^\\d{4}$" }, kwartaal: integer(1, 4) }, ["jaar"]) } }, async (req, reply) => {
    const { jaar, kwartaal: k } = req.query, p = (n: number) => String(n).padStart(2, "0"), van = k ? `${jaar}-${p(k * 3 - 2)}-01` : `${jaar}-01-01`, tot = k ? `${jaar}-${p(k * 3)}-31` : `${jaar}-12-31`;
    const rijen = db.prepare(`SELECT * FROM inkoop WHERE user_id = ? AND status = 'goed' AND datum BETWEEN ? AND ?${hier(uid(req), "inkoop", "inkoop.id")} ORDER BY datum, gemaakt`).all(uid(req), van, tot) as Rij[], geld = (n: number | null) => (n === null ? "" : n / 100);
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="inkoop-${jaar}${k ? `-kwartaal-${k}` : ""}.csv"`).header("Cache-Control", "no-store")
      .send(csv([["Datum", "Leverancier", "Factuurnummer", "Bedrag", "Btw", "Munt", "Vervaldatum", "Betaald op", "Soort", "Notitie", "Bestand"], ...rijen.map((r) => [r.datum ?? "", r.leverancier, r.nummer, geld(r.incl), geld(r.btw), r.valuta, r.vervalt ?? "", r.betaald ?? "", r.categorie, r.notitie, (r.file_id && getFile(r.file_id)?.name) || r.naam])]));
  });
  app.get<Id>("/api/inkoop/:id", async (req) => lang(uid(req), req.params.id));
  app.get<Id & { Querystring: { download?: string } }>("/api/inkoop/:id/document/*", async (req, reply) => {
    const r = rijVan(uid(req), req.params.id), f = r.file_id ? getFile(r.file_id) : undefined, pad = f?.path ?? (r.soort === "mail" ? db.prepare("SELECT path FROM attachments WHERE id = ?").pluck().get(r.ding) as string | undefined : undefined);
    if (!pad) throw fail(404, "Het bestand is er niet meer. Waarschijnlijk is de mail weggegooid.");
    return sendContent(req, reply, { path: pad, name: r.naam } as FileRow, !!req.query.download);
  });

  /** Met `bedrijf` hoort hij daarna bij dat bedrijf; het bestand gaat mee naar die bewaarmap. */
  app.patch<Id & { Body: Velden & { bedrijf?: number } }>("/api/inkoop/:id", { schema: { body: object({ ...velden, bedrijf: integer(1) }) } }, async (req) => {
    const { bedrijf, ...body } = req.body, me = uid(req), r = wijzig(rijVan(me, req.params.id), body); if (bedrijf !== undefined) zetZaak(me, "inkoop", r.id, bedrijf);
    if (r.status === "goed") { compleet(r); await berg(r); }
    opslaan(r); return lang(me, r.id);
  });

  app.post<Id & { Body: Velden }>("/api/inkoop/:id/goed", { schema: { body: object(velden) } }, async (req) => { const me = uid(req); await keurGoed(me, req.params.id, req.body); return lang(me, req.params.id); });
  /** Geen factuur, of niet nodig. `leer`: ook de volgende keer niet meer laten zien. */
  app.post<Id & { Body: { leer?: boolean } }>("/api/inkoop/:id/geen", { schema: { body: object({ leer: { type: "boolean" } }) } }, async (req) => {
    const me = uid(req), r = rijVan(me, req.params.id); if (r.status === "goed") throw fail(409, "Deze factuur ligt al in de bewaarmap");
    const g = JSON.parse(r.gelezen) as Bewaard;
    db.transaction(() => { opslaan({ ...r, status: "geen" }); if (req.body.leer && !dubbelen(me, r).length) zetLeer(me, g.sleutels ?? [], leerSoort(leerVan(me, g.sleutels ?? []), false, r.naam, g.onderwerp)); })();
    return { ok: true };
  });
  /** Weer in de lijst om na te kijken, ook als hij al in de bewaarmap lag. */
  app.post<Id>("/api/inkoop/:id/terug", async (req) => {
    const me = uid(req), r = rijVan(me, req.params.id); db.transaction(() => { laatVrij(`inkoop:${r.id}`); opslaan({ ...r, status: "nieuw" }); })(); return lang(me, r.id);
  });
  /** Het slot eraf en het bestand naar de prullenbak: alleen op jouw uitdrukkelijke verzoek. */
  app.delete<Id>("/api/inkoop/:id", async (req) => {
    const me = uid(req), r = rijVan(me, req.params.id);
    db.transaction(() => {
      const ids = db.prepare("SELECT file_id FROM bewaard WHERE wat = ?").pluck().all(`inkoop:${r.id}`) as number[]; laatVrij(`inkoop:${r.id}`);
      for (const id of new Set([...ids, ...(r.file_id ? [r.file_id] : [])])) { const f = getFile(id); if (f && !f.deleted_at) trash(f); }
      opslaan({ ...r, status: "geen" });
    })();
    return { ok: true };
  });
}

zoekbron({ soort: "inkoop", zakelijk: true, titel: "Facturen van leveranciers", icoon: "bon", zoek(me, woorden, aantal, vanaf) {
  if (!onderdeelAan("werk", me) || !getUser(me)) return { totaal: 0, items: [] };
  const raak = (db.prepare(`SELECT * FROM inkoop WHERE user_id = ? AND status IN ('nieuw','goed')${hier(me, "inkoop", "inkoop.id")} ORDER BY datum DESC, gemaakt DESC`).all(me) as Rij[]).filter((r) => { const t = plat(`${r.leverancier} ${r.nummer} ${r.notitie} ${r.incl === null ? "" : (r.incl / 100).toFixed(2).replace(".", ",")}`); return woorden.every((w) => t.includes(w)); });
  return { totaal: raak.length, items: raak.slice(vanaf, vanaf + aantal).map((r) => ({ id: r.id, titel: r.leverancier || r.naam, sub: [r.nummer, r.datum].filter(Boolean).join(" · "), naar: `#werk/inkoop/${r.id}` })) };
} });
