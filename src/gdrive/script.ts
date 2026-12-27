/**
 * Google Drive koppelen zonder eigen project bij Google Cloud, met een klein script in het Google-account van de gebruiker zelf (Apps Script).
 *
 * Het script haalt zelf niets op. Elke tien minuten geeft het je cloud een toegang die Google na ongeveer een uur laat vervallen, en die alleen
 * mag lezen. Daarna werkt alles zoals bij google.ts. We nemen de toegang pas aan als:
 *  - de code klopt die alleen in dit script staat;
 *  - Google zegt dat hij alleen mag lezen (het tweede stuk om te plakken regelt dat);
 *  - hij van hetzelfde Google-account is als de eerste keer. Anders zou wie de code vindt hier andere bestanden kunnen neerzetten.
 * Haalt iemand de koppeling hier weg, dan stopt het script zichzelf.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { db } from "../db.js";
import { TERUG, terugAdres } from "../koppelingen/aanmelden.js";
import { afgewezen, dicht, dienst, fout, registreerKoppeling, veldenVan, type Rij, type Velden } from "../koppelingen/basis.js";
import { maak } from "../koppelingen/index.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { stuur } from "../veiligophalen.js";
import { GOOGLE, LEZEN, vraag } from "./google.js";
import { blocked, gauw } from "./index.js";
import { bijAanmelden } from "./lezer.js";

const MAX = 30;
export const DIENST = "google-drive-script";
/** Zonder inloggen bereikbaar (server.ts): de code in het script is het bewijs. */
export const SCRIPT_ROUTE = "/api/koppelingen/script/:id/toegang";
const ELKE = 10, DAG = 864e5, MARGE = 60_000;
const NOG_NIET = "Het script bij Google is nog niet gestart.";
export const WACHT = "We wachten op het script bij Google. Dat meldt zich elke tien minuten.";

const rij = (id: string) => db.prepare("SELECT * FROM koppelingen WHERE id = ? AND dienst = ?").get(id, DIENST) as Rij | undefined;

registreerKoppeling({
  id: DIENST, soort: "bestanden", naam: "Google Drive met een script", alleenJij: true, velden: [],
  uitleg: "Een klein script in je eigen Google-account laat je cloud meelezen in Google Drive. In Google verandert er niets.",
  hosts: () => [new URL(GOOGLE.basis).hostname], kop: (v) => ({ Authorization: `Bearer ${v._toegang}` }),
  /** De nieuwste toegang die het script bracht. Blijft het een dag stil, dan hoort de eigenaar ervan het. */
  gebracht(id, v) {
    const r = rij(id), tot = () => Number(v._tot ?? 0); if (r) Object.assign(v, veldenVan(r));
    if (tot() - MARGE > Date.now()) return;
    if (r && tot() && tot() < Date.now() - DAG) { afgewezen(r, dienst(DIENST)!); throw Object.assign(fout("Het script bij Google meldt zich niet meer.", 401), { pakket: 401 }); }
    throw fout(WACHT, 503);
  },
});

