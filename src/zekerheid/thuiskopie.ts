/**
 * Kopie thuis: een NAS haalt zelf een versleutelde kopie van de hele cloud op, via WebDAV op /dav/thuis/. Zo is er een kopie die
 * van geen enkele cloud afhangt.
 *
 * Halen, niet brengen: de NAS thuis hoeft niet open te staan voor internet, en wie de cloud overneemt kan niet bij de kopie thuis.
 * Alles is alleen te lezen en staat er zoals in de opslag: versleuteld met een sleutel uit de herstelsleutel. Het wachtwoord op de
 * NAS geeft dus alleen onleesbare bestanden. Terughalen: terughalen.ts.
 *
 * Wat erin staat: LEESMIJ.txt, manifest.enc, kluis.enc (de instellingen, op slot met de sleutel van het herstelblad), db/ (de laatste volledige back-ups en de wijzigingen daarna), blobs/ (alle bestanden) en programma/
 * (het programma zelf met de code, cluster/programma.ts), zodat terughalen ook lukt als GitHub er niet meer is.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { object, string } from "../apiContract.js";
import { passwordHashOf, requireOwner, uid, verifyPassword } from "../auth.js";
import { listChain } from "../cluster/backup.js";
import { EncryptStream } from "../cluster/crypto.js";
import { ingepakt } from "../cluster/klein.js";
import { leesKopie, PROGRAMMA, sleutelsVan, wisselt } from "../cluster/programma.js";
import { clusterService } from "../cluster/routes.js";
import type { ClusterService } from "../cluster/service.js";
import { kennis } from "../cluster/verdelen.js";
import { db, getSetting, setSetting } from "../db.js";
import type { Check } from "../health.js";
import { pakUit } from "../ingepakt.js";
import { visitorKey } from "../net.js";
import { secondFactor } from "../security/account.js";
import { appCredentialFor } from "../security/appCredentials.js";
import { strafpunt } from "../security/blokkade.js";
import { noteer } from "../security/logboek.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { getUser, OWNER_ID } from "../users.js";
import { LEESMIJ } from "./leesmij.js";
import { door } from "../stroom.js";

const ROOT = "/dav/thuis/", STAND = "thuiskopie", DAG = 864e5;
/** Zoveel volledige back-ups staan er klaar. De NAS bewaart de oudere zelf, als hij niets weggooit. */
export const SNAPSHOTS = 7;
/** Zo oud mag de kopie thuis worden voordat we waarschuwen. */
export const VERS_MS = 7 * DAG;
/** Zo lang geldt de lijst met bestanden; een NAS vraagt elke map apart op. */
const LIJST_MS = 10 * 60_000;
/** Losse bestanden die onder dezelfde naam steeds vernieuwd worden. */
const LOS = ["manifest.enc", "kluis.enc"];

// ───────── Stand ─────────

interface Bewaard { sinds?: number; gezien?: number; /** Tijdstip van de nieuwste volledige back-up die helemaal is opgehaald. */ backup?: number; bytes?: number;
  /** Hoeveel bestanden er zijn opgehaald, en hoeveel er in de back-up staan. */
  bestanden?: number; totaal?: number;
  /** De nieuwste back-up waarbij ook (vrijwel) alle bestanden binnen waren: zo oud is de kopie thuis echt. */
  heel?: number }
const lees = (): Bewaard => { try { return JSON.parse(getSetting(STAND) || "{}") as Bewaard; } catch { return {}; } };
const sleutels = () => db.prepare("SELECT id FROM app_credentials WHERE user_id = ? AND generation = ? AND expires > ? AND scopes = ?").pluck().all(OWNER_ID, getUser(OWNER_ID)?.sessionGen ?? -1, Date.now(), JSON.stringify(["thuiskopie"])) as string[];

export interface ThuisStand extends Bewaard { kan: boolean; aan: boolean; /** Het wachtwoord van de NAS geldt niet meer, bijvoorbeeld na een nieuw wachtwoord van jezelf. */ verlopen: boolean }
export function thuisStand(): ThuisStand {
  const b = lees(), geldig = sleutels().length > 0;
  return { ...b, kan: !!clusterService()?.db, aan: !!b.sinds, verlopen: !!b.sinds && !geldig };
}

