/**
 * Het aandeel van een wederverkoper per maand: een percentage van onze vergoeding (vergoeding.ts) op wat zijn klanten betaalden, min
 * wat terugging. Oude afspraken kunnen nog over de omzet gaan (excl. btw); dan staat er geen vergoeding bij.
 * Alleen een overzicht: de Dienst maakt nooit vanzelf geld over. Elke regel staat in de maand waarin hij gebeurde, zodat een
 * maand die al is afgerekend niet meer verandert.
 */
import type { Ctx } from "../context.js";
import { todayNl } from "../context.js";
import { UserError } from "../billing.js";
import { fromCents, toCents, vatSplit } from "../invoice.js";
import { aandeelIn, type Wederverkoper } from "./kern.js";
import { vergoedingVan } from "./vergoeding.js";

const maandVan = (ms: number) => todayNl(new Date(ms)).slice(0, 7);
export interface Regel { at: number; maand: string; orderId: string; domein: string; soort: "betaling" | "terugbetaald" | "teruggeboekt"; excl: string; vergoeding: string | null; onbekend: boolean; procent: number; deel: string }

export function regels(ctx: Ctx, w: Wederverkoper): Regel[] {
  const db = ctx.db, uit: Regel[] = [];
  // Een betaling telt voor wie de klant had op het moment van betalen.
  const pays = db.prepare(`SELECT p.id, p.order_id, p.amount, p.status, p.paid_at, o.domain FROM payments p JOIN orders o ON o.id = p.order_id
    JOIN wederverkoper_clouds c ON c.order_id = p.order_id AND c.wederverkoper_id = ? AND c.vanaf <= p.paid_at AND (c.tot IS NULL OR c.tot > p.paid_at)
    WHERE p.paid_at IS NOT NULL AND COALESCE(p.kind, 'first') IN ('first','recurring','settle')`).all(w.id) as { id: string; order_id: string; amount: string | null; status: string; paid_at: number; domain: string }[];
  for (const p of pays) {
    const { procent, over } = aandeelIn(db, w.id, maandVan(p.paid_at)), bedrag = toCents(p.amount ?? "0");
    const vergoeding = over === "vergoeding" ? vergoedingVan(ctx, p.id) : null, onbekend = over === "vergoeding" && vergoeding === null;
    const regel = (soort: Regel["soort"], at: number, cents: number) => {
      const excl = vatSplit(cents, ctx.cfg.vatPercent).excl, min = soort === "betaling" ? 1 : -1;
      // Gaat een deel terug, dan gaat hetzelfde deel van de vergoeding terug.
      const van = vergoeding === null ? null : bedrag ? Math.round((vergoeding * cents) / bedrag) : 0;
      uit.push({
        at, maand: maandVan(at), orderId: p.order_id, domein: p.domain, soort, excl: fromCents(min * excl), vergoeding: van === null ? null : fromCents(min * van),
        onbekend, procent, deel: fromCents(onbekend ? 0 : min * Math.round(((van ?? excl) * procent) / 100)),
      });
    };
    regel("betaling", p.paid_at, bedrag);
    let terug = 0;
    for (const r of db.prepare("SELECT amount, created_at FROM refunds WHERE payment_id = ? AND COALESCE(status, '') NOT IN ('failed','canceled') ORDER BY created_at").all(p.id) as { amount: string; created_at: number }[]) {
      terug += toCents(r.amount); regel("terugbetaald", r.created_at, toCents(r.amount));
    }
    if (p.status === "charged_back" && bedrag > terug) {
      const e = db.prepare("SELECT at FROM events WHERE order_id = ? AND kind = 'chargeback' AND detail LIKE ? ORDER BY id LIMIT 1").get(p.order_id, `%"${p.id}"%`) as { at: number } | undefined;
      regel("teruggeboekt", e?.at ?? p.paid_at, bedrag - terug);
    }
  }
  return uit.sort((a, b) => b.at - a.at);
}

export function afrekening(ctx: Ctx, w: Wederverkoper, now = Date.now()) {
  const alle = regels(ctx, w), nu = maandVan(now);
  const betaald = new Map((ctx.db.prepare("SELECT maand, bedrag, kenmerk, at FROM wederverkoper_uitbetaald WHERE wederverkoper_id = ?").all(w.id) as { maand: string; bedrag: string; kenmerk: string | null; at: number }[]).map((r) => [r.maand, r]));
  const maanden = [...new Set([nu, ...alle.map((r) => r.maand), ...betaald.keys()])].sort().reverse().map((maand) => {
    const van = alle.filter((r) => r.maand === maand), som = (k: "excl" | "vergoeding" | "deel") => fromCents(van.reduce((n, r) => n + toCents(r[k] ?? "0"), 0)), b = betaald.get(maand);
    return { maand, loopt: maand === nu, excl: som("excl"), vergoeding: van.some((r) => r.vergoeding !== null) ? som("vergoeding") : null, onbekend: van.some((r) => r.onbekend), deel: som("deel"), betaald: b ? { bedrag: b.bedrag, kenmerk: b.kenmerk, at: b.at } : null };
  });
  // Wat er nog staat: alle afgesloten maanden bij elkaar, min wat al betaald is. Zo telt een terugbetaling van later vanzelf mee.
  const open = maanden.reduce((n, m) => n + (m.loopt ? 0 : toCents(m.deel)) - (m.betaald ? toCents(m.betaald.bedrag) : 0), 0);
  return { maanden, open: fromCents(open) };
}

/** De Dienst heeft een maand zelf overgemaakt: alleen vastleggen. */
export function zetBetaald(ctx: Ctx, w: Wederverkoper, maand: string, kenmerk: unknown, staffId: string) {
  const m = afrekening(ctx, w).maanden.find((x) => x.maand === maand);
  if (!m || m.loopt) throw new UserError(400, "Alleen een maand die voorbij is kun je afrekenen");
  if (m.betaald) throw new UserError(409, "Deze maand is al afgerekend");
  if (m.onbekend) throw new UserError(409, "Van een server is de prijs nog niet ingevuld, dus de vergoeding is niet bekend. Vul die eerst in bij Kosten.");
  ctx.db.prepare("INSERT INTO wederverkoper_uitbetaald (wederverkoper_id, maand, bedrag, kenmerk, staff_id, at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(w.id, maand, m.deel, String(kenmerk ?? "").trim().slice(0, 80) || null, staffId, Date.now());
  return m.deel;
}

const veld = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
/** Voor de boekhouding: puntkomma's en komma's, zoals een Nederlands rekenprogramma het verwacht. */
export const csv = (rijen: Regel[]) => ["datum;domein;soort;bedrag excl. btw;vergoeding;percentage;aandeel",
  ...rijen.map((r) => [todayNl(new Date(r.at)), veld(r.domein), r.soort, r.excl.replace(".", ","), r.onbekend ? "onbekend" : (r.vergoeding ?? "").replace(".", ","), String(r.procent).replace(".", ","), r.deel.replace(".", ",")].join(";"))].join("\r\n") + "\r\n";
