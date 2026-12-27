/**
 * Google koppelen zonder eigen project bij Google Cloud, met een klein script in het Google-account van de gebruiker zelf (Apps Script).
 * Iemand kiest zelf wat het mag lezen (`ONDERDELEN`): de bestanden in Drive houdt gdrive/index.ts bij, de agenda's, contacten en taken
 * bijhouden/index.ts.
 *
 * Het script haalt zelf niets op. Elke tien minuten geeft het je cloud een toegang die Google na ongeveer een uur laat vervallen, en die alleen
 * mag lezen. Daarna werkt alles zoals bij google.ts. We nemen de toegang pas aan als:
 *  - de code klopt die alleen in dit script staat;
 *  - Google zegt dat hij alleen mag lezen (het tweede stuk om te plakken regelt dat). Elk ander recht weigeren we;
 *  - hij van hetzelfde Google-account is als de eerste keer. Anders zou wie de code vindt hier andere bestanden kunnen neerzetten.
 * Haalt iemand de koppeling hier weg, dan stopt het script zichzelf.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { list, object, string } from "../apiContract.js";
import { PROEF, staatUit } from "../bijhouden/google.js";
import { bijToegang } from "../bijhouden/lezer.js";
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

/** Wat het script kan lezen. `dienst` zet bij Google de API aan, `heet` is hoe die daar in de lijst bij Services staat. */
const ONDERDELEN = {
  drive: { recht: LEZEN, heet: "Drive API", dienst: { userSymbol: "Drive", serviceId: "drive", version: "v3" } },
  agenda: { recht: "https://www.googleapis.com/auth/calendar.readonly", heet: "Google Calendar API", dienst: { userSymbol: "Calendar", serviceId: "calendar", version: "v3" } },
  contacten: { recht: "https://www.googleapis.com/auth/contacts.readonly", heet: "People API", dienst: { userSymbol: "People", serviceId: "peopleapi", version: "v1" } },
  taken: { recht: "https://www.googleapis.com/auth/tasks.readonly", heet: "Google Tasks API", dienst: { userSymbol: "Tasks", serviceId: "tasks", version: "v1" } },
};
type Onderdeel = keyof typeof ONDERDELEN;
const ALLE = Object.keys(ONDERDELEN) as Onderdeel[];
/** Wat het script de laatste keer mocht. Een koppeling van voor er meer te kiezen was, las alleen Drive. */
export const magVan = (v: Velden) => (v._mag ?? (v._wie ? "drive" : "")).split(" ").filter((o): o is Onderdeel => o in ONDERDELEN);

const rij = (id: string) => db.prepare("SELECT * FROM koppelingen WHERE id = ? AND dienst = ?").get(id, DIENST) as Rij | undefined;

registreerKoppeling({
  id: DIENST, soort: "bestanden", naam: "Google met een script", alleenJij: true, velden: [],
  uitleg: "Een klein script in je eigen Google-account laat je cloud meelezen in wat jij kiest: Drive, agenda's, contacten en taken. In Google verandert er niets.",
  hosts: () => [GOOGLE.basis, GOOGLE.mensen, GOOGLE.taken].map((u) => new URL(u).hostname), kop: (v) => ({ Authorization: `Bearer ${v._toegang}` }),
  /** De nieuwste toegang die het script bracht. Blijft het een dag stil, dan hoort de eigenaar ervan het. */
  gebracht(id, v) {
    const r = rij(id), tot = () => Number(v._tot ?? 0); if (r) Object.assign(v, veldenVan(r));
    if (tot() - MARGE > Date.now()) return;
    if (r && tot() && tot() < Date.now() - DAG) { afgewezen(r, dienst(DIENST)!); throw Object.assign(fout("Het script bij Google meldt zich niet meer.", 401), { pakket: 401 }); }
    throw fout(WACHT, 503);
  },
});

