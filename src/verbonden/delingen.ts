/**
 * Wat een kennis in een andere cloud met iemand hier deelt, en het bijhouden daarvan.
 *
 * Zeg je ja, dan komt er hier een kopie: een agenda of lijst van de schaduw van die kennis, gewoon met jou gedeeld. Daardoor werken herinneringen,
 * zoeken, je telefoon en offline er meteen mee. Wijzig je iets, dan gaat dat terug; wijzigen jullie allebei tegelijk, dan wint de laatste.
 * Stopt het delen, dan gaat de kopie weg.
 *
 * Een map of bestand (soort "file") krijgt geen kopie: die blijft daar staan en is hier een bron bij Bestanden (daar.ts). Een album ook niet: dat
 * staat hier bij Foto's (albums.ts). `ding` blijft dan leeg.
 */
import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import { db } from "../db.js";
import { stopEen, zetEinde } from "../delen/einde.js";
import { erbij } from "../delen/erbij.js";
import { TABLE } from "../delen/toegang.js";
import { stopDelen } from "../delen/stoppen.js";
import { plaatsNieuw } from "../omgevingen/index.js";
import { allesIn, eenIn, maak, MAX_DINGEN, nagekeken, pasAan, wisKopie, type Hier } from "./dingen.js";
import { nette } from "./naam.js";
import { noemBron, wisBron, zorgBron } from "./daar.js";
import { zorgAlbum } from "./albums.js";
import { isKopie as gaatMee, mens, type Kopie, type Mens, type Soort } from "./schaduw.js";
import { sleutelGoed } from "./uit.js";
import { Daar, vraagMens } from "./vraag.js";

