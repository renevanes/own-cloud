/**
 * Regels en pakketten van een aanbieder. Regels: per instelling van de cloud vrij laten, vooraf invullen of vastzetten, voor alle
 * klanten of voor één klantgroep (die gaat voor). Pakketten: welke onderdelen bij een bundel horen.
 *
 * Welke instellingen en onderdelen er zijn, vertellen de clouds zelf bij hun gezondheidsmelding (src/beleid/dienst.ts). Zo hoeft
 * hier niets bij als de cloud iets nieuws krijgt. Het antwoord op die melding bevat de regels; de cloud past ze zelf toe.
 */
import { isApart } from "../apart/index.js";
import crypto from "node:crypto";
import type { Ctx } from "../context.js";
import type { Db, OrderRow } from "../db.js";
import { UserError } from "../billing.js";

export interface Instelling { id: string; naam: string; uitleg: string; soort: "aan" | "getal" | "keuze"; standaard: unknown; keuzes?: [string | number | boolean, string][] }
export interface Onderdeel { id: string; naam: string; uitleg: string }
export interface Regel { stand: "voor" | "verplicht"; waarde: string | number | boolean }
type Regels = Record<string, Regel>;

export const regelTabellen = (db: Db) => db.exec(`
  CREATE TABLE IF NOT EXISTS klant_regels (groep_id TEXT PRIMARY KEY, regels TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS bundel_onderdelen (bundel TEXT PRIMARY KEY, zonder TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS cloud_kent (order_id TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE, kent TEXT NOT NULL, stand TEXT, at INTEGER NOT NULL);
`);

const lees = <T>(s: unknown, anders: T): T => { try { return JSON.parse(String(s)) ?? anders; } catch { return anders; } };

// ───────── Wat de clouds kennen ─────────

const ID = /^[a-z][a-z-]{1,39}$/, MAX = 100;
const tekst = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const kaal = (w: unknown): w is Regel["waarde"] => typeof w === "boolean" || (typeof w === "number" && Number.isFinite(w)) || (typeof w === "string" && w.length <= 80);

export function bewaarKent(ctx: Ctx, orderId: string, k: any, nu = Date.now()) {
  if (!k || typeof k !== "object") return;
  const rij = (x: unknown): any[] => (Array.isArray(x) ? x.slice(0, MAX).filter((i) => ID.test(String(i?.id ?? "")) && tekst(i.naam, 80)) : []);
  const instellingen = rij(k.instellingen).filter((i) => ["aan", "getal", "keuze"].includes(i.soort) && kaal(i.standaard)).map((i): Instelling => ({
    id: i.id, naam: tekst(i.naam, 80), uitleg: tekst(i.uitleg, 300), soort: i.soort, standaard: i.standaard,
    ...(Array.isArray(i.keuzes) ? { keuzes: i.keuzes.slice(0, 50).filter((x: any) => Array.isArray(x) && kaal(x[0])).map((x: any) => [x[0], tekst(x[1], 80)]) } : {}),
  }));
  const onderdelen = rij(k.onderdelen).map((o): Onderdeel => ({ id: o.id, naam: tekst(o.naam, 80), uitleg: tekst(o.uitleg, 300) }));
  ctx.db.prepare("INSERT INTO cloud_kent (order_id, kent, stand, at) VALUES (?, ?, ?, ?) ON CONFLICT(order_id) DO UPDATE SET kent = excluded.kent, stand = excluded.stand, at = excluded.at")
    .run(orderId, JSON.stringify({ instellingen, onderdelen }), k.stand ? tekst(k.stand, 64) : null, nu);
}

type Kent = { instellingen: Instelling[]; onderdelen: Onderdeel[] };
const LEEG: Kent = { instellingen: [], onderdelen: [] };
/** Wat er te kiezen valt. Verschillen clouds van versie, dan telt de omschrijving die de meeste melden: één cloud bepaalt niets voor de rest. */
export function catalogus(ctx: Ctx): Kent {
  const alle = (ctx.db.prepare("SELECT kent FROM cloud_kent ORDER BY at").pluck().all() as string[]).map((s) => lees(s, LEEG));
  const meeste = <T extends { id: string; naam: string }>(rijen: T[]): T[] => {
    const per = new Map<string, Map<string, { n: number; x: T }>>();
    for (const x of rijen) { const m = per.get(x.id) ?? per.set(x.id, new Map()).get(x.id)!, k = JSON.stringify(x), al = m.get(k); if (al) al.n++; else m.set(k, { n: 1, x }); }
    return [...per.values()].map((m) => [...m.values()].sort((a, b) => b.n - a.n)[0].x).sort((a, b) => a.naam.localeCompare(b.naam, "nl"));
  };
  return { instellingen: meeste(alle.flatMap((k) => k.instellingen)), onderdelen: meeste(alle.flatMap((k) => k.onderdelen)) };
}

// ───────── Regels ─────────

/** "" = alle klanten. */
export const regelsVan = (db: Db, groepId: string) => lees<Regels>(db.prepare("SELECT regels FROM klant_regels WHERE groep_id = ?").pluck().get(groepId), {});

