/** Een nagebootste OneDrive (Microsoft Graph): aanmelden, delta, mappen en downloaden. Alleen lezen kan; al het andere weigert hij. De rest van dat account staat in outlook.ts. */
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { stuurStuk } from "./stuk.js";

export interface NepItem { id: string; name: string; in: string; soort: "bestand" | "map" | "pakket" | "elders"; mime: string; tijd: string; data: Buffer; onveilig?: boolean }
export type Erbij = (u: URL, req: http.IncomingMessage, rechten: string, geef: (status: number, o: unknown, kop?: object) => void, res: http.ServerResponse) => boolean;
export async function nepOneDrive(blad = 1000, erbij?: Erbij) {
  const s = { /** Wie met een korte code inlogt: `ja` of `nee` zegt wat er bij Microsoft gebeurde. */ apparaat: null as null | { code: string; scope: string; stand: "" | "ja" | "nee" }, /** De app mag niet zonder geheim inloggen. */ dicht: false, toegang: new Set<string>(), vernieuw: new Set<string>(), scope: "", items: new Map<string, NepItem>(), log: [] as { id: string; weg?: boolean }[], opgehaald: [] as string[], stukken: [] as string[], anders: 0, sleutelMee: 0, blad, wie: "ik@werk.test",
    /** Zoals het vanaf april 2027 gaat: de inhoud komt meteen terug, zonder doorverwijzing. */ meteen: false,
    /** druk = 429, geen = geen OneDrive, weigert = het tijdelijke adres geeft 401, kapot = het bestand breekt af, verlopen = 410 op de plek waar we waren */
    storing: "" as "" | "druk" | "geen" | "weigert" | "kapot" | "verlopen" };
  let n = 0, klok = Date.parse("2026-01-01T00:00:00Z"); const tijdelijk = new Map<string, NepItem>(), /** Waar een code, toegang of vernieuwing toestemming voor heeft. */ rechten = new Map<string, string>();
  const beeld = (i: NepItem) => ({ id: i.id, name: i.name, webUrl: `https://werk.sharepoint.test/${i.id}`, parentReference: { driveId: "d1", id: i.in }, lastModifiedDateTime: "2026-12-01T00:00:00Z", fileSystemInfo: { lastModifiedDateTime: i.tijd }, size: i.data.length,
    ...(i.soort === "map" ? { folder: { childCount: 1 } } : i.soort === "pakket" ? { package: { type: "oneNote" } } : i.soort === "elders" ? { remoteItem: { id: "x", folder: {} } } : { file: { mimeType: i.mime, hashes: { quickXorHash: crypto.createHash("md5").update(i.data).digest("base64") } } }), ...(i.onveilig ? { malware: {} } : {}) });
  const WORTEL = { id: "wortel", name: "root", root: {}, folder: {} };
  const server = http.createServer((req, res) => {
    const delen: Buffer[] = []; req.on("data", (d: Buffer) => delen.push(d)); req.on("end", () => {
      const u = new URL(req.url!, `http://${req.headers.host}`), geef = (status: number, o: unknown, kop = {}) => { res.writeHead(status, { "content-type": "application/json", ...kop }).end(JSON.stringify(o)); }, nee = (status: number, code: string, kop = {}) => geef(status, { error: { code, message: code } }, kop);
      const stuur = (i: NepItem) => { if (s.storing === "kapot") { res.writeHead(200, { "content-length": String(i.data.length + 10) }); res.write(i.data); return void setTimeout(() => res.destroy(), 20); } stuurStuk(req, res, i.data, i.mime, s.stukken); };
      if (u.pathname === "/token" || u.pathname === "/apparaat") {
        const f = new URLSearchParams(Buffer.concat(delen).toString()); if (f.get("client_id") !== "app-1" || f.has("client_secret") || s.dicht) return geef(s.dicht ? 401 : 400, { error: s.dicht ? "invalid_client" : "unauthorized_client" });
        if (u.pathname === "/apparaat") { s.scope = f.get("scope")!; s.apparaat = { code: crypto.randomUUID(), scope: s.scope, stand: "" }; rechten.set(s.apparaat.code, s.scope); return geef(200, { device_code: s.apparaat.code, user_code: "BCDF2345", verification_uri: `http://${req.headers.host}/inloggen`, interval: 1, expires_in: 900 }); }
        if (f.get("grant_type") === "urn:ietf:params:oauth:grant-type:device_code") {
          const a = s.apparaat; if (!a || a.code !== f.get("device_code")) return geef(400, { error: "bad_verification_code" });
          if (a.stand !== "ja") return geef(400, { error: a.stand ? "authorization_declined" : "authorization_pending" }); s.apparaat = null;
        }
        else if (!s.vernieuw.has(f.get("refresh_token")!)) return geef(400, { error: "invalid_grant" });
        const v = `v${++n}`, t = `t${n}`; s.toegang.add(t); s.vernieuw.add(v); const r = rechten.get(f.get("device_code") ?? f.get("refresh_token")!) ?? ""; rechten.set(t, r).set(v, r); return geef(200, { access_token: t, refresh_token: v, expires_in: 3599, scope: s.scope });
      }
      if (req.method !== "GET") { s.anders++; return nee(403, "accessDenied"); }
      const tijd = /^\/tijdelijk\/(.+)$/.exec(u.pathname);
      if (tijd) { if (req.headers.authorization) { s.sleutelMee++; return nee(401, "unauthenticated"); } const i = tijdelijk.get(tijd[1]); if (!i || s.storing === "weigert") return void res.writeHead(401).end(); return stuur(i); }
      if (!s.toegang.has(req.headers.authorization?.slice(7) ?? "")) return nee(401, "InvalidAuthenticationToken");
      if (erbij?.(u, req, rechten.get(req.headers.authorization!.slice(7)) ?? "", geef, res)) return;
      if (s.storing === "druk") return nee(429, "activityLimitReached", { "retry-after": "120" }); if (s.storing === "geen") return nee(404, "ResourceNotFound");
      const pad = u.pathname.replace("/v1.0/me/drive", ""), basis = `http://${req.headers.host}/v1.0/me/drive`;
      if (pad === "") return geef(200, { id: "d1", driveType: "business", owner: { user: { email: s.wie, displayName: "Es, Ik van" } } });
      if (pad === "/root") return geef(200, { id: "wortel" });
      if (pad === "/root/delta") {
        const token = u.searchParams.get("token"), link = (t: string) => `${basis}/root/delta?token=${t}`;
        if (token === "latest") return geef(200, { value: [], "@odata.deltaLink": link(`d${s.log.length}`) });
        if (token?.startsWith("d")) {
          if (s.storing === "verlopen") return nee(410, "resyncChangesApplyDifferences", { location: `${basis}/root/delta` });
          const van = Number(token.slice(1)), l = s.log.slice(van, van + s.blad), eind = van + l.length;
          return geef(200, { value: [WORTEL, ...l.map((x) => { const i = s.items.get(x.id); return i && !x.weg ? beeld(i) : { id: x.id, deleted: { state: "deleted" } }; })], ...(eind < s.log.length ? { "@odata.nextLink": link(`d${eind}`) } : { "@odata.deltaLink": link(`d${eind}`) }) });
        }
        const van = Number(token?.slice(1) ?? 0), alle = [...s.items.values()];
        return geef(200, { value: [...(van ? [] : [WORTEL]), ...alle.slice(van, van + s.blad).map(beeld)], ...(van + s.blad < alle.length ? { "@odata.nextLink": link(`l${van + s.blad}`) } : { "@odata.deltaLink": link(`d${s.log.length}`) }) });
      }
      const een = /^\/items\/([^/]+)$/.exec(pad), dit = een && s.items.get(decodeURIComponent(een[1])); if (dit) return geef(200, beeld(dit));
      const m = /^\/items\/([^/]+)\/(children|content)$/.exec(pad), id = m && decodeURIComponent(m[1]); if (!m || !id) return nee(400, "invalidRequest");
      if (m[2] === "children") return geef(200, { value: [...s.items.values()].filter((i) => i.in === id).map(beeld) });
      const i = s.items.get(id); if (!i || i.soort !== "bestand") return nee(404, "itemNotFound"); s.opgehaald.push(i.name);
      if (s.meteen) return stuur(i); const sleutel = crypto.randomUUID(); tijdelijk.set(sleutel, i); res.writeHead(302, { location: `http://${req.headers.host}/tijdelijk/${sleutel}` }).end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, tik = () => new Date((klok += 60_000)).toISOString();
  /** Iets neerzetten of wijzigen, zoals iemand dat bij Microsoft doet. */
  const zet = (id: string, v: Partial<Omit<NepItem, "data" | "id">> & { data?: string }) => {
    const { data, ...rest } = v, was = s.items.get(id);
    s.items.set(id, { id, name: id, in: "wortel", soort: "bestand", mime: "text/plain", data: Buffer.from(""), ...was, ...rest, ...(data === undefined ? {} : { data: Buffer.from(data) }), tijd: rest.tijd ?? (data !== undefined || !was ? tik() : was.tijd) }); s.log.push({ id });
  };
  const map = (id: string, name: string, in_ = "wortel") => zet(id, { name, in: in_, soort: "map" });
  const weg = (id: string) => { s.items.delete(id); s.log.push({ id, weg: true }); };
  /** Wat iemand bij Microsoft doet: de code intikken, inloggen en toestemming geven. */
  const ja = (stand: "ja" | "nee" = "ja") => { s.apparaat!.stand = stand; return s.apparaat!.scope; };
  /** Een toegang die ergens anders vandaan komt (bedrijf.ts). */
  const laatToe = (t: string, mag: string) => { s.toegang.add(t); rechten.set(t, mag); };
  return { staat: s, basis, zet, map, weg, ja, laatToe, dicht: () => { server.closeAllConnections(); server.close(); } };
}
