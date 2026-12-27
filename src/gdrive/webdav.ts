/**
 * Bestanden lezen bij elke dienst die WebDAV kent: Nextcloud, ownCloud, STACK, Koofr, pCloud, kDrive, HiDrive, mailbox.org of een eigen
 * server. Iemand vult een adres en een (app-)wachtwoord in. We vragen alleen wat er staat en halen op: daar verandert er niets. Dezelfde manier van
 * lezen gebruiken we voor een map in een andere Eigen Cloud (src/verbonden); mag je daar samen in werken, dan is `davSchrijver` er ook.
 *
 * WebDAV kan niet zeggen wat er veranderde. We lopen dus zelf langs de mappen, op twee manieren:
 *  - Nextcloud en ownCloud geven elk ding een vast nummer, en een map krijgt een nieuwe versie zodra er iets in verandert, hoe diep ook. Dan
 *    openen we alleen mappen met een nieuwe versie. Elke dag lopen we toch alles langs: van opslag die aan Nextcloud hangt merkt het zelf niet alles.
 *  - Bij de andere lopen we steeds alles langs. Hoe meer mappen, hoe minder vaak: gemiddeld één vraag per twintig seconden.
 *
 * Zonder vast nummer krijgt een ding een nummer van ons, uit de plek waar we het voor het eerst zagen. Hernoemd herkennen we aan dezelfde
 * grootte en tijd in dezelfde map; verplaatst aan dezelfde naam, grootte en tijd, als het op de oude plek weg is. Zo komt niets dubbel.
 */
import crypto from "node:crypto";
import { rommel } from "../bestanden/basis.js";
import { davStatus, heeft, hrefIn, onder, pad, tekst, vraag, wil } from "../davvraag.js";
import { db } from "../db.js";
import { fout, registreerKoppeling, type Inhoud, type Koppeling, type Velden } from "../koppelingen/basis.js";
import { nextcloudAdres as nextcloud } from "../koppelingen/nextcloud.js";
import { stuurStroom, veiligAdres } from "../veiligophalen.js";
import { MAP, PAKKET } from "./keuze.js";
import { bijAanmelden, DaarWeg, gelukt, Later, netwerk, OPSLAG, registreerLezer, stukKop, Verlopen, wachttijd, type DriveDing, type Lijst, type Schrijver, type Verandering } from "./lezer.js";

export const OPSLAG_FEATURE = "opslag-bijhouden-v1";
const MIN = 60_000, UUR = 60 * MIN, DAG = 24 * UUR;

// ───────── Wat er in een map staat ─────────

interface Item { naam: string; map: boolean; /** Het vaste nummer dat de dienst geeft. */ nummer: string; etag: string; grootte: number; tijd: number; mime: string; /** Alleen te lezen met de app van de dienst zelf. */ slot: boolean; /** Met een naam die we niet kunnen lezen. */ dicht: boolean }
const VELDEN = wil("d:resourcetype", "d:getetag", "d:getlastmodified", "d:getcontentlength", "d:getcontenttype", "oc:fileid", "nc:is-encrypted"), NIETS = "Hier staan geen bestanden die we kunnen lezen. Klopt het adres?";
const stukken = (href: string, basis: string) => new URL(href, basis).pathname.split("/").filter(Boolean);

