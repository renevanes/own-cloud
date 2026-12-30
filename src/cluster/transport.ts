import crypto from "node:crypto";
import { request } from "../verkeer.js";
import { open, seal } from "./crypto.js";

/**
 * Node-tot-node berichten: JSON, versleuteld én geauthenticeerd met de clustersleutel (AES-GCM).
 * Bevat tijdstempel + nonce; berichten ouder dan 60 s of eerder gezien worden geweigerd.
 */

/**
 * Een scheidsrechter moet berichten kunnen lezen en beantwoorden, maar meer dan stemmen hoort hij niet te kunnen. Daarom krijgt elke scheidsrechter een eigen sleutel
 * (getuigesleutel.ts), die elke server met je gegevens zelf uit de hoofdsleutel afleidt. In de kop `x-eigen-lid` staat van wie hij is. Een scheidsrechter van een
 * versie van daarvoor kent nog de gedeelde clustersleutel. Wie de hoofdsleutel heeft (een server met je gegevens, of Beheer) stuurt daarom ook een bewijs mee dat een
 * scheidsrechter niet kan maken (bewezen.ts). Allebei staan ze naast het bericht, zodat een server met een oudere versie er niets van merkt.
 */
const BEWIJS = "x-eigen-bewijs", LID = "x-eigen-lid", bewijzen = new WeakMap<Buffer, Buffer>(), afleiders = new WeakMap<Buffer, (id: string) => Buffer>(), leden = new WeakMap<Buffer, string>();
export const metBewijs = (cluster: Buffer, data: Buffer, vanLid?: (id: string) => Buffer) => { bewijzen.set(cluster, data); if (vanLid) afleiders.set(cluster, vanLid); return cluster; };
/** Deze sleutel is de eigen sleutel van één scheidsrechter. */
export const alsLid = (key: Buffer, id: string) => { leden.set(key, id); return key; };
export const lidVan = (koppen: Record<string, unknown>) => { const id = koppen[LID]; return typeof id === "string" && /^[\w.-]{1,80}$/.test(id) ? id : null; };
/** De eigen sleutel van een scheidsrechter; null zonder hoofdsleutel. */
export const sleutelVanLid = (key: Buffer, id: string) => afleiders.get(key)?.(id) ?? null;
export const lidKop = (id: string | undefined): Record<string, string> => (id ? { [LID]: id } : {});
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

export const rpc = async <T>(key: Buffer, url: string, msg: unknown, timeoutMs: number, aan?: Aan): Promise<T> => (await vraagMet<T>(key, url, msg, timeoutMs, aan)).antwoord;
/** Aan wie het bericht is. Laat dit nooit weg bij een server die een scheidsrechter kan zijn. */
export interface Aan { id: string; kind: string }

interface Ruw { status: number; buf: Buffer; koppen: Record<string, unknown>; /** Van wie de sleutel is die hij wil, als hij het bericht niet kon openen. */ wil: string | null }
async function stuur(key: Buffer, url: string, msg: unknown, timeoutMs: number): Promise<Ruw> {
  const body = sealMsg(key, msg), r = await request(url.replace(/\/$/, "") + "/cluster/rpc", {
    method: "POST",
    headers: { "content-type": "application/octet-stream", ...bewijsKop(key, body), ...lidKop(leden.get(key)) },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const buf = Buffer.from(await r.body.arrayBuffer());
  return { status: r.statusCode, buf, koppen: r.headers, wil: r.statusCode === 401 ? lidVan(r.headers) : null };
}

/** Scheidsrechters waarvan we weten welke sleutel ze gebruiken: hun eigen (die gaat nooit meer terug), of nog de gedeelde. */
const eigen = new Set<string>(), gedeeld = new Set<string>();
/** Deze scheidsrechter kreeg net zijn eigen sleutel. */
export const nuEigen = (url: string, id: string) => { gedeeld.delete(`${url} ${id}`); };
/** Een scheidsrechter krijgt nooit een bewijs mee: hij kan het niet nakijken, en zo kan hij een bericht aan hem ook niet doorsturen alsof het voor een ander bedoeld was. */
async function aanLid(key: Buffer, id: string, url: string, msg: unknown, timeoutMs: number): Promise<[Buffer, Ruw]> {
  const zijn = sleutelVanLid(key, id), samen = Buffer.from(key), tot = Date.now() + timeoutMs, wie = `${url} ${id}`;
  if (!zijn) return [samen, await stuur(samen, url, msg, timeoutMs)];
  const metZijn = async (): Promise<[Buffer, Ruw]> => { const r = await stuur(zijn, url, msg, Math.max(1, tot - Date.now())); if (r.status !== 401) { eigen.add(wie); gedeeld.delete(wie); } return [zijn, r]; };
  if (!gedeeld.has(wie)) { const u = await metZijn(); if (u[1].status !== 401 || u[1].wil || eigen.has(wie)) return u; }
  const r = await stuur(samen, url, msg, Math.max(1, tot - Date.now()));
  if (r.wil === id) return metZijn();
  if (r.status !== 401) gedeeld.add(wie);
  return [samen, r];
}

/** Ook of het antwoord van een server met je gegevens komt, met een versie die het bewijs kent. */
export async function vraagMet<T>(key: Buffer, url: string, msg: unknown, timeoutMs: number, aan?: Aan): Promise<{ antwoord: T; bewezen: boolean }> {
  let k = key, r: Ruw;
  if (aan?.kind === "witness") [k, r] = await aanLid(key, aan.id, url, msg, timeoutMs);
  else {
    r = await stuur(key, url, msg, timeoutMs);
    // Beheer weet soms alleen het adres. Alleen de vraag hoe het gaat mag dan nog eens met de sleutel van wie zegt dat hij een scheidsrechter is: daar staat niets van jou in.
    const zijn = r.wil && (msg as { type?: string }).type === "status" ? sleutelVanLid(key, r.wil) : null;
    if (zijn) { k = zijn; r = await stuur(zijn, url, msg, timeoutMs); }
  }
  if (r.status !== 200) throw new Error(`RPC ${url}: ${r.status} ${r.buf.toString("utf8").slice(0, 200)}${r.wil && !aan ? ` (${r.wil} is een scheidsrechter met een eigen sleutel: geef mee aan wie dit gaat)` : ""}`);
  return { antwoord: openMsg<T>(k, r.buf), bewezen: kopBewezen(k, r.buf, r.koppen) };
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
