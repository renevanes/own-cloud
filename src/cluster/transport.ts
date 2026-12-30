import crypto from "node:crypto";
import { request } from "../verkeer.js";
import { open, seal } from "./crypto.js";

/**
 * Node-tot-node berichten: JSON, versleuteld én geauthenticeerd met de clustersleutel (AES-GCM).
 * Bevat tijdstempel + nonce; berichten ouder dan 60 s of eerder gezien worden geweigerd.
 */

/**
 * Ook een scheidsrechter kent de clustersleutel, want hij moet berichten kunnen lezen en beantwoorden. Meer dan stemmen hoort hij niet te kunnen. Wie de
 * hoofdsleutel heeft (een server met je gegevens, of Beheer) stuurt daarom een bewijs mee dat een scheidsrechter niet kan maken (bewezen.ts). Het staat naast het
 * bericht, zodat een server met een oudere versie er niets van merkt.
 */
const BEWIJS = "x-eigen-bewijs", bewijzen = new WeakMap<Buffer, Buffer>();
export const metBewijs = (cluster: Buffer, data: Buffer) => { bewijzen.set(cluster, data); return cluster; };
/** Een scheidsrechter krijgt geen bewijs mee: hij kan het niet nakijken, en zo kan hij een bericht aan hem ook niet doorsturen alsof het voor een ander bedoeld was. */
export const sleutelVoor = (key: Buffer, soort: string) => (soort === "witness" ? Buffer.from(key) : key);
/** Leeg zonder hoofdsleutel. */
export function bewijsVan(key: Buffer, wat: Buffer | string): string {
  const d = bewijzen.get(key); return d ? crypto.createHmac("sha256", d).update(wat).digest("base64url") : "";
}
export function isBewezen(key: Buffer, wat: Buffer | string, bewijs: unknown): boolean {
  const goed = Buffer.from(bewijsVan(key, wat)), is = Buffer.from(typeof bewijs === "string" ? bewijs : "");
  return goed.length > 0 && is.length === goed.length && crypto.timingSafeEqual(is, goed);
}
export const bewijsKop = (key: Buffer, body: Buffer): Record<string, string> => { const b = bewijsVan(key, body); return b ? { [BEWIJS]: b } : {}; };
export const kopBewezen = (key: Buffer, body: Buffer, koppen: Record<string, unknown>) => isBewezen(key, body, koppen[BEWIJS]);

const seen = new Map<string, number>();
function remember(nonce: string) {
  const now = Date.now();
  if (seen.size > 20000) for (const [k, t] of seen) if (now - t > 120_000) seen.delete(k);
  if (seen.has(nonce)) return false;
  seen.set(nonce, now);
  return true;
}

export function sealMsg(key: Buffer, msg: unknown): Buffer {
  return seal(key, JSON.stringify({ ts: Date.now(), n: crypto.randomBytes(12).toString("base64"), m: msg }), "rpc");
}

export function openMsg<T>(key: Buffer, buf: Buffer): T {
  const { ts, n, m } = JSON.parse(open(key, buf, "rpc").toString("utf8")) as { ts: number; n: string; m: T };
  if (Math.abs(Date.now() - ts) > 60_000) throw new Error("Bericht verlopen (klok gelijkzetten?)");
  if (!remember(n)) throw new Error("Bericht al eerder ontvangen");
  return m;
}

export const rpc = async <T>(key: Buffer, url: string, msg: unknown, timeoutMs: number): Promise<T> => (await vraagMet<T>(key, url, msg, timeoutMs)).antwoord;
/** Ook of het antwoord van een server met je gegevens komt, met een versie die het bewijs kent. */
export async function vraagMet<T>(key: Buffer, url: string, msg: unknown, timeoutMs: number): Promise<{ antwoord: T; bewezen: boolean }> {
  const body = sealMsg(key, msg), r = await request(url.replace(/\/$/, "") + "/cluster/rpc", {
    method: "POST",
    headers: { "content-type": "application/octet-stream", ...bewijsKop(key, body) },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const buf = Buffer.from(await r.body.arrayBuffer());
  if (r.statusCode !== 200) throw new Error(`RPC ${url}: ${r.statusCode} ${buf.toString("utf8").slice(0, 200)}`);
  return { antwoord: openMsg<T>(key, buf), bewezen: kopBewezen(key, buf, r.headers) };
}

/** Korte, ondertekende token voor GET-verzoeken (bestanden ophalen bij de leider). */
export function signGet(key: Buffer, p: string) {
  const ts = Date.now();
  const mac = crypto.createHmac("sha256", key).update(`${ts}:${p}`).digest("base64url");
  return [ts, mac, bewijsVan(key, `${ts}:${p}`)].filter(Boolean).join("."); // een oudere versie kijkt alleen naar de eerste twee
}
export const getBewezen = (key: Buffer, p: string, token: string | undefined) => { const [ts, , b] = (token ?? "").split("."); return isBewezen(key, `${ts}:${p}`, b); };
export function verifyGet(key: Buffer, p: string, token: string | undefined) {
  if (!token) return false;
  const [ts, mac] = token.split(".");
  if (!ts || !mac || Math.abs(Date.now() - Number(ts)) > 60_000) return false;
  const good = crypto.createHmac("sha256", key).update(`${ts}:${p}`).digest("base64url");
  return mac.length === good.length && crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good));
}
