// taal: niet vertalen (antwoorden aan de browser, niet aan mensen)
/**
 * De enige weg naar buiten voor de browser. Het hok (hulp/hok.c) laat hem alleen bij deze ene poort; hier kijken we per verbinding waar hij heen wil. Niet naar het
 * eigen netwerk of je cloud zelf (ook niet via een naam die daarheen wijst), niet naar een plek uit nooit.ts, en alleen versleuteld. De inhoud zien we niet.
 */
import dns from "node:dns/promises";
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { privateIp } from "../net.js";
import { nooit } from "./nooit.js";

/** Alleen voor tests: namen die op .test eindigen gaan zonder https naar een nagebootste website op deze computer. */
export const nagebootst: { poort: number | null } = { poort: null };
const lokaal = (host: string) => nagebootst.poort !== null && host.endsWith(".test");

export interface Poort { poort: number; bytes: () => number; sluit: () => Promise<void> }
/** Zoveel mag er in één keer door: ruim genoeg voor een zware website met facturen. */
const VOL = 600 * 1024 ** 2, STIL = 90_000;

export async function maakPoort(eigen: string[] = []): Promise<Poort> {
  let bytes = 0; const open = new Set<net.Socket>();
  const mag = async (host: string, poort: number): Promise<{ adres: string; familie: number } | null> => {
    const h = host.toLowerCase().replace(/^\[|\]$/g, "");
    if (bytes > VOL || poort !== 443 || nooit(h) || eigen.some((e) => h === e || h.endsWith(`.${e}`))) return null;
    const lijst = net.isIP(h) ? [{ address: h, family: net.isIP(h) }] : await dns.lookup(h, { all: true }).catch(() => []);
    const goed = lijst.filter((a) => !privateIp(a.address)); return goed.length ? { adres: goed[0].address, familie: goed[0].family } : null;
  };
  const verbind = (van: net.Socket, naar: net.Socket) => {
    const klaar = () => { van.destroy(); naar.destroy(); open.delete(van); open.delete(naar); };
    for (const s of [van, naar]) { open.add(s); s.setTimeout(STIL, klaar); s.on("error", klaar); s.on("close", klaar); s.on("data", (d: Buffer) => { bytes += d.length; if (bytes > VOL) klaar(); }); }
    van.pipe(naar); naar.pipe(van);
  };
  const srv = http.createServer((q, r) => {
    let u: URL; try { u = new URL(q.url ?? ""); } catch { r.writeHead(400).end(); return; }
    if (lokaal(u.hostname)) {
      const p = http.request({ host: "127.0.0.1", port: nagebootst.poort!, method: q.method, path: u.pathname + u.search, headers: q.headers }, (a) => { r.writeHead(a.statusCode ?? 502, a.headers); a.pipe(r); });
      p.on("error", () => { r.destroy(); }); q.pipe(p); return;
    }
    // Zonder slot gaat er niets heen: hetzelfde adres met https.
    if (u.protocol === "http:" && (q.method === "GET" || q.method === "HEAD")) { u.protocol = "https:"; r.writeHead(307, { location: u.href }).end(); return; }
    r.writeHead(403).end();
  });
  srv.on("connect", async (q: http.IncomingMessage, van: net.Socket, kop: Buffer) => {
    van.on("error", () => van.destroy());
    const m = /^(.+):(\d+)$/.exec(q.url ?? ""), doel = m ? await mag(m[1], Number(m[2])) : null;
    if (!doel || van.destroyed) { van.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; }
    const naar = net.connect({ host: doel.adres, port: 443, family: doel.familie });
    naar.once("error", () => { if (!van.destroyed) van.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"); });
    naar.setTimeout(15_000, () => naar.destroy(new Error("te laat")));
    naar.once("connect", () => { van.write("HTTP/1.1 200 OK\r\n\r\n"); if (kop.length) naar.write(kop); verbind(van, naar); });
  });
  await new Promise<void>((ok, mis) => { srv.once("error", mis); srv.listen(0, "127.0.0.1", ok); });
  return { poort: (srv.address() as AddressInfo).port, bytes: () => bytes, sluit: () => new Promise((k) => { for (const s of open) s.destroy(); srv.closeAllConnections(); srv.close(() => k()); }) };
}
