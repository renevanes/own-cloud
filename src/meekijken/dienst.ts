/** Vraagt de aanbieder van deze cloud wie de helper is. Zonder aanbieder, of zonder geldig bewijs, blijft een naam onbevestigd. */
import { request } from "../verkeer.js";

export interface Bevestigd { naam: string; bedrijf: string }
/** Alleen gezet in een cluster (main.ts). */
export const dienst: { vraag?: (bewijs: string) => Promise<Bevestigd | null> } = {};

/** `melding`: de instelling dienst_report, waarmee de cloud ook zijn gezondheid meldt. */
export async function vraagDienst(melding: string | undefined, bewijs: string): Promise<Bevestigd | null> {
  let r: { url: string; orderId: string; token: string };
  try { r = JSON.parse(melding ?? ""); } catch { return null; }
  if (!/^https?:\/\//.test(r.url ?? "") || !/^[A-Za-z0-9_-]{4,64}$/.test(r.orderId ?? "") || !/^[0-9a-f]{64}$/i.test(r.token ?? "")) return null;
  try {
    const res = await request(`${r.url.replace(/\/$/, "")}/v1/orders/${r.orderId}/helper`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Token ${r.token}` }, body: JSON.stringify({ bewijs }), headersTimeout: 10_000, bodyTimeout: 10_000,
    });
    const b = await res.body.json().catch(() => null) as Partial<Bevestigd> | null;
    const tekst = (s: unknown) => String(s ?? "").replace(/[\0-\x1f\x7f]/g, " ").trim().slice(0, 80);
    return res.statusCode === 200 && tekst(b?.naam) ? { naam: tekst(b!.naam), bedrijf: tekst(b!.bedrijf) } : null;
  } catch (e) { console.error("helper bevestigen:", (e as Error).message); return null; }
}