export function zetRegel(ctx: Ctx, groepId: string, id: unknown, stand: unknown, waarde: unknown) {
  if (groepId && !ctx.db.prepare("SELECT 1 FROM klantgroepen WHERE id = ?").get(groepId)) throw new UserError(404, "Deze groep bestaat niet");
  const i = catalogus(ctx).instellingen.find((x) => x.id === id), r = regelsVan(ctx.db, groepId);
  if (!i) throw new UserError(400, "Geen enkele cloud kent deze instelling");
  if (stand === "vrij") delete r[i.id];
  else {
    if (stand !== "voor" && stand !== "verplicht") throw new UserError(400, "Kies vrij, vooraf ingevuld of vastgezet");
    const goed = i.keuzes ? i.keuzes.some(([k]) => k === waarde) : i.soort === "aan" ? typeof waarde === "boolean" : typeof waarde === "number" && Number.isFinite(waarde);
    if (!goed) throw new UserError(400, "Dit kan deze instelling niet zijn");
    r[i.id] = { stand, waarde: waarde as Regel["waarde"] };
  }
  ctx.db.prepare("INSERT INTO klant_regels (groep_id, regels) VALUES (?, ?) ON CONFLICT(groep_id) DO UPDATE SET regels = excluded.regels").run(groepId, JSON.stringify(r));
}
export const wisGroepRegels = (db: Db, groepId: string) => db.prepare("DELETE FROM klant_regels WHERE groep_id = ?").run(groepId);

// ───────── Pakketten ─────────

export const zonder = (db: Db, bundel: string) => lees<string[]>(db.prepare("SELECT zonder FROM bundel_onderdelen WHERE bundel = ?").pluck().get(bundel), []);
export function zetZonder(ctx: Ctx, bundel: string, lijst: unknown) {
  if (!ctx.cfg.bundles.some((b) => b.id === bundel)) throw new UserError(404, "Deze bundel bestaat niet");
  const kent = new Set(catalogus(ctx).onderdelen.map((o) => o.id)), nieuw = [...new Set(Array.isArray(lijst) ? lijst.map(String) : [])];
  if (nieuw.some((x) => !kent.has(x))) throw new UserError(400, "Dit onderdeel bestaat niet");
  ctx.db.prepare("INSERT INTO bundel_onderdelen (bundel, zonder) VALUES (?, ?) ON CONFLICT(bundel) DO UPDATE SET zonder = excluded.zonder").run(bundel, JSON.stringify(nieuw.sort()));
}
/** Voor wie een bundel kiest: wat er niet bij zit, met naam. */
export function nietErbij(ctx: Ctx, bundel: string): string[] {
  const weg = zonder(ctx.db, bundel);
  return weg.length ? catalogus(ctx).onderdelen.filter((o) => weg.includes(o.id)).map((o) => o.naam) : [];
}

// ───────── Voor één cloud ─────────

export function voorCloud(ctx: Ctx, o: Pick<OrderRow, "id" | "bundle">) {
  // Een cloud die van de klant zelf is, krijgt geen regels van de aanbieder.
  if (isApart(o)) return { instellingen: {}, onderdelen: {}, stand: "" };
  const groep = ctx.db.prepare("SELECT groep_id FROM klantgroep_clouds WHERE order_id = ?").pluck().get(o.id) as string | undefined;
  const instellingen = Object.fromEntries(Object.entries({ ...regelsVan(ctx.db, ""), ...(groep ? regelsVan(ctx.db, groep) : {}) }).sort(([a], [b]) => (a < b ? -1 : 1)));
  const onderdelen = Object.fromEntries(zonder(ctx.db, o.bundle).map((id) => [id, false]));
  return { instellingen, onderdelen, stand: crypto.createHash("sha256").update(JSON.stringify([instellingen, onderdelen])).digest("hex").slice(0, 16) };
}

/** Voor de pagina van een klant: wat er geldt en of zijn cloud het al heeft doorgevoerd. */
export function cloudRegels(ctx: Ctx, o: OrderRow) {
  const r = voorCloud(ctx, o), k = ctx.db.prepare("SELECT kent, stand FROM cloud_kent WHERE order_id = ?").get(o.id) as { kent: string; stand: string | null } | undefined;
  const hier = lees(k?.kent, LEEG), alles = catalogus(ctx), leeg = !Object.keys(r.instellingen).length && !Object.keys(r.onderdelen).length;
  const naamVan = (i: Instelling | undefined, w: unknown) => i?.keuzes?.find(([x]) => x === w)?.[1] ?? w;
  return {
    doorgevoerd: k?.stand === r.stand || (leeg && !k?.stand), kent: !!k,
    instellingen: Object.entries(r.instellingen).map(([id, x]) => { const i = alles.instellingen.find((y) => y.id === id); return { id, naam: i?.naam ?? id, stand: x.stand, waarde: naamVan(i, x.waarde), bekend: hier.instellingen.some((y) => y.id === id) }; }),
    zonder: Object.keys(r.onderdelen).map((id) => alles.onderdelen.find((x) => x.id === id)?.naam ?? id),
  };
}
