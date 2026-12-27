/**
 * Een nagebootste Nextcloud die met andere clouds deelt, zoals Nextcloud dat over Open Cloud Mesh doet: vertellen wat hij kan op zijn eigen adressen,
 * uitnodigingen aannemen en versturen in zijn eigen vorm, bestanden geven op /public.php/webdav/ met de sleutel als naam, en zelf rondkijken bij een ander.
 * Nagemaakt van de documentatie; er is geen echte Nextcloud aan te pas gekomen.
 */
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { stuurStuk } from "./stuk.js";

interface Knoop { nr: number; naam: string; in: Knoop | null; map: boolean; data: string; versie: number }
export interface Uit { id: string; sleutel: string; top: Knoop; schrijven: boolean; weg: boolean }
export interface In { id: string; sleutel: string; naam: string; owner: string; van: string; aan: string; stand: "open" | "ja" | "nee" }
const D = 'xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns" xmlns:x="http://open-cloud-mesh.org/ns"', esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** `map` = Nextcloud staat in een map op de server, zoals bij voorbeeld.nl/nextcloud. `nieuw` = hij noemt ook de nieuwe velden. */
export async function nepNextcloud(o: { wie?: string; naam?: string; map?: string; nieuw?: boolean } = {}) {
  const wie = o.wie ?? "anna", echt = o.naam ?? "Anna de Vries", web = o.map ?? ""; let n = 0;
  const s = { uit: [] as Uit[], in: [] as In[], berichten: [] as { soort: string; id: string }[], vragen: [] as string[], /** De beheerder zette het uit. */ aan: true, /** Dit antwoordt hij op alles. */ status: 0, /** Dit staat er in zijn uitleg over zichzelf. */ eind: "" };
  const nieuw = (naam: string, in_: Knoop | null, map: boolean, data = ""): Knoop => ({ nr: ++n, naam, in: in_, map, data, versie: n }), knopen = new Set<Knoop>(), kinderen = (k: Knoop) => [...knopen].filter((x) => x.in === k), raak = (k: Knoop | null) => { for (let m = k; m; m = m.in) m.versie = ++n; };
  const zoek = (top: Knoop, delen: string[]) => { let k: Knoop | undefined = top; for (const d of delen) k = k && kinderen(k).find((x) => x.naam === d); return k; };
  const beeld = (pad: string, k: Knoop, u: Uit) => `<d:response><d:href>${esc(pad)}</d:href><d:propstat><d:prop><d:resourcetype>${k.map ? "<d:collection/>" : ""}</d:resourcetype><d:getlastmodified>${new Date(17e11 + k.versie * 1000).toUTCString()}</d:getlastmodified><d:getetag>&quot;${k.versie}&quot;</d:getetag>${k.map ? "" : `<d:getcontentlength>${Buffer.byteLength(k.data)}</d:getcontentlength><d:getcontenttype>text/plain</d:getcontenttype>`}<oc:fileid>${k.nr}</oc:fileid><oc:permissions>${u.schrijven ? (k.map ? "GDNVCK" : "GDNVW") : "G"}</oc:permissions><x:share-permissions>${esc(JSON.stringify(u.schrijven ? ["read", "write"] : ["read"]))}</x:share-permissions></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const server = http.createServer((req, res) => {
    const stukken: Buffer[] = []; req.on("data", (d: Buffer) => stukken.push(d)); req.on("end", () => {
      const body = Buffer.concat(stukken), pad = new URL(req.url!, "http://x").pathname, eigen = `http://${req.headers.host}`, json = (code: number, x: unknown) => void res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(x)); s.vragen.push(`${req.method} ${pad}`);
      if (s.status) return json(s.status, {});
      if (pad === `${web}/.well-known/ocm`) return void res.writeHead(301, { location: `${eigen}${web}/index.php/.well-known/ocm` }).end(); // zo staat het in de uitleg voor nginx
      if (pad === `${web}/ocm-provider/`) return json(200, { enabled: s.aan, apiVersion: "1.0-proposal1", version: "1.1.2", endPoint: `${eigen}${s.eind || `${web}/index.php/ocm`}`, provider: "Nextcloud", resourceTypes: [{ name: "file", shareTypes: ["user", "group"], protocols: { webdav: "/public.php/webdav/" } }], capabilities: ["notifications", "shares"] });
      if (pad === `${web}/index.php/ocm/shares` && req.method === "POST") {
        const b = JSON.parse(body.toString()); if (!s.aan) return json(501, { message: "Server does not support federated cloud sharing" });
        if (req.headers.signature) return json(400, { message: "Invalid signature" });
        if (!b.shareWith || !b.name || !b.providerId || !b.owner || !b.resourceType || !b.shareType || !b.protocol?.options?.sharedSecret || b.protocol.name !== "webdav" || b.resourceType !== "file") return json(400, { message: "Missing arguments" });
        const aan = String(b.shareWith), naam = aan.slice(0, aan.lastIndexOf("@")); if (naam !== wie || aan.slice(naam.length + 1) !== `${req.headers.host}${web}`) return json(400, { message: `User "${naam}" does not exists` });
        s.in.push({ id: String(b.providerId), sleutel: b.protocol.options.sharedSecret, naam: b.name, owner: b.owner, van: b.senderDisplayName, aan, stand: "open" }); return json(201, { recipientDisplayName: echt, recipientUserId: wie });
      }
      if (pad === `${web}/index.php/ocm/notifications` && req.method === "POST") {
        const b = JSON.parse(body.toString()), geheim = b.notification?.sharedSecret, u = s.uit.find((x) => x.id === String(b.providerId) && x.sleutel === geheim), i = s.in.find((x) => x.id === String(b.providerId) && x.sleutel === geheim);
        if (!u && !i) return json(400, { message: "BAD_REQUEST" }); s.berichten.push({ soort: b.notificationType, id: String(b.providerId) }); if (i && b.notificationType === "SHARE_UNSHARED") s.in.splice(s.in.indexOf(i), 1); return json(201, {});
      }
      const basis = `${web}/public.php/webdav`; if (pad !== basis && !pad.startsWith(`${basis}/`)) return void res.writeHead(404).end();
      const u = s.uit.find((x) => !x.weg && req.headers.authorization === `Basic ${Buffer.from(`${x.sleutel}:`).toString("base64")}`); if (!u) return void res.writeHead(401).end();
      const delen = pad.slice(basis.length).split("/").filter(Boolean).map(decodeURIComponent), k = zoek(u.top, delen), boven = zoek(u.top, delen.slice(0, -1)), hier = `${basis}/${delen.map(encodeURIComponent).join("/")}`;
      if (!["PROPFIND", "GET"].includes(req.method!) && !u.schrijven) return void res.writeHead(403).end();
      if (req.method === "PUT") { if (!boven?.map && delen.length) return void res.writeHead(409).end(); if (k && req.headers["if-none-match"] === "*") return void res.writeHead(412).end(); if (k) { k.data = body.toString(); raak(k); } else { knopen.add(nieuw(delen.at(-1)!, boven!, false, body.toString())); raak(boven!); } return void res.writeHead(k ? 204 : 201).end(); }
      if (req.method === "MKCOL") { if (k) return void res.writeHead(405).end(); knopen.add(nieuw(delen.at(-1)!, boven!, true)); raak(boven!); return void res.writeHead(201).end(); }
      if (!k) return void res.writeHead(404).end();
      if (req.method === "DELETE") { knopen.delete(k); raak(k.in); return void res.writeHead(204).end(); }
      if (req.method === "GET") return k.map ? void res.writeHead(405).end() : stuurStuk(req, res, k.data, "text/plain", []);
      const top = k.map ? hier.replace(/\/?$/, "/") : hier;
      res.writeHead(207, { "content-type": "application/xml; charset=utf-8" }).end(`<?xml version="1.0"?>\n<d:multistatus ${D}>${[beeld(top, k, u), ...(req.headers.depth === "1" ? kinderen(k).map((x) => beeld(`${top}${encodeURIComponent(x.naam)}${x.map ? "/" : ""}`, x, u)) : [])].join("")}</d:multistatus>`);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  /** Wat Nextcloud bij een andere cloud leest voordat hij iets stuurt. Een andere waarde voor apiVersion weigert hij. */
  const ontdek = async (cloud: string) => { const r = await fetch(`http://${cloud}/.well-known/ocm`), j = await r.json() as any; if (!j.enabled || j.apiVersion !== "1.0-proposal1" || !j.endPoint) throw new Error("deze cloud kent Nextcloud niet"); return { eind: j.endPoint as string, dav: j.resourceTypes.find((t: any) => t.name === "file").protocols.webdav as string }; };
  const stuur = async (url: string, body: object) => (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).status;
  const vanWie = (a: string) => a.slice(a.lastIndexOf("@") + 1);
  return { staat: s, host, adres: `${wie}@${host}${web}`,
    map: (naam: string, in_: Knoop | null = null) => { const k = nieuw(naam, in_, true); if (in_) knopen.add(k); raak(in_); return k; },
    zet(naam: string, data: string, in_: Knoop | null = null) { const er = in_ && kinderen(in_).find((x) => x.naam === naam), k = er || nieuw(naam, in_, false); k.data = data; if (in_) knopen.add(k); raak(k); return k; },
    /** Anna deelt iets met een adres in een andere cloud. `anders` = wat iemand met kwade bedoelingen erin zou zetten. */
    async deel(top: Knoop, naar: string, schrijven = false, anders: Record<string, unknown> = {}) {
      const u: Uit = { id: String(100 + ++n), sleutel: crypto.randomBytes(12).toString("hex").slice(0, 15), top, schrijven, weg: false }; s.uit.push(u); const ik = `${wie}@${host}${web}`;
      const status = await stuur(`${(await ontdek(vanWie(naar))).eind}/shares`, { shareWith: naar, name: `/${top.naam}`, description: "", providerId: u.id, owner: ik, ownerDisplayName: echt, sender: ik, senderDisplayName: echt, shareType: "user", resourceType: "file",
        protocol: { name: "webdav", options: { sharedSecret: u.sleutel, permissions: "{http://open-cloud-mesh.org/ns}share-permissions" }, ...(o.nieuw ? { webdav: { sharedSecret: u.sleutel, permissions: schrijven ? ["read", "write"] : ["read"], uri: `http://${host}${web}/public.php/webdav/` } } : {}) }, ...anders });
      return { u, status };
    },
    async stop(u: Uit, naar: string) { u.weg = true; return stuur(`${(await ontdek(vanWie(naar))).eind}/notifications`, { notificationType: "SHARE_UNSHARED", resourceType: "file", providerId: u.id, notification: { sharedSecret: u.sleutel, message: "file is no longer shared with you" } }); },
    /** Anna zegt ja of nee tegen iets wat ze kreeg. `stil` = het bericht komt nooit aan. */
    async antwoord(i: In, ja: boolean, stil = false) { i.stand = ja ? "ja" : "nee"; return stil ? 0 : stuur(`${(await ontdek(vanWie(i.owner))).eind}/notifications`, { notificationType: ja ? "SHARE_ACCEPTED" : "SHARE_DECLINED", resourceType: "file", providerId: i.id, notification: { sharedSecret: i.sleutel, message: "Recipient accept the share" } }); },
    /** Zo komt Nextcloud bij wat hij kreeg: met de sleutel als naam, zonder nummer in het adres. */
    async open(i: In, methode: string, pad = "", kop: Record<string, string> = {}, body?: string) { const v = await ontdek(vanWie(i.owner)); return fetch(`http://${vanWie(i.owner)}${v.dav}${pad}`, { method: methode, headers: { authorization: `Basic ${Buffer.from(`${i.sleutel}:`).toString("base64")}`, ...kop }, body }); },
    dicht() { server.closeAllConnections(); server.close(); } };
}
