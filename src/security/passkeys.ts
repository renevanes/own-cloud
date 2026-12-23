import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { config } from "../config.js";
import { createToken, passwordHashOf, requireAuth, setSessionCookie, uid, verifyPassword } from "../auth.js";
import { getUser } from "../users.js";
import { secondFactor } from "./account.js";
import { strafpunt } from "./blokkade.js";
import { ingelogd, noteer } from "./logboek.js";
import { object, string } from "../apiContract.js";
import { checkRateLimit } from "./rateLimit.js";
import { runtime } from "../cluster/runtime.js";
import { visitorKey } from "../net.js";

/**
 * Inloggen met een passkey (WebAuthn): de vingerafdruk, het gezicht of de pincode van je telefoon of computer in
 * plaats van je wachtwoord. Een passkey met gebruikersverificatie telt als twee stappen, dus geen authenticator-code.
 *
 * Zonder externe bibliotheek: de browser geeft de publieke sleutel zelf als SPKI (response.getPublicKey()) en de
 * authenticator-gegevens apart (getAuthenticatorData()), dus er hoeft geen CBOR gelezen te worden. Uitdagingen zijn
 * ondertekend en 3 minuten geldig, zodat elke server van het cluster ze kan controleren; een gebruikte uitdaging wordt
 * onthouden tot hij verloopt.
 */
const CHALLENGE_MS = 3 * 60_000;
const used = new Map<string, number>();
const b64u = (b: Buffer) => b.toString("base64url");
const unb64u = (s: unknown, max = 4096) => {
  if (typeof s !== "string" || s.length > max * 2 || !/^[A-Za-z0-9_-]*={0,2}$/.test(s)) throw bad("Ongeldige gegevens van de passkey");
  return Buffer.from(s, "base64url");
};
const bad = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const sign = (s: string) => crypto.createHmac("sha256", config.sessionSecret).update(`passkey:${s}`).digest("base64url");

type Doel = "create" | "get" | "telefoon";
export function newChallenge(purpose: Doel, userId = 0): string {
  const body = `${purpose}.${userId}.${Date.now() + CHALLENGE_MS}.${b64u(crypto.randomBytes(24))}`;
  return b64u(Buffer.from(`${body}.${sign(body)}`));
}

export function takeChallenge(challenge: string, purpose: Doel, userId = 0) {
  const text = unb64u(challenge, 300).toString();
  const at = text.lastIndexOf(".");
  const body = text.slice(0, at), sig = text.slice(at + 1), good = sign(body);
  const [p, u, exp] = body.split(".");
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) throw bad("Ongeldige uitdaging");
  if (p !== purpose || Number(u) !== userId || !(Number(exp) > Date.now())) throw bad("De vraag is verlopen. Probeer het opnieuw.");
  const now = Date.now();
  for (const [k, until] of used) if (until < now) used.delete(k);
  if (used.has(challenge)) throw bad("Deze vraag is al gebruikt. Probeer het opnieuw.");
  used.set(challenge, Number(exp));
}

/** De naam van de site (rpId) is het adres waarop je de cloud opent, zonder poort. */
function rpId(req: FastifyRequest): string {
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "").split(",")[0].trim().toLowerCase();
  return host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
}

function checkClient(clientDataJSON: Buffer, type: string, challenge: string, rp: string) {
  let c: { type?: string; challenge?: string; origin?: string; crossOrigin?: boolean };
  try { c = JSON.parse(clientDataJSON.toString("utf8")); } catch { throw bad("Ongeldige gegevens van de passkey"); }
  if (c.type !== type || c.challenge !== challenge || c.crossOrigin) throw bad("De passkey hoort niet bij deze vraag");
  let origin: URL;
  try { origin = new URL(String(c.origin)); } catch { throw bad("Onbekende herkomst"); }
  const local = rp === "localhost" || rp === "127.0.0.1";
  if (origin.hostname !== rp || (origin.protocol !== "https:" && !(local && origin.protocol === "http:"))) throw bad("De passkey hoort bij een ander adres");
}