/** Wat iemand in Apps Script plakt. */
function script(adres: string, code: string, taal: string, wat: Onderdeel[]) {
  const z = (s: string) => vertaalBericht(taal, s, { los: true }), js = (s: string) => JSON.stringify(s);
  return {
    script: `// Eigen Cloud. ${z("Dit script laat je eigen cloud meelezen in je Google-account. Het kan niets wijzigen of weggooien.")}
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
    // Met vaste rechten vraagt Google alleen om te mogen lezen. De diensten erbij zetten de API's aan. Aan het mailadres zien we welk account het is.
    instellingen: `${JSON.stringify({
      timeZone: "Europe/Amsterdam", runtimeVersion: "V8", exceptionLogging: "STACKDRIVER",
      dependencies: { enabledAdvancedServices: wat.map((o) => ONDERDELEN[o].dienst) },
      oauthScopes: [...wat.map((o) => ONDERDELEN[o].recht), "https://www.googleapis.com/auth/userinfo.email", "https://www.googleapis.com/auth/script.external_request", "https://www.googleapis.com/auth/script.scriptapp"],
    }, null, 2)}\n`,
  };
}

/** Vraagt Google wat deze toegang mag, van wie hij is en hoe lang hij nog geldt. */
async function keur(toegang: string): Promise<{ tot: number; mag: Onderdeel[]; sub: string; mail: string }> {
  const r = await stuur(GOOGLE.info, { methode: "POST", kop: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, inhoud: new URLSearchParams({ access_token: toegang }).toString() });
  if (r.status >= 500 || r.status === 429) throw fout("Google is nu niet te bereiken. Probeer het later opnieuw.", 502);
  let t: { scope?: string; expires_in?: string | number; sub?: string; email?: string } = {}; try { t = JSON.parse(r.data.toString("utf8")) as typeof t; } catch { /* hieronder */ }
  const duur = Number(t.expires_in), rechten = (t.scope ?? "").split(" ").filter((s) => !/\/auth\/(?:script\.(?:external_request|scriptapp)|userinfo\.(?:email|profile))$/.test(s) && s !== "openid" && s);
  if (r.status !== 200 || !(duur > 0)) throw fout("Google neemt deze toegang niet aan. Klik in het script nog eens op Uitvoeren.");
  if (rechten.some((s) => !ALLE.some((o) => ONDERDELEN[o].recht === s))) throw fout("Dit script vraagt meer dan alleen lezen. Plak ook het tweede stuk in appsscript.json en klik nog eens op Uitvoeren.");
  if (!rechten.length) throw fout("Google gaf geen toestemming om iets te lezen. Klik nog eens op Uitvoeren en zet alle vinkjes aan.");
  return { tot: Date.now() + duur * 1000, mag: ALLE.filter((o) => rechten.includes(ONDERDELEN[o].recht)), sub: t.sub ?? "", mail: t.email ?? "" };
}

const gelijk = (a: string, b: string) => { const h = (s: string) => crypto.createHash("sha256").update(s).digest(); return crypto.timingSafeEqual(h(a), h(b)); };

async function neemAan(r: Rij, v: Velden, toegang: string) {
  const eerste = !v._wie, d = dienst(r.dienst)!, eerder = magVan(v);
  if (toegang === v._toegang && Number(v._tot) - MARGE > Date.now() && !r.fout) return;
  const { tot, mag, sub, mail } = await keur(toegang), erbij = mag.filter((o) => !eerder.includes(o) || r.fout);
  const nieuw: Velden = { ...v, _toegang: toegang, _tot: String(tot), _mag: mag.join(" ") };
  // Rechtstreeks, zonder `gebracht`: deze toegang staat nog nergens.
  const k = maak(r.id, { ...d, gebracht: undefined }, nieuw), wie = [sub, mail].filter(Boolean); let adres = mail;
  // Zonder mailadres erbij (het tweede stuk is van een eerdere versie) weet alleen Drive van wie dit is.
  if (mag.includes("drive") && (erbij.includes("drive") || !wie.length || (!eerste && !wie.includes(v._wie)))) {
    const { user } = await vraag<{ user?: { emailAddress?: string; permissionId?: string } }>(k, "about", { fields: "user(emailAddress,permissionId)" });
    wie.push(...[user?.permissionId, user?.emailAddress].filter((x): x is string => !!x)); adres ||= user?.emailAddress ?? "";
  }
  if (!wie.length) throw fout("Google zei niet van wie dit account is. Plak ook het tweede stuk in appsscript.json en klik nog eens op Uitvoeren.", 502);
  if (!eerste && !wie.includes(v._wie)) throw fout("Dit script hoort bij een ander Google-account dan de eerste keer. Koppel dat account apart.", 403);
  for (const o of erbij) if (o !== "drive") try { await PROEF[o](k); } catch (e) { throw Object.assign(e as Error, { onderdeel: o }); }
  nieuw._wie = sub || v._wie || wie[0]; nieuw._mail = (adres || v._mail || "").toLowerCase();
  const { changes } = db.prepare("UPDATE koppelingen SET velden = ?, fout = NULL, gelukt = ?, naam = CASE WHEN ? THEN ? ELSE naam END WHERE id = ?").run(dicht(r.id, nieuw), Date.now(), eerste ? 1 : 0, ["Google", nieuw._mail].filter(Boolean).join(", "), r.id);
  if (!changes) return;
  if (mag.includes("drive") && !eerder.includes("drive")) bijAanmelden.klaar(r.user_id, r.id);
  else if (db.prepare("UPDATE gdrive_bron SET wacht = 0, fout = NULL WHERE koppeling_id = ? AND (fout = ? OR ?)").run(r.id, WACHT, r.fout ? 1 : 0).changes) gauw();
  if (mag.some((o) => o !== "drive" && !eerder.includes(o))) bijToegang.klaar(r.user_id, r.id); else bijToegang.vers(r.id);
}

/** Voor de app: het script om te plakken. Vraagt iemand het nog eens, dan komt hetzelfde terug. */
export function scriptRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.post<{ Body: { id?: string; wat?: Onderdeel[] } }>("/api/koppelingen/script", { schema: { body: object({ id: string(60), wat: list({ enum: ALLE }, 4) }) } }, async (req) => {
    const why = blocked(DIENST); if (why) throw fout(why, 409);
    const me = uid(req), taal = taalVan(req); checkRateLimit(`koppelingen:${me}`, 60);
    const mijn = db.prepare("SELECT * FROM koppelingen WHERE user_id = ? AND dienst = ? ORDER BY gemaakt DESC").all(me, DIENST) as Rij[];
    let r = req.body.id ? mijn.find((x) => x.id === req.body.id) : mijn.find((x) => !veldenVan(x)._wie);
    if (req.body.id && !r) throw fout("Deze koppeling bestaat niet meer", 404);
    if (!r) {
      if ((db.prepare("SELECT COUNT(*) FROM koppelingen WHERE user_id = ?").pluck().get(me) as number) >= MAX) throw fout(`Je kunt hooguit ${MAX} koppelingen maken`);
      const id = crypto.randomUUID();
      db.prepare("INSERT INTO koppelingen (id, user_id, dienst, naam, velden, gedeeld, gemaakt, gelukt, fout) VALUES (?,?,?,?,?,0,?,NULL,?)").run(id, me, DIENST, vertaalBericht(taal, "Google met een script", { los: true }), dicht(id, { _code: crypto.randomBytes(32).toString("base64url"), _taal: taal }), Date.now(), NOG_NIET);
      r = rij(id)!;
    }
    // Zonder keuze: wat het al mocht, en bij een nieuwe koppeling alles.
    const v = veldenVan(r), mag = magVan(v), kies = req.body.wat ?? (mag.length ? mag : ALLE), wat = ALLE.filter((o) => kies.includes(o)); if (!wat.length) throw fout("Kies wat het script mag lezen");
    return { id: r.id, wat, mag, gelukt: !r.fout, ...script(`${terugAdres(req).slice(0, -TERUG.length)}${SCRIPT_ROUTE.replace(":id", r.id)}`, v._code, taal, wat) };
  });
  /** Terwijl iemand bij Google bezig is: heeft het script zich gemeld, en wat mag het? */
  app.get<{ Params: { id: string } }>("/api/koppelingen/script/:id", async (req) => {
    const r = rij(req.params.id); if (!r || r.user_id !== uid(req)) throw fout("Deze koppeling bestaat niet meer", 404);
    return { mag: magVan(veldenVan(r)), gelukt: !r.fout };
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
      const uit = staatUit((e as { reden?: string }).reden ?? ""), { heet } = ONDERDELEN[(e as { onderdeel?: Onderdeel }).onderdeel ?? "drive"];
      return reply.code(status).send({ ok: false, tekst: uit ? z(`Bij Google staat dit nog uit: ${heet}. Klik links bij Services op het plusje, kies die en klik op Toevoegen. Wacht een minuut en klik nog eens op Uitvoeren.`) : z((e as Error).message) });
    }
  });
}
