/**
 * Bestanden als gewone map op je computer (WebDAV, RFC 4918 klasse 1 en 2), op /dav/files/.
 *
 * Inloggen kan alleen met een app-wachtwoord met het recht "bestanden". Bovenaan staan je eigen mappen en bestanden, plus de
 * map "Gedeeld met mij" als iemand iets met je deelt; de rechten zijn dezelfde als in de app (access() in delen.ts).
 * Verwijderen op de computer = prullenbak in de app. Een bestand opnieuw bewaren vervangt de inhoud en houdt zijn nummer,
 * zodat delen en links blijven werken; wat er eerst in stond blijft als oude versie bewaard (versies.ts).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { db } from "../db.js";
import { visitorKey } from "../net.js";
import { appCredential } from "../security/appCredentials.js";
import { strafpunt } from "../security/blokkade.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { reserveSpace, spoolUpload } from "../work.js";
import { access, kijktMee, sharedWith } from "./delen.js";
import { addFile, change, childByName, createFolder, overwrite, pathOf, copyTree, trash, treeIds, treeSize, uploadDir, viewType } from "./store.js";
import { bestandErbij } from "../delen/erbij.js";
import { slotOp } from "../bewaartermijn/vast.js";
import { magDaarheen } from "../kluis/plek.js";
import { alsProgramma, type Programma } from "../ineens/door.js";
import { tegengehouden } from "../ineens/index.js";
import { gezien } from "./gezien.js";
import { sendContent } from "./stuur.js";
import { blocked, fail, getFile, rommel, type FileRow } from "./basis.js";

/**
 * Waar een verzoek binnenkomt: iemands eigen bestanden op /dav/files/, of één gedeelde map of bestand voor een andere cloud (src/verbonden/mappen.ts).
 * `basis` = daar begint alles, en erbuiten bestaat niets; is dat één bestand, dan ligt het met `inMap` in een map waar verder niets in staat.
 * `extra` zegt meer over elk ding: een vast nummer, en voor een map een versie. Zonder rij gaat het over die map om één bestand.
 */
export interface Ingang { root: string; user: number; programma?: Programma; basis?: FileRow; inMap?: boolean; extra?: (f: FileRow | null) => Record<string, string> }
const ROOT = "/dav/files/", SHARED = "Gedeeld met mij";
const METHODS = ["OPTIONS", "GET", "HEAD", "PROPFIND", "PROPPATCH", "PUT", "DELETE", "MKCOL", "COPY", "MOVE", "LOCK", "UNLOCK"];
const MAX_XML = 256 * 1024;
const xml = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
const parser = new XMLParser({ ignoreAttributes: false, processEntities: false });

// ───────── Waar wijst een adres naar? ─────────

/** file = null is het bovenste niveau of "Gedeeld met mij" zelf; exists = false: er staat (nog) niets met deze naam. */
interface Place { segments: string[]; exists: boolean; file: FileRow | null; shared: boolean; owner: number; parent: number | null; name: string; write: boolean; beheer: boolean }

