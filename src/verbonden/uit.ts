/**
 * Wat iemand hier met een kennis in een andere cloud deelt. De andere cloud komt het halen en legt wijzigingen terug; bij elk verzoek kijken we
 * opnieuw in `resource_shares` of het nog mag, dus intrekken werkt meteen.
 */
import crypto from "node:crypto";
import { db } from "../db.js";
import { zetEinde } from "../delen/einde.js";
import { erbij } from "../delen/erbij.js";
import { resourceAccess, TABLE } from "../delen/toegang.js";
import { meld } from "../meldingen/index.js";
import { standVan } from "../stand.js";
import { uitTeam } from "../taken/team.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { getUser } from "../users.js";
import { allesIn, eenIn, gooiWeg, maak, MAX_DINGEN, metGasten, nagekeken, pasAan } from "./dingen.js";
import { overAlbum } from "./fotos.js";
import { versieVan } from "./mappen.js";
import { isKopie as gaatMee, kanNaarCloud, type Kopie, type Mens, type Soort } from "./schaduw.js";
import { toegangTot } from "./slot.js";

export const ONDERDEEL = { calendar: "agenda", tasklist: "taken", file: "bestanden", album: "fotos" } as const;
export interface Deel<S extends Soort = Soort> { id: string; kind: S; resource_id: number; owner_id: number; member_id: number; role: string; status: string }
/** Hiervan heeft de ander een kopie. Een map of bestand gaat langs mappen.ts, een album langs fotos.ts. */
export const isKopie = (d: Deel): d is Deel<Kopie> => gaatMee(d.kind);
/** Zoveel dingen gaan er hooguit in één verzoek, en zoveel tekst in één antwoord. */
export const PER_KEER = 200;
const MAX_ANTWOORD = 4_000_000;

export const deelVan = (m: Mens, id: unknown) => (typeof id === "string" ? db.prepare("SELECT * FROM resource_shares WHERE id = ? AND member_id = ?").get(id, m.schaduw) as Deel | undefined : undefined);
/** Hoe het heet en wat de ander ermee mag; een agenda die iets volgt kan niemand wijzigen. */
export function overDeel(m: Mens, d: Deel) {
  const r = db.prepare(`SELECT name AS naam, ${d.kind === "calendar" ? "color" : "NULL"} AS kleur FROM ${TABLE[d.kind]} WHERE id = ?`).get(d.resource_id) as { naam: string; kleur: string | null } | undefined;
  const tot = (db.prepare("SELECT tot FROM deling_einde WHERE deling_id = ?").pluck().get(d.id) as number | undefined) ?? null;
  const volgt = d.kind === "calendar" && !!db.prepare("SELECT 1 FROM agenda_volgen WHERE calendar_id = ?").get(d.resource_id);
  return r && { naam: r.naam, kleur: r.kleur, rol: d.role === "write" && !volgt ? "write" : "read", tot };
}

/** Meteen, en niet pas bij de volgende ronde: verandert iemand hier vlak daarna de rechten, dan telt dit ja nog (werk in nextcloud.ts). */
function onthoudJa(m: Mens, d: Deel) {
  const er = db.prepare("SELECT verteld FROM verbonden_uit WHERE share_id = ?").pluck().get(d.id) as string | undefined;
  if (er) zetVerteld(m, d.id, d.kind, JSON.stringify([(JSON.parse(er) as unknown[])[0], "aan"]));
}
/** De andere kant zei ja of nee tegen een uitnodiging, of doet niet meer mee. */
export function antwoordDaar(m: Mens, id: unknown, ja: boolean): boolean {
  const d = deelVan(m, id); if (!d) return false;
  if (ja && d.status !== "invited") return d.status === "accepted";
  if (!ja && d.status === "declined") return true;
  db.transaction(() => {
    db.prepare("UPDATE resource_shares SET status = ? WHERE id = ?").run(ja ? "accepted" : "declined", d.id);
    if (d.kind === "tasklist") uitTeam(d.resource_id, m.schaduw);
    if (ja) onthoudJa(m, d);
    if (!ja) { zetEinde(d.id, null); db.prepare("DELETE FROM verbonden_dingen WHERE deling_id = ?").run(d.id); }
  })();
  const taal = taalVoor(m.user_id), naam = getUser(m.schaduw)?.name ?? m.naam;
  meld(m.user_id, "delen.clouds", { vertaald: true, titel: vertaalBericht(taal, ja ? `${naam} doet mee` : `${naam} doet niet mee`, { los: true }), tekst: overDeel(m, d)?.naam ?? "" });
  return true;
}