/** Authenticator-gegevens: hash van de rpId, vlaggen (aanwezig en geverifieerd) en de teller. */
function checkAuthData(authData: Buffer, rp: string): number {
  if (authData.length < 37) throw bad("Ongeldige gegevens van de passkey");
  const rpHash = crypto.createHash("sha256").update(rp).digest();
  if (!crypto.timingSafeEqual(authData.subarray(0, 32), rpHash)) throw bad("De passkey hoort bij een ander adres");
  const flags = authData[32];
  if (!(flags & 0x01)) throw bad("Bevestig met je vingerafdruk, gezicht of pincode");
  if (!(flags & 0x04)) throw bad("Je telefoon of computer heeft je niet geverifieerd (vingerafdruk, gezicht of pincode)");
  return authData.readUInt32BE(33);
}

export function verifySignature(spki: Buffer, alg: number, data: Buffer, signature: Buffer): boolean {
  const key = crypto.createPublicKey({ key: spki, format: "der", type: "spki" });
  if (alg === -7) return crypto.verify("sha256", data, { key, dsaEncoding: "der" }, signature);
  if (alg === -257) return crypto.verify("sha256", data, { key, padding: crypto.constants.RSA_PKCS1_PADDING }, signature);
  if (alg === -8) return crypto.verify(null, data, key, signature);
  return false;
}

const blocked = () => runtime.featuresBlocked() ?? (runtime.featureMissing("passkeys-v1") ? "Je servers worden nog bijgewerkt. Passkeys kunnen zodra alle dataservers de nieuwste versie draaien." : null);
const list = (userId: number) => db.prepare("SELECT id,label,created,last_used AS lastUsed FROM passkeys WHERE user_id = ? ORDER BY created").all(userId);

