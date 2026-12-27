import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { createToken, passwordHashOf, requireAuth, setSessionCookie, uid, verifyPassword, vertrouw, vertrouwd } from "../auth.js";
import { findLogin, getUser, hasExtraUsers, OWNER_ID } from "../users.js";
import { secondFactor } from "./account.js";
import { strafpunt } from "./blokkade.js";
import { apparaat, ingelogd, netwerk, noteer, waarschuw } from "./logboek.js";
import { newChallenge, takeChallenge, verifySignature } from "./passkeys.js";
import { object, string } from "../apiContract.js";
import { checkRateLimit } from "./rateLimit.js";
import { runtime } from "../cluster/runtime.js";
import { visitorKey } from "../net.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";

/**
 * Inloggen zonder wachtwoord door het op je telefoon goed te keuren. De computer toont een getal; dat typ je in de Eigen
 * Cloud-app en je bevestigt met je vingerafdruk of schermvergrendeling. De app zet dan een handtekening met een sleutel die
 * de beveiligde hardware van de telefoon niet uit kan. Dat zijn twee stappen (je telefoon en jijzelf), dus geen code erbij.
 *
 * De telefoon krijgt het getal niet te zien, alleen dát er een getal is: wie niet zelf achter de computer zit, kan niet
 * per ongeluk goedkeuren. Een gestolen sessie is ook niet genoeg, want die heeft de sleutel niet.
 *
 * Vragen leven kort en staan alleen in het geheugen van de leider (alle API-verzoeken gaan daarheen). Start die net opnieuw,
 * dan vraag je het nog een keer.
 */
export const TELEFOON_FEATURE = "telefoon-login-v1";
export const VRAAG_MS = 3 * 60_000;
/** Zoveel vragen tegelijk per gebruiker, en zoveel per uur vanaf adressen waar nog nooit goed is ingelogd. */
export const MAX_OPEN = 3, MAX_VREEMD = 5;
const MAX_VRAGEN = 2000;

registreerSoort({ id: "veilig.goedkeuren", onderdeel: "cloud", naam: "Inloggen goedkeuren", uitleg: "Iemand wil inloggen op je cloud en vraagt om goedkeuring op je telefoon.", standaard: { belang: "dringend", altijd: true, computer: false, lijst: false }, direct: true });

interface Vraag {
  id: string; geheim: Buffer; getal: string; userId: number; wie: string; echt: boolean; ip: string; ua: string; at: number; tot: number;
  stand: "open" | "goed" | "nee" | "fout"; telefoon: string; token?: string; gen?: number;
}
const vragen = new Map<string, Vraag>();
const vreemd = new Map<string, { n: number; tot: number }>();
/** Alleen voor tests. */
export function vergeetVragenVoorTests() { vragen.clear(); vreemd.clear(); }

const fout = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
const blocked = () => runtime.featuresBlocked() ?? (runtime.featureMissing(TELEFOON_FEATURE) ? "Je servers worden nog bijgewerkt. Goedkeuren op je telefoon kan zodra alle dataservers de nieuwste versie draaien." : null);
const list = (userId: number) => db.prepare("SELECT id,label,created,last_used AS lastUsed FROM telefoon_sleutels WHERE user_id = ? ORDER BY created").all(userId) as { id: string; label: string; created: number; lastUsed: number | null }[];
const heeft = (userId: number) => !!db.prepare("SELECT 1 FROM telefoon_sleutels WHERE user_id = ?").get(userId);

/** Voor het inlogscherm: heeft de knop zin? Met meer gebruikers altijd, anders verraadt hij wie wat gebruikt. */
export const telefoonKan = () => !blocked() && !!db.prepare("SELECT 1 FROM telefoon_sleutels").get();

/** Wat de app ondertekent. Het begin verschilt per doel, zodat de ene handtekening nooit voor het andere telt. */
export const koppelTekst = (vraag: string) => Buffer.from(`eigen-cloud-koppelen\n${vraag}`);
export const goedTekst = (id: string, getal: string) => Buffer.from(`eigen-cloud-inloggen\n${id}\n${getal}`);
export const sleutelId = (spki: Buffer) => crypto.createHash("sha256").update(spki).digest("hex").slice(0, 32);
const b64 = (s: string) => Buffer.from(s, "base64url");
const klopt = (spki: Buffer, tekst: Buffer, handtekening: string) => { try { return verifySignature(spki, -7, tekst, b64(handtekening)); } catch { return false; } };

