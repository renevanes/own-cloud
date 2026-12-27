/** Nagebootste opslag met WebDAV. `nextcloud` geeft vaste nummers en een nieuwe versie van elke map erboven; `kaal` geeft alleen naam, grootte en tijd. Alleen lezen kan. */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { stuurStuk } from "./stuk.js";

export interface Knoop { nr: number; naam: string; in: Knoop | null; map: boolean; data: string; tijd: number; versie: number; slot?: boolean; /** Dit antwoord geeft de server hiervoor in plaats van de inhoud. */ mis?: number }
const D = 'xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns" xmlns:nc="http://nextcloud.org/ns"';
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function nepOpslag(stijl: "nextcloud" | "kaal", o: { wie?: string; wachtwoord?: string; basis?: string } = {}) {
  let n = 0, klok = Date.parse("2026-01-01T00:00:00Z"); const tik = () => (klok += 60_000), nieuw = (naam: string, in_: Knoop | null, map: boolean, data = ""): Knoop => ({ nr: ++n, naam, in: in_, map, data, tijd: tik(), versie: n });
  const basis = o.basis ?? (stijl === "nextcloud" ? "/remote.php/dav/files/ik-123" : "/opslag"), top = nieuw("", null, true), knopen = new Set<Knoop>(), wie = o.wie ?? "ik@voorbeeld.test";
  const s = { vragen: [] as string[], opgehaald: [] as string[], stukken: [] as string[], anders: 0, status: 0, wachtwoord: o.wachtwoord ?? "app-1234", /** Dezelfde map staat ook hier. */ ook: [] as { knoop: Knoop; in: Knoop }[], half: false };
  const kinderen = (k: Knoop) => [...[...knopen].filter((x) => x.in === k), ...s.ook.filter((x) => x.in === k).map((x) => x.knoop)];
  const raak = (k: Knoop | null) => { if (stijl === "nextcloud") for (let m = k; m; m = m.in) m.versie = ++n; };
  const zoek = (pad: string) => { let k: Knoop | undefined = top; for (const deel of pad.split("/").filter(Boolean)) k = k && kinderen(k).find((x) => x.naam === decodeURIComponent(deel)); return k; };
  const beeld = (pad: string, k: Knoop) => `<d:response><d:href>${esc(pad)}</d:href><d:propstat><d:prop><d:resourcetype>${k.map ? "<d:collection/>" : ""}</d:resourcetype><d:getlastmodified>${new Date(k.tijd).toUTCString()}</d:getlastmodified>${k.map ? "" : `<d:getcontentlength>${Buffer.byteLength(k.data)}</d:getcontentlength><d:getcontenttype>${k.naam.endsWith(".txt") ? "text/plain;charset=UTF-8" : "application/octet-stream"}</d:getcontenttype>`}${stijl === "nextcloud" ? `<oc:fileid>${k.nr}</oc:fileid><d:getetag>&quot;${k.versie}&quot;</d:getetag><nc:is-encrypted>${k.slot ? 1 : 0}</nc:is-encrypted>` : ""}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat><d:propstat><d:prop><oc:tags/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response>`;
  const antwoord: http.RequestListener = (req, res) => {
    req.resume(); req.on("end", () => {
      const pad = new URL(req.url!, "http://x").pathname; if (s.status) return void res.writeHead(s.status, { "retry-after": "5" }).end();
      if (req.headers.authorization !== `Basic ${Buffer.from(`${wie}:${s.wachtwoord}`).toString("base64")}`) return void res.writeHead(401).end();
      const geef = (l: string[]) => { const t = `<?xml version="1.0"?>\n<d:multistatus ${D}>${l.join("")}</d:multistatus>\n`; res.writeHead(207, { "content-type": "application/xml; charset=utf-8" }).end(s.half ? t.slice(0, Math.floor(t.length / 2)) : t); };
      if (req.method === "PROPFIND" && stijl === "nextcloud" && pad === "/remote.php/dav/") return geef([`<d:response><d:href>${pad}</d:href><d:propstat><d:prop><d:current-user-principal><d:href>/remote.php/dav/principals/users/ik-123/</d:href></d:current-user-principal></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`]);
      if (!["PROPFIND", "GET"].includes(req.method!)) { s.anders++; return void res.writeHead(403).end(); }
      const k = pad === basis || pad.startsWith(`${basis}/`) ? zoek(pad.slice(basis.length)) : undefined; if (!k) return void res.writeHead(404).end();
      if (k.mis) return void res.writeHead(k.mis).end();
      if (req.method === "GET") { s.opgehaald.push(k.naam); if (stijl === "nextcloud") return stuurStuk(req, res, k.data, "application/octet-stream", s.stukken); return void res.writeHead(200, { "content-length": Buffer.byteLength(k.data) }).end(k.data); }
      s.vragen.push(`${req.headers.depth} ${decodeURIComponent(pad.slice(basis.length)) || "/"}`); const hier = pad.replace(/\/?$/, "/");
      geef([beeld(k.map ? hier : pad, k), ...(req.headers.depth === "1" ? kinderen(k).map((x) => beeld(hier + encodeURIComponent(x.naam).replace(/%20/g, "%20") + (x.map ? "/" : ""), x)) : [])]);
    });
  }, server = http.createServer(antwoord);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { antwoord, staat: s, top, knopen, adres: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, basis,
    map(naam: string, in_: Knoop = top) { const k = nieuw(naam, in_, true); knopen.add(k); raak(in_); return k; },
    zet(naam: string, data: string, in_: Knoop = top) { const k = [...knopen].find((x) => x.in === in_ && x.naam === naam) ?? nieuw(naam, in_, false); knopen.add(k); k.data = data; k.tijd = tik(); k.versie = ++n; raak(in_); return k; },
    /** Hernoemen of verplaatsen; de tijd blijft, net als bij een echte server. */
    naar(k: Knoop, w: { naam?: string; in?: Knoop }) { raak(k.in); Object.assign(k, w); raak(k.in); },
    weg(k: Knoop) { knopen.delete(k); raak(k.in); for (const x of [...knopen]) { let m: Knoop | null = x; while (m && m !== k) m = m.in; if (m) knopen.delete(x); } },
    dicht() { server.closeAllConnections(); server.close(); } };
}
