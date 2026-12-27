/** Bij welke aanbieder deze cloud hoort, en met welke toegang. `melding` is de instelling dienst_report; daarmee meldt de cloud ook zijn gezondheid. */
export interface DienstAdres { url: string; orderId: string; token: string }
export function dienstAdres(melding: string | null | undefined): DienstAdres | null {
  let r: Partial<DienstAdres> | null; try { r = JSON.parse(melding || "null") as typeof r; } catch { return null; }
  return r && /^https?:\/\//.test(r.url ?? "") && /^[A-Za-z0-9_-]{4,64}$/.test(r.orderId ?? "") && /^[0-9a-f]{64}$/i.test(r.token ?? "") ? { url: r.url!.replace(/\/+$/, ""), orderId: r.orderId!, token: r.token! } : null;
}
