/**
 * De mail van één postvak van het bedrijf hierheen halen, en bijhouden tot het afgerond wordt.
 *   https://learn.microsoft.com/en-us/graph/api/message-delta
 *   https://learn.microsoft.com/en-us/graph/outlook-get-mime-message
 *
 * Eerst zetten we per map op een rij wat er staat (bedrijf_over_mail), daarna halen we de berichten op, de nieuwste eerst: zo heeft iedereen snel
 * zijn recente mail. Daarna vragen we alleen wat er veranderde. Een bericht komt binnen zoals het verstuurd is, dus met bijlagen en al.
 *  - De prullenbak, ongewenste mail, concepten en uitgaande mail komen niet mee.
 *  - Een eigen map wordt een label in het archief, net als bij het kopiëren van andere mail (mail/kopie.ts).
 *  - Staat een bericht hier al, dan komt het niet dubbel. Daar gelezen of met een ster: hier dan ook. Andersom verandert er niets.
 *  - Weggegooid bij Microsoft: het blijft hier staan.
 */
import { isNotLeader } from "../cluster/fence.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { adem } from "../druk.js";
import { DaarWeg, Later, leesFout, netwerk, Verlopen } from "../gdrive/lezer.js";
import { fout, type Koppeling } from "../koppelingen/basis.js";
import { storeRawMessage, type Folder } from "../mail/store.js";
import { eisServersStraks, ServerVol } from "../krapste.js";
import { OWNER_ID } from "../users.js";
import { storageFull } from "../work.js";
import { basis, Niet, samen, vraag, weiger, WIE, type Blad } from "./graph.js";
import { DAG, mensVan, zetMens, zin, type Mens } from "./stand.js";

const MIN = 60_000, ELKE = 10 * MIN, MAX_BERICHT = 150 * 1024 ** 2, NOOIT = 9e15;
/** Zo vaak proberen we een bericht dat niet lukt. Daarna staat het op het scherm, met een knop om het opnieuw te proberen. */
const KEREN = 6;
/** Zoveel ruimte moet er zijn voor een paar oude berichten tegelijk. */
const PLEK = 24 * 1024 ** 2;
/** Net binnengekomen: dat is nieuwe mail, ook als hij nog bij Microsoft aankomt. Die wacht niet als de cloud bijna vol is. */
const vers = (r: Pick<MailRij, "datum">) => r.datum > Date.now() - DAG;
/** Een bericht houdt dan hetzelfde nummer als iemand het verplaatst. */
const KOP = { Prefer: 'IdType="ImmutableId", odata.maxpagesize=200' }, VELDEN = "$select=internetMessageId,receivedDateTime,sentDateTime,isRead,flag,isDraft";
/** De vaste mappen. null = komt niet mee. */
const VAST: Record<string, Folder | null> = { inbox: "inbox", sentitems: "sent", archive: "archive", deleteditems: null, junkemail: null, drafts: null, outbox: null, conversationhistory: null, syncissues: null };

interface MapRij { mens_id: number; extern: string; user_id: number; naam: string; soort: "inbox" | "sent" | "archive" | "map" | "niet"; tel: string; token: string | null; vol: number | null }
interface MailRij { mens_id: number; extern: string; user_id: number; map: string; nr: string | null; verzonden: number | null; datum: number; gelezen: number | null; ster: number | null; keer: number }
interface Map_ { id: string; displayName?: string; childFolderCount?: number; totalItemCount?: number; unreadItemCount?: number }
interface Bericht { id: string; "@removed"?: object; internetMessageId?: string; receivedDateTime?: string; sentDateTime?: string; isRead?: boolean; flag?: { flagStatus?: string }; isDraft?: boolean }

