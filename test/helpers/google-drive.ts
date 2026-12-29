/** Een nagebootste Google Drive: aanmelden, lijst, veranderingen, downloaden en omzetten. Alleen lezen kan; al het andere weigert hij. */
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { nepAccount } from "./google-account.js";
import { stuurStuk } from "./stuk.js";

const G = "application/vnd.google-apps.", LEESADRES = "lezer@proef.iam.gserviceaccount.com", paar = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
/** Het sleutelbestand zoals Google het geeft. */
export const sleutelbestand = () => JSON.stringify({ type: "service_account", project_id: "proef", client_email: LEESADRES, private_key: paar.privateKey.export({ type: "pkcs8", format: "pem" }), token_uri: "https://elders.test/token" }, null, 2);
export interface NepBestand { id: string; name: string; mimeType: string; parents?: string[]; modifiedTime: string; trashed?: boolean; data?: Buffer; canDownload?: boolean }
export async function nepDrive(blad = 1000) {
  const s = { geheim: "geheim-van-google", toegang: new Set<string>(), vernieuw: new Set<string>(), codes: new Map<string, string | null>(), ingetrokken: [] as string[], terug: "", scope: "", bestanden: new Map<string, NepBestand>(), veranderd: [] as { fileId: string; removed?: boolean }[], opgehaald: [] as string[], stukken: [] as string[], anders: 0, blad, begin: 0,
    /** apart gedrag: druk = 429, api = API staat uit, kapot = het bestand breekt af, tokens = de plek in de veranderingen geldt niet meer */
    /** Met dit adres gedeeld: nummer van het bestand of de map, en wie het deelde. */
    gedeeld: new Map<string, string>(), leest: new Set<string>(), sleutelGeldt: true, storing: "" as "" | "druk" | "api" | "kapot" | "tokens" };
  const account = nepAccount();
  let n = 0, klok = Date.parse("2026-01-01T00:00:00Z");
  const beeld = (f: NepBestand) => ({ id: f.id, name: f.name, mimeType: f.mimeType, parents: f.parents, modifiedTime: f.modifiedTime, trashed: !!f.trashed, capabilities: { canDownload: f.canDownload !== false }, ...(f.mimeType === `${G}folder` ? {} : { size: String(f.data?.length ?? 0) }), ...(f.mimeType.startsWith(G) ? {} : { sha256Checksum: crypto.createHash("sha256").update(f.data!).digest("hex") }) });
  const inPrullenbak = (f?: NepBestand): boolean => !!f && (!!f.trashed || inPrullenbak(s.bestanden.get(f.parents?.[0] ?? "")));
  const server = http.createServer((req, res) => {
    const delen: Buffer[] = []; req.on("data", (d: Buffer) => delen.push(d)); req.on("end", () => {
      const u = new URL(req.url!, "http://x"), geef = (status: number, o: unknown) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(o)); }, nee = (status: number, reason: string) => geef(status, { error: { code: status, errors: [{ reason }] } });
      if (u.pathname === "/token") {
        const f = new URLSearchParams(Buffer.concat(delen).toString());
        if (f.get("grant_type") === "urn:ietf:params:oauth:grant-type:jwt-bearer") {
          const [kop, inhoud, teken] = f.get("assertion")!.split("."), c = JSON.parse(Buffer.from(inhoud, "base64url").toString()) as { iss: string; scope: string; aud: string; iat: number; exp: number };
          if (!s.sleutelGeldt || c.iss !== LEESADRES || c.aud !== "https://oauth2.googleapis.com/token" || c.exp - c.iat > 3600 || !crypto.verify("RSA-SHA256", Buffer.from(`${kop}.${inhoud}`), paar.publicKey, Buffer.from(teken, "base64url"))) return geef(400, { error: "invalid_grant" });
          const t = `s${++n}`; s.scope = c.scope; s.toegang.add(t); s.leest.add(t); return geef(200, { access_token: t, expires_in: 3599 });
        }
        if (f.get("client_id") !== "client-1" || f.get("client_secret") !== s.geheim) return geef(401, { error: "invalid_client" });
        if (f.get("grant_type") === "authorization_code") { const eist = s.codes.get(f.get("code")!), klopt = eist === null || eist === crypto.createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url"); if (!s.codes.delete(f.get("code")!) || !klopt || f.get("redirect_uri") !== s.terug) return geef(400, { error: "invalid_grant" }); const v = `vernieuw-${++n}`, t = `t${n}`; s.toegang.add(t); s.vernieuw.add(v); return geef(200, { access_token: t, refresh_token: v, expires_in: 3599, scope: s.scope, ...(/\bopenid\b/.test(s.scope) ? { id_token: `x.${Buffer.from(JSON.stringify({ email: "Ik@voorbeeld.test" })).toString("base64url")}.x` } : {}) }); }
        // Net als bij de echte: bij het vernieuwen komt er geen nieuwe refresh_token.
        if (!s.vernieuw.has(f.get("refresh_token")!)) return geef(400, { error: "invalid_grant" }); const t = `t${++n}`; s.toegang.add(t); return geef(200, { access_token: t, expires_in: 3599 });
      }
      // Eén toegang intrekken haalt bij Google alles weg wat iemand aan dit project gaf.
      if (u.pathname === "/revoke") {
        const t = new URLSearchParams(Buffer.concat(delen).toString()).get("token") ?? ""; if (s.storing === "druk") return geef(503, {}); if (!s.vernieuw.has(t)) return geef(400, { error: "invalid_token" });
        s.ingetrokken.push(t); s.vernieuw.clear(); for (const x of s.toegang) if (!s.leest.has(x)) s.toegang.delete(x); return geef(200, {});
      }
      if (req.method !== "GET") { s.anders++; return nee(403, "insufficientPermissions"); }
      if (!s.toegang.has(req.headers.authorization?.slice(7) ?? "")) return nee(401, "authError");
      if (s.storing === "druk") return nee(429, "rateLimitExceeded"); if (s.storing === "api") return nee(403, "accessNotConfigured");
      if (account.antwoord(u, geef)) return;
      const pad = u.pathname.replace("/drive/v3/", ""), q = u.searchParams, van = Number(q.get("pageToken") ?? 0);
      // Het leesadres ziet alleen wat gedeeld is, en niet in welke map dat bij de ander staat.
      const gast = s.leest.has(req.headers.authorization!.slice(7)), ziet = (f?: NepBestand): boolean => !gast || (!!f && (s.gedeeld.has(f.id) || ziet2(f))), ziet2 = (f: NepBestand) => { const o = s.bestanden.get(f.parents?.[0] ?? ""); return !!o && ziet(o); };
      const toon = (f: NepBestand) => { const { parents, ...b } = beeld(f); return !gast ? { ...b, parents } : { ...b, ...(ziet2(f) ? { parents } : {}), owners: [{ emailAddress: s.gedeeld.get(f.id) ?? "Ik@voorbeeld.test" }] }; };
      if (pad === "about") return geef(200, { user: { emailAddress: gast ? LEESADRES : "ik@voorbeeld.test" } });
      if (pad === "files/root") return geef(200, { id: "wortel" });
      if (pad === "changes/startPageToken") return geef(200, { startPageToken: String(s.veranderd.length) });
      if (pad === "changes") {
        if (s.storing === "tokens") return nee(400, "invalid"); const l = s.veranderd.slice(van, van + s.blad), eind = van + l.length;
        return geef(200, { changes: l.map((v) => { const f = s.bestanden.get(v.fileId); return f && !v.removed && ziet(f) ? { fileId: v.fileId, removed: false, file: { ...toon(f), trashed: inPrullenbak(f) } } : { fileId: v.fileId, removed: true }; }), ...(eind < s.veranderd.length ? { nextPageToken: String(eind) } : { newStartPageToken: String(eind) }) });
      }
      if (pad === "files") {
        const vraag = q.get("q") ?? "", in_ = [...vraag.matchAll(/'((?:\\'|[^'])*)' in parents/g)].map((m) => m[1]), met = vraag.includes("sharedWithMe = true"), alle = [...s.bestanden.values()].filter((f) => !inPrullenbak(f) && ziet(f) && (!met || s.gedeeld.has(f.id)) && (!in_.length || in_.includes(f.parents?.[0] ?? "")) && (!vraag.includes("mimeType =") || f.mimeType === `${G}folder`));
        return geef(200, { files: alle.slice(van, van + s.blad).map(toon), ...(van + s.blad < alle.length ? { nextPageToken: String(van + s.blad) } : {}) });
      }
      const m = /^files\/([^/]+)(\/export)?$/.exec(pad), f = m && s.bestanden.get(decodeURIComponent(m[1])); if (!f || !ziet(f) || f.mimeType === `${G}folder`) return nee(404, "notFound");
      if (f.canDownload === false) return nee(403, "cannotDownloadFile"); s.opgehaald.push(f.name);
      if (m[2]) { if (!q.get("mimeType")) return nee(400, "required"); if (f.data!.length > 10 * 1024 ** 2) return nee(403, "exportSizeLimitExceeded"); return void res.writeHead(200, { "content-type": q.get("mimeType")! }).end(Buffer.concat([f.data!, Buffer.from(`\nexport ${++n}`)])); }
      if (f.mimeType.startsWith(G)) return nee(403, "fileNotDownloadable");
      if (s.storing === "kapot") { res.writeHead(200, { "content-length": String(f.data!.length + 10) }); res.write(f.data!); return void setTimeout(() => res.destroy(), 20); }
      stuurStuk(req, res, f.data!, f.mimeType, s.stukken);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, tik = () => new Date((klok += 60_000)).toISOString();
  /** Iets neerzetten of wijzigen, zoals iemand dat bij Google doet. */
  const zet = (id: string, v: Partial<Omit<NepBestand, "data" | "id">> & { data?: string | Buffer; in?: string }) => {
    const { in: in_, data, ...rest } = v, was = s.bestanden.get(id);
    s.bestanden.set(id, { id, name: id, mimeType: "text/plain", parents: ["wortel"], data: Buffer.from(""), ...was, ...rest, ...(in_ === undefined ? {} : { parents: in_ ? [in_] : undefined }), ...(data === undefined ? {} : { data: Buffer.from(data) }), modifiedTime: rest.modifiedTime ?? (data !== undefined || !was ? tik() : was.modifiedTime) });
    s.veranderd.push({ fileId: id });
  };
  const map = (id: string, name: string, in_ = "wortel") => zet(id, { name, in: in_, mimeType: `${G}folder` });
  const weg = (id: string) => { s.bestanden.delete(id); s.veranderd.push({ fileId: id, removed: true }); };
  /** Wat de browser doet: toestemming geven en teruggaan met een code. */
  const log = (adres: string, zonder?: RegExp) => { const u = new URL(adres), code = `4/${crypto.randomUUID()}`; s.codes.set(code, u.searchParams.get("code_challenge")); s.terug = u.searchParams.get("redirect_uri")!; s.scope = u.searchParams.get("scope")!.split(" ").filter((x) => !zonder?.test(x)).join(" "); return `${new URL(s.terug).pathname}?${new URLSearchParams({ code, state: u.searchParams.get("state")! })}`; };
  /** Delen met het leesadres, of daarmee stoppen (wie = null). */
  const deel = (id: string, wie: string | null = "Ik@voorbeeld.test") => { if (wie) s.gedeeld.set(id, wie); else s.gedeeld.delete(id); s.veranderd.push({ fileId: id }); };
  return { staat: s, account, basis, zet, map, weg, deel, log, dicht: () => { server.closeAllConnections(); server.close(); } };
}