/** `eigen` is wat de server over de map zelf zegt. Met diepte 0 blijft `items` leeg. */
async function bekijk(k: Koppeling, adres: string, diep: 0 | 1): Promise<{ adres: string; eigen: Item; items: Item[] }> {
  const r = await vraag(k, "PROPFIND", adres, VELDEN, diep, NIETS), er = r.antwoorden.filter((a) => a.href && a.status < 300);
  const laag = (a: (typeof er)[0]) => stukken(a.href, r.adres).length, hier = stukken(r.adres, r.adres).length, eerst = Math.min(...er.map(laag)), boven = er.filter((a) => laag(a) === eerst);
  // Meestal staat de map zelf er precies zo in als we hem vroegen. Sommige servers schrijven hun adres anders, of laten de map zelf weg.
  const zelf = er.find((a) => pad(a.href, r.adres).replace(/\/$/, "") === pad(r.adres, r.adres).replace(/\/$/, "")) ?? (boven.length === 1 && (eerst <= hier || er.length > 1) ? boven[0] : undefined);
  if (!er.length || (!zelf && !diep)) throw Object.assign(fout(NIETS), { geenDav: true });
  const maak = (a: (typeof er)[0]): Item => {
    const ruw = stukken(a.href, r.adres).at(-1) ?? "", mime = tekst(a.prop.getcontenttype).split(";")[0].trim().toLowerCase(), tijd = Date.parse(tekst(a.prop.getlastmodified)); let naam = ruw, dicht = false;
    try { naam = decodeURIComponent(ruw); } catch { dicht = true; }
    // Met de soorten van Google bedoelen wij iets anders (keuze.ts).
    return { naam, dicht, map: heeft(a.prop.resourcetype, "collection"), nummer: tekst(a.prop.fileid).trim(), etag: tekst(a.prop.getetag).trim().replace(/^W\/|"/g, ""), grootte: Number(tekst(a.prop.getcontentlength)) || 0,
      tijd: tijd > 0 ? tijd : 0, mime: !mime || mime.startsWith("application/vnd.google-apps") ? "application/octet-stream" : mime, slot: tekst(a.prop["is-encrypted"]).trim() === "1" };
  };
  const diepte = zelf ? laag(zelf) + 1 : eerst, eigen: Item = zelf ? maak(zelf) : { naam: "", map: true, nummer: "", etag: "", grootte: 0, tijd: 0, mime: "", slot: false, dicht: false };
  // Nextcloud deelt een los bestand zonder map eromheen: het adres is dan het bestand zelf. Hier staat het in een map waar verder niets in zit.
  if (diep && k.velden._bestand && !eigen.map) return { adres: r.adres, eigen: { ...eigen, map: true }, items: [{ ...eigen, naam: k.velden._bestand }] };
  return { adres: r.adres, eigen, items: er.filter((a) => a !== zelf && laag(a) === diepte).map(maak).filter((i) => !rommel(i.naam) && !(i.map && i.dicht)) };
}

// ───────── Waar het staat ─────────

const WORTEL = "/", MAX_DIEP = 100;
/** Mappen die iemand opent op het scherm voordat we ze zelf gelezen hebben. */
const gezien = new Map<string, { ouder: string | null; naam: string }>();
/** De namen van de mappen erboven en van het ding zelf, of null als we het niet kennen. */
function padVan(k: Koppeling, id: string): string[] | null {
  const uit: string[] = [], zoek = db.prepare("SELECT ouder, naam FROM gdrive_ding WHERE koppeling_id = ? AND drive_id = ?");
  for (let i: string = id; i !== WORTEL;) {
    const r = (zoek.get(k.id, i) as { ouder: string | null; naam: string } | undefined) ?? gezien.get(`${k.id} ${i}`); if (!r?.ouder || uit.length > MAX_DIEP) return null;
    uit.unshift(r.naam); i = r.ouder;
  }
  return uit;
}
const plek = async (k: Koppeling, namen: string[], map: boolean) => (await wortelVan(k)) + (k.velden._bestand ? [] : namen).map(encodeURIComponent).join("/") + (map && namen.length ? "/" : "");
/** Staat dit er nog, op de plek die wij kennen? */
async function staatEr(k: Koppeling, id: string, map: boolean): Promise<Item | null> {
  const p = padVan(k, id); if (!p) return null;
  try { return (await bekijk(k, await plek(k, p, map), 0)).eigen; } catch (e) { if (e instanceof DaarWeg) return null; throw e; }
}

// ───────── Nummers ─────────

interface Rij { drive_id: string; ouder: string | null; naam: string; soort: string; is_map: number; grootte: number; gewijzigd: number; versie: string; weg: number }
const RIJ = "SELECT drive_id, ouder, naam, soort, is_map, grootte, gewijzigd, versie, weg FROM gdrive_ding WHERE koppeling_id = ?";
const iso = (tijd: number) => (tijd ? new Date(tijd).toISOString() : undefined);
const kort = (s: string) => crypto.createHash("sha256").update(s).digest("base64url").slice(0, 22);
const versieVan = (i: Item) => (i.nummer && i.etag ? i.etag : i.tijd ? `${i.grootte}-${i.tijd}` : i.etag || String(i.grootte));
/** Precies één van de een past bij precies één van de ander; bij twijfel niets. */
function paren<A, B>(links: A[], rechts: B[], a: (x: A) => string, b: (x: B) => string): [A, B][] {
  const tel = <T>(l: T[], f: (x: T) => string) => { const m = new Map<string, T[]>(); for (const x of l) { const s = f(x); if (s) m.set(s, [...m.get(s) ?? [], x]); } return m; }, r = tel(rechts, b);
  return [...tel(links, a)].flatMap(([s, l]) => { const er = r.get(s); return l.length === 1 && er?.length === 1 ? [[l[0], er[0]] as [A, B]] : []; });
}

/** Welk ding is dit? `kinderen` is wat wij van deze map al kenden. Met `eerste` staat er nog niets en hoeven we niet te zoeken naar wat verhuisde. */
async function nummers(k: Koppeling, ouder: string, items: Item[], kinderen: Rij[], eerste: boolean): Promise<Map<Item, string>> {
  const uit = new Map<Item, string>(), opId = (ids: string[]) => new Map((db.prepare(`${RIJ} AND drive_id IN (SELECT value FROM json_each(?))`).all(k.id, JSON.stringify(ids)) as Rij[]).map((r) => [r.drive_id, r]));
  const vast = items.filter((i) => i.nummer), los = items.filter((i) => !i.nummer);
  if (vast.length) {
    // Hetzelfde kan daar op twee plekken staan, zoals een gedeelde map in een andere gedeelde map. De tweede keer krijgt het een eigen nummer.
    const er = opId(vast.flatMap((i) => [`f${i.nummer}`, `f${i.nummer}~${kort(ouder)}`])), tweede = ouder.includes("~");
    for (const i of vast) {
      const id = `f${i.nummer}`, ander = `${id}~${kort(ouder)}`, was = er.get(id);
      uit.set(i, tweede || er.get(ander)?.ouder === ouder || (was && !was.weg && was.ouder !== ouder && (await staatEr(k, id, i.map))?.nummer === i.nummer) ? ander : id);
    }
  }
  if (!los.length) return uit;
  const opNaam = new Map([...kinderen].sort((a, b) => b.weg - a.weg).map((r) => [`${r.is_map} ${r.naam}`, r])), nieuw: Item[] = [];
  // Daar weggegooid is hier bewaard gebleven. Komt er later iets anders met dezelfde naam, dan komt dat er niet voor in de plaats.
  const anders = (i: Item, r: Rij) => !!r.weg && !r.is_map && r.versie !== versieVan(i);
  for (const i of los) { const r = opNaam.get(`${i.map ? 1 : 0} ${i.naam}`); if (r && !anders(i, r)) uit.set(i, r.drive_id); else nieuw.push(i); }
  if (!nieuw.length) return uit;
  // Hier hernoemd: weg onder de oude naam, met dezelfde grootte en tijd.
  const namen = new Set(los.map((i) => `${i.map ? 1 : 0} ${i.naam}`)), over = kinderen.filter((r) => !r.weg && !namen.has(`${r.is_map} ${r.naam}`)), nu = new Set<string>();
  const merk = (map: boolean, grootte: number, tijd: number) => (tijd && (map || grootte) ? `${map ? "map" : grootte} ${tijd}` : "");
  for (const [i, r] of paren(nieuw, over, (x) => merk(x.map, x.grootte, x.tijd), (x) => merk(!!x.is_map, x.grootte, x.gewijzigd))) { uit.set(i, r.drive_id); nu.add(r.drive_id); }
  // Uit een andere map hierheen: dezelfde naam, grootte en tijd, en op de oude plek weg. Anders is het een kopie.
  const zoek = eerste ? [] : nieuw.filter((i) => !uit.has(i) && !i.map && i.grootte && i.tijd);
  if (zoek.length) {
    const elders = (db.prepare(`${RIJ} AND is_map = 0 AND naam IN (SELECT value FROM json_each(?))`).all(k.id, JSON.stringify(zoek.map((i) => i.naam))) as Rij[]).filter((r) => r.ouder !== ouder), mapWeg = new Map<string, boolean>();
    for (const [i, r] of paren(zoek, elders, (x) => `${x.naam} ${x.grootte} ${x.tijd}`, (x) => `${x.naam} ${x.grootte} ${x.gewijzigd}`)) {
      const m = r.ouder ?? WORTEL; if (!r.weg && !mapWeg.has(m)) mapWeg.set(m, m !== WORTEL && !await staatEr(k, m, true));
      if (r.weg || mapWeg.get(m) || !await staatEr(k, r.drive_id, false)) { uit.set(i, r.drive_id); nu.add(r.drive_id); }
    }
  }
  const rest = nieuw.filter((i) => !uit.has(i)), eigen = (i: Item, n: number) => `p${kort(`${ouder}\n${i.map ? 1 : 0}\n${i.naam}${n ? `\n${n}` : ""}`)}`, bezet = opId(rest.map((i) => eigen(i, 0)));
  for (const i of rest) { let id = eigen(i, 0); for (let n = 1; bezet.has(id) || nu.has(id) || (n > 1 && opId([id]).size); n++) id = eigen(i, n); uit.set(i, id); }
  return uit;
}

// ───────── Langs de mappen ─────────

interface Gelezen { dingen: DriveDing[]; weg: string[]; /** Deze mappen moeten we nog openen. */ mappen: string[]; /** Er kwam een map bij of een map staat ergens anders: eerst bewaren, dan verder. */ stop: boolean }
/** Eén map lezen. `alles` = ook de mappen openen die gelijk bleven. `eerste` = we zetten alles voor het eerst op een rij. */
async function leesMap(k: Koppeling, id: string, o: { alles: boolean; eerste: boolean }): Promise<Gelezen> {
  const leeg = { dingen: [], weg: [], mappen: [], stop: false }, p = padVan(k, id); if (!p) return leeg;
  let r; try { r = await bekijk(k, await plek(k, p, true), 1); } catch (e) {
    if (id === WORTEL) throw e;
    if (e instanceof DaarWeg) return { ...leeg, weg: [id] };
    if (!davStatus(e) || davStatus(e) === 429) throw e;
    // Alleen deze map lukt niet, of de hele dienst? Antwoordt die nog wel, dan gaan we verder met de rest.
    await bekijk(k, await wortelVan(k), 0);
    return { ...leeg, dingen: o.eerste || !db.prepare("SELECT 1 FROM gdrive_ding WHERE koppeling_id = ? AND drive_id = ? AND weg = 0").get(k.id, `${id}!`) ? [opSlot(id, p.at(-1)!)] : [] };
  }
  const kinderen = db.prepare(`${RIJ} AND ouder = ?`).all(k.id, id) as Rij[], ids = await nummers(k, id, r.items, kinderen, o.eerste), er = new Map((db.prepare(`${RIJ} AND drive_id IN (SELECT value FROM json_each(?))`).all(k.id, JSON.stringify([...ids.values(), id])) as Rij[]).map((x) => [x.drive_id, x]));
  const uit: Gelezen = { dingen: [], weg: [], mappen: [], stop: false }, nu = new Set<string>();
  const anders = (d: DriveDing) => { const was = er.get(d.id); return o.eerste || !was || !!was.weg || was.ouder !== d.parents![0] || was.naam !== d.name || was.soort !== d.mimeType || was.grootte !== d.size || was.gewijzigd !== (Date.parse(d.modifiedTime ?? "") || 0) || was.versie !== d.versie; };
  for (const [i, nr] of ids) {
    // De nieuwe versie van een map telt pas als we erin gekeken hebben. Breekt het af, dan zien we de volgende keer nog dat er iets anders is.
    const was = er.get(nr), d: DriveDing = { id: nr, name: i.naam, mimeType: i.map ? MAP : i.mime, parents: [id], size: i.map ? 0 : i.grootte, modifiedTime: iso(i.tijd), versie: i.map ? was?.versie ?? "" : versieVan(i), capabilities: { canDownload: !i.dicht } };
    nu.add(nr); if (anders(d)) uit.dingen.push(d); if (i.map && (!was || was.weg || was.ouder !== id || was.naam !== i.naam)) uit.stop = true;
    if (!i.map) continue;
    if (i.slot) { nu.add(`${nr}!`); if (o.eerste || !er.has(nr)) uit.dingen.push(opSlot(nr, i.naam)); } else if (p.length < MAX_DIEP && (o.alles || !i.etag || i.etag !== was?.versie || was.weg)) uit.mappen.push(nr);
  }
  const zelf = er.get(id); if (zelf && r.eigen.etag && zelf.versie !== r.eigen.etag) uit.dingen.push({ id, name: zelf.naam, mimeType: MAP, parents: [zelf.ouder!], size: 0, modifiedTime: iso(r.eigen.tijd || zelf.gewijzigd), versie: r.eigen.etag });
  uit.weg = kinderen.filter((x) => !x.weg && !nu.has(x.drive_id)).map((x) => x.drive_id);
  return uit;
}
/** Een map waar we niet in kunnen kijken. Zo staat op het scherm dat hij niet meekomt. */
const opSlot = (map: string, naam: string): DriveDing => ({ id: `${map}!`, name: naam, mimeType: PAKKET, parents: [map], size: 0, versie: "slot" });

async function lijst(k: Koppeling, blad: string | null, o: { in?: string; mappen?: boolean } = {}): Promise<Lijst> {
  if (o.in) {
    const p = padVan(k, o.in); if (!p) throw fout("Deze map is niet meer gevonden. Open het venster opnieuw.", 404);
    const items = (await bekijk(k, await plek(k, p, true), 1)).items.filter((i) => i.map || !o.mappen), ids = await nummers(k, o.in, items, db.prepare(`${RIJ} AND ouder = ?`).all(k.id, o.in) as Rij[], true);
    if (gezien.size > 20_000) gezien.clear();
    return { dingen: [...ids].map(([i, id]) => { gezien.set(`${k.id} ${id}`, { ouder: o.in!, naam: i.naam }); return { id, name: i.naam, mimeType: i.map ? MAP : i.mime, parents: [o.in!] }; }).sort((a, b) => a.name.localeCompare(b.name, "nl", { numeric: true })), blad: null };
  }
  const nog = blad ? JSON.parse(blad) as string[] : [WORTEL], r = await leesMap(k, nog.pop()!, { alles: true, eerste: true });
  nog.push(...r.mappen); return { dingen: r.dingen, blad: nog.length ? JSON.stringify(nog) : null };
}

/** Waar we gebleven zijn. Onderweg staan in `nog` de mappen die we nog moeten openen. */
interface Token { /** De versie van de bovenste map. */ e: string; /** Zo laat begon de laatste keer dat we alles langsliepen, en zoveel mappen waren er. */ v: number; n: number; /** Een map krijgt hier een nieuwe versie als er iets in verandert. */ diep: boolean; nog?: string[]; alles?: boolean; begin?: number; geteld?: number }
const isDiep = (i: Item) => !!i.nummer && !!i.etag;
const leesToken = (token: string): Token => { try { return JSON.parse(token) as Token; } catch { throw new Verlopen(); } };

async function veranderd(k: Koppeling, token: string, o: { alles: boolean }): Promise<{ lijst: Verandering[]; verder: string | null; volgende: string | null }> {
  let t = leesToken(token);
  if (!t.nog) {
    const { eigen } = await bekijk(k, await wortelVan(k), 0), nu = Date.now(), diep = isDiep(eigen), alles = !diep || o.alles || nu - t.v >= DAG;
    if (!alles && eigen.etag === t.e) return { lijst: [], verder: null, volgende: token };
    t = { e: eigen.etag, v: t.v, n: t.n, diep, nog: [WORTEL], alles, begin: nu, geteld: 0 };
  }
  const nog = t.nog!, er = new Map<string, DriveDing>(), weg = new Set<string>(), tot = Date.now() + 15_000;
  while (nog.length && er.size < 500 && Date.now() < tot) {
    const r = await leesMap(k, nog.pop()!, { alles: t.alles!, eerste: false }); t.geteld!++;
    for (const d of r.dingen) er.set(d.id, d); for (const id of r.weg) weg.add(id); nog.push(...r.mappen);
    if (r.stop) break;
  }
  // Wat van de ene map naar de andere ging is niet weg.
  const uit: Verandering[] = [...[...weg].filter((id) => !er.has(id)).map((id) => ({ fileId: id, removed: true })), ...[...er].map(([id, file]) => ({ fileId: id, file }))];
  if (nog.length) return { lijst: uit, verder: JSON.stringify(t), volgende: null };
  return { lijst: uit, verder: null, volgende: JSON.stringify({ e: t.e, diep: t.diep, ...(t.alles ? { v: t.begin!, n: t.geteld! } : { v: t.v, n: t.n }) } satisfies Token) };
}
/** Tien minuten als één vraag genoeg is om te zien dat er niets veranderde. Anders tussen een uur en een dag, naar hoeveel mappen er zijn. */
function elke(token: string | null): number { let t: Token | null = null; try { t = token ? leesToken(token) : null; } catch { /* dan lezen we zo alles opnieuw */ } return !t || t.diep ? 10 * MIN : Math.min(DAG, Math.max(UUR, Math.round((t.n * 20_000) / UUR) * UUR)); }

async function inhoud(k: Koppeling, d: { drive_id: string }, bereik?: string): Promise<Inhoud> {
  const wie = k.dienst.zin ?? k.dienst.naam, p = padVan(k, d.drive_id); if (!p) throw fout("Dit staat daar niet meer.", 502);
  let r, adres = await plek(k, p, false); try { r = await k.stroom(adres, stukKop(bereik)); } catch (e) { throw netwerk(e, wie); }
  if (r.status >= 300 && r.status < 400 && r.kop.location) {
    // Een ander adres krijgt ons wachtwoord niet.
    r.inhoud.destroy(); const naar = veiligAdres(new URL(r.kop.location, adres).href), zelfde = naar.origin === new URL(adres).origin; adres = naar.href;
    try { r = zelfde ? await k.stroom(adres, stukKop(bereik)) : await stuurStroom(adres, { kop: stukKop(bereik) }); } catch (e) { throw netwerk(e, wie); }
  }
  if (gelukt(r.status, bereik)) return r;
  r.inhoud.destroy();
  if (r.status === 401) throw fout("De aanmelding geldt niet meer. Vul een nieuw wachtwoord in.", 401);
  if (r.status === 429) throw new Later(wachttijd(r.kop), wie);
  // Ligt het aan dit ene bestand, of aan de hele dienst? In dat laatste geval stopt het hier, en proberen we het later opnieuw.
  if (r.status >= 500) await bekijk(k, await wortelVan(k), 0);
  throw fout(r.status === 404 ? "Dit staat daar niet meer." : r.status === 403 ? `${wie} laat dit niet toe.` : `${wie} gaf een fout (${r.status}).`, 502);
}

// ───────── Iets veranderen (alleen waar dat mag: Lezer.schrijf) ─────────

const MIS: Record<number, string> = { 403: "Je mag hier alleen kijken.", 404: "Dit staat daar niet meer.", 409: "Dit staat daar niet meer.", 412: "Hier staat al iets met die naam.", 413: "Dit bestand is te groot voor de andere cloud.", 423: "Dit is daar nu bij iemand geopend. Probeer het later opnieuw.", 507: "Daar is geen ruimte meer." };
const gedaan = (status: number, wie: string) => { if (status >= 200 && status < 300) return; if (status === 401) throw fout("De aanmelding geldt niet meer.", 401); if (MIS[status]) throw fout(MIS[status], status === 412 || status === 423 ? 409 : status === 507 ? 413 : status); throw new Later(300, wie); };
const plekIn = async (k: Koppeling, map: string, naam: string, isMap: boolean) => { const p = padVan(k, map); if (!p) throw fout(MIS[404], 404); return plek(k, [...p, naam], isMap); };
async function opdracht(k: Koppeling, methode: "MKCOL" | "MOVE" | "DELETE", adres: string, kop: Record<string, string> = {}) {
  const wie = k.dienst.zin ?? k.dienst.naam; let r; try { r = await k.haal(adres, { methode, kop, tijd: 90_000 }); } catch (e) { throw netwerk(e, wie); }
  gedaan(methode === "MKCOL" && r.status === 405 ? 412 : r.status, wie);
}
export const davSchrijver: Schrijver = {
  map: async (k, waar, naam) => opdracht(k, "MKCOL", await plekIn(k, waar, naam, true)),
  async bestand(k, waar, naam, inhoud, gewijzigd) {
    const wie = k.dienst.zin ?? k.dienst.naam, adres = await plekIn(k, waar, naam, false); let r;
    try { r = await k.breng(adres, inhoud, { "If-None-Match": "*", "Content-Type": "application/octet-stream", ...(gewijzigd ? { "X-OC-MTime": String(Math.floor(gewijzigd / 1000)) } : {}) }); } catch (e) { throw netwerk(e, wie); }
    gedaan(r.status, wie);
  },
  async zet(k, id, map, waar, naam) { const van = padVan(k, id); if (!van) throw fout(MIS[404], 404); await opdracht(k, "MOVE", await plek(k, van, map), { Destination: await plekIn(k, waar, naam, map), Overwrite: "F" }); },
  async weg(k, id, map) { const van = padVan(k, id); if (!van?.length) throw fout(MIS[404], 404); await opdracht(k, "DELETE", await plek(k, van, map)); },
};
/** Nextcloud heeft voor elk nummer een vast adres. De andere diensten zeggen niet waar iets in de browser staat. */
const openDaar = async (k: Koppeling, d: { drive_id: string }) => { const nr = /^f(\d+)(?:~|$)/.exec(d.drive_id)?.[1]; return nr && k.dienst.id === "dav-nextcloud" ? new URL(`index.php/f/${nr}`, nextcloud(k.velden)).href : null; };

// ───────── De diensten ─────────

interface Opslag {
  id: string; naam: string; /** Waar de bestanden kunnen staan, het waarschijnlijkste eerst. */ zoek: (v: Velden) => string[];
  /** Zonder dit bestaat de koppeling al, voor agenda's en contacten (bijhouden/dav.ts). */
  nieuw?: { site?: string; stappen: string[]; velden?: { id: string; naam: string; voorbeeld: string; uitleg: string; adres?: boolean }[]; hosts: (v: Velden) => string[]; gebruiker?: string };
}
const kaal = (v: Velden) => { try { return new URL(v.adres); } catch { return new URL("https://opslag.voorbeeld.nl/"); } };
const onderIn = (basis: string, ...paden: string[]) => paden.map((p) => new URL(p, basis).href);
const APP = "Heeft de dienst app-wachtwoorden, maak er dan een voor Eigen Cloud. Dat werkt ook als je inlogt in twee stappen.", NAAM_EN_WACHTWOORD = "Gebruik het mailadres en wachtwoord van je account.";
const kdrive = (v: Velden) => /\/drive\/(\d+)/.exec(v.nummer ?? "")?.[1] ?? /\d+/.exec(v.nummer ?? "")?.[0] ?? "0";
/** Alleen de test zet hier een nagebootste server neer. */
export const DIENSTEN: Opslag[] = [
  { id: "dav-nextcloud", naam: "Nextcloud", zoek: (v) => onderIn(nextcloud(v), "remote.php/dav/", "remote.php/webdav/") },
  { id: "opslag-stack", naam: "STACK", zoek: (v) => onderIn(nextcloud(v), "remote.php/webdav/"), nieuw: { hosts: (v) => [kaal(v).hostname],
    velden: [{ id: "adres", naam: "Adres van je STACK", voorbeeld: "https://naam.stackstorage.com", uitleg: "Het adres dat je ook in je browser gebruikt.", adres: true }], gebruiker: "Waarmee je bij STACK inlogt.",
    stappen: ["Open je STACK in de browser en kopieer het adres.", "Gebruik dezelfde gebruikersnaam en hetzelfde wachtwoord als in de browser."] } },
  { id: "opslag-koofr", naam: "Koofr", zoek: () => ["https://app.koofr.net/dav/Koofr/"], nieuw: { site: "https://app.koofr.net/app/admin/preferences/password", hosts: () => ["app.koofr.net"],
    stappen: ["Open bij Koofr de voorkeuren, en dan Wachtwoord.", "Maak een app-wachtwoord met de naam Eigen Cloud. Je gewone wachtwoord werkt hier niet.", "Kopieer het wachtwoord en plak het hieronder."] } },
  { id: "opslag-pcloud", naam: "pCloud", zoek: () => ["https://ewebdav.pcloud.com/", "https://webdav.pcloud.com/"], nieuw: { hosts: () => ["ewebdav.pcloud.com", "webdav.pcloud.com"],
    stappen: [NAAM_EN_WACHTWOORD, "Bij pCloud werkt dit alleen met een betaald account."] } },
  { id: "opslag-kdrive", naam: "kDrive van Infomaniak", zoek: (v) => [`https://${kdrive(v)}.connect.kdrive.infomaniak.com/`], nieuw: { site: "https://ksuite.infomaniak.com/kdrive", hosts: (v) => [`${kdrive(v)}.connect.kdrive.infomaniak.com`],
    velden: [{ id: "nummer", naam: "Nummer van je kDrive", voorbeeld: "123456", uitleg: "Open je kDrive in de browser. Het nummer staat in het adres, na /drive/." }],
    stappen: ["Dit werkt met een betaalde kDrive, niet met een gratis account of kSuite.", APP] } },
  { id: "opslag-hidrive", naam: "HiDrive van STRATO", zoek: () => ["https://webdav.hidrive.strato.com/"], nieuw: { hosts: () => ["webdav.hidrive.strato.com"], gebruiker: "Je naam bij HiDrive, met kleine letters.",
    stappen: ["Bij HiDrive hoort WebDAV niet bij elk pakket. Zit het niet bij het jouwe, dan kun je daar het protocolpakket bijbestellen.", "Gebruik de naam en het wachtwoord waarmee je bij HiDrive inlogt."] } },
  { id: "dav-mailbox-org", naam: "mailbox.org", zoek: () => ["https://dav.mailbox.org/servlet/webdav.infostore/Userstore/", "https://dav.mailbox.org/servlet/webdav.infostore/"] },
  { id: OPSLAG, naam: "Andere dienst of eigen server", zoek: (v) => { const u = kaal(v).href.replace(/\/?$/, "/"); return [...new Set([...(new URL(u).pathname === "/" ? [] : [u]), ...onderIn(nextcloud(v), "remote.php/dav/", "remote.php/webdav/"), ...onderIn(u, "/dav/files/", "/webdav/", "/dav/", "/")])]; }, nieuw: { hosts: (v) => [kaal(v).hostname],
    velden: [{ id: "adres", naam: "Adres van de server", voorbeeld: "https://dav.voorbeeld.nl", uitleg: "Zoek bij je aanbieder naar het adres voor WebDAV.", adres: true }],
    stappen: ["Werkt met alles wat WebDAV kent, zoals ownCloud, Synology, QNAP en Hetzner Storage Box.", "Je server moet via internet te bereiken zijn, met https.", APP] } },
];
const soortVan = (k: Koppeling) => DIENSTEN.find((d) => d.id === k.dienst.id)!;

const gevonden = new Map<string, string>();
/** De bovenste map. Bij het koppelen onthouden we hem bij de gegevens (`_basis`). */
async function wortelVan(k: Koppeling): Promise<string> {
  const sleutel = `${k.id} ${k.velden.adres ?? ""} ${k.velden.gebruiker}`, er = k.velden._basis ?? gevonden.get(sleutel); if (er) return er;
  const w = await zoekWortel(k); gevonden.set(sleutel, w); return w;
}
async function zoekWortel(k: Koppeling): Promise<string> {
  let mis: unknown = null;
  for (const adres of soortVan(k).zoek(k.velden)) {
    try {
      let naar = adres;
      if (adres.endsWith("/remote.php/dav/")) {
        // Nextcloud: je bestanden staan onder je naam daar, en dat is niet altijd waarmee je inlogt.
        const r = await vraag(k, "PROPFIND", adres, wil("d:current-user-principal"), 0, NIETS), wie = /\/principals\/users\/([^/]+)\/?$/.exec(new URL(hrefIn(onder(r.antwoorden[0]?.prop, "current-user-principal")) || "/", r.adres).pathname)?.[1];
        if (!wie) continue; naar = new URL(`files/${wie}/`, r.adres.replace(/\/?$/, "/")).href;
      }
      const r = await bekijk(k, naar, 0); if (r.eigen.map) return r.adres.replace(/\/?$/, "/");
    } catch (e) { if (e instanceof Later) throw e; if (!mis || (mis as { statusCode?: number }).statusCode !== 401) mis = e; }
  }
  throw (mis as { statusCode?: number } | null)?.statusCode === 401 ? mis : fout(NIETS);
}

/** Lezen over WebDAV, voor elke dienst die in `_basis` heeft staan waar het begint. */
export const davLezer = {
  mappenZelf: true, elke, wortel: async () => WORTEL, lijst, veranderd, inhoud,
  beginToken: async (k: Koppeling) => { const { eigen } = await bekijk(k, await wortelVan(k), 0); return JSON.stringify({ e: eigen.etag, v: Date.now(), n: 0, diep: isDiep(eigen) } satisfies Token); },
};
for (const d of DIENSTEN) {
  if (d.nieuw) registreerKoppeling({
    id: d.id, soort: "bestanden", naam: d.naam, ...(d.id === OPSLAG ? { zin: "De server" } : {}), alleenJij: true, deels: true, site: d.nieuw.site, stappen: d.nieuw.stappen, uitleg: "Je bestanden komen vanzelf in je cloud, en wat daar verandert ook. Bij de dienst verandert er niets.",
    velden: [...d.nieuw.velden ?? [], { id: "gebruiker", naam: "Gebruikersnaam", uitleg: d.nieuw.gebruiker ?? "Meestal je hele mailadres." }, { id: "wachtwoord", naam: "Wachtwoord of app-wachtwoord", geheim: true }],
    hosts: d.nieuw.hosts, kop: (v) => ({ Authorization: `Basic ${Buffer.from(`${v.gebruiker}:${v.wachtwoord}`).toString("base64")}` }),
    async test(k) { k.velden._basis = await zoekWortel(k); return `${d.id === OPSLAG ? kaal(k.velden).hostname : d.naam}, ${k.velden.gebruiker}`; },
    klaar: (userId, id) => bijAanmelden.klaar(userId, id),
  });
  registreerLezer(d.id, {
    ...(d.id === OPSLAG ? { naam: "Opslag", zin: "opslag", merk: "opslag" } : { naam: d.naam, merk: d.naam, bij: OPSLAG }), soort: "cloud.opslagdienst", scherm: "opslagdienst", functie: OPSLAG_FEATURE, export: false, ...davLezer, openDaar,
  });
}
