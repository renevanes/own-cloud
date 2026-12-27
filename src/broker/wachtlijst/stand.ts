/** Wie er nu mag bestellen, en of iemand van de wachtlijst is toegelaten. Los van de rest, want het slot (gereed.ts) kijkt hiernaar. */
import type { Ctx } from "../context.js";
import { getSetting } from "../db.js";
import { getBrand, hostedDoc } from "../brand.js";

/** niemand: alleen medewerkers, om te proberen. wachtlijst: ook wie is toegelaten. iedereen: open voor allemaal. */
export type Wie = "niemand" | "wachtlijst" | "iedereen";
export const isWie = (v: unknown): v is Wie => v === "niemand" || v === "wachtlijst" || v === "iedereen";
export const echtGeld = (ctx: Ctx) => ctx.cfg.mollie.apiKey.startsWith("live_");

/** Met een proefsleutel van Mollie betaalt niemand echt: dan blijft het dicht, wat er ook is ingesteld. */
export function wieMagBestellen(ctx: Ctx): Wie {
  if (ctx.zonderSlot === true) return "iedereen";
  if (!echtGeld(ctx)) return "niemand";
  const s = getSetting<{ open: boolean; wie?: Wie }>(ctx.db, "bestellen");
  return s?.open === true ? "iedereen" : s?.wie === "wachtlijst" ? "wachtlijst" : "niemand";
}

export type Stand = "wacht" | "toegelaten" | "afgewezen";
export const standVan = (ctx: Ctx, email: string) => (ctx.db.prepare("SELECT stand FROM wachtlijst WHERE email = ?").get(email.toLowerCase()) as { stand: Stand } | undefined)?.stand ?? null;

export interface Instelling {
  /** Kunnen bezoekers zich nu inschrijven? */
  open: boolean;
  /** Stuurt de Dienst zelf mail naar mensen op de lijst? Uit, tot de aanbieder dat kiest: anders kan een vreemde andermans adres invullen. */
  mail: boolean;
  /** Zo lang blijft iemand op de lijst staan. */
  maanden: number;
}
export const getInstelling = (ctx: Ctx): Instelling => ({ open: false, mail: false, maanden: 12, ...getSetting<Partial<Instelling>>(ctx.db, "wachtlijst") });
export const magMailen = (ctx: Ctx) => getInstelling(ctx).mail && !!ctx.cfg.smtpUrl;

/** Wie gegevens vraagt, moet zeggen wie hij is en wat hij ermee doet (AVG artikel 13). Zonder deze drie gaat het formulier niet open. */
export function eisen(ctx: Ctx) {
  const b = getBrand(ctx);
  // Een eigen link kunnen we niet lezen; de verklaring die hier zelf staat wel: daar moet de wachtlijst in staan.
  const tekst = b.privacyUrl === hostedDoc(ctx, "privacy") ? (ctx.db.prepare("SELECT body FROM legal_docs WHERE kind = 'privacy' ORDER BY version DESC LIMIT 1").get() as { body: string } | undefined)?.body ?? "" : null;
  return { bedrijf: !!ctx.cfg.company.name, contact: !!b.contact.email, privacy: !!b.privacyUrl && (tekst === null || /wachtlijst|waiting list/i.test(tekst)) };
}
/** Mag iedereen al bestellen, dan is er niets om op te wachten. */
export const inschrijvenOpen = (ctx: Ctx) => getInstelling(ctx).open && Object.values(eisen(ctx)).every(Boolean) && wieMagBestellen(ctx) !== "iedereen";
export const wachtlijstUrl = (ctx: Ctx) => (inschrijvenOpen(ctx) ? `${ctx.cfg.publicUrl}/wachtlijst` : null);