// ───────── Lezen en terugleggen ─────────

/** Wat hier uit de andere cloud kwam heet zoals het daar heet. */
const namen = (d: Deel<Kopie>) => new Map((db.prepare("SELECT sleutel, ding FROM verbonden_dingen WHERE deling_id = ?").all(d.id) as { sleutel: string; ding: number }[]).map((r) => [r.ding, r.sleutel]));
const mis = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });

export function lijst(m: Mens, d: Deel<Kopie>, merk: unknown) {
  const over = overDeel(m, d)!, nu = crypto.createHash("sha256").update(JSON.stringify([over, standVan(m.schaduw)[ONDERDEEL[d.kind]], db.prepare("SELECT COUNT(*) FROM verbonden_dingen WHERE deling_id = ?").pluck().get(d.id)])).digest("base64url").slice(0, 22);
  if (merk === nu) return { ...over, merk: nu, zelfde: true };
  const alles = allesIn(d.kind, d.resource_id), heet = namen(d);
  if (alles.length > MAX_DINGEN) throw mis(413, "Hier staat te veel in om met een andere cloud te delen");
  return { ...over, merk: nu, dingen: alles.map((h) => [heet.get(h.ding) ?? h.naam, h.hash]) };
}
/** Van een map, bestand of album: waar het staat, en of er iets in veranderde. De inhoud haalt de andere cloud zelf op (mappen.ts, fotos.ts). */
export function plek(m: Mens, d: Deel) {
  const over = overDeel(m, d)!, a = d.kind === "album" ? overAlbum(d.resource_id) : null;
  return { ...over, merk: crypto.createHash("sha256").update(JSON.stringify([over, a?.versie ?? versieVan(d.resource_id)])).digest("base64url").slice(0, 22), toegang: toegangTot(m, d), ...(a ? { aantal: a.aantal, omslag: a.omslag } : {}) };
}
/** Welk ding hoort er bij deze naam? Alleen binnen wat er gedeeld is. */
function vind(d: Deel<Kopie>, sleutel: string) {
  const r = db.prepare("SELECT ding FROM verbonden_dingen WHERE deling_id = ? AND sleutel = ?").pluck().get(d.id, sleutel) as number | undefined;
  if (r !== undefined) return eenIn(d.kind, d.resource_id, r);
  const ding = d.kind === "calendar" ? db.prepare("SELECT id FROM events WHERE uid = ? AND calendar_id = ?").pluck().get(sleutel, d.resource_id) as number | undefined : Number(/^taak-(\d{1,15})$/.exec(sleutel)?.[1]);
  const h = ding ? eenIn(d.kind, d.resource_id, ding) : undefined;
  // Heeft dit ding een andere naam gekregen, dan is het niet wat de ander bedoelt.
  return h && !db.prepare("SELECT 1 FROM verbonden_dingen WHERE deling_id = ? AND ding = ?").get(d.id, h.ding) ? h : undefined;
}
export const sleutelGoed = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 500 && !/[\0-\x1f]/.test(s);

export function stukken(d: Deel<Kopie>, sleutels: unknown) {
  if (!Array.isArray(sleutels) || sleutels.length > PER_KEER || !sleutels.every(sleutelGoed)) throw mis(400, "Dit verzoek klopt niet");
  const dingen: object[] = []; let n = 0;
  for (const sleutel of sleutels) {
    const h = vind(d, sleutel), stuk = h ? { sleutel, versie: h.hash, gewijzigd: h.updated, ding: h.inhoud } : { sleutel, weg: true };
    n += JSON.stringify(stuk).length; if (dingen.length && n > MAX_ANTWOORD) break; // de rest vraagt de ander opnieuw
    dingen.push(stuk);
  }
  return { dingen };
}