/** Wat iemand in Apps Script plakt. */
function script(adres: string, code: string, taal: string) {
  const z = (s: string) => vertaalBericht(taal, s, { los: true }), js = (s: string) => JSON.stringify(s);
  return {
    script: `// Eigen Cloud. ${z("Dit script laat je eigen cloud meelezen in je Google Drive. Het kan niets wijzigen of weggooien.")}
// ${z("Geef dit script aan niemand: de code hieronder is alleen voor jou.")}
const CLOUD = ${js(adres)};
const CODE = ${js(code)};

function start() {
  const antwoord = stuur();
  if (!antwoord.ok) throw new Error(antwoord.tekst || antwoord.error);
  stop();
  ScriptApp.newTrigger("bijhouden").timeBased().everyMinutes(${ELKE}).create();
  console.log(antwoord.tekst);
}

function bijhouden() {
  if (stuur().stop) stop();
}

function stop() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
}

function stuur() {
  try {
    const r = UrlFetchApp.fetch(CLOUD, {
      method: "post", contentType: "application/json", muteHttpExceptions: true, followRedirects: false,
      payload: JSON.stringify({ code: CODE, toegang: ScriptApp.getOAuthToken() }),
    });
    return JSON.parse(r.getContentText());
  } catch (e) {
    return { ok: false, tekst: ${js(z("Je cloud is nu niet te bereiken. Probeer het later opnieuw."))} };
  }
}
`,
    // Met vaste rechten vraagt Google alleen om te mogen lezen. De dienst Drive erbij zet de API aan.
    instellingen: `${JSON.stringify({
      timeZone: "Europe/Amsterdam", runtimeVersion: "V8", exceptionLogging: "STACKDRIVER",
      dependencies: { enabledAdvancedServices: [{ userSymbol: "Drive", serviceId: "drive", version: "v3" }] },
      oauthScopes: [LEZEN, "https://www.googleapis.com/auth/script.external_request", "https://www.googleapis.com/auth/script.scriptapp"],
    }, null, 2)}\n`,
  };
}

/** Vraagt Google wat deze toegang mag en hoe lang hij nog geldt. */
async function keur(toegang: string): Promise<number> {
  const r = await stuur(GOOGLE.info, { methode: "POST", kop: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, inhoud: new URLSearchParams({ access_token: toegang }).toString() });
  if (r.status >= 500 || r.status === 429) throw fout("Google is nu niet te bereiken. Probeer het later opnieuw.", 502);
  let t: { scope?: string; expires_in?: string | number } = {}; try { t = JSON.parse(r.data.toString("utf8")) as typeof t; } catch { /* hieronder */ }
  const duur = Number(t.expires_in), mag = (t.scope ?? "").split(" ").filter((s) => !/\/auth\/(?:script\.(?:external_request|scriptapp)|userinfo\.(?:email|profile))$/.test(s) && s !== "openid");
  if (r.status !== 200 || !(duur > 0)) throw fout("Google neemt deze toegang niet aan. Klik in het script nog eens op Uitvoeren.");
  if (mag.some((s) => s !== LEZEN)) throw fout("Dit script vraagt meer dan alleen lezen. Plak ook het tweede stuk in appsscript.json en klik nog eens op Uitvoeren.");
  if (!mag.length) throw fout("Google gaf geen toestemming om je Drive te lezen. Klik nog eens op Uitvoeren en zet alle vinkjes aan.");
  return Date.now() + duur * 1000;
}

const gelijk = (a: string, b: string) => { const h = (s: string) => crypto.createHash("sha256").update(s).digest(); return crypto.timingSafeEqual(h(a), h(b)); };

async function neemAan(r: Rij, v: Velden, toegang: string) {
  const eerste = !v._wie, d = dienst(r.dienst)!;
  if (toegang === v._toegang && Number(v._tot) - MARGE > Date.now() && !r.fout) return;
  const nieuw: Velden = { ...v, _toegang: toegang, _tot: String(await keur(toegang)) };
  // Rechtstreeks, zonder `gebracht`: deze toegang staat nog nergens.
  const { user } = await vraag<{ user?: { emailAddress?: string; permissionId?: string } }>(maak(r.id, { ...d, gebracht: undefined }, nieuw), "about", { fields: "user(emailAddress,permissionId)" });
  nieuw._wie = user?.permissionId ?? user?.emailAddress ?? ""; if (!nieuw._wie) throw fout("Google zei niet van wie deze Drive is. Probeer het later opnieuw.", 502);
  if (!eerste && nieuw._wie !== v._wie) throw fout("Dit script hoort bij een ander Google-account dan de eerste keer. Koppel dat account apart.", 403);
  const { changes } = db.prepare("UPDATE koppelingen SET velden = ?, fout = NULL, gelukt = ?, naam = CASE WHEN ? THEN ? ELSE naam END WHERE id = ?").run(dicht(r.id, nieuw), Date.now(), eerste ? 1 : 0, ["Google Drive", user?.emailAddress].filter(Boolean).join(", "), r.id);
  if (!changes) return;
  if (eerste) bijAanmelden.klaar(r.user_id, r.id);
  else if (db.prepare("UPDATE gdrive_bron SET wacht = 0, fout = NULL WHERE koppeling_id = ? AND (fout = ? OR ?)").run(r.id, WACHT, r.fout ? 1 : 0).changes) gauw();
}

