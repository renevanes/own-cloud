/**
 * Inloggen bij Google met de aanmelding van je aanbieder. Google laat alleen apps toe die daar zijn aangemeld en goedgekeurd, met een geheim dat
 * niet in openbare code mag staan en één vast adres om op terug te komen. Dat heeft je aanbieder (src/broker/google.ts), niet elke cloud. De
 * cloud vraagt hem daarom om het adres bij Google, en laat hem zijn geheim toevoegen aan de vraag om toegang. De toegang zelf staat alleen hier,
 * op slot bij de koppeling (`_via: "dienst"`). Wie een code onderweg te pakken krijgt heeft er niets aan zonder het bewijs dat deze cloud houdt.
 */
import crypto from "node:crypto";
import { dienstAdres } from "../cluster/dienstadres.js";
import { runtime } from "../cluster/runtime.js";
import { getSetting, setSetting } from "../db.js";
import { request } from "../verkeer.js";
import { fout, type Dienst, type Velden } from "./basis.js";

export const KNOP_FEATURE = "google-knop-v1", KNOP = "dienst_google";
export const viaDienst = (v: Velden) => v._via === "dienst";

/** Bij elke gezondheidsmelding zegt de aanbieder of de knop open is, en waar zijn privacytekst staat. Een oudere Dienst zegt niets: dan is hij dicht. */
export function onthoudKnop(antwoord: unknown): void {
  const p = (antwoord as { google?: { privacy?: unknown } } | null)?.google?.privacy, nu = typeof p === "string" && /^https:\/\/[^\s<>"']{3,500}$/.test(p) ? p : "";
  if ((getSetting(KNOP) || "") !== nu) setSetting(KNOP, nu);
}
/** Kan deze dienst met de aanmelding van je aanbieder? Dan staat hier waar zijn privacytekst staat. */
export function knopVoor(d: Dienst): { privacy: string } | null {
  const privacy = d.knop && dienstAdres(getSetting("dienst_report")) && !runtime.featureMissing(KNOP_FEATURE) && getSetting(KNOP);
  return privacy ? { privacy } : null;
}

async function vraag(wat: string, inhoud: Record<string, string>): Promise<{ status: number; b: Record<string, unknown> }> {
  const r = dienstAdres(getSetting("dienst_report")); if (!r) throw fout("Inloggen bij Google ging via je aanbieder, en die heeft deze cloud niet meer. Verwijder de koppeling en koppel opnieuw.");
  try {
    const res = await request(`${r.url}/v1/orders/${r.orderId}/google/${wat}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Token ${r.token}` }, body: JSON.stringify(inhoud), headersTimeout: 25_000, bodyTimeout: 15_000 });
    return { status: res.statusCode, b: (await res.body.json().catch(() => null) ?? {}) as Record<string, unknown> };
  } catch (e) { console.error("inloggen via de aanbieder:", (e as Error).message); return { status: 502, b: {} }; }
}
const DICHT = "Inloggen bij Google kan nu niet via je aanbieder. Probeer het later opnieuw.";

/** Het adres bij Google. `staat` hoort bij deze poging; het bewijs blijft hier. */
export async function beginViaDienst(staat: string): Promise<{ adres: string; bewijs: string }> {
  const bewijs = crypto.randomBytes(48).toString("base64url"), { status, b } = await vraag("begin", { staat, bewijs: crypto.createHash("sha256").update(bewijs).digest("base64url") });
  if (status !== 200 || typeof b.adres !== "string") throw fout(DICHT, 502);
  return { adres: b.adres, bewijs };
}
/** Wat Google antwoordde. Kan de aanbieder zelf niet, dan is de aanmelding nog goed: later opnieuw. */
export async function toegangViaDienst(wat: Record<string, string>): Promise<{ status: number; tekst: string }> {
  const { status, b } = await vraag("toegang", wat);
  if (status !== 200 || typeof b.status !== "number") throw fout(DICHT, 502);
  return { status: b.status, tekst: JSON.stringify(b.antwoord ?? {}) };
}