const van = (m: Mens) => `/users/${encodeURIComponent(m.extern)}`;
const mappenVan = (m: Mens) => db.prepare("SELECT * FROM bedrijf_over_map WHERE mens_id = ?").all(m.id) as MapRij[];
const zetMap = (f: MapRij, v: Partial<MapRij>) => { const n = Object.keys(v); db.prepare(`UPDATE bedrijf_over_map SET ${n.map((x) => `${x} = ?`).join(", ")} WHERE mens_id = ? AND extern = ?`).run(...Object.values(v), f.mens_id, f.extern); Object.assign(f, v); };
const erIsNog = (m: Mens, nu: number) => !!db.prepare("SELECT 1 FROM bedrijf_over_mail WHERE mens_id = ? AND opnieuw <= ? LIMIT 1").get(m.id, nu);
/** Zijn nog niet alle mappen één keer helemaal doorgenomen? */
export const leestNog = (m: Mens) => !m.gekeken || !!db.prepare("SELECT 1 FROM bedrijf_over_map WHERE mens_id = ? AND soort <> 'niet' AND vol IS NULL LIMIT 1").get(m.id);
export const mailAanDeBeurt = (m: Mens, nu = Date.now()) => m.wacht <= nu && (nu - (m.gekeken ?? 0) >= ELKE || erIsNog(m, nu));
/** Alles binnen sinds `na`, op wat steeds mislukt na? */
export const mailKlaar = (m: Mens, na: number) => (m.gekeken ?? 0) >= na && !leestNog(m) && !db.prepare("SELECT 1 FROM bedrijf_over_mail WHERE mens_id = ? AND opnieuw < ? LIMIT 1").get(m.id, NOOIT);
/** Hoeveel berichten er nog moeten komen, voor het scherm Op de achtergrond. */
export const mailTeHalen = () => db.prepare("SELECT COUNT(*) FROM bedrijf_over_mail WHERE opnieuw < ?").pluck().get(NOOIT) as number;
/** Per postvak: wat er nog moet komen en wat steeds niet lukt. */
export const mailTelling = (mensen: number[]) => new Map((db.prepare("SELECT mens_id, SUM(opnieuw < ?) AS nog, SUM(opnieuw >= ?) AS mis FROM bedrijf_over_mail WHERE mens_id IN (SELECT value FROM json_each(?)) GROUP BY mens_id").all(NOOIT, NOOIT, JSON.stringify(mensen)) as { mens_id: number; nog: number; mis: number }[]).map((r) => [r.mens_id, r]));
/** Wat steeds mislukte nog eens proberen. */
export const mailOpnieuw = (bedrijf: string) => db.prepare("UPDATE bedrijf_over_mail SET keer = 0, opnieuw = 0, mis = NULL WHERE mis IS NOT NULL AND mens_id IN (SELECT id FROM bedrijf_over_mens WHERE koppeling_id = ?)").run(bedrijf);
/** Andere mail kiezen dan eerst: alles opnieuw op een rij zetten. Wat er al is komt niet dubbel. */
export function mailVanVoor(bedrijf: string) {
  const wie = "mens_id IN (SELECT id FROM bedrijf_over_mens WHERE koppeling_id = ? AND stand = 'bezig')";
  db.transaction(() => { db.prepare(`DELETE FROM bedrijf_over_map WHERE ${wie}`).run(bedrijf); db.prepare(`DELETE FROM bedrijf_over_mail WHERE ${wie}`).run(bedrijf); db.prepare("UPDATE bedrijf_over_mens SET gekeken = NULL, wacht = 0 WHERE koppeling_id = ? AND stand = 'bezig'").run(bedrijf); })();
}
/** Voor het afronden: nog één keer in elke map kijken. */
export function mailLaatste(bedrijf: string) {
  const wie = "koppeling_id = ? AND stand = 'bezig'";
  db.transaction(() => { db.prepare(`UPDATE bedrijf_over_map SET vol = 1 WHERE vol IS NOT NULL AND mens_id IN (SELECT id FROM bedrijf_over_mens WHERE ${wie})`).run(bedrijf); db.prepare(`UPDATE bedrijf_over_mens SET gekeken = NULL, wacht = 0 WHERE ${wie}`).run(bedrijf); })();
}
export const vergeetMail = (mens: number) => { for (const t of ["map", "mail"]) db.prepare(`DELETE FROM bedrijf_over_${t} WHERE mens_id = ?`).run(mens); };

// ───────── Op een rij zetten ─────────

