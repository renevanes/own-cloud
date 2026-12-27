/**
 * Mappen en bestanden delen met iemand die Nextcloud heeft, of een andere cloud die alleen Open Cloud Mesh kent (zo iemand heet hier een buur).
 *
 * Nextcloud kan niet kennismaken met een link en ondertekent niet altijd. Daarom krijgt elke buur een eigen adres van degene die hem toevoegt, met
 * een lang toevallig stuk erin. Alleen wat op dat adres binnenkomt én van de afgesproken naam en server zegt te zijn, wordt een uitnodiging; daarna moet
 * iemand hier nog ja zeggen. De bestanden halen we altijd van de server van die buur, waar het verzoek ook vandaan kwam.
 *
 * Delen naar een buur gaat via dezelfde deur als bij een Eigen Cloud (mappen.ts en slot.ts), en intrekken werkt dus ook meteen. Wat een buur hier
 * deelt is een bron bij Bestanden (daar.ts). Nextcloud vertelt een verandering niet zelf; we kijken om de tien minuten.
 */
import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import { runtime } from "../cluster/runtime.js";
import { vraag as davVraag, tekst, heeft } from "../davvraag.js";
import { db } from "../db.js";
import { DaarWeg } from "../gdrive/lezer.js";
import { koppeling } from "../koppelingen/index.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { getUser } from "../users.js";
import { bijHost, stuur, veiligAdres } from "../veiligophalen.js";
import { veldenBij, zorgBron, zorgToegang } from "./daar.js";
import { bijExtern, delingen, nieuweDeling, ruimDeling, zetFout as zetDelingFout, zetOver, zetVerteld as hierVerteld, type Deling } from "./delingen.js";
import { nieuwGedeeld, nietMeerGedeeld } from "./laatweten.js";
import { MAX_MENSEN, nieuweMens, roepnaam } from "./mensen.js";
import { nette } from "./naam.js";
import { magMet, magNextcloud, nextcloudDicht } from "./regel.js";
import { buur, mens, mensenVan, type Buur, type Mens } from "./schaduw.js";
import { onderteken, zorgSleutel } from "./sleutel.js";
import { bijSleutel, eersteKeer, toegangTot } from "./slot.js";
import { antwoordDaar, deelVan, overDeel, teVertellen, zetVerteld, type Deel } from "./uit.js";
import { Daar, eigenHost, fout, hostVan, zetFout, zorgHost } from "./vraag.js";

// ───────── Adressen ─────────

