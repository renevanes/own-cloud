/**
 * Eén vraag aan een aanbieder van buiten, met de fout die daarbij hoort.
 *
 * Aanbieders staan een beperkt aantal vragen toe (BROKER.md, "Grenzen bij aanbieders"). Zegt er een "te veel" (429), dan wacht iedereen die
 * hem nodig heeft zo lang als hij vraagt; duurt dat te lang, dan hoort de vrager het meteen, met hoelang. Antwoordt een aanbieder een paar
 * keer achter elkaar niet, dan laten we hem een minuut met rust, zodat niet elke vraag een halve minuut blijft hangen.
 */
import { maxTegelijk } from "./tegelijk.js";

export class ApiError extends Error {
  /** `wachtMs`: de aanbieder vraagt zo lang te wachten. */
  constructor(readonly service: string, readonly status: number, message: string, readonly body?: unknown, readonly wachtMs?: number) { super(message); }
  /** Blijvend mis: opnieuw proberen helpt niet (4xx behalve 401/408/425/429). */
  get permanent() { return this.status >= 400 && this.status < 500 && ![401, 408, 425, 429].includes(this.status); }
}
/** Een netwerkfout of 5xx is tijdelijk; ApiError.permanent bepaalt de rest. */
export const isPermanent = (e: unknown) => e instanceof ApiError && e.permanent;

/** Zo lang mag één vraag bij elkaar op zijn beurt wachten. Langer: later opnieuw. */
const GEDULD_MS = 10_000;
/** Na zoveel vragen achter elkaar zonder antwoord laten we een aanbieder even met rust. */
const STIL = 3, RUST_MS = 60_000;

interface Stand { wachtTot: number; stil: number; rustTot: number; plek: ReturnType<typeof maxTegelijk> }
const standen = new Map<string, Stand>();
/** Lezen en schrijven tellen apart, en bij deSEC het schrijven in elk domein ook (desec.readthedocs.io/en/latest/rate-limits.html). */
function standVan(service: string, url: string, methode: string): Stand {
  const u = new URL(url), zone = service === "deSEC" && methode !== "GET" ? /\/domains\/([^/]+)\/rrsets/.exec(u.pathname)?.[1] ?? "" : "";
  const sleutel = `${service} ${u.host} ${methode === "GET" ? "lezen" : "schrijven"} ${zone}`;
  let s = standen.get(sleutel);
  if (!s) {
    if (standen.size > 5000) for (const [k, v] of standen) if (v.wachtTot < Date.now() && v.rustTot < Date.now() && !v.stil) standen.delete(k);
    standen.set(sleutel, (s = { wachtTot: 0, stil: 0, rustTot: 0, plek: maxTegelijk(20) }));
  }
  return s;
}
/** Hoelang een aanbieder vraagt te wachten: in seconden, of een tijdstip. */
export function wachtMs(kop: string | null): number {
  const s = Number(kop);
  if (kop && Number.isFinite(s)) return Math.max(0, s * 1000);
  const t = kop ? Date.parse(kop) : NaN;
  return Number.isFinite(t) ? Math.max(0, t - Date.now()) : 1000;
}

/** Als `fetch`, maar met geduld als de aanbieder daarom vraagt. Gooit een ApiError als er geen antwoord komt of als het te lang duurt. */
export async function vraagAan(service: string, url: string, init: { method?: string; headers?: Record<string, string>; body?: string }): Promise<Response> {
  const s = standVan(service, url, init.method ?? "GET"), begin = Date.now();
  return s.plek(async () => {
    for (let gewacht = 0; ;) {
      const nog = s.wachtTot - Date.now();
      if (nog > 0) {
        if (gewacht + nog > GEDULD_MS) throw new ApiError(service, 429, `${service} vraagt om even te wachten`, undefined, nog);
        // Niet allemaal op hetzelfde moment weer beginnen.
        const ms = nog + Math.random() * 250;
        await new Promise((r) => setTimeout(r, ms));
        gewacht += ms;
        continue;
      }
      if (s.rustTot > Date.now()) throw new ApiError(service, 0, `${service} niet bereikbaar: antwoordt al een tijdje niet`);
      // Na de rust probeert er één of hij weer antwoordt; de rest wacht dat af.
      if (s.stil >= STIL) s.rustTot = Date.now() + 30_000;
      let r: Response;
      try {
        r = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
      } catch (e) {
        if ((e as Error).name === "TimeoutError" && ++s.stil >= STIL) s.rustTot = Date.now() + RUST_MS;
        throw new ApiError(service, 0, `${service} niet bereikbaar: ${(e as Error).message}`);
      }
      s.stil = 0; s.rustTot = 0;
      if (r.status !== 429) return r;
      s.wachtTot = Math.max(s.wachtTot, Date.now() + Math.max(100, wachtMs(r.headers.get("retry-after"))));
      if (Date.now() - begin > 3 * GEDULD_MS) return r;
      await r.arrayBuffer().catch(() => {});
    }
  });
}

export async function call(service: string, url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown; raw?: string }) {
  const headers: Record<string, string> = { accept: "application/json", ...init.headers };
  let body: string | undefined = init.raw;
  if (init.body !== undefined) { body = JSON.stringify(init.body); headers["content-type"] = "application/json"; }
  const r = await vraagAan(service, url, { method: init.method ?? "GET", headers, body });
  let text: string;
  try { text = await r.text(); } catch (e) { throw new ApiError(service, 0, `${service} niet bereikbaar: ${(e as Error).message}`); }
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* geen JSON */ }
  if (!r.ok) {
    const msg = json?.detail ?? json?.desc ?? json?.message ?? json?.error?.message ?? json?.title ?? (typeof json === "object" && json ? JSON.stringify(json).slice(0, 200) : text.slice(0, 200));
    throw new ApiError(service, r.status, `${service} ${r.status}: ${msg}`, json ?? text);
  }
  return { status: r.status, json };
}