async function leesMappen(k: Koppeling, m: Mens): Promise<MapRij[]> {
  const er = new Map(mappenVan(m).map((f) => [f.extern, f])), gezien = new Set<string>(), vast = new Map<string, MapRij["soort"]>();
  const kinderen = async (pad: string) => { const uit: Map_[] = []; let blad = await vraag<Blad<Map_>>(k, `${pad}?$select=id,displayName,childFolderCount,totalItemCount,unreadItemCount&$top=100`); for (;;) { uit.push(...(blad.value ?? [])); if (!blad["@odata.nextLink"]) return uit; blad = await vraag<Blad<Map_>>(k, blad["@odata.nextLink"]); } };
  const top = await kinderen(`${van(m)}/mailFolders`);
  // De namen verschillen per taal; Microsoft zegt zelf welke map de inbox is. Dat vragen we alleen als er een map bij kwam.
  if (top.some((f) => !er.has(f.id))) for (const [naam, waar] of Object.entries(VAST)) try { vast.set((await vraag<{ id: string }>(k, `${van(m)}/mailFolders/${naam}?$select=id`)).id, (waar as MapRij["soort"]) ?? "niet"); } catch (e) { if (!(e instanceof DaarWeg)) throw e; }
  const rij: { f: Map_; naam: string; soort: MapRij["soort"] }[] = top.map((f) => ({ f, naam: f.displayName ?? "Map", soort: er.get(f.id)?.soort ?? vast.get(f.id) ?? "map" }));
  const zet = db.prepare("INSERT INTO bedrijf_over_map (mens_id, extern, user_id, naam, soort) VALUES (?,?,?,?,?) ON CONFLICT(mens_id, extern) DO UPDATE SET naam = excluded.naam, soort = excluded.soort");
  const tel = new Map<string, string>();
  for (let x = rij.shift(); x; x = rij.shift()) {
    if (gezien.has(x.f.id) || gezien.size >= 2000) continue; gezien.add(x.f.id); tel.set(x.f.id, `${x.f.totalItemCount ?? ""}/${x.f.unreadItemCount ?? ""}`);
    zet.run(m.id, x.f.id, m.user_id, x.naam.slice(0, 200), x.soort);
    if (x.soort !== "niet" && x.f.childFolderCount) for (const f of await kinderen(`${van(m)}/mailFolders/${encodeURIComponent(x.f.id)}/childFolders`)) rij.push({ f, naam: x.soort === "inbox" ? f.displayName ?? "Map" : `${x.naam}/${f.displayName ?? "Map"}`, soort: "map" });
  }
  // Een map die daar weg is: wat eruit kwam staat hier, en wat nog niet binnen was is daar ook weg of staat in een andere map.
  for (const id of er.keys()) if (!gezien.has(id)) db.transaction(() => { db.prepare("DELETE FROM bedrijf_over_map WHERE mens_id = ? AND extern = ?").run(m.id, id); db.prepare("DELETE FROM bedrijf_over_mail WHERE mens_id = ? AND map = ?").run(m.id, id); })();
  // De inbox en verzonden mail altijd, een andere map als het aantal anders is, en alles eens per dag.
  return mappenVan(m).filter((f) => f.soort !== "niet" && (!f.vol || f.soort === "inbox" || f.soort === "sent" || f.tel !== tel.get(f.extern) || Date.now() - f.vol > DAG)).map((f) => Object.assign(f, { nieuw: tel.get(f.extern) ?? "" }));
}
const tijd = (s?: string) => { const t = Date.parse(s ?? ""); return Number.isFinite(t) ? t : null; };
const janee = (b?: boolean) => (b === undefined ? null : b ? 1 : 0);
function bewaar(m: Mens, map: string, l: Bericht[], vanaf: number) {
  const zet = db.prepare(`INSERT INTO bedrijf_over_mail (mens_id, extern, user_id, map, nr, verzonden, datum, gelezen, ster) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(mens_id, extern) DO UPDATE SET map = excluded.map, nr = COALESCE(excluded.nr, nr), gelezen = COALESCE(excluded.gelezen, gelezen), ster = COALESCE(excluded.ster, ster), keer = 0, opnieuw = 0, mis = NULL`);
  // Verplaatst: in de andere map staat het als nieuw. Alleen weg als het nog in deze map stond.
  const weg = db.prepare("DELETE FROM bedrijf_over_mail WHERE mens_id = ? AND extern = ? AND map = ?");
  db.transaction(() => { for (const b of l) {
    if (b["@removed"]) { weg.run(m.id, b.id, map); continue; }
    const datum = tijd(b.receivedDateTime); if (b.isDraft || (vanaf && datum !== null && datum < vanaf)) continue;
    zet.run(m.id, b.id, m.user_id, map, b.internetMessageId ?? null, tijd(b.sentDateTime), datum ?? Date.now(), janee(b.isRead), b.flag ? janee(b.flag.flagStatus === "flagged") : null);
  } })();
}
/** Geeft false als er nog bladen over zijn. */
async function leesMap(k: Koppeling, m: Mens, f: MapRij & { nieuw?: string }, vanaf: number, tot: number): Promise<boolean> {
  for (;;) {
    let b: Blad<Bericht>;
    try { b = await vraag(k, f.token ?? `${van(m)}/mailFolders/${encodeURIComponent(f.extern)}/messages/delta?${VELDEN}&$orderby=receivedDateTime%20desc`, KOP); } catch (e) {
      if (e instanceof DaarWeg) return true; // net weggegooid; de volgende keer staat hij niet meer in de lijst
      if (!(e instanceof Verlopen) || !f.token) throw e;
      zetMap(f, { token: null, vol: null }); continue;
    }
    if (mensVan(m.id)?.stand !== "bezig") return false;
    bewaar(m, f.extern, b.value ?? [], vanaf);
    const klaar = b["@odata.deltaLink"], token = b["@odata.nextLink"] ?? klaar ?? null;
    zetMap(f, { token, ...(klaar || !token ? { vol: Date.now(), tel: f.nieuw ?? "" } : {}) });
    if (klaar || !token) return true;
    await adem(); if (Date.now() > tot) return false;
  }
}

