/** Ondertekende verzoeken aan een andere cloud. Elk adres gaat langs veiligophalen.ts: alleen https, nooit het eigen netwerk, nooit een doorverwijzing. */
import type { FastifyRequest } from "fastify";
import { domain, publicBase } from "../adres.js";
import { runtime } from "../cluster/runtime.js";
import { db, getSetting, setSetting } from "../db.js";
import { bijHost, stuur, veiligAdres } from "../veiligophalen.js";
import type { Mens } from "./schaduw.js";
import { kidVan, onderteken } from "./sleutel.js";

export const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });
/** Dit ging mis bij de andere cloud. `weg` = daar bestaat het niet meer; `uit` = daar staat delen met andere clouds uit. */
export class Daar extends Error {
  statusCode = 424;
  constructor(tekst: string, readonly status = 0, readonly weg: "mens" | "deling" | null = null, readonly wacht = false) { super(tekst); }
}

const ADRES = "verbonden_adres";
/** Waar andere clouds deze cloud vinden: cloud.voorbeeld.nl. Zonder eigen servers is dat het adres waarop iemand hem het laatst opende om te delen. */
export const eigenHost = (): string | null => { const d = domain(); return runtime.enabled && d ? `cloud.${d}` : getSetting(ADRES) ?? null; };
/** Aanroepen als iemand gaat kennismaken: dan weten we op welk adres de cloud bereikbaar is. */
export function zorgHost(req: FastifyRequest): string {
  let u: URL;
  try { u = veiligAdres(publicBase(req)); } catch { throw fout(400, "Andere clouds kunnen deze cloud op dit adres niet bereiken. Open je cloud via het gewone internetadres en probeer het opnieuw."); }
  if (!runtime.enabled || !domain()) setSetting(ADRES, u.host);
  return eigenHost()!;
}

const HOST = /^[a-z0-9.-]{1,253}(?::\d{1,5})?$/;
export const hostVan = (s: unknown) => (typeof s === "string" && HOST.test(s.toLowerCase()) ? s.toLowerCase() : null);

export async function vraag(host: string, pad: string, body: unknown, eigen: string, tijd = 20_000): Promise<{ status: number; json: any }> {
  const url = `${bijHost(host)}${pad}`, inhoud = JSON.stringify(body);
  let r; try { r = await stuur(url, { methode: "POST", inhoud, kop: { "Content-Type": "application/json", Accept: "application/json", ...onderteken(eigen, "POST", url, inhoud) }, max: 12 * 1024 ** 2, tijd }); }
  catch (e) { throw new Daar((e as Error).message); }
  let json: any = null; try { json = JSON.parse(r.data.toString("utf8")); } catch { /* geen Eigen Cloud, of een storing ervoor */ }
  return { status: r.status, json };
}
/** Een verzoek aan de cloud van een kennis. Wat er misgaat komt bij de kennis te staan, zodat je het op het scherm ziet. */
export async function vraagMens(m: Mens, pad: string, body: unknown): Promise<any> {
  try {
    const { status, json } = await vraag(m.host, pad, body, m.adres);
    if (status >= 200 && status < 300 && json) { zetFout(m, null, true); return json; }
    const weg = json?.weg === "mens" || json?.weg === "deling" ? json.weg as "mens" | "deling" : null;
    throw new Daar(json?.uit ? "Daar staat delen met andere clouds uit" : weg ? "Dit wordt niet meer gedeeld" : status === 401 ? "De andere cloud herkent deze cloud niet meer. Maak opnieuw kennis." : status === 429 ? "De andere cloud is even druk" : status === 501 ? "De andere cloud kent dit nog niet" : "De andere cloud geeft nu geen goed antwoord", status, weg, !!json?.wacht);
  } catch (e) { if (e instanceof Daar && !e.weg && !e.wacht && e.status !== 501) zetFout(m, e.message); throw e; }
}
export function zetFout(m: Mens, tekst: string | null, gezien = false) {
  const nu = Date.now(), vers = gezien && nu - (m.gezien ?? 0) > 36e5; // niet bij elk verzoek schrijven: dat moet naar alle servers
  if (m.fout === tekst && !vers) return;
  db.prepare("UPDATE verbonden_mensen SET fout = ?, gezien = ? WHERE id = ?").run(tekst, vers || (gezien && m.fout) ? nu : m.gezien, m.id);
  m.fout = tekst; if (vers) m.gezien = nu;
}

/** Wat een andere cloud over zichzelf vertelt, met zijn openbare sleutel. Past hij niet, dan een fout in gewone taal. */
export async function ontdek(host: string): Promise<{ x: string }> {
  const lees = async (url: string) => { const r = await stuur(url, { kop: { Accept: "application/json" }, max: 256 * 1024, tijd: 15_000 }); try { return r.status === 200 ? JSON.parse(r.data.toString("utf8")) : null; } catch { return null; } };
  const basis = bijHost(host), over = await lees(`${basis}/.well-known/ocm`);
  if (!over?.enabled || typeof over.jwksUri !== "string") throw fout(400, "Op dit adres staat geen cloud die met andere clouds deelt");
  const uri = veiligAdres(over.jwksUri); if (uri.origin !== basis) throw fout(400, "Op dit adres staat geen cloud die met andere clouds deelt");
  const sleutels = (await lees(uri.href))?.keys, k = Array.isArray(sleutels) ? sleutels.find((s: any) => s?.kty === "OKP" && s.crv === "Ed25519" && typeof s.x === "string" && /^[\w-]{43}$/.test(s.x)) : null;
  if (!k || k.kid !== kidVan(host, k.x)) throw fout(400, "Op dit adres staat geen cloud die met andere clouds deelt");
  return { x: k.x };
}
