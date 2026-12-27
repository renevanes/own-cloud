/** In plaats van src/verkeer.ts: verzoeken naar buiten gaan via de app. Zelfde vorm als `request` van undici, voor zover de console die gebruikt. */
import { Buffer } from "buffer";
import { b64, http } from "./brug.js";

interface Opties { method?: string; headers?: Record<string, string>; body?: Uint8Array | string | null; signal?: AbortSignal; headersTimeout?: number }

export async function request(url: string | URL, o: Opties = {}) {
  o.signal?.throwIfAborted();
  if (o.body && typeof o.body !== "string" && !(o.body instanceof Uint8Array)) throw new Error("Een stroom versturen kan niet op de telefoon");
  const vraag = http({ method: o.method ?? "GET", url: String(url), headers: o.headers ?? {}, body: o.body ? b64(o.body) : null, ms: o.headersTimeout ?? 60_000 });
  const r = await (o.signal ? Promise.race([vraag, new Promise<never>((_, mis) => o.signal!.addEventListener("abort", () => mis(o.signal!.reason), { once: true }))]) : vraag);
  if (r.status === undefined) throw new Error(r.fout ?? "Geen verbinding");
  const inhoud = Buffer.from(r.body ?? "", "base64");
  const body = {
    text: async () => inhoud.toString("utf8"), json: async () => JSON.parse(inhoud.toString("utf8")) as unknown, dump: async () => {},
    arrayBuffer: async () => new Uint8Array(inhoud).buffer, async *[Symbol.asyncIterator]() { yield inhoud; },
  };
  return { statusCode: r.status, headers: r.headers ?? {}, body };
}

interface Vraag { method?: string; headers?: Record<string, string>; body?: Uint8Array | string | URLSearchParams | null; signal?: AbortSignal }
/** `fetch` voor alle code in de bundel, op dezelfde manier. De app volgt geen doorverwijzingen, zodat een sleutel nooit naar een ander adres gaat. */
export async function fetch(url: string | URL, o: Vraag = {}) {
  const formulier = o.body instanceof URLSearchParams, headers = { ...(formulier ? { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" } : {}), ...o.headers };
  const r = await request(url, { ...o, headers, body: formulier ? String(o.body) : o.body as string }), kop = Object.fromEntries(Object.entries(r.headers).map(([n, x]) => [n.toLowerCase(), x]));
  return { ok: r.statusCode >= 200 && r.statusCode < 300, status: r.statusCode, url: String(url), headers: { get: (n: string) => kop[n.toLowerCase()] ?? null }, text: r.body.text, json: r.body.json, arrayBuffer: r.body.arrayBuffer };
}
export class FormData {}
export const maakAgent = () => { throw new Error("Een eigen verbinding kan niet op de telefoon"); };