// ───────── Ophalen ─────────

class TeGroot extends Error { statusCode = 413; constructor() { super("Dit bericht is te groot om op te halen."); } }
async function haal(k: Koppeling, m: Mens, id: string): Promise<Buffer> {
  let r; try { r = await k.stroom(`${basis()}${van(m)}/messages/${encodeURIComponent(id)}/$value`, KOP); } catch (e) { throw netwerk(e, WIE); }
  if (r.status !== 200) weiger(r.status, await leesFout(r.inhoud), r.kop);
  const l: Buffer[] = []; let n = 0;
  for await (const s of r.inhoud) { n += (s as Buffer).length; if (n > MAX_BERICHT) throw new TeGroot(); l.push(s as Buffer); }
  return Buffer.concat(l);
}
const waar = (m: Mens, map: string): { folder: Folder; labels: string[] } | null => {
  const f = db.prepare("SELECT naam, soort FROM bedrijf_over_map WHERE mens_id = ? AND extern = ?").get(m.id, map) as Pick<MapRij, "naam" | "soort"> | undefined;
  return !f || f.soort === "niet" ? null : f.soort === "map" ? { folder: "archive", labels: [f.naam] } : { folder: f.soort, labels: [] };
};
interface Hier { id: number; folder: string; date: number }
const hier = (m: Mens, nr: string | null) => (nr ? db.prepare("SELECT id, folder, date FROM messages WHERE message_id = ? AND user_id = ?").get(nr, m.user_id) as Hier | undefined : undefined);
/** Het bericht is er al. Wat daar sindsdien gebeurde nemen we over, maar nooit iets wat hier gelezen of gemerkt is ongedaan maken. */
function bijwerken(h: Hier, r: MailRij, plek: { folder: Folder; labels: string[] }) {
  db.prepare("UPDATE messages SET is_read = MAX(is_read, ?), is_starred = MAX(is_starred, ?) WHERE id = ? AND (is_read < ? OR is_starred < ?)").run(r.gelezen ?? 0, r.ster ?? 0, h.id, r.gelezen ?? 0, r.ster ?? 0);
  if (h.folder === "inbox" && plek.folder !== "inbox") db.prepare("UPDATE messages SET folder = ?, labels = ? WHERE id = ?").run(plek.folder, JSON.stringify(plek.labels), h.id);
}
async function een(k: Koppeling, m: Mens, r: MailRij) {
  const af = db.prepare("DELETE FROM bedrijf_over_mail WHERE mens_id = ? AND extern = ?"), weg = () => { af.run(m.id, r.extern); }, plek = waar(m, r.map); if (!plek) return weg();
  try {
    // Bij een wijziging noemt Microsoft soms alleen wat er anders is.
    if (!r.nr) { const b = await vraag<Bericht>(k, `${van(m)}/messages/${encodeURIComponent(r.extern)}?${VELDEN}`, KOP); if (b.isDraft) return weg(); r = { ...r, nr: b.internetMessageId ?? null, verzonden: tijd(b.sentDateTime), datum: tijd(b.receivedDateTime) ?? r.datum, gelezen: r.gelezen ?? janee(b.isRead), ster: r.ster ?? janee(b.flag?.flagStatus === "flagged") }; }
    const er = hier(m, r.nr); if (er && r.verzonden !== null && Math.abs(er.date - r.verzonden) < 2000) { bijwerken(er, r, plek); return weg(); }
    const id = await storeRawMessage(await haal(k, m, r.extern), { userId: m.user_id!, folder: plek.folder, labels: plek.labels, isRead: !!r.gelezen, isStarred: !!r.ster, datum: r.datum, oud: true, ...(vers(r) ? { voor: "post" as const } : {}) });
    db.transaction(() => { if (id !== null) db.prepare("UPDATE bedrijf_over_mens SET gezet = gezet + 1 WHERE id = ?").run(m.id); else { const h = hier(m, r.nr); if (h) bijwerken(h, r, plek); } weg(); })();
  } catch (e) {
    if (e instanceof DaarWeg) return weg(); // daar intussen weggegooid
    if (isNotLeader(e) || e instanceof Later || storageFull(e) || [401, 503].includes((e as { statusCode?: number }).statusCode ?? 0)) throw e;
    // Dit ligt aan dit ene bericht: steeds langer wachten en intussen door met de rest.
    const keer = r.keer + 1; db.prepare("UPDATE bedrijf_over_mail SET keer = ?, opnieuw = ?, mis = ? WHERE mens_id = ? AND extern = ?").run(keer, keer >= KEREN ? NOOIT : Date.now() + MIN * 4 ** keer, zin(e), m.id, r.extern);
  }
}
async function haalOp(k: Koppeling, m: Mens, tot: number) {
  for (;;) {
    if (Date.now() > tot || !runtime.isLeader() || mensVan(m.id)?.stand !== "bezig") return;
    const l = db.prepare("SELECT * FROM bedrijf_over_mail WHERE mens_id = ? AND opnieuw <= ? ORDER BY datum DESC LIMIT 12").all(m.id, Date.now()) as MailRij[]; if (!l.length) return;
    const geenPlek = await eisServersStraks(OWNER_ID, PLEK).then(() => null, (e: unknown) => { if (e instanceof ServerVol) return e; throw e; }), nu = geenPlek ? l.filter(vers) : l;
    if (geenPlek && !nu.length) throw geenPlek;
    let mis: unknown; await samen(nu, async (r) => { if (mis) return; try { await een(k, m, r); } catch (e) { mis ??= e; } });
    if (mis) throw mis;
    await adem();
  }
}