/** Voor Gezondheid: alleen als iemand een kopie thuis heeft ingesteld. */
export function thuisCheck(now = Date.now()): Check | null {
  const s = thuisStand();
  if (!s.aan) return null;
  const basis = { id: "backup.thuis", group: "Back-up" as const, title: "Kopie thuis" };
  if (s.verlopen) return { ...basis, status: "warn", detail: "Je NAS kan er niet meer bij, omdat je wachtwoord is gewijzigd of de toegang is ingetrokken. Maak bij Kopie thuis een nieuw wachtwoord voor je NAS." };
  // De eerste keer kan bij veel foto's dagen duren; zolang de NAS bezig is, is er niets mis.
  if (!s.heel) return now - Math.max(s.sinds!, s.gezien ?? 0) < 2 * DAG ? { ...basis, status: "ok", detail: "Ingesteld. De eerste keer ophalen is nog niet klaar." } : { ...basis, status: "warn", detail: "Je NAS heeft nog niet alles opgehaald. Kijk op je NAS of de taak loopt." };
  const dagen = Math.floor((now - s.heel) / DAG);
  return dagen * DAG >= VERS_MS ? { ...basis, status: "warn", detail: `De kopie op je NAS is ${dagen} dagen oud. Kijk of je NAS aanstaat en of de taak nog loopt.` }
    : { ...basis, status: "ok", detail: dagen < 1 ? "Minder dan een dag oud" : dagen === 1 ? "Eén dag oud" : `${dagen} dagen oud` };
}

/**
 * Wat er is opgehaald. Elke wijziging gaat ook naar de andere servers, dus hooguit eens per vijf minuten of per 200 bestanden bewaard.
 * We tellen wat de deur uit ging, niet wat er op de NAS staat: weggegooid op de NAS zien we niet. Daarom blijft een keer terughalen
 * het echte bewijs. Bij een storing kunnen een paar tellingen wegvallen; vandaar de ene procent speling.
 */
const teller = { bytes: 0, bestanden: 0, at: 0 };
function tel(bytes = 0, o: { bestand?: boolean; backup?: number; totaal?: number; nu?: boolean } = {}) {
  teller.bytes += bytes; if (o.bestand) teller.bestanden++;
  const nu = Date.now(), b = lees();
  if (!b.sinds || (!o.backup && !o.nu && teller.bestanden < 200 && nu - teller.at < 5 * 60_000)) return;
  const n: Bewaard = { ...b, gezien: nu, backup: Math.max(b.backup ?? 0, o.backup ?? 0) || undefined, bytes: (b.bytes ?? 0) + teller.bytes, bestanden: (b.bestanden ?? 0) + teller.bestanden, totaal: o.totaal ?? b.totaal };
  if (n.backup && n.totaal !== undefined && n.bestanden! >= n.totaal * 0.99) n.heel = n.backup;
  // Net geen leider meer: dan telt de volgende keer.
  try { setSetting(STAND, JSON.stringify(n)); teller.at = nu; teller.bytes = teller.bestanden = 0; } catch (e) { console.error("kopie thuis:", (e as Error).message); }
}
const aantallen = new WeakMap<Boom, number>();
const aantalBestanden = (boom: Boom) => { let n = aantallen.get(boom); if (n !== undefined) return n; n = 0; for (const [map, l] of boom) if (map.startsWith("blobs")) for (const i of l.values()) if (i.sleutel) n++; aantallen.set(boom, n); return n; };

// ───────── Wat er te halen is ─────────

export interface Item { naam: string; /** Leeg bij een map. */ sleutel?: string; size: number; at: number }
type Boom = Map<string, Map<string, Item>>;

/** Van platte sleutels ("blobs/files/ab.pdf") naar mappen met wat erin staat. */
export function maakBoom(objecten: { key: string; size: number; at?: number }[]): Boom {
  const boom: Boom = new Map([["", new Map()]]);
  for (const o of objecten) {
    const delen = o.key.split("/");
    if (delen.some((d) => !d || d === "." || d === "..")) continue;
    for (let i = 0; i < delen.length; i++) {
      const map = delen.slice(0, i).join("/"), naam = delen[i], blad = i === delen.length - 1;
      if (!boom.has(map)) boom.set(map, new Map());
      if (blad) boom.get(map)!.set(naam, { naam, sleutel: o.key, size: o.size, at: o.at ?? 0 });
      else if (!boom.get(map)!.has(naam)) boom.get(map)!.set(naam, { naam, size: 0, at: 0 });
    }
  }
  return boom;
}

const opVolgorde = (svc: ClusterService) => [...svc.stores].sort((a, b) => Number(a.purpose === "backup") - Number(b.purpose === "backup"));

