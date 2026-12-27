/**
 * Een bedrijf overzetten met de aanmelding van je aanbieder (src/broker/microsoft.ts). De beheerder logt één keer in bij Microsoft en geeft akkoord;
 * de aanbieder onthoudt dat dat bedrijf bij deze cloud hoort en haalt daarna steeds een toegang van een uur. Wat er gelezen wordt komt nooit bij
 * de aanbieder langs: dat haalt deze cloud zelf bij Microsoft op.
 */
import { dienstAdres } from "../cluster/dienstadres.js";
import { runtime } from "../cluster/runtime.js";
import { getSetting, setSetting } from "../db.js";
import { fout } from "../koppelingen/basis.js";
import { request } from "../verkeer.js";

export const BEDRIJF_OVER = "bedrijf-over-v1";
const KNOP = "dienst_microsoft", LOS = "bedrijfover_loslaten";

/** Bij elke gezondheidsmelding zegt de aanbieder of dit kan, en waar zijn privacytekst staat. */
export function onthoudMicrosoft(antwoord: unknown): void {
  const p = (antwoord as { microsoft?: { privacy?: unknown } } | null)?.microsoft?.privacy, nu = typeof p === "string" && /^https:\/\/[^\s<>"']{3,500}$/.test(p) ? p : "";
  if ((getSetting(KNOP) || "") !== nu) setSetting(KNOP, nu);
}
export function viaAanbieder(): { privacy: string } | null {
  const privacy = dienstAdres(getSetting("dienst_report")) && !runtime.featureMissing(BEDRIJF_OVER) && getSetting(KNOP);
  return privacy ? { privacy } : null;
}
export async function vraagDienst(wat: "begin" | "afronden" | "toegang" | "weg", inhoud: Record<string, string> = {}): Promise<{ status: number; b: Record<string, unknown> }> {
  const r = dienstAdres(getSetting("dienst_report")); if (!r) throw Object.assign(fout("Dit ging via je aanbieder, en die heeft deze cloud niet meer. Begin opnieuw.", 401), { pakket: 401 });
  try {
    const res = await request(`${r.url}/v1/orders/${r.orderId}/microsoft/${wat}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Token ${r.token}` }, body: JSON.stringify(inhoud), headersTimeout: 25_000, bodyTimeout: 15_000 });
    return { status: res.statusCode, b: (await res.body.json().catch(() => null) ?? {}) as Record<string, unknown> };
  } catch (e) { console.error("bedrijf overzetten via de aanbieder:", (e as Error).message); return { status: 502, b: {} }; }
}
/** Klaar of gestopt: de aanbieder mag er dan ook niet meer bij kunnen. Lukt het nu niet, dan blijft het staan tot het wel lukt. */
let straks = 0;
export async function laatLos(nieuw = false): Promise<void> {
  if (nieuw) setSetting(LOS, "1"); else if (getSetting(LOS) !== "1" || Date.now() < straks) return;
  straks = Date.now() + 10 * 60_000;
  try { const { status } = await vraagDienst("weg"); if (status < 300 || status === 403 || status === 404) setSetting(LOS, ""); } catch { setSetting(LOS, ""); /* er is geen aanbieder meer */ }
}
/** Er is intussen opnieuw akkoord gegeven: niet alsnog loslaten. */
export const houdVast = () => { if (getSetting(LOS) === "1") setSetting(LOS, ""); };
