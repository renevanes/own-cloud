import crypto from "node:crypto";
import dns from "node:dns";
import type { FastifyInstance } from "fastify";
import { maakAgent, fetch as undiciFetch } from "./verkeer.js";
import { db, getSetting, setSetting } from "./db.js";
import { requireAuth, uid } from "./auth.js";
import { object, string } from "./apiContract.js";
import { runtime } from "./cluster/runtime.js";
import { config } from "./config.js";
import { privateIp } from "./net.js";

/**
 * Directe meldingen via UnifiedPush (bijv. de ntfy-app als "distributor") of Web Push (een browser op je computer): is er
 * iets te melden (src/meldingen), dan stuurt de cloud een versleuteld berichtje (RFC 8291, aes128gcm) naar het adres dat de telefoon of browser opgaf, met VAPID (RFC 8292) als afzender.
 * De inhoud is alleen "kijk nu even" — geen afzender of onderwerp — het toestel haalt daarna zelf de details op.
 *
 * Veilig sturen: alleen https, geen adressen in het eigen netwerk (ook niet via DNS), geen doorverwijzingen,
 * korte time-out. Een adres dat 404/410 geeft is verlopen en wordt vergeten.
 */
export const PUSH_FEATURE = "push-v1";
const b64u = (b: Buffer) => b.toString("base64url");

let allowPrivate = false;
/** Alleen voor tests: een nagebootste pushserver op 127.0.0.1 toestaan. */
export function allowPrivatePushForTests(on: boolean) { allowPrivate = on; }

const agent = maakAgent({
  connect: {
    timeout: 10_000,
    lookup(hostname, options, cb) {
      dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
        if (err) return cb(err, "", 0);
        const list = (Array.isArray(addresses) ? addresses : [addresses]) as dns.LookupAddress[];
        const ok = list.filter((a) => allowPrivate || !privateIp(a.address));
        if (!ok.length) return cb(Object.assign(new Error("Adres in een eigen netwerk"), { code: "EPRIVATE" }), "", 0);
        if ((options as { all?: boolean }).all) return (cb as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, ok);
        cb(null, ok[0].address, ok[0].family);
      });
    },
  },
});

/** VAPID-sleutel van deze cloud (P-256), één keer gemaakt en in de instellingen bewaard (gaat mee met replicatie). */
function vapid(): { publicKey: Buffer; privateKey: crypto.KeyObject } {
  let saved = getSetting("push_vapid");
  if (!saved) {
    const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    saved = privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
    setSetting("push_vapid", saved);
  }
  const privateKey = crypto.createPrivateKey({ key: Buffer.from(saved, "base64"), format: "der", type: "pkcs8" });
  const jwk = crypto.createPublicKey(privateKey).export({ format: "jwk" }) as { x: string; y: string };
  return { publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]), privateKey };
}

export function vapidPublicKey(): string { return b64u(vapid().publicKey); }