async function haalLijst(svc: ClusterService): Promise<Boom> {
  let fout: unknown;
  for (const s of opVolgorde(svc)) {
    try {
      const { snapshots, segments } = await listChain(s), houd = snapshots.slice(0, SNAPSHOTS);
      if (!houd.length) continue;
      const vanaf = Math.min(...houd.map((x) => x.seq)), db_ = new Set([...houd.map((x) => x.key), ...segments.filter((x) => x.end > vanaf).map((x) => x.key)]);
      const alles = [...(await s.list("db/")).filter((o) => db_.has(o.key)), ...await s.list("blobs/"), ...(await Promise.all(LOS.map((n) => s.list(n)))).flat().filter((o) => LOS.includes(o.key))];
      // Lukt dit niet, dan zonder het programma: je gegevens gaan voor.
      const p = await leesKopie(s).catch(() => null), hoort = p && sleutelsVan(p);
      if (hoort) alles.push(...(await s.list(PROGRAMMA)).filter((o) => hoort.has(o.key)));
      return maakBoom([{ key: "LEESMIJ.txt", size: Buffer.byteLength(LEESMIJ), at: Date.UTC(2026, 11, 29) }, ...alles]);
    } catch (e) { fout = e; }
  }
  if (fout) console.error("kopie thuis:", (fout as Error).message);
  throw Object.assign(new Error("De back-up is nu niet te lezen. Probeer het later opnieuw."), { statusCode: 503 });
}
let lijst: { at: number; boom: Promise<Boom> } | null = null;
export function vergeetLijst() { lijst = null; }
function boomVan(svc: ClusterService): Promise<Boom> {
  if (!lijst || Date.now() - lijst.at > LIJST_MS) {
    const nieuw = { at: Date.now(), boom: haalLijst(svc) };
    nieuw.boom.catch(() => { if (lijst === nieuw) lijst = null; });
    lijst = nieuw;
  }
  return lijst.boom;
}

/** Eén object, zoals het in de opslag staat. Staat het overal in het archief, dan versleutelen we het bestand van de server opnieuw. */
async function haal(svc: ClusterService, sleutel: string): Promise<Readable | null> {
  for (const s of opVolgorde(svc)) try { const r = await s.get(sleutel); if (r) return r; } catch { /* volgende plek */ }
  if (!sleutel.startsWith("blobs/") || !svc.keys.blobs) return null;
  const abs = path.join(svc.dataDir, sleutel.slice(6));
  if (!(await pakUit(abs))) return null;
  // Stond het daar ingepakt, dan geven we het ook zo: de grootte moet kloppen met de lijst.
  const rel = sleutel.slice(6), klein = svc.db && kennis(svc).klein.has(rel) ? await ingepakt(abs, rel, fs.statSync(abs).size, path.join(svc.dataDir, "tmp")) : null;
  if (!klein) return door(fs.createReadStream(abs), new EncryptStream(svc.keys.blobs));
  const uit = door(fs.createReadStream(klein.file), new EncryptStream(svc.keys.blobs, true));
  uit.once("close", () => fs.rmSync(klein.file, { force: true }));
  return uit;
}

/** Alles wat er te halen is, plat achter elkaar (voor de kopie op je telefoon, telefoonkopie.ts). */
export async function bestandenIn(svc: ClusterService): Promise<Item[]> {
  const uit: Item[] = [];
  for (const l of (await boomVan(svc)).values()) for (const i of l.values()) if (i.sleutel) uit.push(i);
  return uit;
}
/** Eén bestand uit die lijst. null: het staat er niet (meer) in; "later": het is nu nergens op te halen. */
export async function bestandUit(svc: ClusterService, gevraagd: string): Promise<{ size: number; inhoud: Readable | Buffer } | "later" | null> {
  const knip = gevraagd.lastIndexOf("/"), item = (await boomVan(svc)).get(knip < 0 ? "" : gevraagd.slice(0, knip))?.get(gevraagd.slice(knip + 1)), sleutel = item?.sleutel;
  // Verder met de naam uit onze eigen lijst, nooit met wat er gevraagd werd: die naam wordt ook een plek op de schijf.
  if (!item || !sleutel) return null;
  if (sleutel === "LEESMIJ.txt") return { size: Buffer.byteLength(LEESMIJ), inhoud: Buffer.from(LEESMIJ) };
  const bron = await haal(svc, sleutel);
  if (!bron) return "later";
  if (!vers(sleutel)) return { size: item.size, inhoud: door(bron, precies(sleutel, item.size)) };
  const l: Buffer[] = []; for await (const c of bron) l.push(c as Buffer);
  const inhoud = Buffer.concat(l); return { size: inhoud.length, inhoud };
}
/** Laat door, telt mee, en breekt af als het niet precies zo groot is als in de lijst staat: een half bestand mag nooit voor een heel doorgaan. */
function precies(sleutel: string, size: number, klaar?: (n: number) => void) {
  let n = 0;
  return new Transform({
    transform(c: Buffer, _e, cb) { n += c.length; cb(null, c); },
    flush(cb) { if (n !== size) return cb(new Error(`${sleutel} is niet compleet`)); klaar?.(n); cb(); },
  });
}