export interface Deling {
  id: string; mens_id: string; user_id: number; soort: Soort; extern: string; naam: string; rol: string; kleur: string | null; tot: number | null;
  stand: "open" | "ja" | "nee" | "weg"; verteld: number; ding: number | null; merk: string | null; gelukt: number | null; fout: string | null; gemaakt: number;
}
export const delingen = (m: Mens) => db.prepare("SELECT * FROM verbonden_delingen WHERE mens_id = ? ORDER BY gemaakt, id").all(m.id) as Deling[];
export const deling = (id: string) => db.prepare("SELECT * FROM verbonden_delingen WHERE id = ?").get(id) as Deling | undefined;
const zet = (d: Deling, v: Partial<Deling>) => { const n = (Object.keys(v) as (keyof Deling)[]).filter((k) => d[k] !== v[k]); if (n.length) db.prepare(`UPDATE verbonden_delingen SET ${n.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...n.map((k) => v[k]), d.id); Object.assign(d, v); };
/** Hiervan staat hier een kopie. */
const isKopie = (d: Deling): d is Deling & { soort: Kopie } => gaatMee(d.soort);
const OMG = { calendar: "agenda", tasklist: "takenlijst" } as const, KLEUR = /^#[0-9a-f]{6}$/i;
const kleurVan = (k: unknown) => (typeof k === "string" && KLEUR.test(k) ? k : null);
/** De deling hier, tussen de schaduw en wie ja zei. */
const hierGedeeld = (d: Deling, schaduw: number) => (d.ding === null ? undefined : db.prepare("SELECT id, status FROM resource_shares WHERE kind = ? AND resource_id = ? AND owner_id = ? AND member_id = ?").get(d.soort, d.ding, schaduw, d.user_id) as { id: string; status: string } | undefined);

// ───────── Uitnodiging en antwoord ─────────

/** Zoveel onbeantwoorde uitnodigingen kan één kennis hier hebben staan, en zoveel dingen kan hij delen. */
const MAX_OPEN = 20, MAX_DELEN = 200;
export const bijExtern = (m: Mens, extern: string) => db.prepare("SELECT * FROM verbonden_delingen WHERE mens_id = ? AND extern = ?").get(m.id, extern) as Deling | undefined;
/** Een kennis wil iets delen. Er gebeurt nog niets, tot iemand hier ja zegt. `null` = er staat al te veel open. */
export function nieuweDeling(m: Mens, soort: Soort, extern: string, over: { naam: string; kleur?: unknown; rol: string; tot: unknown }): Deling | null {
  const [open, alles] = db.prepare("SELECT COUNT(CASE WHEN stand = 'open' THEN 1 END), COUNT(*) FROM verbonden_delingen WHERE mens_id = ?").raw().get(m.id) as [number, number];
  if (open >= MAX_OPEN || alles >= MAX_DELEN) return null;
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO verbonden_delingen (id, mens_id, user_id, soort, extern, naam, rol, stand, gemaakt) VALUES (?,?,?,?,?,?,?,'open',?)").run(id, m.id, m.user_id, soort, extern, over.naam, over.rol, Date.now());
  const d = deling(id)!; zetOver(d, m, { ...over, kleur: over.kleur }); return d;
}

/** Uitnodigingen uit andere clouds, in dezelfde vorm als die uit je eigen cloud (/api/sharing). */
export const openUitnodigingen = (me: number) => (db.prepare("SELECT d.*, m.schaduw, u.name AS van FROM verbonden_delingen d JOIN verbonden_mensen m ON m.id = d.mens_id JOIN users u ON u.id = m.schaduw WHERE d.user_id = ? AND d.stand = 'open' ORDER BY d.gemaakt DESC").all(me) as (Deling & { schaduw: number; van: string })[])
  .map((d) => ({ id: `cloud:${d.id}`, kind: d.soort, resource_id: 0, owner_id: d.schaduw, member_id: me, role: d.rol, status: "invited", created: d.gemaakt, tot: d.tot, beheer: false, owner: d.van, name: d.naam }));

/** Mappen en bestanden: wat er al is en wat nog openstaat. */
export const aantalMappen = (me: number) => db.prepare("SELECT COUNT(*) FROM verbonden_delingen WHERE user_id = ? AND soort = 'file' AND stand IN ('open', 'ja')").pluck().get(me) as number;
/** `id` = "cloud:…". Geeft het nummer van de kennis, of null als de uitnodiging er niet meer is. */
export function antwoord(req: FastifyRequest, me: number, id: string, ja: boolean): string | null {
  const d = deling(id.replace(/^cloud:/, "")), m = d && mens(d.mens_id); if (!d || !m || d.user_id !== me || d.stand !== "open" || m.gestopt) return null;
  db.transaction(() => {
    if (!ja) return zet(d, { stand: "nee", verteld: 0 });
    // De andere cloud geeft de sleutel pas als hij weet dat er ja gezegd is; dan komt de map of het album erbij (werkBij).
    if (!isKopie(d)) { plaatsNieuw(req, me, "elders", d.id); return zet(d, { stand: "ja", verteld: 0, merk: null, fout: null }); }
    const nu = Date.now(), ding = Number((d.soort === "calendar" ? db.prepare("INSERT INTO calendars (name, color, user_id) VALUES (?,?,?)").run(d.naam, d.kleur ?? "#2f6db3", m.schaduw) : db.prepare("INSERT INTO task_lists (user_id, name, created) VALUES (?,?,?)").run(m.schaduw, d.naam, nu)).lastInsertRowid);
    stopDelen(d.soort, ding); // een nummer kan opnieuw gebruikt worden
    const share = crypto.randomUUID();
    db.prepare("INSERT INTO resource_shares (id, kind, resource_id, owner_id, member_id, role, status, created) VALUES (?,?,?,?,?,?,'accepted',?)").run(share, d.soort, ding, m.schaduw, me, d.rol, nu);
    zetEinde(share, d.tot); plaatsNieuw(req, me, OMG[d.soort], ding);
    zet(d, { stand: "ja", verteld: 0, ding, merk: null, fout: null });
  })();
  return m.id;
}
/** De kopie en alles wat we erover onthielden. */
export function ruimDeling(d: Deling) {
  wisBron(d.id);
  db.transaction(() => {
    if (d.ding !== null && vanSchaduw(d)) {
      if (d.soort === "tasklist") for (const h of db.prepare("SELECT id FROM tasks WHERE list_id = ?").pluck().all(d.ding) as number[]) wisKopie("tasklist", h);
      stopDelen(d.soort, d.ding); db.prepare(`DELETE FROM ${TABLE[d.soort]} WHERE id = ?`).run(d.ding);
    }
    db.prepare("DELETE FROM verbonden_dingen WHERE deling_id = ?").run(d.id); db.prepare("DELETE FROM verbonden_delingen WHERE id = ?").run(d.id);
  })();
}
/** Alleen opruimen wat echt van de schaduw is: een nummer kan intussen van een ander zijn. */
const vanSchaduw = (d: Deling) => { const m = mens(d.mens_id); return !!m && db.prepare(`SELECT 1 FROM ${TABLE[d.soort]} WHERE id = ? AND user_id = ?`).get(d.ding, m.schaduw) !== undefined; };

/** De kopie is hier weg: iemand stopte er zelf mee, of de einddatum is voorbij. */
export const isWeg = (d: Deling, m: Mens) => d.stand === "ja" && isKopie(d) && !hierGedeeld(d, m.schaduw);
/** Iemand hier wil een map, bestand of album niet meer zien. Geeft het nummer van de kennis, of null als dit er niet is. */
export function stop(me: number, id: string): string | null {
  const d = deling(id.replace(/^cloud:/, "")); if (!d || d.user_id !== me || d.stand !== "ja" || isKopie(d)) return null;
  zetWeg(d); wisBron(d.id, true); return d.mens_id;
}
export const zetWeg = (d: Deling) => zet(d, { stand: "weg", verteld: 0 });
export const zetVerteld = (d: Deling) => (d.stand === "ja" ? zet(d, { verteld: 1 }) : ruimDeling(d));
/** Staat delen met andere clouds uit, dan is de kopie even nergens te zien. */
export function pauzeer(m: Mens, aan: boolean) { db.prepare("UPDATE resource_shares SET status = ? WHERE owner_id = ? AND status = ?").run(aan ? "accepted" : "pauze", m.schaduw, aan ? "pauze" : "accepted"); }

/** Wat de andere cloud over de deling zelf vertelt: naam, kleur, wat je mag en tot wanneer. */
export function zetOver(d: Deling, m: Mens, over: { naam: string; kleur: unknown; rol: unknown; tot: unknown }) {
  const v = { naam: over.naam, kleur: kleurVan(over.kleur) ?? d.kleur, rol: over.rol === "write" ? "write" : "read", tot: Number.isSafeInteger(over.tot) ? over.tot as number : null };
  if (d.naam === v.naam && d.kleur === v.kleur && d.rol === v.rol && d.tot === v.tot) return;
  db.transaction(() => {
    zet(d, v); if (!isKopie(d)) return noemBron(d.id, v.naam);
    const s = hierGedeeld(d, m.schaduw); if (!s) return;
    if (d.soort === "calendar") db.prepare("UPDATE calendars SET name = ?, color = COALESCE(?, color) WHERE id = ?").run(v.naam, v.kleur, d.ding); else db.prepare("UPDATE task_lists SET name = ? WHERE id = ?").run(v.naam, d.ding);
    db.prepare("UPDATE resource_shares SET role = ? WHERE id = ?").run(v.rol, s.id); zetEinde(s.id, v.tot);
  })();
}

// ───────── Bijhouden ─────────

interface Staat { sleutel: string; ding: number | null; versie: string; hier: string }
interface Stuur { sleutel: string; basis: string | null; ding: Record<string, unknown> | null; hash: string; nr: number | null }
const PER_KEER = 100;
const staatVan = (d: Deling) => db.prepare("SELECT sleutel, ding, versie, hier FROM verbonden_dingen WHERE deling_id = ?").all(d.id) as Staat[];
const zetStaat = (d: Deling, s: Staat) => db.prepare("INSERT INTO verbonden_dingen (deling_id, sleutel, ding, versie, hier) VALUES (?,?,?,?,?) ON CONFLICT(deling_id, sleutel) DO UPDATE SET ding = excluded.ding, versie = excluded.versie, hier = excluded.hier").run(d.id, s.sleutel, s.ding, s.versie, s.hier);
const wisStaat = (d: Deling, sleutel: string) => db.prepare("DELETE FROM verbonden_dingen WHERE deling_id = ? AND sleutel = ?").run(d.id, sleutel);

/** Niet te veel dingen en niet te veel tekst in één verzoek. */
function porties(alles: Stuur[]): Stuur[][] {
  const uit: Stuur[][] = []; let n = 0;
  for (const s of alles) { const l = JSON.stringify(s.ding).length; if (!uit.length || uit.at(-1)!.length >= PER_KEER || n + l > 3_000_000) { uit.push([]); n = 0; } uit.at(-1)!.push(s); n += l; }
  return uit;
}

/** Is hier iets veranderd wat de andere cloud nog niet heeft? */
export function anders(d: Deling): boolean {
  if (d.ding === null || d.rol !== "write" || !isKopie(d)) return false;
  const staat = new Map(staatVan(d).map((s) => [s.ding, s])), hier = allesIn(d.soort, d.ding);
  return hier.length !== staat.size || hier.some((h) => staat.get(h.ding)?.hier !== h.hash);
}

/** Haalt op wat daar veranderde en stuurt wat hier veranderde. */
export async function werkBij(d: Deling, m: Mens) {
  const r = await vraagMens(m, `/ocm/met/${m.extern}/lijst`, { deling: d.extern, merk: d.merk });
  if (!isKopie(d)) {
    if (typeof r.naam !== "string" || typeof r.merk !== "string" || r.merk.length > 100) throw new Daar("De andere cloud geeft nu geen goed antwoord");
    if (deling(d.id)?.stand !== "ja") return; // intussen gestopt
    zetOver(d, m, { ...r, naam: nette(r.naam, 120, d.naam) }); if (d.soort === "album") zorgAlbum(d, m, r); else zorgBron(d, m, r.toegang, r.merk !== d.merk);
    const nu = Date.now(); zet(d, { merk: r.merk, fout: null, ...(nu - (d.gelukt ?? 0) > 36e5 ? { gelukt: nu } : {}) }); return;
  }
  if (typeof r.naam !== "string" || typeof r.merk !== "string" || (!r.zelfde && !(Array.isArray(r.dingen) && r.dingen.length <= MAX_DINGEN && r.dingen.every((x: unknown) => Array.isArray(x) && sleutelGoed(x[0]) && typeof x[1] === "string" && x[1].length <= 100)))) throw new Daar("De andere cloud geeft nu geen goed antwoord");
  if (!hierGedeeld(d, m.schaduw)) return; // intussen gestopt
  zetOver(d, m, { ...r, naam: r.naam.slice(0, 120) || d.naam });
  const plek = d.ding!, mag = d.rol === "write", staat = staatVan(d), daar = new Map<string, string>(r.zelfde ? staat.filter((s) => s.versie).map((s) => [s.sleutel, s.versie]) : r.dingen);
  const lokaal = new Map(allesIn(d.soort, plek).map((h) => [h.ding, h])), bekend = new Set<number>(), eerste = d.gelukt === null;
  const haal: string[] = [], stuur: Stuur[] = [], leg = (sleutel: string, basis: string | null, h: Hier | null) => stuur.push({ sleutel, basis, ding: h && eenIn(d.soort, plek, h.ding)!.inhoud, hash: h?.hash ?? "", nr: h?.ding ?? null });

  db.transaction(() => {
    for (const s of staat) {
      const h = s.ding === null ? undefined : lokaal.get(s.ding), v = daar.get(s.sleutel); if (h) bekend.add(h.ding);
      const hierAnders = !!h && h.hash !== s.hier;
      if (v === undefined) { // daar weg, of daar nog nooit aangekomen
        if (h && mag && hierAnders) leg(s.sleutel, null, h);
        else { if (h) wisKopie(d.soort, h.ding); wisStaat(d, s.sleutel); }
      } else if (v !== s.versie || (!mag && (hierAnders || !h))) haal.push(s.sleutel);
      else if (!h) leg(s.sleutel, v, null);
      else if (hierAnders) leg(s.sleutel, v, h);
      daar.delete(s.sleutel);
    }
    haal.push(...daar.keys());
    for (const h of lokaal.values()) if (!bekend.has(h.ding)) {
      if (!mag) { wisKopie(d.soort, h.ding); continue; }
      const zelfde = d.soort === "calendar" && !staat.some((s) => s.sleutel === h.naam);
      if (zelfde && daar.has(h.naam)) { zetStaat(d, { sleutel: h.naam, ding: h.ding, versie: "", hier: "" }); continue; } // aan beide kanten ingelezen: één afspraak
      const sleutel = zelfde ? h.naam : crypto.randomUUID();
      zetStaat(d, { sleutel, ding: h.ding, versie: "", hier: "" }); leg(sleutel, null, h);
    }
  })();

  let over = false, mis = 0; const nieuw: number[] = [];
  haal.sort((a, b) => Number(a.includes("#")) - Number(b.includes("#"))); // eerst een reeks, dan de losse keren
  for (let i = 0; i < haal.length;) {
    const deel = haal.slice(i, i + PER_KEER), a = await vraagMens(m, `/ocm/met/${m.extern}/stukken`, { deling: d.extern, sleutels: deel });
    if (!Array.isArray(a.dingen) || !a.dingen.length || a.dingen.length > deel.length) throw new Daar("De andere cloud geeft nu geen goed antwoord");
    db.transaction(() => {
      if (!hierGedeeld(d, m.schaduw)) return;
      a.dingen.forEach((x: any, n: number) => {
        if (x?.sleutel !== deel[n]) throw new Daar("De andere cloud geeft nu geen goed antwoord");
        if (x.weg) return; // net daar weggegaan: de volgende keer
        const s = db.prepare("SELECT sleutel, ding, versie, hier FROM verbonden_dingen WHERE deling_id = ? AND sleutel = ?").get(d.id, x.sleutel) as Staat | undefined, h = s?.ding != null ? eenIn(d.soort, plek, s.ding) : undefined;
        // Allebei gewijzigd: de laatste wint.
        if (h && mag && h.hash !== s!.hier && h.updated > (Number(x.gewijzigd) || 0)) { stuur.push({ sleutel: x.sleutel, basis: String(x.versie), ding: h.inhoud, hash: h.hash, nr: h.ding }); return; }
        const schoon = nagekeken(d.soort, x.ding, h?.inhoud); if (!schoon || typeof x.versie !== "string" || x.versie.length > 100) { mis++; return; }
        let ding = h?.ding; if (ding === undefined) { ding = maak(d.soort, plek, x.sleutel, schoon); nieuw.push(ding); } else pasAan(d.soort, ding, schoon);
        zetStaat(d, { sleutel: x.sleutel, ding, versie: x.versie, hier: eenIn(d.soort, plek, ding)!.hash });
      });
    })();
    i += a.dingen.length;
  }
  for (const deel of porties(stuur)) {
    const a = await vraagMens(m, `/ocm/met/${m.extern}/wijzig`, { deling: d.extern, dingen: deel.map(({ sleutel, basis, ding }) => ({ sleutel, basis, ding })) });
    if (!Array.isArray(a.dingen) || a.dingen.length !== deel.length) throw new Daar("De andere cloud geeft nu geen goed antwoord");
    db.transaction(() => deel.forEach((s, n) => {
      const x = a.dingen[n]; if (!deling(d.id)) return;
      if (typeof x?.versie === "string" && x.versie.length <= 100) zetStaat(d, { sleutel: s.sleutel, ding: s.nr, versie: x.versie, hier: s.hash });
      else if (x?.weg) { if (s.ding === null) wisStaat(d, s.sleutel); }
      else if (x?.mis) { // daar niet aangenomen: hier komt terug wat daar staat
        mis++; if (s.basis !== null) zetStaat(d, { sleutel: s.sleutel, ding: s.nr, versie: "", hier: s.hash }); over = true;
      } else over = true; // intussen daar ook gewijzigd: de volgende keer weer
    }))();
  }
  if (!eerste) erbij(d.soort, plek, nieuw, m.schaduw);
  // Pas als alles gelijk is mag de volgende keer met één korte vraag. Het tijdstip schrijven we hooguit eens per uur op.
  const nu = Date.now(); zet(d, { merk: over || stuur.length ? null : r.merk, fout: mis ? "Niet alles kon worden overgenomen" : null, ...(nu - (d.gelukt ?? 0) > 36e5 ? { gelukt: nu } : {}) });
  return over;
}
export const zetFout = (d: Deling, tekst: string | null) => zet(d, { fout: tekst });