/** Voor de app: het script om te plakken. Vraagt iemand het nog eens, dan komt hetzelfde terug. */
export function scriptRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.post<{ Body: { id?: string } }>("/api/koppelingen/script", { schema: { body: object({ id: string(60) }) } }, async (req) => {
    const why = blocked(DIENST); if (why) throw fout(why, 409);
    const me = uid(req), taal = taalVan(req); checkRateLimit(`koppelingen:${me}`, 60);
    const mijn = db.prepare("SELECT * FROM koppelingen WHERE user_id = ? AND dienst = ? ORDER BY gemaakt DESC").all(me, DIENST) as Rij[];
    let r = req.body.id ? mijn.find((x) => x.id === req.body.id) : mijn.find((x) => !veldenVan(x)._wie);
    if (req.body.id && !r) throw fout("Deze koppeling bestaat niet meer", 404);
    if (!r) {
      if ((db.prepare("SELECT COUNT(*) FROM koppelingen WHERE user_id = ?").pluck().get(me) as number) >= MAX) throw fout(`Je kunt hooguit ${MAX} koppelingen maken`);
      const id = crypto.randomUUID();
      db.prepare("INSERT INTO koppelingen (id, user_id, dienst, naam, velden, gedeeld, gemaakt, gelukt, fout) VALUES (?,?,?,?,?,0,?,NULL,?)").run(id, me, DIENST, vertaalBericht(taal, "Google Drive met een script", { los: true }), dicht(id, { _code: crypto.randomBytes(32).toString("base64url"), _taal: taal }), Date.now(), NOG_NIET);
      r = rij(id)!;
    }
    return { id: r.id, ...script(`${terugAdres(req).slice(0, -TERUG.length)}${SCRIPT_ROUTE.replace(":id", r.id)}`, veldenVan(r)._code, taal) };
  });
}

/** Hier brengt het script de toegang. Zonder inloggen; de code in het script is het bewijs. */
export function scriptBrengt(app: FastifyInstance) {
  app.post<{ Params: { id: string }; Body: { code: string; toegang: string } }>(SCRIPT_ROUTE, { logLevel: "silent", schema: { body: object({ code: string(100), toegang: string(4000) }, ["code", "toegang"]) } }, async (req, reply) => {
    checkRateLimit(`drive-script:${visitorKey(req.ip)}`, 60); reply.header("Cache-Control", "no-store");
    const r = rij(req.params.id), v = r && veldenVan(r);
    // Een verkeerde code en een koppeling die weg is krijgen hetzelfde antwoord. Het script zet zich dan uit.
    if (!r || !v?._code || !gelijk(v._code, req.body.code)) return reply.code(404).send({ ok: false, stop: true, tekst: "Deze koppeling bestaat niet meer in je cloud. Maak daar een nieuwe." });
    const z = (s: string) => vertaalBericht(v._taal, s, { los: true });
    try {
      const why = blocked(DIENST); if (why) throw fout(why, 503);
      await neemAan(r, v, req.body.toegang);
      return { ok: true, tekst: z("Gelukt. Ga terug naar je cloud en kies wat er mee moet. Dit venster mag dicht.") };
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode; if (!status) throw e;
      const uit = (e as { reden?: string }).reden && /accessNotConfigured|SERVICE_DISABLED/.test((e as { reden: string }).reden);
      return reply.code(status).send({ ok: false, tekst: z(uit ? "De Drive API staat nog uit. Klik links bij Services op het plusje, kies Drive API en Toevoegen, en klik daarna nog eens op Uitvoeren." : (e as Error).message) });
    }
  });
}