export function wijzig(m: Mens, d: Deel<Kopie>, dingen: unknown) {
  if (!Array.isArray(dingen) || dingen.length > PER_KEER) throw mis(400, "Dit verzoek klopt niet");
  if (!resourceAccess(d.kind, d.resource_id, m.schaduw, true)) throw mis(403, "Je mag dit alleen bekijken");
  const nieuw: number[] = [], bij = db.prepare("INSERT INTO verbonden_dingen (deling_id, sleutel, ding) VALUES (?,?,?) ON CONFLICT(deling_id, sleutel) DO UPDATE SET ding = excluded.ding");
  let aantal = db.prepare(`SELECT COUNT(*) FROM ${d.kind === "calendar" ? "events WHERE calendar_id" : "tasks WHERE deleted_at IS NULL AND list_id"} = ?`).pluck().get(d.resource_id) as number;
  const een = (x: any): object => {
    const sleutel = x?.sleutel; if (!sleutelGoed(sleutel)) return { sleutel: "", mis: true };
    const h = vind(d, sleutel), basis = x.basis ?? null;
    if ((h?.hash ?? null) !== basis) {
      if (!h && x.ding === null) return { sleutel, weg: true }; // al weg
      // Dezelfde wijziging nog eens, omdat het antwoord de vorige keer niet aankwam.
      if (h && x.ding && typeof x.ding === "object") { const r = nagekeken(d.kind, x.ding, h.inhoud); if (r && Object.entries(r).every(([k, v]) => h.inhoud[k] === v)) return { sleutel, versie: h.hash }; }
      return { sleutel, botst: true };
    }
    if (h && metGasten(d.kind, h.ding)) return { sleutel, mis: true };
    if (x.ding === null) { if (h) gooiWeg(d.kind, h.ding); return { sleutel, weg: true }; }
    const schoon = nagekeken(d.kind, x.ding, h?.inhoud); if (!schoon || (!h && aantal >= MAX_DINGEN)) return { sleutel, mis: true };
    let ding: number;
    if (h) { ding = h.ding; pasAan(d.kind, ding, schoon); } else { ding = maak(d.kind, d.resource_id, sleutel, schoon); bij.run(d.id, sleutel, ding); nieuw.push(ding); aantal++; }
    return { sleutel, versie: eenIn(d.kind, d.resource_id, ding)!.hash };
  };
  // Een ding dat niet lukt (een ruimte die dan al bezet is) houdt de rest niet tegen.
  const uit = db.transaction(() => dingen.map((x) => { try { return db.transaction(() => een(x))(); } catch (e) { if (((e as { statusCode?: number }).statusCode ?? 500) >= 500) throw e; return { sleutel: x?.sleutel, mis: true }; } }))();
  erbij(d.kind, d.resource_id, nieuw, m.schaduw);
  return { dingen: uit };
}

/** Hiervoor is de andere cloud nog te oud. We proberen het vanzelf opnieuw; na een herstart hier meteen. */
export const teNieuw = new Set<string>();
/** Wat de andere cloud over deze delingen hoort te weten, en nog niet weet. */
export function teVertellen(m: Mens): { deel: Deel | null; id: string; soort: Soort; tekst: string; /** Wat hij de vorige keer hoorde. */ was?: string }[] {
  const verteld = new Map((db.prepare("SELECT share_id, soort, verteld FROM verbonden_uit WHERE mens_id = ?").all(m.id) as { share_id: string; soort: Soort; verteld: string }[]).map((r) => [r.share_id, r])), uit: ReturnType<typeof teVertellen> = [];
  for (const d of db.prepare("SELECT * FROM resource_shares WHERE member_id = ?").all(m.schaduw) as Deel[]) {
    if (!kanNaarCloud(d.kind)) continue;
    const er = verteld.get(d.id); verteld.delete(d.id);
    if (d.status === "declined") { if (er) db.prepare("DELETE FROM verbonden_uit WHERE share_id = ?").run(d.id); continue; }
    const over = overDeel(m, d); if (!over) continue;
    // Opnieuw uitgenodigd na een nee telt ook als nieuws.
    const tekst = JSON.stringify([over, d.status === "invited" ? "open" : "aan"]);
    if (!er || (er.verteld !== tekst && !(d.status !== "invited" && er.verteld === JSON.stringify([over, "open"])))) uit.push({ deel: d, id: d.id, soort: d.kind, tekst, was: er?.verteld });
    else if (er.verteld !== tekst) zetVerteld(m, d.id, d.kind, tekst);
  }
  for (const [id, r] of verteld) uit.push({ deel: null, id, soort: r.soort, tekst: "" });
  return uit;
}
export function zetVerteld(m: Mens, id: string, soort: Soort, tekst: string) {
  if (tekst) db.prepare("INSERT INTO verbonden_uit (share_id, mens_id, soort, verteld) VALUES (?,?,?,?) ON CONFLICT(share_id) DO UPDATE SET verteld = excluded.verteld").run(id, m.id, soort, tekst);
  else db.transaction(() => { db.prepare("DELETE FROM verbonden_uit WHERE share_id = ?").run(id); db.prepare("DELETE FROM verbonden_dingen WHERE deling_id = ?").run(id); })();
}
