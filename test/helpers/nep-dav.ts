/** Een nagebootste server met agenda's, adresboeken en taken. `nextcloud` praat zoals Nextcloud (SabreDAV), `icloud` zoals iCloud. Alleen lezen kan. */
import http from "node:http";
import type { AddressInfo } from "node:net";

export interface NepMap { naam: string; soort: "calendar" | "addressbook" | ""; kan?: string[]; kleur?: string; tel: number; dingen: Map<string, { etag: string; data: string }> }
const D = 'xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav" xmlns:card="urn:ietf:params:xml:ns:carddav" xmlns:cs="http://calendarserver.org/ns/" xmlns:x1="http://apple.com/ns/ical/"';
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function nepDav(stijl: "nextcloud" | "icloud", wie = "ik@voorbeeld.test", wachtwoord = "app-1234", /** De bestanden van dezelfde Nextcloud (nep-opslag.ts). */ bestanden?: http.RequestListener) {
  const s = { mappen: new Map<string, NepMap>(), vragen: [] as string[], anders: 0, wachtwoord, status: 0, /** Na zoveel stuks per antwoord is het te veel gevraagd. */ grootste: 0, /** Inloggen in de browser: `inlog` is wat er open staat, `ja` dat iemand toegang gaf. */ inlog: "", ja: false, /** Het wachtwoord dat er dan uitkomt; leeg is steeds een nieuw. */ geeft: "", gemaakt: 0, ingetrokken: [] as string[] };
  let n = 0, tweede = "";
  const basis = stijl === "nextcloud" ? "/remote.php/dav" : "/123456", ik = stijl === "nextcloud" ? `${basis}/principals/users/ik/` : `${basis}/principal/`;
  const agendas = stijl === "nextcloud" ? `${basis}/calendars/ik/` : `${basis}/calendars/`, boeken = stijl === "nextcloud" ? `${basis}/addressbooks/users/ik/` : `${basis}/carddavhome/`;
  const antwoord = (href: string, props: string, mis = "") => `<d:response><d:href>${esc(href)}</d:href>${props ? `<d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>` : ""}${mis ? `<d:propstat><d:prop>${mis}</d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>` : ""}</d:response>`;
  const mapProps = (m: NepMap) => `<d:displayname>${esc(m.naam)}</d:displayname><d:resourcetype><d:collection/>${m.soort === "calendar" ? "<cal:calendar/>" : m.soort ? "<card:addressbook/>" : ""}</d:resourcetype>${m.kan ? `<cal:supported-calendar-component-set>${m.kan.map((c) => `<cal:comp name="${c}"/>`).join("")}</cal:supported-calendar-component-set>` : ""}${m.kleur ? `<x1:calendar-color>${m.kleur}</x1:calendar-color>` : ""}<cs:getctag>"ctag-${m.tel}"</cs:getctag>`;
  const afhandel = (poort: 1 | 2) => (req: http.IncomingMessage, res: http.ServerResponse) => {
    if (bestanden && req.url!.startsWith("/remote.php/dav/files/")) return void bestanden(req, res as never);
    let body = ""; req.on("data", (d) => { body += d; }); req.on("end", () => {
      const pad = decodeURIComponent(new URL(req.url!, "http://x").pathname), geef = (l: string[]) => { res.writeHead(207, { "content-type": "application/xml; charset=utf-8" }).end(`<?xml version="1.0"?>\n<d:multistatus ${D}>${l.join("")}</d:multistatus>`); };
      if (s.status) return void res.writeHead(s.status, { "retry-after": "5" }).end();
      if (stijl === "nextcloud" && pad === "/index.php/login/v2" && req.method === "POST") { s.inlog = `sleutel-${++s.gemaakt}`; s.ja = false; return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ poll: { token: s.inlog, endpoint: "http://intern:8080/login/v2/poll" }, login: `http://${req.headers.host}/login/v2/flow/${s.gemaakt}` })); }
      if (stijl === "nextcloud" && pad === "/login/v2/poll") {
        if (!s.ja || !s.inlog || new URLSearchParams(body).get("token") !== s.inlog) return void res.writeHead(404, { "content-type": "application/json" }).end("[]");
        s.inlog = ""; s.wachtwoord = s.geeft || `gemaakt-${s.gemaakt}`; return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ server: "http://intern:8080", loginName: wie, appPassword: s.wachtwoord }));
      }
      if (stijl === "nextcloud" && pad === "/ocs/v2.php/core/apppassword" && req.method === "DELETE" && req.headers["ocs-apirequest"] === "true") { s.ingetrokken.push(Buffer.from(req.headers.authorization!.slice(6), "base64").toString().split(":")[1]); return void res.writeHead(200).end(); }
      if (stijl === "nextcloud" && pad.startsWith("/.well-known/")) return void res.writeHead(301, { location: `${basis}/` }).end();
      if (stijl === "nextcloud" && !pad.startsWith(basis)) return void res.writeHead(req.method === "PROPFIND" ? 405 : 200, { "content-type": "text/html" }).end("<!DOCTYPE html><html></html>");
      if (req.headers.authorization !== `Basic ${Buffer.from(`${wie}:${s.wachtwoord}`).toString("base64")}`) return void res.writeHead(401).end();
      if (!["PROPFIND", "REPORT"].includes(req.method!)) { s.anders++; return void res.writeHead(403).end(); }
      s.vragen.push(`${req.method} ${pad} ${/<(?:c|a):([a-z-]+)[ >]/.exec(body)?.[1] ?? ""}`.trim());
      // iCloud: de lijst staat op een andere server dan waar je begint.
      if (pad === "/" || pad === `${basis}/`) return geef([antwoord(pad, `<d:current-user-principal><d:href>${ik}</d:href></d:current-user-principal>`, "<cal:calendar-home-set/>")]);
      if (pad === ik) return geef([antwoord(ik, `<d:current-user-principal><d:href>${ik}</d:href></d:current-user-principal><cal:calendar-home-set><d:href>${tweede}${agendas}</d:href></cal:calendar-home-set><card:addressbook-home-set><d:href>${tweede}${boeken}</d:href></card:addressbook-home-set>`)]);
      if (stijl === "icloud" && poort === 1) return void res.writeHead(404).end();
      if (pad === agendas || pad === boeken) return geef([antwoord(pad, "<d:resourcetype><d:collection/></d:resourcetype>"), ...[...s.mappen].filter(([p]) => p.startsWith(pad)).map(([p, m]) => antwoord(p.replace(/ /g, "%20").replace("@", "%40"), mapProps(m), "<d:owner/>"))]);
      const m = s.mappen.get(pad); if (!m) return void res.writeHead(404).end();
      const hrefs = [...body.matchAll(/<d:href>([^<]+)<\/d:href>/g)].map((x) => decodeURIComponent(x[1]));
      if (hrefs.length) {
        s.grootste = Math.max(s.grootste, hrefs.length); const naam = m.soort === "calendar" ? "cal:calendar-data" : "card:address-data";
        return geef(hrefs.map((h) => { const d = m.dingen.get(h.slice(pad.length)); return d ? antwoord(h, `<d:getetag>"${d.etag}"</d:getetag><${naam}>${stijl === "icloud" ? `<![CDATA[${d.data}]]>` : esc(d.data).replace(/\r/g, "&#13;")}</${naam}>`) : `<d:response><d:href>${esc(h)}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>`; }));
      }
      if (req.method === "PROPFIND" && req.headers.depth === "0") return geef([antwoord(pad, `<cs:getctag>"ctag-${m.tel}"</cs:getctag>`, "<d:sync-token/>")]);
      const wil = /comp-filter name="(VEVENT|VTODO)"/.exec(body)?.[1], l = [...m.dingen].filter(([, d]) => !wil || d.data.includes(`BEGIN:${wil}`));
      return geef([...(req.method === "PROPFIND" ? [antwoord(pad, "<d:resourcetype><d:collection/><card:addressbook/></d:resourcetype>")] : []), ...l.map(([f, d]) => antwoord(pad + encodeURIComponent(f), `<d:getetag>"${d.etag}"</d:getetag><d:resourcetype/>`))]);
    });
  };
  const servers = [http.createServer(afhandel(1)), http.createServer(afhandel(2))];
  for (const x of servers) await new Promise<void>((r) => x.listen(0, "127.0.0.1", r));
  const adres = servers.map((x) => `http://127.0.0.1:${(x.address() as AddressInfo).port}`); if (stijl === "icloud") tweede = adres[1];
  const map = (id: string, m: Partial<NepMap> & { naam: string; soort: NepMap["soort"] }) => { const p = `${m.soort === "addressbook" ? boeken : agendas}${id}/`; s.mappen.set(p, { tel: ++n, dingen: new Map(), ...m }); return p; };
  const zet = (p: string, f: string, regels: string[]) => { const m = s.mappen.get(p)!; m.dingen.set(f, { etag: `e${++n}`, data: regels.join("\r\n") + "\r\n" }); m.tel = n; };
  const weg = (p: string, f: string) => { const m = s.mappen.get(p)!; m.dingen.delete(f); m.tel = ++n; };
  return { staat: s, adres: adres[0], map, zet, weg, dicht: () => { for (const x of servers) { x.closeAllConnections(); x.close(); } } };
}
export const event = (uid: string, titel: string, start: string, ...meer: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//nep//NL", "BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20260101T000000Z", `DTSTART${start}`, `SUMMARY:${titel}`, ...meer, "END:VEVENT", "END:VCALENDAR"];
export const todo = (uid: string, titel: string, ...meer: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VTODO", `UID:${uid}`, `SUMMARY:${titel}`, ...meer, "END:VTODO", "END:VCALENDAR"];
export const kaart = (uid: string, naam: string, ...meer: string[]) => ["BEGIN:VCARD", "VERSION:3.0", `UID:${uid}`, `FN:${naam}`, `N:${naam.split(" ").reverse().join(";")};;;`, ...meer, "END:VCARD"];