/** Eén beurt voor één postvak. Het lezen van een grote mailbox krijgt hooguit de helft van de tijd, zodat er meteen al mail binnenkomt. */
export async function eenPostvak(k: Koppeling, m: Mens, o: { vanaf: number; duur: number }): Promise<void> {
  const begin = Date.now();
  try {
    if (begin - (m.gekeken ?? 0) >= ELKE) {
      let af = true; for (const f of await leesMappen(k, m)) { if (Date.now() > begin + o.duur / 2) { af = false; break; } if (!await leesMap(k, m, f, o.vanaf, begin + o.duur / 2)) { af = false; break; } await adem(); }
      if (af) zetMens(m.id, { gekeken: begin });
    }
    await haalOp(k, m, begin + o.duur);
    if (m.fout) zetMens(m.id, { fout: null });
  } catch (e) {
    if (isNotLeader(e)) throw e;
    const vol = storageFull(e), status = (e as { statusCode?: number }).statusCode; if (status === 401) throw e;
    // Zonder postvak valt er niets te lezen; de rest van deze persoon gaat gewoon door.
    if (e instanceof Niet) zetMens(m.id, { gekeken: begin });
    zetMens(m.id, { fout: e instanceof ServerVol ? e.message : vol ? "De opslag van deze persoon is vol. Geef meer ruimte of kies minder mail." : e instanceof Niet ? "Hier hoort geen postvak bij, of Microsoft laat het niet toe." : zin(e), wacht: Date.now() + (e instanceof ServerVol ? 15 * MIN : vol || e instanceof Niet ? 60 * MIN : e instanceof Later ? e.seconden * 1000 : ELKE) });
  }
}
