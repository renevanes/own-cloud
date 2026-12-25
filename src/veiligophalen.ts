import dns from "node:dns";
import net from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import { privateIp } from "./net.js";

/**
 * Iets ophalen van een adres dat iemand zelf invult of dat in een mail staat. Alleen https, nooit in het eigen netwerk (ook niet via
 * DNS of een doorverwijzing), met een grens aan tijd en grootte, en zonder iets over jou of je cloud mee te sturen.
 */
let lokaal = false;
/** Alleen voor tests: een nagebootste server op 127.0.0.1. */
export function lokaalVoorTests(aan: boolean) { lokaal = aan; }

const agent = new Agent({ connect: { timeout: 10_000, lookup(host, opties, cb) {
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

export interface Antwoord { status: number; type: string; tekst: string }
export async function haalOp(adres: string, o: { accept?: string; max?: number; tijd?: number; formulier?: string; doorverwijzen?: number; /** Bij elke doorverwijzing; gooi een fout om te stoppen. */ stap?: (naar: URL) => void; /** Boven `max` afkappen in plaats van weigeren. */ kap?: boolean } = {}): Promise<Antwoord> {
  let u = veiligAdres(adres); const signaal = AbortSignal.timeout(o.tijd ?? 30_000);
  try {
    for (let keer = 0; ; keer++) {
      const r = await undiciFetch(u, { method: o.formulier === undefined ? "GET" : "POST", body: o.formulier, redirect: "manual", signal: signaal, dispatcher: agent,
        headers: { "User-Agent": "EigenCloud", ...(o.accept ? { Accept: o.accept } : {}), ...(o.formulier === undefined ? {} : { "Content-Type": "application/x-www-form-urlencoded" }) } });
      const naar = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
      if (naar) {
        await r.body?.cancel();
        if (keer >= (o.doorverwijzen ?? 5)) throw mis("Dit adres stuurt steeds door naar een ander adres");
        u = veiligAdres(naar, u); o.stap?.(u); continue;
      }
      const max = o.max ?? 10 * 1024 ** 2, stukken: Uint8Array[] = []; let n = 0;
      if (r.body) for await (const s of r.body as unknown as AsyncIterable<Uint8Array>) { n += s.byteLength; if (n > max && !o.kap) throw mis("Dit is te groot om op te halen"); stukken.push(s); if (n > max) break; }
      return { status: r.status, type: r.headers.get("content-type") ?? "", tekst: Buffer.concat(stukken).toString("utf8") };
    }
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode) throw e;
    const code = ((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code) as string | undefined;
    throw mis(code === "EPRIVATE" ? "Dit adres is niet via internet te bereiken" : code === "ENOTFOUND" ? "Dit adres bestaat niet" : (e as Error).name === "TimeoutError" ? "Dit adres antwoordt niet op tijd" : "Dit adres is nu niet te bereiken");
  }
}
