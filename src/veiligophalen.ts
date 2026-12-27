import dns from "node:dns";
import net from "node:net";
import { Readable, Transform } from "node:stream";
import { door } from "./stroom.js";
import { maakAgent, fetch as undiciFetch } from "./verkeer.js";
import { privateIp } from "./net.js";

/**
 * Iets ophalen van een adres dat iemand zelf invult of dat in een mail staat. Alleen https, nooit in het eigen netwerk (ook niet via
 * DNS of een doorverwijzing), met een grens aan tijd en grootte, en zonder iets over jou of je cloud mee te sturen.
 */
let lokaal = false;
/** Alleen voor tests: een nagebootste server op 127.0.0.1. */
export function lokaalVoorTests(aan: boolean) { lokaal = aan; }
/** Het hele adres bij een naam als cloud.voorbeeld.nl; in een test staat de andere cloud op deze computer, zonder https. */
export const bijHost = (host: string) => veiligAdres(`${lokaal && /^127\.0\.0\.1(:\d+)?$/.test(host) ? "http" : "https"}://${host}`).origin;

const agent = maakAgent({ connect: { timeout: 10_000, lookup(host, opties, cb) {
  dns.lookup(host, { ...opties, all: true }, (fout, adressen) => {
    if (fout) return cb(fout, "", 0);
    const goed = (adressen as dns.LookupAddress[]).filter((a) => lokaal || !privateIp(a.address));
    if (!goed.length) return cb(Object.assign(new Error("Adres in een eigen netwerk"), { code: "EPRIVATE" }), "", 0);
    if ((opties as { all?: boolean }).all) return (cb as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, goed);
    cb(null, goed[0].address, goed[0].family);
  });
} } });