/** Wat er in "Gedeeld met mij" staat; twee mensen kunnen een map met dezelfde naam delen. */
function sharedRoots(user: number): { name: string; file: FileRow }[] {
  const used = new Set<string>();
  return sharedWith(user, "accepted").map((file) => {
    const ext = file.is_folder ? "" : path.extname(file.name), base = file.name.slice(0, file.name.length - ext.length);
    let name = file.name; for (let i = 2; used.has(name); i++) name = `${base} (${i})${ext}`;
    used.add(name); return { name, file: getFile(file.id)! };
  });
}
const losse = ({ user, basis }: Ingang) => (basis ? [{ name: basis.name, file: basis }] : sharedRoots(user));
function locate({ user, basis, inMap }: Ingang, segments: string[]): Place {
  const at = (over: Partial<Place>): Place => ({ segments, exists: true, file: null, shared: false, owner: user, parent: null, name: segments.at(-1) ?? "", write: true, beheer: false, ...over });
  if (basis) {
    const f = getFile(basis.id), a = f && access(f.id, user); if (!f || !a) throw fail(404, "Niet gevonden");
    const los = !f.is_folder && inMap; if (los && !segments.length) return at({ shared: true, write: false });
    if (los ? segments.length === 1 && segments[0] === f.name.normalize("NFC") : !segments.length) return at({ file: f, owner: f.user_id, parent: f.parent_id, name: f.name, write: a.write });
    if (!f.is_folder) return at({ exists: false, write: false });
  }
  if (!segments.length) return at({});
  let parent: FileRow | null = basis ?? null, rest = segments;
  // Een eigen map met precies deze naam gaat voor.
  if (!basis && segments[0] === SHARED && !childByName(user, null, SHARED)) {
    const roots = sharedRoots(user);
    if (roots.length) {
      if (segments.length === 1) return at({ shared: true, write: false });
      const root = roots.find((r) => r.name === segments[1].normalize("NFC"));
      if (!root) return at({ exists: false, shared: true, write: false });
      if (segments.length === 2) return at({ file: root.file, owner: root.file.user_id, parent: root.file.parent_id, write: access(root.file.id, user)?.write ?? false });
      parent = root.file; rest = segments.slice(2);
    }
  }
  const owner = parent?.user_id ?? user;
  for (const [i, name] of rest.entries()) {
    const here = childByName(owner, parent?.id ?? null, name);
    if (i === rest.length - 1) {
      const a = here ? access(here.id, user) : null;
      const write = parent ? access(parent.id, user)?.write ?? false : true;
      return at({ exists: !!here, file: here ?? null, owner, parent: parent?.id ?? null, write: a?.write ?? write, beheer: a?.beheer ?? write });
    }
    if (!here?.is_folder) throw fail(409, "De map erboven bestaat niet");
    parent = here;
  }
  throw fail(404, "Niet gevonden");
}
const segmentsOf = (root: string, url: string): string[] => {
  let p: string;
  try { p = decodeURIComponent(url.split(/[?#]/)[0]); } catch { throw fail(400, "Ongeldig adres"); }
  const parts = p.split("/").filter(Boolean), begin = root.split("/").filter(Boolean);
  if (begin.some((b, i) => parts[i] !== b) || parts.includes("..") || parts.includes(".") || p.includes("\0")) throw fail(400, "Ongeldig adres");
  return parts.slice(begin.length).map((s) => s.normalize("NFC"));
};
const href = (root: string, segments: string[], folder: boolean) => root + segments.map(encodeURIComponent).join("/") + (folder && segments.length ? "/" : "");

// ───────── Hulpbestanden van Mac en Windows ─────────

/** We onthouden ze even en vergeten ze dan. */
const junk = new Map<string, { data: Buffer; at: number }>();
function keepJunk(key: string, data: Buffer) {
  const old = Date.now() - 3600_000;
  for (const [k, v] of junk) if (v.at < old || junk.size >= 500) junk.delete(k);
  junk.set(key, { data, at: Date.now() });
}

// ───────── Sloten ─────────

/**
 * Een programma zet een bestand op slot terwijl je het bewerkt (nodig voor Office en Finder). Alleen in het geheugen: na een
 * herstart zijn alle sloten weg, en een programma dat daarna met zijn oude slot verder werkt mag dat gewoon.
 */
interface Lock { token: string; user: number; file: number; deep: boolean; until: number; seconds: number; owner: string }
const locks = new Map<string, Lock>();
function activeLocks(): Lock[] { for (const [t, l] of locks) if (l.until < Date.now()) locks.delete(t); return [...locks.values()]; }
const tokensIn = (req: FastifyRequest) => [...`${req.headers.if ?? ""} ${req.headers["lock-token"] ?? ""}`.matchAll(/<((?:opaquelocktoken|urn:uuid):[^>]{1,200})>/g)].map((m) => m[1]);
/** Alle sloten die iets zeggen over dit item: erop, op een map erboven, en (bij weggooien of verplaatsen) op alles erin. */
function locksOn(file: FileRow | null, parent: number | null, inside: boolean): Lock[] {
  const all = activeLocks(); if (!all.length) return [];
  const above = new Set(pathOf(db, file ? file.parent_id : parent).map((p) => p.id)), below = new Set(file && inside ? treeIds(file.id) : []);
  return all.filter((l) => l.file === file?.id || (l.deep && above.has(l.file)) || below.has(l.file));
}
function assertUnlocked(req: FastifyRequest, p: Place, inside = false) {
  const given = tokensIn(req);
  if (locksOn(p.file, p.parent, inside).some((l) => !given.includes(l.token))) throw fail(423, "Dit bestand is ergens anders geopend");
}
/**
 * De If-regel van WebDAV: minstens één lijst met voorwaarden moet kloppen. Een slot dat we niet (meer) kennen telt als geldig,
 * anders kan iemand na een herstart van de server zijn geopende document niet meer bewaren.
 */
function checkIf(req: FastifyRequest, f: FileRow | null) {
  const h = String(req.headers.if ?? "");
  if (!h || h.length > 8192 || /^\s*</.test(h)) return; // met een adres ervoor gaat het over een ander item; het slot zelf controleren we altijd
  const lists = [...h.matchAll(/\(([^()]*)\)/g)].map((m) => [...m[1].matchAll(/(Not\s+)?(?:<([^>]+)>|\[([^\]]+)\])/gi)]);
  if (lists.length && !lists.some((l) => l.every(([, not, token, tag]) => (token ? token !== "DAV:no-lock" : !!f && tag === etag(f)) !== !!not))) throw fail(412, "Dit bestand is intussen gewijzigd");
}
const lockXml = (l: Lock, at: string) => `<D:activelock><D:locktype><D:write/></D:locktype><D:lockscope><D:exclusive/></D:lockscope><D:depth>${l.deep ? "infinity" : "0"}</D:depth><D:owner>${xml(l.owner)}</D:owner><D:timeout>Second-${l.seconds}</D:timeout><D:locktoken><D:href>${xml(l.token)}</D:href></D:locktoken><D:lockroot><D:href>${xml(at)}</D:href></D:lockroot></D:activelock>`;

// ───────── Eigenschappen ─────────

const etag = (f: FileRow) => (f.is_folder ? undefined : `"${f.sha256!.slice(0, 40)}"`);
function props(name: string, f: FileRow | null, at: string, extra?: Ingang["extra"]): Record<string, string> {
  const folder = !f || !!f.is_folder;
  return {
    resourcetype: folder ? "<D:collection/>" : "", displayname: xml(name),
    getlastmodified: new Date(f?.updated ?? 0).toUTCString(), creationdate: new Date(f?.created ?? 0).toISOString(),
    ...(folder ? {} : { getcontentlength: String(f!.size), getetag: xml(etag(f!)), getcontenttype: viewType(f!.name) ?? "application/octet-stream" }),
    supportedlock: "<D:lockentry><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype></D:lockentry>",
    lockdiscovery: f ? activeLocks().filter((l) => l.file === f.id).map((l) => lockXml(l, at)).join("") : "", ...extra?.(f),
  };
}
/** Deze komen van ownCloud, Nextcloud en Open Cloud Mesh; andere clouds zien daaraan dat iets hernoemd of verplaatst is, en wat er mag. De rest is gewoon WebDAV. */
const NAMEN: Record<string, string> = { fileid: "http://owncloud.org/ns", permissions: "http://owncloud.org/ns", "share-permissions": "http://open-cloud-mesh.org/ns" };
/** Namen van gevraagde of gezette eigenschappen, met hun naamruimte. */
function propNames(root: unknown): { ns: string; name: string; value: string }[] {
  const out: { ns: string; name: string; value: string }[] = [];
  const walk = (node: unknown, scope: Record<string, string>, inProp: boolean, depth: number) => {
    if (!node || typeof node !== "object" || depth > 8) return;
    for (const [key, raw] of Object.entries(node)) {
      if (key.startsWith("@_") || key === "#text" || key.startsWith("?")) continue;
      for (const child of Array.isArray(raw) ? raw : [raw]) {
        const here = { ...scope };
        if (child && typeof child === "object") for (const [k, v] of Object.entries(child)) if (k === "@_xmlns") here[""] = String(v); else if (k.startsWith("@_xmlns:")) here[k.slice(8)] = String(v);
        const [prefix, local] = key.includes(":") ? key.split(":") : ["", key];
        if (inProp) out.push({ ns: here[prefix] ?? "", name: local, value: typeof child === "object" ? String((child as Record<string, unknown>)?.["#text"] ?? "") : String(child ?? "") });
        else walk(child, here, local === "prop", depth + 1);
      }
    }
  };
  walk(root, {}, false, 0);
  return out;
}
const named = (p: { ns: string; name: string }, i: number) => (p.ns === "DAV:" ? `<D:${p.name}/>` : p.ns ? `<x${i}:${p.name} xmlns:x${i}="${xml(p.ns)}"/>` : `<${p.name} xmlns=""/>`);
function describe(waar: Ingang, segments: string[], name: string, f: FileRow | null, asked: { ns: string; name: string }[] | null): string {
  const at = href(waar.root, segments, !f || !!f.is_folder), have = props(name, f, at, waar.extra), kent = (q: { ns: string; name: string }) => q.ns === (NAMEN[q.name] ?? "DAV:") && Object.hasOwn(have, q.name);
  const known = asked ? asked.filter(kent).map((p) => p.name) : Object.keys(have), missing = asked?.filter((p) => !kent(p)) ?? [];
  const stat = (body: string, status: string) => `<D:propstat><D:prop>${body}</D:prop><D:status>HTTP/1.1 ${status}</D:status></D:propstat>`;
  return `<D:response><D:href>${xml(at)}</D:href>${known.length || !missing.length ? stat(known.map((n) => (NAMEN[n] ? `<o:${n} xmlns:o="${NAMEN[n]}">${have[n]}</o:${n}>` : `<D:${n}>${have[n]}</D:${n}>`)).join(""), "200 OK") : ""}${missing.length ? stat(missing.map(named).join(""), "404 Not Found") : ""}</D:response>`;
}
const multistatus = (reply: FastifyReply, body: string) => reply.code(207).type("application/xml; charset=utf-8").send(`<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${body}</D:multistatus>`);

async function readBody(req: FastifyRequest, max: number): Promise<Buffer> {
  if (!(req.body instanceof Readable)) return Buffer.alloc(0);
  const parts: Buffer[] = []; let size = 0;
  for await (const part of req.body) { size += (part as Buffer).length; if (size > max) throw fail(413, "Te groot"); parts.push(part as Buffer); }
  return Buffer.concat(parts);
}
async function readXml(req: FastifyRequest): Promise<unknown> {
  const text = (await readBody(req, MAX_XML)).toString("utf8");
  if (!text.trim()) return null;
  if (/<!DOCTYPE|<!ENTITY/i.test(text) || XMLValidator.validate(text) !== true) throw fail(400, "Ongeldig XML-verzoek");
  // Een voorvoegsel met een lege naamruimte is geen geldige XML.
  if (/xmlns:[\w.-]+\s*=\s*(""|'')/.test(text)) throw fail(400, "Ongeldig XML-verzoek");
  return parser.parse(text);
}

// ───────── Verzoeken ─────────

/** Iemands eigen bestanden, met een app-wachtwoord. */
export const bestandenDavRoutes = (app: FastifyInstance) => davRoutes(app, ["/dav/files", "/dav/files/*"], (req) => {
  const h = req.headers.authorization ?? "";
  if (!h.startsWith("Basic ") || h.length > 2048) return null;
  const text = Buffer.from(h.slice(6), "base64").toString("utf8"), colon = text.indexOf(":");
  const c = colon > 0 ? appCredential(text.slice(0, colon), text.slice(colon + 1)) : null;
  if (!c?.scopes.includes("bestanden")) { strafpunt(req.ip, 1, h); checkRateLimit(`dav:${visitorKey(req.ip)}`, 60); return null; } // alleen mislukte pogingen
  return { root: ROOT, user: c.id, programma: { soort: "wachtwoord", id: c.sleutel, naam: c.naam, user: c.id } };
});
/** `wie` zegt bij welke bestanden dit verzoek hoort; null = niet ingelogd. */
export async function davRoutes(app: FastifyInstance, urls: string[], wie: (req: FastifyRequest) => Ingang | null) {
  // Bestanden komen als stroom binnen en gaan rechtstreeks naar schijf, hoe groot ze ook zijn.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", (_req, payload, done) => done(null, payload));
  app.setErrorHandler((err, _req, reply) => {
    const code = (err as { statusCode?: number }).statusCode ?? 500;
    if (code >= 500 && code !== 507) console.error(err);
    return reply.code(code).type("text/plain; charset=utf-8").send(code >= 500 && code !== 507 ? "Er ging iets mis aan onze kant" : (err as Error).message);
  });
  app.addHook("onSend", async (_req, reply, payload) => { reply.header("Cache-Control", "no-store"); return payload; });

  const need = (ok: boolean) => { if (!ok) throw fail(403, "Je mag hier alleen kijken"); };
  const conditions = (req: FastifyRequest, f: FileRow | null) => {
    const has = (h: unknown) => h === "*" ? !!f : !!f && String(h).split(/,\s*/).includes(etag(f) ?? "");
    if (req.headers["if-match"] && !has(req.headers["if-match"])) throw fail(412, "Dit bestand is intussen gewijzigd");
    if (req.headers["if-none-match"] && has(req.headers["if-none-match"])) throw fail(412, "Dit bestand bestaat al");
  };

  async function put(req: FastifyRequest, waar: Ingang, p: Place, source: Readable): Promise<{ file: FileRow; replaced: boolean }> {
    const dir = uploadDir();
    try {
      const tmp = path.join(dir, "0"), { size, sha256, release } = await spoolUpload(source, tmp, p.owner);
      try {
        // Een groot bestand duurt lang: staat alles er nog, en mag het nog steeds?
        const now = locate(waar, p.segments); need(now.write); assertUnlocked(req, now); conditions(req, now.file);
        const mtime = Number(req.headers["x-oc-mtime"]);
        return addFile(tmp, { owner: now.owner, parent: now.parent, name: now.file?.name ?? now.name, size, sha256, updated: mtime > 0 ? mtime * 1000 : undefined }, true);
      } finally { release(); }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  const handle = async (req: FastifyRequest, reply: FastifyReply) => {
    const method = req.method as string;
    reply.header("DAV", "1, 2").header("MS-Author-Via", "DAV").header("Allow", METHODS.join(", "));
    if (method === "OPTIONS") return reply.code(200).header("Content-Length", "0").send();
    const waar = wie(req);
    if (!waar) return reply.code(401).header("WWW-Authenticate", 'Basic realm="Eigen Cloud", charset="UTF-8"').send("Gebruik een app-wachtwoord voor Bestanden.");
    return waar.programma ? alsProgramma(waar.programma, () => doe(req, reply, method, waar)) : doe(req, reply, method, waar);
  };
  const doe = async (req: FastifyRequest, reply: FastifyReply, method: string, waar: Ingang) => {
    const { user, root } = waar;
    const reading = ["GET", "HEAD", "PROPFIND"].includes(method), why = reading ? null : blocked();
    if (why) return reply.code(503).header("Retry-After", "30").send(why);
    const stop = reading ? null : tegengehouden(waar.basis?.user_id ?? user); if (stop) return reply.code(423).type("text/plain; charset=utf-8").send(stop);
    const segments = segmentsOf(root, req.url), last = segments.at(-1) ?? "";

    if (rommel(last)) {
      const key = `${user}:${segments.join("/")}`, found = junk.get(key);
      if (method === "PUT") { keepJunk(key, await readBody(req, 1024 ** 2)); return reply.code(found ? 204 : 201).send(); }
      if (method === "LOCK") { await readXml(req); keepJunk(key, found?.data ?? Buffer.alloc(0)); const l: Lock = { token: `opaquelocktoken:${crypto.randomUUID()}`, user, file: 0, deep: false, until: 0, seconds: 600, owner: "" }; return reply.code(found ? 200 : 201).header("Lock-Token", `<${l.token}>`).type("application/xml; charset=utf-8").send(`<?xml version="1.0" encoding="utf-8"?><D:prop xmlns:D="DAV:"><D:lockdiscovery>${lockXml(l, href(root, segments, false))}</D:lockdiscovery></D:prop>`); }
      if (method === "UNLOCK") return reply.code(204).send();
      if (!found) return reply.code(method === "MKCOL" ? 403 : 404).send();
      if (method === "DELETE") { junk.delete(key); return reply.code(204).send(); }
      if (method === "GET" || method === "HEAD") return reply.type("application/octet-stream").send(found.data);
      if (method === "PROPFIND" || method === "PROPPATCH") return multistatus(reply, `<D:response><D:href>${xml(href(root, segments, false))}</D:href><D:propstat><D:prop><D:resourcetype/><D:getcontentlength>${found.data.length}</D:getcontentlength><D:getlastmodified>${new Date(found.at).toUTCString()}</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`);
      junk.delete(key); return reply.code(201).send(); // COPY of MOVE van een hulpbestand
    }

    let p: Place;
    try { p = locate(waar, segments); } catch (e) { if ((e as { statusCode?: number }).statusCode === 409 && !["PUT", "MKCOL", "LOCK"].includes(method)) throw fail(404, "Niet gevonden"); throw e; }
    if (!p.exists && !["PUT", "MKCOL", "LOCK"].includes(method)) return reply.code(404).send();

    if (!reading) checkIf(req, p.file);
    switch (method) {
      case "GET": case "HEAD": {
        if (!p.file || p.file.is_folder) return reply.code(405).send("Dit is een map. Koppel dit adres als netwerkmap op je computer.");
        reply.header("ETag", etag(p.file)).header("Last-Modified", new Date(p.file.updated).toUTCString());
        if (req.headers["if-none-match"] === etag(p.file)) return reply.code(304).send();
        if (method === "HEAD") return reply.header("Accept-Ranges", "bytes").header("Content-Length", p.file.size).type(viewType(p.file.name) ?? "application/octet-stream").send();
        gezien(p.file, { mens: user }, true); return sendContent(req, reply, p.file, false);
      }
      case "PROPFIND": {
        const depth = String(req.headers.depth ?? "1"), body = await readXml(req);
        if (depth !== "0" && depth !== "1") return reply.code(403).type("application/xml; charset=utf-8").send('<?xml version="1.0" encoding="utf-8"?><D:error xmlns:D="DAV:"><D:propfind-finite-depth/></D:error>');
        const names = body ? propNames(body) : [], asked = names.length ? names : null;
        const out = [describe(waar, segments, p.name || "Bestanden", p.file, asked)];
        if (depth === "1" && (!p.file || p.file.is_folder)) {
          if (p.shared) for (const r of losse(waar)) out.push(describe(waar, [...segments, r.name], r.name, r.file, asked));
          else {
            for (const f of db.prepare("SELECT * FROM files WHERE user_id=? AND COALESCE(parent_id, 0)=? AND deleted_at IS NULL ORDER BY name").all(p.owner, p.file?.id ?? 0) as FileRow[]) out.push(describe(waar, [...segments, f.name], f.name, f, asked));
            if (!waar.basis && !p.file && sharedRoots(user).length && !childByName(user, null, SHARED)) out.push(describe(waar, [SHARED], SHARED, null, asked));
          }
        }
        return multistatus(reply, out.join(""));
      }
      case "PROPPATCH": {
        need(p.write && !!p.file); assertUnlocked(req, p);
        const names = propNames(await readXml(req));
        // Windows en Mac zetten zo de datum van een gekopieerd bestand; de rest nemen we voor kennisgeving aan.
        const stamp = names.find((n) => n.name === "Win32LastModifiedTime" || n.name === "getlastmodified"), at = stamp ? Date.parse(stamp.value) : NaN;
        if (at > 0 && at <= Date.now() && (p.file!.updated > Date.now() - 864e5 || !slotOp(p.file!))) db.prepare("UPDATE files SET updated=? WHERE id=?").run(at, p.file!.id);
        return multistatus(reply, `<D:response><D:href>${xml(href(root, segments, !!p.file!.is_folder))}</D:href><D:propstat><D:prop>${names.map(named).join("")}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`);
      }
      case "PUT": {
        if (req.headers["content-range"]) return reply.code(400).send("Stuur het hele bestand");
        if ((!segments.length && !p.file) || p.shared || p.file?.is_folder || (!!segments.length && req.url.split("?")[0].endsWith("/"))) return reply.code(p.shared ? 403 : 405).send();
        need(p.write); assertUnlocked(req, p); conditions(req, p.file);
        const r = await put(req, waar, p, req.body instanceof Readable ? req.body : Readable.from([]));
        if (!p.exists) bestandErbij(r.file.id, user);
        if (req.headers["x-oc-mtime"]) reply.header("X-OC-MTime", "accepted");
        return reply.code(p.exists ? 204 : 201).header("ETag", etag(r.file)).send();
      }
      case "MKCOL": {
        if ((await readBody(req, MAX_XML)).length) return reply.code(415).send();
        if (p.exists) return reply.code(405).send();
        need(p.write); assertUnlocked(req, p); createFolder(p.owner, p.parent, p.name);
        return reply.code(201).send();
      }
      case "DELETE": {
        // Iets wat een ander deelt haal je hier niet weg; dat kan in de app met "Niet meer met mij delen".
        if (!p.file) return reply.code(403).send();
        need(p.beheer); assertUnlocked(req, p, true); trash(p.file);
        for (const id of treeIds(p.file.id)) for (const [t, l] of locks) if (l.file === id) locks.delete(t);
        return reply.code(204).send();
      }
      case "COPY": case "MOVE": {
        const raw = String(req.headers.destination ?? "");
        if (!raw) return reply.code(400).send("Bestemming ontbreekt");
        let target: URL; try { target = new URL(raw, `http://${req.headers.host}`); } catch { return reply.code(400).send(); }
        if (target.host !== req.headers.host && target.hostname !== req.hostname) return reply.code(502).send("Alleen binnen je eigen cloud");
        const to = segmentsOf(root, target.pathname), dest = locate(waar, to), over = String(req.headers.overwrite ?? "T").toUpperCase() !== "F", move = method === "MOVE";
        if (!p.file || !to.length || (dest.shared && !dest.file)) return reply.code(403).send();
        const src = p.file;
        if (dest.file?.id === src.id && dest.name === p.name) return reply.code(403).send();
        if (move) { need(p.beheer); assertUnlocked(req, p, true); }
        need(dest.file && dest.file.id !== src.id ? dest.write : true); need(dest.parent === null ? dest.owner === user : access(dest.parent, user)?.write ?? false);
        if (dest.file && dest.file.id !== src.id) assertUnlocked(req, dest, true); else assertUnlocked(req, { ...dest, file: null });
        if (dest.exists && dest.file?.id !== src.id && !over) return reply.code(412).send();
        const inSelf = src.is_folder && dest.parent !== null && treeIds(src.id).includes(dest.parent);
        if (inSelf) return reply.code(409).send("Een map kan niet in zichzelf");
        const replace = dest.file && dest.file.id !== src.id ? dest.file : null;
        const depth = method === "COPY" && String(req.headers.depth ?? "infinity") === "0" ? 0 : Infinity;
        const release = move && dest.owner === src.user_id ? null : reserveSpace(dest.owner, treeSize(src.id));
        try {
          db.transaction(() => {
            // Veel programma's bewaren door een nieuw bestand over het oude te schuiven: het oude houdt dan zijn nummer, en dus zijn delen en links.
            if (replace && !replace.is_folder && !src.is_folder) overwrite(replace, src);
            else {
              if (replace) { need(dest.beheer); trash(replace); }
              if (move && dest.owner === src.user_id) { magDaarheen(src.user_id, src.id, dest.parent, kijktMee); change(src, { name: dest.name, parent: dest.parent }); return; }
              copyTree(src, dest.owner, dest.parent, dest.name, depth);
            }
            if (move) trash(src);
          })();
          const er = dest.file && dest.file.id !== src.id ? undefined : childByName(dest.owner, dest.parent, dest.name);
          if (er && (!move || dest.parent !== src.parent_id)) bestandErbij(er.id, user, move ? src.parent_id : null);
        } finally { release?.(); }
        for (const [t, l] of locks) if (move && treeIds(src.id).includes(l.file)) locks.delete(t);
        return reply.code(dest.exists ? 204 : 201).send();
      }
      case "LOCK": {
        const seconds = Math.min(3600, Math.max(30, Number(/Second-(\d+)/i.exec(String(req.headers.timeout ?? ""))?.[1] ?? 600))), body = await readXml(req);
        need(p.write && (!!p.file || !p.exists));
        const given = tokensIn(req), answer = (l: Lock, code: number) => reply.code(code).header("Lock-Token", `<${l.token}>`).type("application/xml; charset=utf-8").send(`<?xml version="1.0" encoding="utf-8"?><D:prop xmlns:D="DAV:"><D:lockdiscovery>${lockXml(l, href(root, segments, !!p.file?.is_folder))}</D:lockdiscovery></D:prop>`);
        if (!body) { // verlengen
          if (!p.file || !given.length) return reply.code(p.file ? 400 : 404).send();
          const old = locksOn(p.file, p.parent, false).find((l) => given.includes(l.token));
          if (!old) assertUnlocked(req, p);
          const l: Lock = old ?? { token: given[0], user, file: p.file.id, deep: false, until: 0, seconds, owner: "" };
          Object.assign(l, { until: Date.now() + seconds * 1000, seconds }); locks.set(l.token, l);
          return answer(l, 200);
        }
        if (/"(?:\w+:)?shared"/.test(JSON.stringify(body))) return reply.code(403).send("Alleen een gewoon slot");
        if (locksOn(p.file, p.parent, true).length) throw fail(423, "Dit bestand is ergens anders geopend");
        if (activeLocks().filter((l) => l.user === user).length >= 1000) throw fail(507, "Te veel bestanden tegelijk geopend");
        const made = !p.file, file = p.file ?? (await put(req, waar, p, Readable.from([]))).file;
        const owner = JSON.stringify(body).match(/"(?:\w+:)?(?:owner|href)":"([^"]{1,200})"/)?.[1] ?? "";
        const l: Lock = { token: `opaquelocktoken:${crypto.randomUUID()}`, user, file: file.id, deep: !!file.is_folder && String(req.headers.depth ?? "infinity") !== "0", until: Date.now() + seconds * 1000, seconds, owner };
        locks.set(l.token, l);
        return answer(l, made ? 201 : 200);
      }
      case "UNLOCK": {
        const token = tokensIn(req)[0];
        if (!token) return reply.code(400).send();
        const l = locks.get(token);
        if (l && l.user !== user) return reply.code(403).send();
        if (!l || (l.file !== p.file?.id && !locksOn(p.file, p.parent, false).includes(l))) return reply.code(409).send();
        locks.delete(token);
        return reply.code(204).send();
      }
    }
    return reply.code(405).send();
  };
  for (const url of urls) app.route({ method: METHODS as "GET"[], url, handler: handle });
}