/** anna@cloud.school.nl, ook met https:// ertussen of met een map erachter. De naam zelf kan een mailadres zijn. */
const CLOUDADRES = /^([^\s/\\:*?"<>|]{1,120})@(?:https?:\/\/)?([^\s@/]{1,255})((?:\/[\w.~-]{1,60}){0,5})\/?$/i;
export function leesAdres(s: unknown): { extern: string; host: string; pad: string } | null {
  const x = typeof s === "string" ? CLOUDADRES.exec(s.trim().replace(/^https:\/\/nextcloud\.com\/(?:federation|sharing)\/?#/i, "")) : null, host = x && hostVan(x[2]);
  return host ? { extern: x[1], host, pad: x[3].replace(/\/index\.php$/i, "") } : null;
}
/** Dit adres geeft iemand hier aan de buur. */
export const adresVoor = (m: Mens) => { const b = buur(m.id); return b ? `${b.adres}@${m.adres}` : null; };
/** Achter de naam komt een stuk dat niemand kan raden: 80 bits. */
const LETTERS = "abcdefghijkmnpqrstuvwxyz23456789";
const nieuwAdres = (me: number) => `${(getUser(me)?.name ?? "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20) || "ik"}-${[...crypto.randomBytes(16)].map((n) => LETTERS[n & 31]).join("")}`;
export const buurBij = (adres: string) => (adres ? db.prepare("SELECT * FROM verbonden_ocm WHERE adres = ?").get(adres.toLowerCase()) as Buur | undefined : undefined);

// ───────── Kennismaken ─────────

/** Hier vertelt een cloud wat hij kan. Bij veel servers komt alleen een van de laatste adressen aan, omdat we geen doorverwijzing volgen. */
const WEGEN = ["/.well-known/ocm", "/ocm-provider/", "/index.php/.well-known/ocm", "/index.php/ocm-provider/"], GEEN = "Op dit adres staat geen Nextcloud die met andere clouds deelt. Controleer het stuk na de laatste @.";
/** Zonder schuine strepen aan het eind. Met opzet geen patroon: dat doet over een adres vol strepen vele seconden. */
const zonderStreep = (s: string) => { let n = s.length; while (n && s[n - 1] === "/") n--; return s.slice(0, n); };
const goedPad = (pad: string) => /^\/[\w./-]{1,150}\/$/.test(pad) && !pad.includes("..");
async function ontdek(basis: string, pad: string): Promise<Pick<Buur, "eind" | "dav" | "tekent">> {
  let j: any = null;
  for (const w of WEGEN) {
    const r = await stuur(`${basis}${w}`, { kop: { Accept: "application/json" }, max: 256 * 1024, tijd: 10_000 });
    try { j = r.status === 200 ? JSON.parse(r.data.toString("utf8")) : null; } catch { j = null; } if (j && typeof j === "object" && "enabled" in j) break; else j = null;
  }
  if (!j) throw fout(400, GEEN);
  if (j.provider === "Eigen Cloud") throw fout(400, "Daar staat ook een Eigen Cloud. Nodig deze persoon uit met een link; dan kun je ook agenda's, takenlijsten en albums delen.");
  const file = Array.isArray(j.resourceTypes) ? j.resourceTypes.find((t: any) => t?.name === "file" && typeof t.protocols?.webdav === "string") : null;
  if (j.enabled !== true || !file || typeof j.endPoint !== "string") throw fout(400, "Deze Nextcloud staat delen met andere clouds niet toe. De beheerder daar kan het aanzetten.");
  const eind = veiligAdres(j.endPoint), dav = URL.canParse(file.protocols.webdav, eind.href) ? new URL(file.protocols.webdav, eind) : null; if (!dav || eind.origin !== new URL(basis).origin || dav.origin !== eind.origin || eind.href.length > 300) throw fout(400, GEEN);
  // Staat Nextcloud in een map, dan noemt hij die map hier niet.
  const waar = `${zonderStreep(`${pad && !`${dav.pathname}/`.startsWith(`${pad}/`) ? pad : ""}${dav.pathname}`)}/`; if (!goedPad(waar)) throw fout(400, GEEN);
  return { eind: zonderStreep(eind.href), dav: waar, tekent: Array.isArray(j.criteria) && j.criteria.includes("must-use-http-sig") ? 1 : 0 };
}
export async function voegToe(req: FastifyRequest, me: number, adres: string): Promise<{ id: string; naam: string }> {
  const d = nextcloudDicht(); if (d) throw fout(503, d);
  if (!magNextcloud(me)) throw fout(403, "Delen met Nextcloud staat hier uit. De eigenaar van je cloud kan het aanzetten.");
  const a = leesAdres(adres); if (!a) throw fout(400, "Dit is geen Nextcloud-adres. Het ziet eruit als een mailadres: een naam, een @ en het adres van de Nextcloud.");
  const eigen = zorgHost(req), basis = `${bijHost(a.host)}${a.pad}`; zorgSleutel();
  if (a.host === eigen) throw fout(400, "Dit adres is van je eigen cloud. Vul het adres in van iemand met Nextcloud.");
  const al = mensenVan(me); if (al.length >= MAX_MENSEN) throw fout(400, `Je kunt hooguit ${MAX_MENSEN} mensen in andere clouds kennen`);
  if (al.some((m) => buur(m.id)?.basis === basis && zelfde(m.extern, a.extern))) throw fout(409, "Deze persoon staat al in je lijst");
  const v = await ontdek(basis, a.pad), id = crypto.randomUUID(), naam = nette(a.extern.split("@")[0], 60, "Iemand");
  db.transaction(() => {
    nieuweMens(me, { id, host: a.host, extern: a.extern, naam, email: "", sleutel: "", adres: eigen });
    db.prepare("INSERT INTO verbonden_ocm (mens_id, adres, basis, eind, dav, tekent) VALUES (?,?,?,?,?,?)").run(id, nieuwAdres(me), basis, v.eind, v.dav, v.tekent);
  })();
  return { id, naam };
}
const zelfde = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** Hoe iemand echt heet horen we pas als hij iets deelt. */
function zetNaam(m: Mens, wie: unknown) {
  const naam = nette(wie, 60); if (!naam || naam === m.naam || m.naam !== nette(m.extern.split("@")[0], 60, "Iemand")) return;
  db.transaction(() => { db.prepare("UPDATE verbonden_mensen SET naam = ? WHERE id = ?").run(naam, m.id); db.prepare("UPDATE users SET name = ?, updated = ? WHERE id = ?").run(roepnaam(naam, m.host), Date.now(), m.schaduw); })(); m.naam = naam;
}

// ───────── Verzoeken aan de buur ─────────

async function post(m: Mens, b: Buur, pad: string, body: object): Promise<{ status: number; json: any }> {
  const url = `${b.eind}${pad}`, inhoud = JSON.stringify(body);
  // Alleen ondertekenen als die cloud erom vraagt: een oudere Nextcloud kent een andere soort handtekening en weigert de onze.
  let r; try { r = await stuur(url, { methode: "POST", inhoud, kop: { "Content-Type": "application/json", Accept: "application/json", ...(b.tekent ? onderteken(m.adres, "POST", url, inhoud) : {}) }, max: 256 * 1024, tijd: 30_000 }); } catch (e) { throw new Daar((e as Error).message); }
  let json: any = null; try { json = JSON.parse(r.data.toString("utf8")); } catch { /* alleen het nummer telt */ }
  return { status: r.status, json };
}
/** `id` is het nummer dat degene die deelt eraan gaf. Nextcloud leest het bovenaan, de nieuwste afspraken zetten het onder `file`. */
async function bericht(m: Mens, b: Buur, soort: "SHARE_ACCEPTED" | "SHARE_DECLINED" | "SHARE_UNSHARED", id: string, sleutel: string) {
  const { status } = await post(m, b, "/notifications", { notificationType: soort, resourceType: "file", shareType: "user", providerId: id, notification: { sharedSecret: sleutel, message: "", file: { providerId: id } } });
  if (status === 429 || status >= 500 && status !== 501) throw new Daar("De andere cloud geeft nu geen goed antwoord", status); // later nog eens; een ander nee is ook een antwoord
}
const sleutelVoor = (m: Mens, id: string) => toegangTot(m, { id, kind: "file" }).sleutel;

async function nodigUit(m: Mens, b: Buur, d: Deel) {
  const over = overDeel(m, d)!, ik = `${b.adres}@${m.adres}`, naam = getUser(m.user_id)?.name ?? "", { sleutel } = toegangTot(m, d), mag = over.rol === "write" ? ["read", "write"] : ["read"];
  const { status, json } = await post(m, b, "/shares", {
    shareWith: `${m.extern}@${b.basis.replace(/^https?:\/\//, "")}`, name: over.naam, description: "", providerId: d.id, owner: ik, ownerDisplayName: naam, sender: ik, senderDisplayName: naam, shareType: "user", resourceType: "file",
    ...(over.tot ? { expiration: Math.floor(over.tot / 1000) } : {}),
    // `options` is hoe Nextcloud het altijd deed, `webdav` hoe het nu hoort.
    protocol: { name: "webdav", options: { sharedSecret: sleutel, permissions: "{http://open-cloud-mesh.org/ns}share-permissions" }, webdav: { uri: d.id, sharedSecret: sleutel, permissions: mag } },
  });
  if (status === 200 || status === 201) return zetNaam(m, json?.recipientDisplayName);
  throw new Daar(status === 400 || status === 404 ? `${m.extern} is daar niet gevonden, of mag daar niets van buiten krijgen` : status === 401 || status === 403 || status === 501 ? "Die Nextcloud neemt niets van je cloud aan" : status === 429 ? "De andere cloud is even druk" : "De andere cloud geeft nu geen goed antwoord", status);
}

// ───────── De ronde (ronde.ts) ─────────

export async function werkBuur(m: Mens, alles: boolean) { try { await werk(m, alles); } catch (e) { if (e instanceof Daar) zetFout(m, e.message); throw e; } }
async function werk(m: Mens, alles: boolean) {
  const b = buur(m.id)!, nu = eigenHost();
  // Nextcloud kan een nieuw adres niet overnemen. Wat al gedeeld was, bieden we vanaf het nieuwe adres opnieuw aan.
  if (nu && nu !== m.adres) { db.transaction(() => { db.prepare("UPDATE verbonden_mensen SET adres = ? WHERE id = ?").run(nu, m.id); db.prepare("DELETE FROM verbonden_uit WHERE mens_id = ?").run(m.id); db.prepare("UPDATE resource_shares SET status = 'invited' WHERE member_id = ? AND status = 'accepted'").run(m.schaduw); })(); m.adres = nu; }
  let contact = false;
  for (const t of teVertellen(m)) {
    if (!t.deel) { await bericht(m, b, "SHARE_UNSHARED", t.id, sleutelVoor(m, t.id)); contact = true; if (!deelVan(m, t.id)) zetVerteld(m, t.id, t.soort, ""); continue; }
    // Wat de ander mag en hoe het heet leest Nextcloud zelf. Een tweede uitnodiging zou daar een tweede map worden.
    if (t.was === undefined) { await nodigUit(m, b, t.deel); contact = true; }
    else if (t.deel.status === "invited" && (JSON.parse(t.was) as unknown[])[1] === "aan") db.prepare("UPDATE resource_shares SET status = 'accepted' WHERE id = ?").run(t.id);
    const d = deelVan(m, t.id); if (d) zetVerteld(m, t.id, t.soort, JSON.stringify([overDeel(m, d), d.status === "invited" ? "open" : "aan"]));
  }
  for (const d of delingen(m)) {
    if (!d.verteld) { await bericht(m, b, d.stand === "ja" ? "SHARE_ACCEPTED" : "SHARE_DECLINED", d.extern, veldenBij(d.id)?.sleutel ?? ""); contact = true; hierVerteld(d); if (d.stand === "ja") await kijk(m, d); }
    else if (d.stand === "ja" && alles) { await kijk(m, d); contact = true; }
  }
  if (contact) zetFout(m, null, true);
}

const WIL = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns" xmlns:m="http://open-cloud-mesh.org/ns"><d:prop><d:resourcetype/><d:getetag/><oc:permissions/><m:share-permissions/></d:prop></d:propfind>';
/** Staat het er nog, wat mogen we ermee, en is het een map of een los bestand? */
async function kijk(m: Mens, d: Deling) {
  const v = veldenBij(d.id); if (!v) return;
  let p; try { p = (await davVraag(koppeling(d.user_id, d.id), "PROPFIND", v.adres, WIL, 0, "")).antwoorden[0]?.prop; } catch (e) {
    const code = (e as { statusCode?: number; dav?: number }), weg = e instanceof DaarWeg || code.statusCode === 401 || code.dav === 403; if (!weg) throw new Daar("De andere cloud is nu niet bereikbaar");
    return zetDelingFout(d, "Dit wordt daar niet meer gedeeld");
  }
  if (!p) return zetDelingFout(d, "De andere cloud geeft nu geen goed antwoord");
  const mag = `${tekst(p["share-permissions"])} ${tekst(p.permissions)}`, rol = /"write"|(?:^| )[A-Z]*(?:CK|W)/.test(mag) ? "write" : mag.trim() ? "read" : d.rol, versie = tekst(p.getetag).slice(0, 100);
  if (!db.prepare("SELECT 1 FROM verbonden_delingen WHERE id = ? AND stand = 'ja'").get(d.id)) return; // intussen gestopt
  zetOver(d, m, { naam: d.naam, kleur: null, rol, tot: d.tot });
  zorgBron(d, m, { pad: new URL(v.adres).pathname, sleutel: v.sleutel }, versie !== d.merk, { _naam: v._naam ?? "", _bestand: heeft(p.resourcetype, "collection") ? "" : d.naam });
  db.prepare("UPDATE verbonden_delingen SET merk = ?, fout = NULL WHERE id = ? AND (merk IS NOT ? OR fout IS NOT NULL)").run(versie, d.id, versie);
}
eersteKeer.ja = (m, d) => runtime.isLeader() && antwoordDaar(m, d.id, true);

/** Bij het verbreken: alles wat over en weer gedeeld was afmelden. Eerst opzoeken wat er is, en pas versturen als het hier weg is. */
export function neemAfscheid(m: Mens): () => void {
  const b = buur(m.id); if (!b) return () => {};
  const af: Parameters<typeof bericht>[] = [
    ...(db.prepare("SELECT share_id FROM verbonden_uit WHERE mens_id = ?").pluck().all(m.id) as string[]).map((id): Parameters<typeof bericht> => [m, b, "SHARE_UNSHARED", id, sleutelVoor(m, id)]),
    ...delingen(m).map((d): Parameters<typeof bericht> => [m, b, "SHARE_DECLINED", d.extern, veldenBij(d.id)?.sleutel ?? ""]),
  ];
  return () => void (async () => { for (const a of af) await bericht(...a); })().catch(() => {}); // komt het niet aan, dan past de sleutel daar toch niet meer
}

// ───────── Wat er binnenkomt (buiten.ts) ─────────

/** Een nee aan een andere cloud: hun fout, niet de onze, dus niet in ons logboek. */
const nee = (code: number, zin: string) => Object.assign(fout(code, zin), { erbij: {} });
const GEHEIM = /^[\x21-\x7e]{8,500}$/, nummerVan = (x: unknown) => (typeof x === "string" || typeof x === "number") && /^[\w.-]{1,100}$/.test(String(x)) ? String(x) : null;
/** De buur wil een map of bestand delen. Het wordt een uitnodiging, waar iemand hier nog ja op moet zeggen. */
export function nieuwVanBuur(b: Buur, x: Record<string, any>): { recipientDisplayName: string } {
  const m = mens(b.mens_id); if (!m) throw nee(404, "Deze verbinding bestaat hier niet"); checkRateLimit(`ocm:${m.id}`, 300);
  const d = nextcloudDicht(); if (d) throw nee(503, d); if (!magMet(m)) throw nee(403, "Delen met andere clouds staat hier uit");
  const van = leesAdres(x.sender), eigenaar = leesAdres(x.owner), klopt = (a: ReturnType<typeof leesAdres>) => !!a && a.host === m.host;
  if (!klopt(van) || !zelfde(van!.extern, m.extern)) { zetFout(m, `Er kwam iets binnen van ${nette(x.sender, 100, "iemand anders")}. Klopt het adres dat je invulde niet, voeg deze persoon dan opnieuw toe`); throw nee(403, "Dit adres is voor iemand anders"); }
  const p = x.protocol ?? {}, oud = typeof p.options?.sharedSecret === "string", geheim = oud ? p.options.sharedSecret : p.webdav?.sharedSecret, extern = nummerVan(x.providerId);
  // Iets doorgeven dat van een derde server komt, of wat om een extra stap vraagt, kunnen we niet ophalen.
  if (!klopt(eigenaar) || x.shareType !== "user" || x.resourceType !== "file" || (!oud && p.webdav?.requirements?.length)) throw nee(501, "Dit kan deze cloud nog niet ontvangen");
  if (!extern || typeof geheim !== "string" || !GEHEIM.test(geheim)) throw nee(400, "Dit verzoek klopt niet");
  let pad = b.dav; const uri = p.webdav?.uri;
  if (!oud && typeof uri === "string" && uri) { let u: URL; try { u = new URL(uri, `${new URL(b.basis).origin}${b.dav}`); } catch { throw nee(400, "Dit verzoek klopt niet"); } if (u.origin !== new URL(b.basis).origin) throw nee(400, "Dit verzoek klopt niet"); pad = `${zonderStreep(u.pathname)}/`; if (!goedPad(pad)) throw nee(400, "Dit verzoek klopt niet"); }
  const over = { naam: nette(typeof x.name === "string" ? x.name.replace(/^\/+/, "") : "", 120, "Zonder naam").replace(/[/\\]/g, "_"), rol: Array.isArray(p.webdav?.permissions) && p.webdav.permissions.includes("write") ? "write" : "read", tot: Number.isSafeInteger(x.expiration) && x.expiration > 0 ? x.expiration * 1000 : null };
  const er = bijExtern(m, extern), ik = { recipientDisplayName: getUser(m.user_id)?.name ?? "" };
  if (er) { if (er.stand === "open") { zetOver(er, m, { ...over, kleur: null }); zorgToegang(er, m, { pad, sleutel: geheim }, { _naam: oud ? "1" : "" }); } return ik; } // dezelfde nog eens; wat al is aangenomen verandert zo niet
  const n = db.transaction(() => { const n = nieuweDeling(m, "file", extern, over); if (n) zorgToegang(n, m, { pad, sleutel: geheim }, { _naam: oud ? "1" : "" }); return n; })(); if (!n) throw nee(429, "Er staan hier al te veel uitnodigingen open");
  zetNaam(m, x.senderDisplayName); nieuwGedeeld(m, "file", over.naam); return ik;
}
/** Een bericht over iets wat al gedeeld is. Wie de sleutel van die ene deling kent, hoort erbij. Geeft de buur, als er iets bij te werken is. */
export function berichtVanBuur(x: Record<string, any>, ip: string): Mens | null {
  const n = x.notification ?? {}, id = nummerVan(x.providerId ?? n.providerId ?? n.file?.providerId), geheim = n.sharedSecret ?? n.file?.sharedSecret, soort = x.notificationType;
  if (id && typeof geheim === "string" && GEHEIM.test(geheim)) {
    const w = bijSleutel(geheim, "file");
    if (w && w.d.id === id && buur(w.m.id)) {
      if (soort === "SHARE_DECLINED") { antwoordDaar(w.m, id, false); return null; }
      if (!magMet(w.m)) throw nee(403, "Delen met andere clouds staat hier uit");
      if (soort === "SHARE_ACCEPTED") { antwoordDaar(w.m, id, true); return null; }
      throw nee(501, "Dit bericht kent deze cloud niet");
    }
    const past = (s = "") => s.length === geheim.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(geheim));
    for (const d of w === null ? db.prepare("SELECT d.* FROM verbonden_delingen d JOIN verbonden_ocm b ON b.mens_id = d.mens_id WHERE d.extern = ? LIMIT 100").all(id) as Deling[] : []) if (past(veldenBij(d.id)?.sleutel)) {
      const m = mens(d.mens_id)!; if (soort !== "SHARE_UNSHARED") return m; // er veranderde iets: meteen kijken
      ruimDeling(d); nietMeerGedeeld(m, d.naam); return null;
    }
  }
  checkRateLimit(`ocm-bericht:${visitorKey(ip)}`, 60); throw nee(404, "Dit wordt niet meer gedeeld");
}
