/** Een nagebootste Dropbox (API v2): aanmelden, alles op een rij, wat er veranderde per plek, en downloaden. Alleen lezen kan; al het andere weigert hij. */
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { stuurStuk } from "./stuk.js";

export interface NepItem { id: string; pad: string; map: boolean; data: string; tijd: string; rev: string; /** Een document zonder eigen bestand: wat Dropbox ervan kan maken. */ als?: { export_as?: string; export_options?: string[] }; dicht?: boolean }
export async function nepDropbox(blad = 2000) {
  const s = { toegang: new Set<string>(), vernieuw: new Set<string>(), /** Een code hoort bij het bewijs waarmee iemand begon. */ codes: new Map<string, string>(), adres: null as URL | null, items: new Map<string, NepItem>(), log: [] as string[], opgehaald: [] as string[], stukken: [] as string[], vragen: [] as string[], anders: 0, blad,
    /** Een map na wat erin zit noemen. */ omgekeerd: false,
    /** druk = 429, verlopen = de plek waar we waren geldt niet meer, scope = de vinkjes staan niet aan, kapot = het bestand breekt af */
    storing: "" as "" | "druk" | "verlopen" | "scope" | "kapot" };
  let n = 0, klok = Date.parse("2026-01-01T00:00:00Z"); const tik = () => new Date((klok += 60_000)).toISOString().replace(".000", ""), nr = () => `id:${crypto.createHash("md5").update(String(++n)).digest("base64url")}`;
  const naam = (pad: string) => pad.slice(pad.lastIndexOf("/") + 1);
  const beeld = (plek: string) => { const i = s.items.get(plek); return !i ? { ".tag": "deleted", name: naam(plek), path_lower: plek, path_display: plek } : { ".tag": i.map ? "folder" : "file", name: naam(i.pad), path_lower: plek, path_display: i.pad, id: i.id,
    ...(i.map ? {} : { client_modified: i.tijd, server_modified: "2026-12-01T00:00:00Z", rev: i.rev, size: Buffer.byteLength(i.data), content_hash: crypto.createHash("sha256").update(i.data).digest("hex"), is_downloadable: !i.als, ...(i.als ? { export_info: i.als } : {}) }) }; };
  const server = http.createServer((req, res) => {
    const delen: Buffer[] = []; req.on("data", (d: Buffer) => delen.push(d)); req.on("end", () => {
      const u = new URL(req.url!, "http://x"), tekst = Buffer.concat(delen).toString(), geef = (status: number, o: unknown, kop = {}) => { res.writeHead(status, { "content-type": "application/json", ...kop }).end(JSON.stringify(o)); }, nee = (status: number, reden: string, kop = {}) => geef(status, { error_summary: `${reden}/..`, error: { ".tag": reden.split("/")[0] } }, kop);
      if (u.pathname === "/token") {
        const f = new URLSearchParams(tekst); if (f.get("client_id") !== "sleutel-1" || f.has("client_secret")) return geef(400, { error: "invalid_client" });
        if (f.get("grant_type") === "authorization_code") { const bij = s.codes.get(f.get("code")!); if (!bij || bij !== crypto.createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url") || f.has("redirect_uri")) return geef(400, { error: "invalid_grant" }); s.codes.delete(f.get("code")!); const v = `v${++n}`, t = `t${n}`; s.toegang.add(t); s.vernieuw.add(v); return geef(200, { access_token: t, refresh_token: v, expires_in: 14400, token_type: "bearer" }); }
        // Bij het vernieuwen geeft Dropbox geen nieuwe: de eerste blijft gelden.
        if (!s.vernieuw.has(f.get("refresh_token")!)) return geef(400, { error: "invalid_grant" }); const t = `t${++n}`; s.toegang.add(t); return geef(200, { access_token: t, expires_in: 14400, token_type: "bearer" });
      }
      if (!s.toegang.has(req.headers.authorization?.slice(7) ?? "")) return nee(401, "expired_access_token");
      if (s.storing === "druk") return nee(429, "too_many_requests", { "retry-after": "120" });
      const bij = (p: string) => (p.startsWith("id:") ? [...s.items].find(([, i]) => i.id === p) : [...s.items].find(([k]) => k === p.toLowerCase())), wat = u.pathname.replace("/2/", "");
      if (wat === "files/download" || wat === "files/export") {
        if (req.method !== "GET") { s.anders++; return nee(405, "nee"); } if (s.storing === "scope") return nee(401, "missing_scope");
        const arg = JSON.parse(u.searchParams.get("arg")!) as { path: string; export_format?: string }, i = bij(arg.path)?.[1]; if (!i || i.map) return nee(409, "path/not_found"); if (i.dicht) return nee(409, "path/restricted_content");
        if (!!i.als !== (wat === "files/export")) return nee(409, i.als ? "unsupported_file" : "non_exportable"); if (arg.export_format && !i.als!.export_options?.includes(arg.export_format)) return nee(409, "invalid_export_format");
        s.opgehaald.push(naam(i.pad)); if (s.storing === "kapot") { res.writeHead(200, { "content-length": String(i.data.length + 10) }); res.write(i.data); return void setTimeout(() => res.destroy(), 20); }
        return stuurStuk(req, res, i.als ? `${arg.export_format ?? i.als.export_as}:${i.data}` : i.data, "application/octet-stream", s.stukken);
      }
      if (req.method !== "POST" || req.headers["content-type"] !== "application/json") { s.anders++; return nee(400, "nee"); }
      const v = JSON.parse(tekst) as { path: string; recursive?: boolean; cursor: string } | null; s.vragen.push(wat);
      if (wat === "users/get_current_account") return v === null ? geef(200, { account_id: "dbid:1", email: "ik@voorbeeld.test", name: { display_name: "Ik" } }) : nee(400, "nee");
      if (s.storing === "scope") return nee(401, "missing_scope");
      if (wat === "files/get_metadata") { const i = bij(v!.path); return i ? geef(200, beeld(i[0])) : nee(409, "path/not_found"); }
      if (wat === "files/list_folder/get_latest_cursor") return geef(200, { cursor: `w${s.log.length}` });
      const stuk = (alle: string[], van: number, verder: (tot: number) => string, eind: string) => { const l = alle.slice(van, van + s.blad), tot = van + l.length; return geef(200, { entries: l.map(beeld), cursor: tot < alle.length ? verder(tot) : eind, has_more: tot < alle.length }); };
      const alles = () => { const l = [...s.items.keys()].sort(); return s.omgekeerd ? l.reverse() : l; };
      if (wat === "files/list_folder") {
        if (v!.recursive) return stuk(alles(), 0, (t) => `l${t}`, `w${s.log.length}`);
        const top = v!.path ? bij(v!.path)?.[0] : ""; return top === undefined ? nee(409, "path/not_found") : stuk(alles().filter((p) => p.slice(0, p.lastIndexOf("/")) === top), 0, () => "", "x");
      }
      if (wat === "files/list_folder/continue") {
        if (v!.cursor[0] === "l") return stuk(alles(), Number(v!.cursor.slice(1)), (t) => `l${t}`, `w${s.log.length}`);
        if (s.storing === "verlopen") return nee(409, "reset");
        // Van elke plek alleen hoe hij er nu bij staat, op volgorde van de laatste wijziging.
        const [van, tot = s.log.length, bij_ = 0] = v!.cursor.slice(1).split("-").map(Number), l = s.log.slice(van, tot), uniek = l.filter((p, i) => l.lastIndexOf(p) === i); return stuk(uniek, bij_, (t) => `w${van}-${tot}-${t}`, `w${tot}`);
      }
      s.anders++; return nee(400, "nee");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const zet = (pad: string, data: string, o: Partial<NepItem> = {}) => { const p = pad.toLowerCase(), was = s.items.get(p); s.items.set(p, { id: was?.id ?? nr(), pad, map: false, data, tijd: tik(), rev: `r${++n}`, ...o }); s.log.push(p); };
  const map = (pad: string) => { const p = pad.toLowerCase(); s.items.set(p, { id: nr(), pad, map: true, data: "", tijd: "", rev: "" }); s.log.push(p); };
  const onder = (p: string) => [...s.items.keys()].filter((x) => x === p || x.startsWith(`${p}/`)).sort();
  /** Een map weg: Dropbox noemt alleen de map. */
  const weg = (pad: string) => { const p = pad.toLowerCase(); for (const x of onder(p)) s.items.delete(x); s.log.push(p); };
  const naar = (van: string, pad: string) => { const p = van.toLowerCase(), mee = onder(p).map((x) => s.items.get(x)!); for (const i of mee) s.items.delete(i.pad.toLowerCase()); s.log.push(p); for (const i of mee) { i.pad = pad + i.pad.slice(van.length); s.items.set(i.pad.toLowerCase(), i); s.log.push(i.pad.toLowerCase()); } };
  /** Wat iemand bij Dropbox doet: toestemming geven. Dan staat er een code. */
  const log = (adres: string) => { const u = new URL(adres), code = crypto.randomUUID(); if (u.searchParams.has("redirect_uri") || u.searchParams.get("code_challenge_method") !== "S256") throw new Error("geen code voor " + adres); s.codes.set(code, u.searchParams.get("code_challenge")!); s.adres = u; return code; };
  return { staat: s, basis, zet, map, weg, naar, log, dicht: () => { server.closeAllConnections(); server.close(); } };
}