// ───────── WebDAV, alleen lezen ─────────

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
const adres = (pad: string, map: boolean) => ROOT + pad.split("/").filter(Boolean).map(encodeURIComponent).join("/") + (map && pad ? "/" : "");
/** Verandert van inhoud onder dezelfde naam. */
const vers = (sleutel: string) => LOS.includes(sleutel) || wisselt(sleutel);
const etag = (i: Item) => `"${crypto.createHash("sha256").update(`${i.sleutel}|${i.size}|${vers(i.sleutel!) ? i.at : ""}`).digest("hex").slice(0, 32)}"`;
const regel = (pad: string, i: Item) => `<D:response><D:href>${xml(adres(pad, !i.sleutel))}</D:href><D:propstat><D:prop><D:displayname>${xml(i.naam)}</D:displayname><D:getlastmodified>${new Date(i.at).toUTCString()}</D:getlastmodified>${i.sleutel ? `<D:resourcetype/><D:getcontentlength>${i.size}</D:getcontentlength><D:getetag>${xml(etag(i))}</D:getetag><D:getcontenttype>application/octet-stream</D:getcontenttype>` : "<D:resourcetype><D:collection/></D:resourcetype>"}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;

export async function thuisDavRoutes(app: FastifyInstance) {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: 256 * 1024 }, (_req, body, done) => done(null, body));
  app.setErrorHandler((err, _req, reply) => {
    const code = (err as { statusCode?: number }).statusCode ?? 500;
    if (code >= 500 && code !== 503) console.error(err);
    if (code === 503) reply.header("Retry-After", "600");
    return reply.code(code).type("text/plain; charset=utf-8").send(code >= 500 && code !== 503 ? "Er ging iets mis aan onze kant" : (err as Error).message);
  });
  app.addHook("onSend", async (_req, reply, payload) => { reply.header("Cache-Control", "no-store"); return payload; });

  const magErin = (req: FastifyRequest) => {
    const h = req.headers.authorization ?? "";
    if (!h.startsWith("Basic ") || h.length > 2048) return false;
    const tekst = Buffer.from(h.slice(6), "base64").toString("utf8"), punt = tekst.indexOf(":");
    if (punt > 0 && appCredentialFor(tekst.slice(0, punt), tekst.slice(punt + 1), "thuiskopie") === OWNER_ID) return true;
    strafpunt(req.ip, 1, h); checkRateLimit(`dav:${visitorKey(req.ip)}`, 60); // alleen mislukte pogingen
    return false;
  };

  const doe = async (req: FastifyRequest, reply: FastifyReply) => {
    const method = req.method as string;
    reply.header("DAV", "1").header("Allow", "OPTIONS, GET, HEAD, PROPFIND");
    if (method === "OPTIONS") return reply.code(200).header("Content-Length", "0").send();
    if (!magErin(req)) return reply.code(401).header("WWW-Authenticate", 'Basic realm="Eigen Cloud", charset="UTF-8"').send("Gebruik het wachtwoord van Kopie thuis.");
    if (!["GET", "HEAD", "PROPFIND"].includes(method)) return reply.code(403).send("Deze kopie is alleen om op te halen");
    const svc = clusterService();
    if (!svc?.db) return reply.code(404).send("Deze cloud heeft nog geen back-up buiten de server");
    let pad: string;
    try { pad = decodeURIComponent(req.url.split(/[?#]/)[0]).slice(ROOT.length - 1).split("/").filter(Boolean).join("/"); } catch { return reply.code(400).send(); }
    const boom = await boomVan(svc), totaal = aantalBestanden(boom), knip = pad.lastIndexOf("/"), map = boom.get(pad), item = pad ? boom.get(knip < 0 ? "" : pad.slice(0, knip))?.get(pad.slice(knip + 1)) : { naam: "Kopie thuis", size: 0, at: 0 } as Item;
    if (!item) return reply.code(404).send();
    tel(0, { totaal });

    if (method === "PROPFIND") {
      const diep = String(req.headers.depth ?? "1");
      if (diep !== "0" && diep !== "1") return reply.code(403).type("application/xml; charset=utf-8").send('<?xml version="1.0" encoding="utf-8"?><D:error xmlns:D="DAV:"><D:propfind-finite-depth/></D:error>');
      function* antwoord() {
        yield '<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">';
        yield regel(pad, item!);
        if (diep === "1" && map) for (const i of map.values()) yield regel(pad ? `${pad}/${i.naam}` : i.naam, i);
        yield "</D:multistatus>";
      }
      return reply.code(207).type("application/xml; charset=utf-8").send(Readable.from(antwoord()));
    }
    if (!item.sleutel) return reply.code(405).send("Dit is een map. Koppel dit adres op je NAS als WebDAV.");
    reply.header("ETag", etag(item)).header("Last-Modified", new Date(item.at).toUTCString()).header("Accept-Ranges", "none").type("application/octet-stream");
    if (req.headers["if-none-match"] === etag(item)) return reply.code(304).send();
    if (method === "HEAD") return reply.header("Content-Length", item.size).send();
    if (item.sleutel === "LEESMIJ.txt") return reply.type("text/plain; charset=utf-8").send(LEESMIJ);
    const bron = await haal(svc, item.sleutel);
    if (!bron) return reply.code(503).header("Retry-After", "3600").send("Dit bestand is nu niet op te halen");
    // Het manifest verandert steeds, en de lijst van het programma bij een nieuwe versie: dat gaat in één keer, met zijn echte grootte.
    if (vers(item.sleutel)) { const l: Buffer[] = []; for await (const c of bron) l.push(c as Buffer); return reply.send(Buffer.concat(l)); }
    const { size, sleutel } = item;
    // Pas als alles onderweg is telt het mee; een afgebroken back-up mag nooit als opgehaald gelden.
    const telt = precies(sleutel, size, (n) => tel(n, { bestand: sleutel.startsWith("blobs/"), backup: Number(/^db\/snapshots\/\d+-\d+-(\d+)\.snap$/.exec(sleutel)?.[1]) || undefined, totaal }));
    return reply.header("Content-Length", size).send(door(bron, telt));
  };
  const methods = ["OPTIONS", "GET", "HEAD", "PROPFIND", "PROPPATCH", "PUT", "DELETE", "MKCOL", "COPY", "MOVE", "LOCK", "UNLOCK"] as never;
  app.addHook("onClose", async () => { if (teller.bestanden || teller.bytes) tel(0, { nu: true }); });
  app.route({ method: methods, url: "/dav/thuis", handler: doe });
  app.route({ method: methods, url: "/dav/thuis/*", handler: doe });
}

// ───────── Het scherm ─────────

export function thuiskopieRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);
  const weg = () => db.prepare("DELETE FROM app_credentials WHERE user_id = ? AND scopes = ?").run(OWNER_ID, JSON.stringify(["thuiskopie"]));

  app.get("/api/thuiskopie", async () => thuisStand());

  /** Een nieuw wachtwoord voor de NAS; het vorige werkt dan niet meer. */
  app.post<{ Body: { password: string; code?: string } }>("/api/security/thuiskopie", {
    schema: { body: object({ password: string(1024), code: string(100) }, ["password"]) },
  }, async (req, reply) => {
    checkRateLimit(`security:${uid(req)}`);
    if (!clusterService()?.db) return reply.code(400).send({ error: "Deze cloud heeft nog geen back-up buiten de server. Regel dat eerst." });
    const hash = passwordHashOf(OWNER_ID);
    if (!hash || !verifyPassword(req.body.password, hash) || !secondFactor(OWNER_ID, req.body.code ?? "")) return reply.code(400).send({ error: "Controleer je wachtwoord en tweede inlogcode" });
    const geheim = `app-${crypto.randomBytes(32).toString("base64url")}`, ik = getUser(OWNER_ID)!;
    db.transaction(() => {
      weg();
      // Tien jaar: een kopie die na een jaar ongemerkt stopt is geen zekerheid. Je trekt hem in op dit scherm of bij Beveiliging.
      db.prepare("INSERT INTO app_credentials VALUES (?,?,?,?,?,?,?,?)").run(crypto.randomUUID(), OWNER_ID, crypto.createHash("sha256").update(geheim).digest("hex"), "Kopie thuis", JSON.stringify(["thuiskopie"]), Date.now(), Date.now() + 3650 * DAG, ik.sessionGen);
      setSetting(STAND, JSON.stringify({ ...lees(), sinds: Date.now() }));
    })();
    noteer(OWNER_ID, "app-bij", { ip: req.ip, ua: req.headers["user-agent"], detail: "Kopie thuis" });
    return { gebruiker: ik.address, wachtwoord: geheim };
  });

  app.delete("/api/security/thuiskopie", async (req) => {
    weg(); setSetting(STAND, "");
    noteer(OWNER_ID, "app-weg", { ip: req.ip, ua: req.headers["user-agent"], detail: "Kopie thuis" });
    return { ok: true };
  });
}