function vapidHeader(endpoint: string): string {
  const { publicKey, privateKey } = vapid();
  const head = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: `https://${config.hostname}` })));
  const sig = crypto.sign("sha256", Buffer.from(`${head}.${body}`), { key: privateKey, dsaEncoding: "ieee-p1363" });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${b64u(publicKey)}`;
}

/** RFC 8291: versleutelen voor één telefoon (p256dh = zijn publieke sleutel, auth = zijn geheim van 16 bytes). */
export function encryptPush(plaintext: Buffer, p256dh: Buffer, auth: Buffer): Buffer {
  const ecdh = crypto.createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(p256dh);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), p256dh, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", shared, auth, keyInfo, 32));
  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0); header.writeUInt32BE(4096, 16); header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, body]);
}

function checkEndpoint(endpoint: string): URL {
  let u: URL;
  try { u = new URL(endpoint); } catch { throw Object.assign(new Error("Ongeldig pushadres"), { statusCode: 400 }); }
  if ((u.protocol !== "https:" && !(allowPrivate && u.protocol === "http:")) || u.username || u.password) throw Object.assign(new Error("Het pushadres moet met https beginnen"), { statusCode: 400 });
  return u;
}

const vergeet = (id: string) => { if (db.prepare("SELECT 1 FROM melding_apparaten WHERE id = ?").get(id)) db.prepare("DELETE FROM melding_apparaten WHERE id = ?").run(id); };
type Sub = { id: string; user_id: number; endpoint: string; p256dh: string; auth: string };

async function send(sub: Sub, message: Record<string, unknown>, urgency: "high" | "normal" = "high"): Promise<boolean> {
  const body = encryptPush(Buffer.from(JSON.stringify(message)), Buffer.from(sub.p256dh, "base64url"), Buffer.from(sub.auth, "base64url"));
  try {
    checkEndpoint(sub.endpoint);
    const res = await undiciFetch(sub.endpoint, {
      method: "POST", body, redirect: "manual", signal: AbortSignal.timeout(10_000), dispatcher: agent,
      headers: { "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "3600", Urgency: urgency, Authorization: vapidHeader(sub.endpoint) },
    });
    await res.body?.cancel().catch(() => {});
    if (res.status === 404 || res.status === 410) { db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(sub.id); vergeet(sub.id); return false; }
    const ok = res.status >= 200 && res.status < 300;
    db.prepare("UPDATE push_subscriptions SET last_ok = CASE WHEN ? THEN ? ELSE last_ok END, failures = CASE WHEN ? THEN 0 ELSE failures + 1 END WHERE id = ?").run(ok ? 1 : 0, Date.now(), ok ? 1 : 0, sub.id);
    return ok;
  } catch {
    db.prepare("UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?").run(sub.id);
    return false;
  }
}

const blocked = () => runtime.featuresBlocked() ?? (runtime.featureMissing(PUSH_FEATURE) ? "Je servers worden nog bijgewerkt. Directe meldingen kunnen zodra alle dataservers de nieuwste versie draaien." : null);
export type Doel = "telefoon" | "computer";
/** Een abonnement van een browser staat ook in melding_apparaten; de rest zijn telefoons met de app. */
const SUBS = `SELECT s.id, s.user_id, s.endpoint, s.p256dh, s.auth, COALESCE(a.soort, 'telefoon') AS doel FROM push_subscriptions s LEFT JOIN melding_apparaten a ON a.id = s.id WHERE s.user_id = ?`;
const WACHT = 20_000;
const beurt = new Map<string, { laatst: number; straks?: NodeJS.Timeout }>();

/**
 * Seintje "kijk nu even" naar de telefoons of computers van iemand; wat er te melden is halen ze zelf op. Bij mail hooguit
 * één per 20 seconden, met zo nodig nog één aan het eind daarvan, zodat ook de laatste mail meteen gezien wordt.
 */
export function seintje(userId: number, type: "mail" | "taken" | "melding", doel: Doel) {
  if (!runtime.isLeader() || blocked()) return;
  const sleutel = `${userId}:${doel}:${type}`, b = beurt.get(sleutel) ?? { laatst: 0 }, over = b.laatst + WACHT - Date.now();
  if (type === "mail" && over > 0) {
    if (!b.straks) { b.straks = setTimeout(() => { b.straks = undefined; b.laatst = 0; try { seintje(userId, type, doel); } catch { /* de server stopt net */ } }, over); b.straks.unref(); }
    return;
  }
  b.laatst = Date.now(); beurt.set(sleutel, b);
  for (const s of (db.prepare(`${SUBS} AND s.failures < 50`).all(userId) as (Sub & { doel: Doel })[])) if (s.doel === doel) void send(s, { type });
}

const list = (userId: number) => db.prepare("SELECT s.id, s.label, s.created, s.last_ok AS lastOk, s.failures, COALESCE(a.soort, 'telefoon') AS soort FROM push_subscriptions s LEFT JOIN melding_apparaten a ON a.id = s.id WHERE s.user_id = ? ORDER BY s.created").all(userId);

export function pushRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/push", async (req) => ({ vapidPublicKey: vapidPublicKey(), devices: list(uid(req)), blocked: blocked() }));
  app.post<{ Body: { endpoint: string; p256dh: string; auth: string; label?: string; soort?: "browser" } }>("/api/push/subscriptions", {
    schema: { body: object({ endpoint: string(1000), p256dh: string(200), auth: string(100), label: string(80), soort: { enum: ["browser"] } }, ["endpoint", "p256dh", "auth"]) },
  }, async (req, reply) => {
    const why = blocked();
    if (why) return reply.code(409).send({ error: why });
    checkEndpoint(req.body.endpoint);
    const key = Buffer.from(req.body.p256dh, "base64url"), auth = Buffer.from(req.body.auth, "base64url");
    if (key.length !== 65 || key[0] !== 4 || auth.length !== 16) return reply.code(400).send({ error: "Ongeldige sleutels van de telefoon" });
    try { const probe = crypto.createECDH("prime256v1"); probe.generateKeys(); probe.computeSecret(key); } catch { return reply.code(400).send({ error: "Ongeldige sleutels van de telefoon" }); }
    const me = uid(req), browser = req.body.soort === "browser", label = (req.body.label ?? "").trim().slice(0, 80) || (browser ? "Browser" : "Telefoon");
    if (browser && runtime.featureMissing("meldingen-v1")) return reply.code(409).send({ error: "Je servers worden nog bijgewerkt. Meldingen op je computer kunnen daarna." });
    const id = crypto.createHash("sha256").update(`${me}:${req.body.endpoint}`).digest("hex").slice(0, 32);
    db.transaction(() => {
      if ((db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ? AND id != ?").get(me, id) as { n: number }).n >= 20)
        throw Object.assign(new Error("Maximaal 20 apparaten met directe meldingen"), { statusCode: 400 });
      db.prepare(`INSERT INTO push_subscriptions (id,user_id,endpoint,p256dh,auth,label,created,failures) VALUES (?,?,?,?,?,?,?,0)
        ON CONFLICT(id) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, label=excluded.label, failures=0`).run(id, me, req.body.endpoint, b64u(key), b64u(auth), label, Date.now());
      if (browser) db.prepare("INSERT OR REPLACE INTO melding_apparaten (id, user_id, soort) VALUES (?,?,'computer')").run(id, me);
    })();
    return { ok: true, id, vapidPublicKey: vapidPublicKey() };
  });
  app.delete<{ Params: { id: string } }>("/api/push/subscriptions/:id", async (req, reply) => {
    const r = db.prepare("DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?").run(req.params.id, uid(req));
    if (!r.changes) return reply.code(404).send({ error: "Niet gevonden" });
    vergeet(req.params.id);
    return { ok: true, devices: list(uid(req)) };
  });
  app.post("/api/push/test", async (req, reply) => {
    const subs = db.prepare("SELECT id,user_id,endpoint,p256dh,auth FROM push_subscriptions WHERE user_id = ?").all(uid(req)) as Sub[];
    if (!subs.length) return reply.code(400).send({ error: "Nog geen apparaat met directe meldingen" });
    const results = await Promise.all(subs.map((s) => send(s, { type: "test" })));
    return { ok: results.some(Boolean), sent: results.filter(Boolean).length, total: subs.length };
  });
}
