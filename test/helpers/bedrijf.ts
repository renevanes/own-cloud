/**
 * Een nagebootst bedrijf bij Microsoft 365: inloggen als beheerder, akkoord geven, en daarna met een toegang voor het hele bedrijf mail, agenda's,
 * bestanden en gedeelde schijven lezen. Iedere persoon heeft zijn eigen nagebootste Outlook en OneDrive (outlook.ts). Alleen lezen kan.
 */
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { nepOneDrive } from "./onedrive.js";
import { nepOutlook } from "./outlook.js";

export const TENANT = "11111111-2222-4333-8444-555555555555", APP = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", GEHEIM = "geheim~van~de~app";
export const RECHTEN = ["User.Read.All", "GroupMember.Read.All", "Mail.Read", "Calendars.Read", "Contacts.Read", "Tasks.Read.All", "Sites.Read.All"];
interface Map_ { id: string; displayName: string; ouder: string | null; vast?: string; log: string[] }
interface Bericht { id: string; map: string; nr: string; onderwerp: string; datum: string; isRead: boolean; ster: boolean; isDraft: boolean; mime: Buffer }

export async function nepBedrijf(blad = 2) {
  const s = { rechten: new Set(RECHTEN), /** Wat er in Microsoft staat. */ akkoord: true, /** druk = 429 op mail, verlopen = 410 op de plek waar we waren */ storing: "" as "" | "druk" | "verlopen", anders: 0, tokens: 0, geheim: GEHEIM, opgehaald: [] as string[], vragen: [] as string[], tegelijk: 0, meest: 0, toegang: new Set<string>(),
    mensen: [] as { id: string; displayName: string; mail: string | null; accountEnabled: boolean; userType: string }[], sites: [] as { id: string; displayName: string; webUrl: string; isPersonalSite?: boolean; drives: { id: string; name: string; groep?: string; driveType: string; used: number }[] }[], groepen: new Map<string, string[]>() };
  const outlooks = new Map<string, Awaited<ReturnType<typeof nepOutlook>>>(), schijven = new Map<string, Awaited<ReturnType<typeof nepOneDrive>>>(), postvakken = new Map<string, { mappen: Map<string, Map_>; berichten: Map<string, Bericht> }>();
  let n = 0; const codes = new Map<string, { tenant: string; nonce: string; bewijs: string; redirect: string; extra: object }>();
  const server = http.createServer((req, res) => {
    const delen: Buffer[] = []; req.on("data", (d: Buffer) => delen.push(d)); req.on("end", () => void antwoord(req, res, Buffer.concat(delen).toString()).catch((e) => { console.error(e); res.destroy(); }));
  });
  async function antwoord(req: http.IncomingMessage, res: http.ServerResponse, body: string) {
    const u = new URL(req.url!, `http://${req.headers.host}`), q = u.searchParams, geef = (status: number, o: unknown, kop = {}) => void res.writeHead(status, { "content-type": "application/json", ...kop }).end(JSON.stringify(o)), nee = (status: number, code: string, kop = {}) => geef(status, { error: { code, message: code } }, kop);
    const t = /^\/([^/]+)\/oauth2\/v2\.0\/token$/.exec(u.pathname);
    if (t && req.method === "POST") {
      const f = new URLSearchParams(body); if (f.get("grant_type") === "authorization_code") {
        const c = codes.get(f.get("code") ?? ""); codes.delete(f.get("code") ?? "");
        if (f.get("client_id") !== APP || f.get("client_secret") !== s.geheim) return geef(401, { error: "invalid_client" });
        if (!c || c.redirect !== f.get("redirect_uri") || crypto.createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url") !== c.bewijs) return geef(400, { error: "invalid_grant" });
        return geef(200, { token_type: "Bearer", expires_in: 3599, id_token: ["{}", JSON.stringify({ aud: APP, iss: `${basis}/${c.tenant}/v2.0`, tid: c.tenant, nonce: c.nonce, exp: Math.floor(Date.now() / 1000) + 3600, ...c.extra })].map((x) => Buffer.from(x).toString("base64url")).join(".") + ".handtekening" });
      }
      const mis = (code: number, error = "invalid_client") => geef(400, { error, error_codes: [code], error_description: `AADSTS${code}` });
      if (f.get("grant_type") !== "client_credentials" || f.get("scope") !== "https://graph.microsoft.com/.default") return mis(900144, "invalid_request");
      if (t[1] !== TENANT) return mis(90002, "invalid_request"); if (f.get("client_id") !== APP) return mis(700016, "unauthorized_client"); if (f.get("client_secret") !== s.geheim) return mis(7000215); if (!s.akkoord) return mis(7000229, "unauthorized_client");
      const toegang = `bedrijf-${crypto.randomUUID()}`; s.tokens++; s.toegang.add(toegang); return geef(200, { token_type: "Bearer", expires_in: 3599, access_token: toegang });
    }
    if (req.method !== "GET") { s.anders++; return nee(403, "accessDenied"); }
    if (!s.toegang.has(req.headers.authorization?.slice(7) ?? "")) return nee(401, "InvalidAuthenticationToken");
    s.vragen.push(u.pathname); const mag = (r: string) => s.rechten.has(r), pad = u.pathname.replace("/v1.0/", "").split("/").map(decodeURIComponent);
    const lijst = (l: object[], per = blad) => { const van = Number(q.get("$skiptoken") ?? 0), verder = new URL(u); verder.searchParams.set("$skiptoken", String(van + per)); geef(200, { value: l.slice(van, van + per), ...(van + per < l.length ? { "@odata.nextLink": verder.href } : {}) }); };
    if (pad[0] === "users" && pad.length === 1) return mag("User.Read.All") ? lijst(s.mensen) : nee(403, "Authorization_RequestDenied");
    if (pad[0] === "groups") return mag("GroupMember.Read.All") ? lijst((s.groepen.get(pad[1]) ?? []).map((id) => ({ id }))) : nee(403, "Authorization_RequestDenied");
    if (pad[0] === "sites" && pad.length === 1) return mag("Sites.Read.All") ? lijst(s.sites.map(({ drives: _d, ...o }) => o)) : nee(403, "accessDenied");
    if (pad[0] === "sites") { const site = s.sites.find((x) => x.id === pad[1]); return site ? lijst(site.drives.map((d) => ({ id: d.id, name: d.name, driveType: d.driveType, quota: { used: d.used }, owner: d.groep ? { group: { id: d.groep } } : {} }))) : nee(404, "itemNotFound"); }
    if (pad[0] === "drives") { const d = schijven.get(pad[1]); return !d ? nee(404, "itemNotFound") : mag("Sites.Read.All") ? door(d, `/v1.0/me/drive/${pad.slice(2).map(encodeURIComponent).join("/")}`, `/v1.0/drives/${encodeURIComponent(pad[1])}/`, "/v1.0/me/drive/") : nee(403, "accessDenied"); }
    if (pad[0] !== "users" || !s.mensen.some((m) => m.id === pad[1])) return nee(404, "ResourceNotFound");
    if (pad[2] === "mailFolders" || pad[2] === "messages") return mag("Mail.Read") ? mail(pad[1], pad.slice(2)) : nee(403, "ErrorAccessDenied");
    const o = outlooks.get(pad[1]); if (!o) return nee(404, "ResourceNotFound"); if (pad[2] === "drive" && !mag("Sites.Read.All")) return nee(403, "accessDenied");
    return door(o, `/v1.0/me/${pad.slice(2).map(encodeURIComponent).join("/")}`, `/v1.0/users/${encodeURIComponent(pad[1])}/`, "/v1.0/me/");

    /** Naar de nagebootste Outlook of OneDrive van deze persoon, met de adressen in het antwoord teruggezet. */
    async function door(naar: { basis: string; laatToe: (t: string, mag: string) => void }, pad: string, hier: string, daar: string) {
      naar.laatToe("van-het-bedrijf", ["Calendars.Read", "Contacts.Read"].filter(mag).concat(mag("Tasks.Read.All") ? ["Tasks.Read"] : []).join(" "));
      const r = await fetch(naar.basis + pad + u.search, { redirect: "manual", headers: { authorization: "Bearer van-het-bedrijf", ...(req.headers.prefer ? { prefer: String(req.headers.prefer) } : {}), ...(req.headers.range ? { range: req.headers.range } : {}) } }), soort = r.headers.get("content-type") ?? "", inhoud = Buffer.from(await r.arrayBuffer());
      const kop = Object.fromEntries(["content-type", "location", "retry-after"].flatMap((k) => (r.headers.get(k) ? [[k, r.headers.get(k)!]] : [])));
      res.writeHead(r.status, kop).end(/json/.test(soort) ? inhoud.toString().replaceAll(naar.basis + daar, u.origin + hier) : inhoud);
    }
    async function mail(wie: string, p: string[]) {
      if (s.storing === "druk") return nee(429, "ApplicationThrottled", { "retry-after": "120" });
      const b = postvakken.get(wie); if (!b) return nee(404, "MailboxNotEnabledForRESTAPI"); const prefer = String(req.headers.prefer);
      const toon = (x: Bericht) => ({ id: x.id, internetMessageId: x.nr, receivedDateTime: x.datum, sentDateTime: x.datum, isRead: x.isRead, isDraft: x.isDraft, flag: { flagStatus: x.ster ? "flagged" : "notFlagged" } });
      if (p[0] === "messages") {
        if (!/IdType="ImmutableId"/.test(prefer)) return nee(400, "ErrorInvalidIdMalformed");
        const x = b.berichten.get(p[1]); if (!x) return nee(404, "ErrorItemNotFound"); if (p[2] !== "$value") return geef(200, toon(x));
        s.opgehaald.push(x.onderwerp); s.meest = Math.max(s.meest, ++s.tegelijk); await new Promise((r) => setTimeout(r, 3)); s.tegelijk--; return void res.writeHead(200, { "content-type": "text/plain" }).end(x.mime);
      }
      const map = p[1] ? b.mappen.get(p[1]) ?? [...b.mappen.values()].find((m) => m.vast === p[1]) : undefined, beeld = (m: Map_) => { const l = [...b.berichten.values()].filter((x) => x.map === m.id); return { id: m.id, displayName: m.displayName, childFolderCount: [...b.mappen.values()].filter((x) => x.ouder === m.id).length, totalItemCount: l.length, unreadItemCount: l.filter((x) => !x.isRead).length }; };
      if (!p[1]) return lijst([...b.mappen.values()].filter((m) => !m.ouder).map(beeld)); if (!map) return nee(404, "ErrorItemNotFound");
      if (!p[2]) return geef(200, beeld(map)); if (p[2] === "childFolders") return lijst([...b.mappen.values()].filter((m) => m.ouder === map.id).map(beeld));
      if (p[2] !== "messages" || p[3] !== "delta" || !/IdType="ImmutableId"/.test(prefer)) return nee(400, "invalidRequest");
      const hier = `${u.origin}${u.pathname}`, eind = `${hier}?$deltatoken=${map.log.length}`, token = q.get("$deltatoken");
      if (token) {
        if (s.storing === "verlopen") return nee(410, "syncStateNotFound");
        return geef(200, { value: [...new Set(map.log.slice(Number(token)))].map((l) => { const [id, wat] = l.split(" "), x = b.berichten.get(id); return !x || x.map !== map.id ? { id, "@removed": { reason: "changed" } } : wat === "gelezen" ? { id, isRead: x.isRead } : toon(x); }), "@odata.deltaLink": eind });
      }
      if (q.get("$orderby") && q.get("$orderby") !== "receivedDateTime desc") return nee(400, "ErrorInvalidRequest");
      const van = Number(q.get("$skiptoken") ?? 0), l = [...b.berichten.values()].filter((x) => x.map === map.id).sort((x, y) => y.datum.localeCompare(x.datum));
      return geef(200, { value: l.slice(van, van + blad).map(toon), ...(van + blad < l.length ? { "@odata.nextLink": `${hier}?$skiptoken=${van + blad}` } : { "@odata.deltaLink": eind }) });
    }
  }
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, VAST: [string, string][] = [["inbox", "Postvak IN"], ["sentitems", "Verzonden items"], ["archive", "Archief"], ["drafts", "Concepten"], ["deleteditems", "Verwijderde items"], ["junkemail", "Ongewenste e-mail"], ["outbox", "Postvak UIT"]];

  /** Iemand bij het bedrijf. `mail`: heeft die een postvak? `spullen`: ook agenda, contacten, taken en OneDrive? */
  async function persoon(naam: string, adres: string | null, o: { uit?: boolean; gast?: boolean; mail?: boolean; spullen?: boolean } = {}) {
    const id = crypto.randomUUID(); s.mensen.push({ id, displayName: naam, mail: adres, accountEnabled: !o.uit, userType: o.gast ? "Guest" : "Member" });
    const box = { mappen: new Map<string, Map_>(), berichten: new Map<string, Bericht>() }; if (o.mail !== false && adres) postvakken.set(id, box);
    const spul = o.spullen === false ? undefined : await nepOutlook(20); if (spul) outlooks.set(id, spul); const agenda = spul?.agenda("Agenda") ?? "";
    const map = (displayName: string, ouder: string | null = null, vast?: string) => { const m = { id: `map${++n}==`, displayName, ouder, vast, log: [] }; box.mappen.set(m.id, m); return m.id; };
    for (const [vast, naam_] of VAST) map(naam_, null, vast);
    const van = (waar: string) => [...box.mappen.values()].find((m) => m.id === waar || m.vast === waar)!;
    /** Een bericht neerzetten, zoals de post dat doet. */
    const bericht = (waar: string, onderwerp: string, m: { datum?: string; gelezen?: boolean; ster?: boolean; concept?: boolean; nr?: string; tekst?: string; van?: string } = {}) => {
      const x: Bericht = { id: `bericht${++n}==`, map: van(waar).id, nr: m.nr ?? `<${n}@bedrijf.test>`, onderwerp, datum: m.datum ?? new Date(Date.parse("2026-11-01T09:00:00Z") + n * 60_000).toISOString().replace(".000Z", "Z"), isRead: !!m.gelezen, ster: !!m.ster, isDraft: !!m.concept, mime: Buffer.alloc(0) };
      x.mime = Buffer.from([`From: ${m.van ?? "Klant <klant@elders.test>"}`, `To: ${naam} <${adres}>`, `Subject: ${onderwerp}`, `Message-ID: ${x.nr}`, `Date: ${new Date(x.datum).toUTCString()}`, "Content-Type: text/plain; charset=utf-8", "", m.tekst ?? `Tekst van ${onderwerp}`, ""].join("\r\n"));
      box.berichten.set(x.id, x); van(waar).log.push(x.id); return x;
    };
    const verplaats = (x: Bericht, naar: string) => { box.mappen.get(x.map)!.log.push(x.id); x.map = van(naar).id; van(naar).log.push(x.id); };
    const gelezen = (x: Bericht) => { x.isRead = true; box.mappen.get(x.map)!.log.push(`${x.id} gelezen`); };
    const wegDoen = (x: Bericht) => { box.berichten.delete(x.id); box.mappen.get(x.map)!.log.push(x.id); };
    return { id, adres, map, bericht, verplaats, gelezen, wegDoen, agenda, spul: spul! };
  }
  /** Een gedeelde schijf: een site van een team, met wie erbij kan. */
  async function schijf(naam: string, leden: string[] | null, bibliotheek = "Documenten") {
    const d = await nepOneDrive(3), id = `b!${crypto.randomUUID()}`, groep = leden ? crypto.randomUUID() : undefined; if (groep) s.groepen.set(groep, leden!);
    schijven.set(id, d); s.sites.push({ id: `bedrijf.sharepoint.test,${crypto.randomUUID()},${crypto.randomUUID()}`, displayName: naam, webUrl: `https://bedrijf.sharepoint.test/sites/${n++}`, drives: [{ id, name: bibliotheek, driveType: "documentLibrary", used: 2048, groep }] }); return { ...d, id };
  }
  /** Iemand logt in op het adres dat hij kreeg. Geeft waar zijn browser daarna heen gaat. Zonder rol is hij geen beheerder. */
  const logIn = (adres: string, o: { tenant?: string; rollen?: string[]; extra?: object } = {}) => {
    const u = new URL(adres), q = u.searchParams, code = `0.${crypto.randomUUID()}`; if (u.pathname !== "/organizations/oauth2/v2.0/authorize" || q.get("client_id") !== APP || q.get("code_challenge_method") !== "S256") throw new Error(`Microsoft snapt dit adres niet: ${adres}`);
    codes.set(code, { tenant: o.tenant ?? TENANT, nonce: q.get("nonce")!, bewijs: q.get("code_challenge")!, redirect: q.get("redirect_uri")!, extra: { wids: o.rollen ?? [], ...o.extra } }); return `${q.get("redirect_uri")}?${new URLSearchParams({ code, state: q.get("state")! })}`;
  };
  /** De beheerder geeft toestemming voor het hele bedrijf, of niet. */
  const geefAkkoord = (adres: string, ja = true, tenant = TENANT) => {
    const u = new URL(adres), q = u.searchParams; if (!/^\/[0-9a-f-]{36}\/adminconsent$/.test(u.pathname) || q.get("client_id") !== APP) throw new Error(`Microsoft snapt dit adres niet: ${adres}`); if (ja) s.akkoord = true;
    return `${q.get("redirect_uri")}?${new URLSearchParams({ state: q.get("state")!, tenant, ...(ja ? { admin_consent: "True" } : { error: "access_denied", error_description: "AADSTS65004" }) })}`;
  };
  const dicht = () => { for (const x of [...outlooks.values(), ...schijven.values()]) x.dicht(); server.closeAllConnections(); server.close(); };
  return { staat: s, basis, persoon, schijf, logIn, geefAkkoord, dicht };
}