export function passkeyRoutes(app: FastifyInstance) {
  // ── Inloggen (zonder sessie) ──
  app.post("/api/login/passkey/options", async (req) => {
    return { challenge: newChallenge("get"), rpId: rpId(req), timeout: CHALLENGE_MS, userVerification: "required" };
  });

  app.post<{ Body: { challenge: string; id: string; clientDataJSON: string; authenticatorData: string; signature: string; userHandle?: string } }>("/api/login/passkey", {
    schema: { body: object({ challenge: string(400), id: string(1400), clientDataJSON: string(8000), authenticatorData: string(8000), signature: string(2000), userHandle: string(200) }, ["challenge", "id", "clientDataJSON", "authenticatorData", "signature"]) },
  }, async (req, reply) => {
    checkRateLimit(`passkey:${visitorKey(req.ip)}`);
    const b = req.body, rp = rpId(req);
    takeChallenge(b.challenge, "get");
    const clientData = unb64u(b.clientDataJSON), authData = unb64u(b.authenticatorData), signature = unb64u(b.signature);
    checkClient(clientData, "webauthn.get", b.challenge, rp);
    const count = checkAuthData(authData, rp);
    const row = db.prepare("SELECT id,user_id,public_key,alg,sign_count FROM passkeys WHERE id = ?").get(b.id) as { id: string; user_id: number; public_key: string; alg: number; sign_count: number } | undefined;
    const fail = () => (strafpunt(req.ip, 1, `passkey|${b.id}`), reply).code(401).send({ error: "Deze passkey is niet (meer) bekend bij je cloud. Log in met je wachtwoord." });
    if (!row) return fail();
    if (b.userHandle && b.userHandle !== b64u(Buffer.from(String(row.user_id)))) return fail();
    const signed = Buffer.concat([authData, crypto.createHash("sha256").update(clientData).digest()]);
    if (!verifySignature(Buffer.from(row.public_key, "base64"), row.alg, signed, signature)) return fail();
    if (row.sign_count > 0 && count > 0 && count <= row.sign_count) return reply.code(401).send({ error: "Deze passkey lijkt gekopieerd. Log in met je wachtwoord en verwijder hem bij Beveiliging." });
    const user = getUser(row.user_id);
    if (!user || user.status !== "active") return reply.code(403).send({ error: "Je account is uitgeschakeld. Vraag de eigenaar van de cloud om hulp." });
    if (!runtime.featuresBlocked()) db.prepare("UPDATE passkeys SET sign_count = ?, last_used = ? WHERE id = ?").run(count, Date.now(), row.id);
    const token = createToken(user, `Passkey · ${String(req.headers["user-agent"] ?? "Browser of app")}`);
    setSessionCookie(reply, token);
    ingelogd(user.id, { ip: req.ip, ua: req.headers["user-agent"], sessie: token.split(".")[2], hoe: "Met een passkey" });
    return { token };
  });

  // ── Beheren (ingelogd) ──
  app.register(async (s) => {
    s.addHook("preHandler", requireAuth);
    s.get("/api/security/passkeys", async (req) => ({ passkeys: list(uid(req)), blocked: blocked() }));

    // Toevoegen vraagt je wachtwoord (en je tweede stap), net als de authenticator-app instellen.
    s.post<{ Body: { password: string; code?: string } }>("/api/security/passkeys/options", {
      schema: { body: object({ password: string(1024), code: string(100) }, ["password"]) },
    }, async (req, reply) => {
      const id = uid(req);
      checkRateLimit(`security:${id}`);
      const why = blocked();
      if (why) return reply.code(409).send({ error: why });
      const stored = passwordHashOf(id);
      if (!stored || !verifyPassword(req.body.password, stored) || !secondFactor(id, req.body.code ?? "")) return reply.code(400).send({ error: "Controleer je wachtwoord en tweede inlogcode" });
      const user = getUser(id)!;
      return {
        challenge: newChallenge("create", id),
        rp: { id: rpId(req), name: "Eigen Cloud" },
        user: { id: b64u(Buffer.from(String(id))), name: user.address, displayName: user.name || user.address },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -8 }, { type: "public-key", alg: -257 }],
        authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
        excludeCredentials: (db.prepare("SELECT id FROM passkeys WHERE user_id = ?").all(id) as { id: string }[]).map((r) => ({ type: "public-key", id: r.id })),
        timeout: CHALLENGE_MS, attestation: "none",
      };
    });

    s.post<{ Body: { challenge: string; id: string; clientDataJSON: string; authenticatorData: string; publicKey: string; alg: number; label?: string } }>("/api/security/passkeys", {
      schema: { body: object({ challenge: string(400), id: string(1400), clientDataJSON: string(8000), authenticatorData: string(16000), publicKey: string(4000), alg: { type: "integer" }, label: string(80) }, ["challenge", "id", "clientDataJSON", "authenticatorData", "publicKey", "alg"]) },
    }, async (req, reply) => {
      const id = uid(req), b = req.body, rp = rpId(req);
      const why = blocked();
      if (why) return reply.code(409).send({ error: why });
      takeChallenge(b.challenge, "create", id);
      if (![-7, -8, -257].includes(b.alg)) throw bad("Dit soort passkey wordt nog niet ondersteund");
      checkClient(unb64u(b.clientDataJSON), "webauthn.create", b.challenge, rp);
      const authData = unb64u(b.authenticatorData, 8000);
      const count = checkAuthData(authData, rp);
      const credId = unb64u(b.id, 700);
      if (!credId.length) throw bad("Ongeldige passkey");
      // De sleutel moet een echte publieke sleutel zijn; het id moet in de authenticator-gegevens staan.
      const spki = unb64u(b.publicKey, 2000);
      try { crypto.createPublicKey({ key: spki, format: "der", type: "spki" }); } catch { throw bad("Ongeldige publieke sleutel"); }
      if (authData.length > 55 && (authData[32] & 0x40)) {
        const len = authData.readUInt16BE(53);
        if (!authData.subarray(55, 55 + len).equals(credId)) throw bad("De passkey klopt niet");
      }
      const label = (b.label ?? "").trim().slice(0, 80) || String(req.headers["user-agent"] ?? "Passkey").replace(/\s+/g, " ").slice(0, 80);
      const r = db.prepare("INSERT OR IGNORE INTO passkeys (id,user_id,public_key,alg,sign_count,label,created) VALUES (?,?,?,?,?,?,?)")
        .run(b64u(credId), id, spki.toString("base64"), b.alg, count, label, Date.now());
      if (!r.changes) return reply.code(409).send({ error: "Deze passkey is al toegevoegd" });
      noteer(id, "passkey-bij", { ip: req.ip, ua: req.headers["user-agent"], detail: label });
      return { ok: true, passkeys: list(id) };
    });

    s.delete<{ Params: { id: string } }>("/api/security/passkeys/:id", async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const r = db.prepare("DELETE FROM passkeys WHERE id = ? AND user_id = ?").run(req.params.id, uid(req));
      if (!r.changes) return reply.code(404).send({ error: "Niet gevonden" });
      noteer(uid(req), "passkey-weg", { ip: req.ip, ua: req.headers["user-agent"] });
      return { ok: true, passkeys: list(uid(req)) };
    });
  });
}