const mis = (tekst: string) => Object.assign(new Error(tekst), { statusCode: 400 });
/** Het adres als het mag, anders een fout in gewone taal. webcal:// en http:// worden https://. */
export function veiligAdres(adres: string, basis?: URL): URL {
  let u: URL;
  try { u = new URL(adres.trim().replace(/^webcals?:\/\//i, "https://"), basis); } catch { throw mis("Dit is geen geldig webadres"); }
  if (lokaal && u.hostname === "127.0.0.1") return u;
  if (u.protocol === "http:") { u.protocol = "https:"; if (u.port === "80") u.port = ""; }
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (u.protocol !== "https:" || u.username || u.password) throw mis("Gebruik een adres dat met https:// begint, zonder wachtwoord erin");
  // Een kaal IP-adres gaat niet langs de DNS-controle hierboven.
  if (net.isIP(host) ? privateIp(host) : !host.includes(".") || /\.(?:local|internal|localhost|home\.arpa)$/i.test(host)) throw mis("Dit adres is niet via internet te bereiken");
  return u;
}

async function lees(body: AsyncIterable<Uint8Array> | null, max: number, kap = false): Promise<Buffer> {
  const stukken: Uint8Array[] = []; let n = 0;
  if (body) for await (const s of body) { n += s.byteLength; if (n > max && !kap) throw mis("Dit is te groot om op te halen"); stukken.push(s); if (n > max) break; }
  return Buffer.concat(stukken);
}

type Ruw = Awaited<ReturnType<typeof undiciFetch>>;
interface Vraag { accept?: string; tijd?: number; formulier?: string; doorverwijzen?: number; koppen?: Record<string, string>; /** naam:geheim, alleen als er niet wordt doorverwezen */ inlog?: string; /** Bij elke doorverwijzing; gooi een fout om te stoppen. */ stap?: (naar: URL) => void }
/** De fout in gewone taal, voor wie het adres invulde. */
function netFout(e: unknown): Error {
  if ((e as { statusCode?: number }).statusCode) return e as Error;
  const code = ((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code) as string | undefined;
  return mis(code === "EPRIVATE" ? "Dit adres is niet via internet te bereiken" : code === "ENOTFOUND" ? "Dit adres bestaat niet" : (e as Error).name === "TimeoutError" ? "Dit adres antwoordt niet op tijd" : "Dit adres is nu niet te bereiken");
}
/** Volgt doorverwijzingen en controleert elk adres opnieuw. `u` is het adres waar het antwoord echt vandaan kwam. */
async function volg(adres: string, o: Vraag, signaal: AbortSignal): Promise<{ r: Ruw; u: URL }> {
  let u = veiligAdres(adres);
  for (let keer = 0; ; keer++) {
    const r = await undiciFetch(u, { method: o.formulier === undefined ? "GET" : "POST", body: o.formulier, redirect: "manual", signal: signaal, dispatcher: agent,
      headers: { "User-Agent": "EigenCloud", ...(o.accept ? { Accept: o.accept } : {}), ...(o.formulier === undefined ? {} : { "Content-Type": "application/x-www-form-urlencoded" }), ...(o.inlog && !keer ? { Authorization: `Basic ${Buffer.from(o.inlog).toString("base64")}` } : {}), ...o.koppen } });
    const naar = r.status >= 300 && r.status < 400 && r.status !== 304 ? r.headers.get("location") : null;
    if (!naar) return { r, u };
    await r.body?.cancel();
    if (keer >= (o.doorverwijzen ?? 5)) throw mis("Dit adres stuurt steeds door naar een ander adres");
    u = veiligAdres(naar, u); o.stap?.(u);
  }
}

export interface Antwoord { status: number; type: string; tekst: string; data: Buffer; adres: string; etag: string }
export async function haalOp(adres: string, o: Vraag & { max?: number; /** Boven `max` afkappen in plaats van weigeren. */ kap?: boolean } = {}): Promise<Antwoord> {
  try {
    const { r, u } = await volg(adres, o, AbortSignal.timeout(o.tijd ?? 30_000));
    const data = await lees(r.body as unknown as AsyncIterable<Uint8Array> | null, o.max ?? 10 * 1024 ** 2, o.kap);
    return { status: r.status, type: r.headers.get("content-type") ?? "", tekst: data.toString("utf8"), data, adres: u.href, etag: r.headers.get("etag") ?? "" };
  } catch (e) { throw netFout(e); }
}

export interface Verzoek { methode?: string; kop?: Record<string, string>; inhoud?: string | Uint8Array; max?: number; tijd?: number }
export interface Reactie { status: number; type: string; kop: Record<string, string>; data: Buffer }
/**
 * Een verzoek aan een dienst, met een sleutel of handtekening in de kop. Anders dan haalOp volgt dit nooit een doorverwijzing: de sleutel
 * zou dan bij een ander terechtkomen. Dezelfde grenzen gelden voor het adres, de tijd en de grootte.
 */
export async function stuur(adres: string, o: Verzoek = {}): Promise<Reactie> {
  const u = veiligAdres(adres), max = o.max ?? 10 * 1024 ** 2;
  try {
    const r = await undiciFetch(u, { method: o.methode ?? "GET", body: o.inhoud, redirect: "manual", signal: AbortSignal.timeout(o.tijd ?? 20_000), dispatcher: agent, headers: { "User-Agent": "EigenCloud", ...o.kop } });
    return { status: r.status, type: r.headers.get("content-type") ?? "", kop: Object.fromEntries(r.headers), data: await lees(r.body as unknown as AsyncIterable<Uint8Array> | null, max) };
  } catch (e) { throw netFout(e); }
}

/** Zoals `stuur`, maar de inhoud komt als stroom: voor grote bestanden die niet in het geheugen passen. `tijd` geldt tot het antwoord begint. */
export async function stuurStroom(adres: string, o: Pick<Verzoek, "kop" | "tijd"> = {}): Promise<{ status: number; kop: Record<string, string>; inhoud: Readable }> {
  const u = veiligAdres(adres), stop = new AbortController(), klok = setTimeout(() => stop.abort(new DOMException("Te laat", "TimeoutError")), o.tijd ?? 30_000);
  try {
    const r = await undiciFetch(u, { redirect: "manual", signal: stop.signal, dispatcher: agent, headers: { "User-Agent": "EigenCloud", ...o.kop } });
    return { status: r.status, kop: Object.fromEntries(r.headers), inhoud: r.body ? Readable.fromWeb(r.body as never) : Readable.from([]) };
  } catch (e) { throw netFout(e); } finally { clearTimeout(klok); }
}

const STIL_MS = 60_000;
/** Een groot bestand wegbrengen (PUT) terwijl het nog binnenkomt: het staat hier nergens op schijf. Breekt een van de twee kanten af, dan stopt de ander ook. */
export async function stuurIn(adres: string, inhoud: Readable, kop: Record<string, string> = {}): Promise<{ status: number }> {
  const u = veiligAdres(adres), stop = new AbortController(), telaat = () => stop.abort(new DOMException("Te laat", "TimeoutError"));
  let klok = setTimeout(telaat, STIL_MS); const opnieuw = (ms: number) => { clearTimeout(klok); klok = setTimeout(telaat, ms); };
  // Zolang er iets langskomt is het goed, hoe groot het bestand ook is. Daarna krijgt de andere kant de tijd om het veilig weg te zetten.
  const langs = new Transform({ transform(stuk, _e, klaar) { opnieuw(STIL_MS); klaar(null, stuk); }, flush(klaar) { opnieuw(2 * STIL_MS); klaar((inhoud as { truncated?: boolean }).truncated ? Object.assign(new Error("Bestand is te groot"), { statusCode: 413 }) : null); } });
  let mis: (Error & { statusCode?: number }) | undefined; langs.once("error", (e) => { mis = e; });
  try {
    const r = await undiciFetch(u, { method: "PUT", body: door(inhoud, langs), duplex: "half", redirect: "manual", signal: stop.signal, dispatcher: agent, headers: { "User-Agent": "EigenCloud", ...kop } });
    await lees(r.body as unknown as AsyncIterable<Uint8Array> | null, 64 * 1024, true); return { status: r.status };
  } catch (e) { throw netFout(mis?.statusCode ? mis : e); } finally { clearTimeout(klok); langs.destroy(); }
}