function opruimen(now: number) {
  for (const [k, v] of vragen) if (v.tot <= now) vragen.delete(k);
  while (vragen.size >= MAX_VRAGEN) vragen.delete(vragen.keys().next().value!);
}
const openVoor = (userId: number, now = Date.now()) => [...vragen.values()].filter((v) => v.echt && v.userId === userId && v.stand === "open" && v.tot > now);
const sleutelVan = (v: Vraag) => `goedkeuren:${v.id}`;
/** De vraag is beantwoord: ook de melding op de telefoon mag weg. */
function af(v: Vraag, stand: Vraag["stand"]) {
  v.stand = stand;
  db.prepare("UPDATE meldingen SET gelezen = ? WHERE user_id = ? AND sleutel = ? AND gelezen IS NULL").run(Date.now(), v.userId, sleutelVan(v));
}

export function telefoonRoutes(app: FastifyInstance) {
  // ── Op de computer (zonder sessie) ──
  app.post<{ Body: { user?: string } }>("/api/login/telefoon", { schema: { body: object({ user: string(320) }) } }, async (req, reply) => {
    const why = blocked();
    if (why) return reply.code(409).send({ error: why });
    const visitor = visitorKey(req.ip), now = Date.now();
    checkRateLimit(`telefoon:${visitor}`, 10);
    const naam = String(req.body?.user ?? "").trim();
    if (!naam && hasExtraUsers()) return reply.code(400).send({ error: "Vul eerst je e-mailadres in." });
    const user = naam ? findLogin(naam) : getUser(OWNER_ID);
    // Een onbekende naam of iemand zonder telefoon krijgt hetzelfde antwoord: zo is niet te zien wie hier een account heeft.
    const echt = !!user && user.status === "active" && heeft(user.id);
    // Ook de grenzen hieronder gelden daarom voor elke naam, of die nu bestaat of niet.
    const wie = user ? String(user.id) : `?${crypto.createHash("sha256").update(naam.toLowerCase()).digest("hex")}`;
    opruimen(now);
    if ([...vragen.values()].filter((v) => v.wie === wie && v.stand === "open").length >= MAX_OPEN) throw fout(429, "Er staan al een paar vragen open op je telefoon. Beantwoord die eerst, of wacht drie minuten.");
    if (!user || !vertrouwd(user.id, visitor)) {
      // Anders kan een vreemde je telefoon de hele dag laten afgaan, tot je per ongeluk ja zegt.
      const t = vreemd.get(wie), nu = t && t.tot > now ? t : { n: 0, tot: now + 3600e3 };
      if (nu.n >= MAX_VREEMD) throw fout(429, "Er is te vaak om goedkeuring gevraagd. Probeer het over een uur opnieuw, of log in met je wachtwoord.");
      if (!vreemd.has(wie) && vreemd.size >= MAX_VRAGEN) vreemd.delete(vreemd.keys().next().value!);
      nu.n++; vreemd.set(wie, nu);
    }
    const geheim = crypto.randomBytes(32);
    const v: Vraag = { id: crypto.randomBytes(16).toString("hex"), geheim, getal: String(crypto.randomInt(10, 100)), userId: user?.id ?? 0, wie, echt, ip: req.ip,
      ua: String(req.headers["user-agent"] ?? ""), at: now, tot: now + VRAAG_MS, stand: "open", telefoon: "" };
    vragen.set(v.id, v);
    if (echt) meld(v.userId, "veilig.goedkeuren", { titel: "Wil jij nu inloggen?", tekst: `${apparaat(v.ua)} vraagt om goedkeuring. Open de app en typ het getal dat daar staat.`, link: "vandaag", sleutel: sleutelVan(v) }, now);
    return { id: v.id, geheim: geheim.toString("base64url"), getal: v.getal, duurt: VRAAG_MS };
  });

  /** De computer vraagt of het al mag. 202 = nog niet beantwoord. Het geheim kent alleen de browser die de vraag stelde. */
  app.post<{ Body: { id: string; geheim: string } }>("/api/login/telefoon/klaar", { schema: { body: object({ id: string(64), geheim: string(64) }, ["id", "geheim"]) } }, async (req, reply) => {
    const v = vragen.get(req.body.id), geheim = b64(req.body.geheim);
    if (!v || v.tot <= Date.now() || geheim.length !== v.geheim.length || !crypto.timingSafeEqual(geheim, v.geheim)) return reply.code(410).send({ error: "De vraag is verlopen. Probeer het opnieuw." });
    if (v.stand === "open") return reply.code(202).send({ wacht: true });
    if (v.stand === "nee") return reply.code(403).send({ error: "Op je telefoon is nee gezegd. Er is niet ingelogd." });
    if (v.stand === "fout") return reply.code(403).send({ error: "Op je telefoon is een ander getal getypt. Probeer het opnieuw." });
    const user = getUser(v.userId);
    if (!user || user.status !== "active") return reply.code(403).send({ error: "Je account is uitgeschakeld. Vraag de eigenaar van de cloud om hulp." });
    // Komt het antwoord niet aan, dan mag dezelfde browser het nog eens ophalen, met dezelfde sessie.
    if (!v.token) {
      // Na het goedkeuren overal uitgelogd: dan telt die goedkeuring ook niet meer.
      if (user.sessionGen !== v.gen) return reply.code(410).send({ error: "De vraag is verlopen. Probeer het opnieuw." });
      v.token = createToken(user, v.ua || "Browser of app");
      vertrouw(user.id, visitorKey(req.ip));
      ingelogd(user.id, { ip: req.ip, ua: v.ua, sessie: v.token.split(".")[2], hoe: `Goedgekeurd op ${v.telefoon}` });
    }
    setSessionCookie(reply, v.token);
    return { token: v.token };
  });

  /** De computer ziet ervan af: dan hoeft de telefoon er ook niet meer over te beginnen. */
  app.post<{ Body: { id: string; geheim: string } }>("/api/login/telefoon/stop", { schema: { body: object({ id: string(64), geheim: string(64) }, ["id", "geheim"]) } }, async (req) => {
    const v = vragen.get(req.body.id), geheim = b64(req.body.geheim);
    if (v?.stand === "open" && geheim.length === v.geheim.length && crypto.timingSafeEqual(geheim, v.geheim)) { af(v, "nee"); vragen.delete(v.id); }
    return { ok: true };
  });

  app.register(async (s) => {
    s.addHook("preHandler", requireAuth);

    // ── Op de telefoon ──
    s.get("/api/security/telefoon/vragen", async (req) => ({
      vragen: openVoor(uid(req)).sort((a, b) => a.at - b.at).map((v) => ({ id: v.id, apparaat: apparaat(v.ua), ip: v.ip, at: v.at, over: v.tot - Date.now(), zelfdeNetwerk: netwerk(v.ip) === netwerk(req.ip) })),
    }));
    const vraag = (req: FastifyRequest<{ Params: { id: string } }>) => {
      const v = openVoor(uid(req)).find((x) => x.id === req.params.id);
      if (!v) throw fout(410, "Deze vraag is verlopen of al beantwoord.");
      return v;
    };
    s.post<{ Params: { id: string }; Body: { sleutel: string; getal: string; handtekening: string } }>("/api/security/telefoon/vragen/:id/goed", {
      schema: { body: object({ sleutel: string(64), getal: { type: "string", pattern: "^\\d{2}$" }, handtekening: string(400) }, ["sleutel", "getal", "handtekening"]) },
    }, async (req, reply) => {
      const id = uid(req), v = vraag(req), b = req.body;
      checkRateLimit(`goedkeuren:${id}`);
      const row = db.prepare("SELECT public_key,label FROM telefoon_sleutels WHERE id = ? AND user_id = ?").get(b.sleutel, id) as { public_key: string; label: string } | undefined;
      if (!row || !klopt(Buffer.from(row.public_key, "base64"), goedTekst(v.id, b.getal), b.handtekening)) return reply.code(403).send({ error: "Deze telefoon mag niet goedkeuren. Stel hem opnieuw in bij Instellingen, Beveiliging." });
      if (b.getal !== v.getal) {
        af(v, "fout");
        noteer(id, "mislukt", { ip: v.ip, ua: v.ua, detail: "Ander getal getypt op je telefoon" });
        return reply.code(400).send({ error: "Dat is niet het getal op het andere scherm. Er is niet ingelogd." });
      }
      v.telefoon = row.label; v.gen = getUser(id)!.sessionGen; af(v, "goed");
      db.prepare("UPDATE telefoon_sleutels SET last_used = ? WHERE id = ?").run(Date.now(), b.sleutel);
      return { ok: true };
    });
    s.post<{ Params: { id: string } }>("/api/security/telefoon/vragen/:id/nee", async (req) => {
      const v = vraag(req);
      af(v, "nee"); strafpunt(v.ip, 3);
      noteer(uid(req), "telefoon-nee", { ip: v.ip, ua: v.ua });
      return { ok: true };
    });

    // ── Beheren ──
    s.get("/api/security/telefoon", async (req) => ({ telefoons: list(uid(req)), blocked: blocked() }));
    // Een telefoon toevoegen vraagt je wachtwoord (en je tweede stap), net als een passkey.
    s.post<{ Body: { password: string; code?: string } }>("/api/security/telefoon/begin", { schema: { body: object({ password: string(1024), code: string(100) }, ["password"]) } }, async (req, reply) => {
      const id = uid(req), why = blocked();
      checkRateLimit(`security:${id}`);
      if (why) return reply.code(409).send({ error: why });
      const stored = passwordHashOf(id);
      if (!stored || !verifyPassword(req.body.password, stored) || !secondFactor(id, req.body.code ?? "")) return reply.code(400).send({ error: "Controleer je wachtwoord en tweede inlogcode" });
      return { vraag: newChallenge("telefoon", id) };
    });
    s.post<{ Body: { vraag: string; publicKey: string; handtekening: string; label?: string } }>("/api/security/telefoon", {
      schema: { body: object({ vraag: string(400), publicKey: string(400), handtekening: string(400), label: string(80) }, ["vraag", "publicKey", "handtekening"]) },
    }, async (req, reply) => {
      const id = uid(req), b = req.body, why = blocked();
      if (why) return reply.code(409).send({ error: why });
      takeChallenge(b.vraag, "telefoon", id);
      const spki = b64(b.publicKey);
      let curve: string | undefined;
      try { curve = crypto.createPublicKey({ key: spki, format: "der", type: "spki" }).asymmetricKeyDetails?.namedCurve; } catch { /* hieronder */ }
      if (curve !== "prime256v1" || !klopt(spki, koppelTekst(b.vraag), b.handtekening)) return reply.code(400).send({ error: "De sleutel van deze telefoon klopt niet. Probeer het opnieuw." });
      if (list(id).length >= 10) return reply.code(400).send({ error: "Maximaal 10 telefoons. Verwijder er eerst een." });
      const label = (b.label ?? "").trim().slice(0, 80) || "Telefoon";
      db.prepare("INSERT OR IGNORE INTO telefoon_sleutels (id,user_id,public_key,label,created) VALUES (?,?,?,?,?)").run(sleutelId(spki), id, spki.toString("base64"), label, Date.now());
      noteer(id, "telefoon-bij", { ip: req.ip, ua: req.headers["user-agent"], detail: label });
      waarschuw(id, "Een telefoon mag nu inloggen goedkeuren", `Met ${label} kun je voortaan inloggen op je cloud zonder wachtwoord.`);
      return { ok: true, telefoons: list(id) };
    });
    s.delete<{ Params: { id: string } }>("/api/security/telefoon/:id", async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const r = db.prepare("DELETE FROM telefoon_sleutels WHERE id = ? AND user_id = ?").run(req.params.id, uid(req));
      if (!r.changes) return reply.code(404).send({ error: "Niet gevonden" });
      noteer(uid(req), "telefoon-weg", { ip: req.ip, ua: req.headers["user-agent"] });
      return { ok: true, telefoons: list(uid(req)) };
    });
  });
}
