/**
 * Noodhulp: iemand in je cloud die het beheer kan overnemen als jij er niet bent. De eigenaar wijst één persoon aan. Die vraagt
 * het als het nodig is; de eigenaar krijgt meteen bericht en daarna nog een paar keer. Zegt de eigenaar ja, dan gaat het beheer
 * meteen open. Reageert hij niet, dan na 7 dagen. Het blijft 14 dagen open en de eigenaar kan het altijd stoppen.
 *
 * Wat noodhulp mag staat hier, op eigen adressen; requireOwner blijft alleen voor de eigenaar. Dus: zien wat er mis is, herstellen,
 * een back-up maken, bijwerken en herstarten, en meelezen bij kosten, toegang en logboek (src/rollen). Nooit bij wat een ander
 * bewaart, en geen wachtwoorden, mensen, sleutels, mail naar buiten of nieuwe kosten. Alles wat noodhulp doet komt in het logboek.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { object, string } from "../apiContract.js";
import { passwordHashOf, requireAuth, requireOwner, uid, verifyPassword } from "../auth.js";
import { bewakingBron, herstart } from "../bewaking.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { gast } from "../groepen/index.js";
import * as health from "../health.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { schrijf } from "../rollen/logboek.js";
import { secondFactor } from "../security/account.js";
import { inPostvak } from "../security/logboek.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { clusterHealth } from "../settingsRoutes.js";
import { OWNER_ID, getUser, listUsers } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { helptNu, noodhulp, stand, type Noodhulp } from "./stand.js";
import { regelsVan } from "../gezin/stil.js";

export const NOODHULP_FEATURE = "noodhulp-v1";
export const DAG = 864e5, WACHT_DAGEN = 7, OPEN_DAGEN = 14, RUST_NA_NEE = DAG;
/** Dagen na de vraag waarop de eigenaar bericht krijgt; op de laatste gaat het beheer open. */
export const MOMENTEN = [0, 3, 5, 6, WACHT_DAGEN];
/** Wat noodhulp mag laten herstellen (clusterHealth.fix). Hoe het in het logboek heet, staat in web/features/toegang.js. */
const HERSTEL = ["dns:publish", "dkim:generate", "ptr:set", "update:run", "snapshot:run", "drill:run"];
const fout = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
export const noodhulpDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(NOODHULP_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan daarna." : null);

registreerVertrek({ id: "noodhulp", naam: "Noodhulp", tabellen: ["noodhulp"], eigen: true });
registreerSoort({ id: "veilig.noodhulp", onderdeel: "cloud", naam: "Noodhulp bij het beheer", uitleg: "Als iemand het beheer van je cloud wil overnemen, of als jij dat voor een ander mag. Het komt ook altijd in je postvak.", standaard: { belang: "dringend", altijd: true },
  doen: ["Lees wie er helpt of wil helpen, en tot wanneer.", "Bij Noodhulp zeg je ja of nee, en kun je het altijd stoppen."], knop: "Naar Noodhulp" });

const alsDag = (ms: number) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Amsterdam" });
const naam = (id: number) => getUser(id)?.name ?? "";

function bericht(wie: number, titel: string, tekst: string, sleutel: string, nu: number, extra = "") {
  meld(wie, "veilig.noodhulp", { titel, tekst, link: "instellingen/noodhulp", altijd: true, sleutel }, nu);
  void inPostvak(wie, titel, extra ? `${tekst}\n\n${extra}` : tekst);
}

// ───────── Vragen, antwoorden en stoppen ─────────

export function vraagAan(wie: number, reden: string, nu = Date.now()): Noodhulp {
  const n = noodhulp();
  if (n?.user_id !== wie) throw fout(403, "Jij bent hier niet aangewezen als noodhulp");
  if (stand(n, nu) !== "rust") return n;
  if (n.gestopt && nu < n.gestopt + RUST_NA_NEE) throw fout(409, "De eigenaar zei net nee. Morgen kun je het opnieuw vragen.");
  const vanaf = nu + WACHT_DAGEN * DAG;
  db.prepare("UPDATE noodhulp SET gevraagd=?, reden=?, vanaf=?, tot=?, akkoord=0, gemeld=1 WHERE user_id=?").run(nu, reden, vanaf, vanaf + OPEN_DAGEN * DAG, wie);
  schrijf(wie, { soort: "noodhulp-vraagt", over: OWNER_ID }, nu);
  const r = noodhulp()!;
  waarschuw(r, nu);
  return r;
}
function waarschuw(n: Noodhulp, nu: number) {
  bericht(OWNER_ID, `${naam(n.user_id)} wil je helpen met het beheer van je cloud`, `Zeg ja of nee bij Noodhulp. Reageer je niet, dan gaat het beheer vanzelf open op ${alsDag(n.vanaf!)}.`,
    `noodhulp:${n.gevraagd}:${n.gemeld}`, nu, n.reden && `Dit schreef ${naam(n.user_id)} erbij: ${n.reden}`);
}
export function akkoord(nu = Date.now()) {
  const n = noodhulp();
  if (!n || stand(n, nu) !== "wacht") throw fout(409, "Er is nu geen vraag om noodhulp");
  db.prepare("UPDATE noodhulp SET vanaf=?, tot=?, akkoord=1, gemeld=? WHERE user_id=?").run(nu, nu + OPEN_DAGEN * DAG, MOMENTEN.length, n.user_id);
  schrijf(OWNER_ID, { soort: "noodhulp-ja", over: n.user_id }, nu);
  bericht(n.user_id, "Je kunt nu helpen met het beheer", `${naam(OWNER_ID)} zei ja. Je kunt erbij tot ${alsDag(nu + OPEN_DAGEN * DAG)}.`, `noodhulp-open:${n.gevraagd}`, nu);
}
/** De eigenaar zegt nee of stopt het; of (`zelf`) wie het vroeg is klaar en mag het zo weer vragen. */
export function stop(zelf = false, nu = Date.now()) {
  const n = noodhulp(), s = n && stand(n, nu);
  if (!n || s === "rust") return;
  db.prepare("UPDATE noodhulp SET gevraagd=NULL, reden='', vanaf=NULL, tot=NULL, akkoord=0, gemeld=0, gestopt=? WHERE user_id=?").run(zelf ? null : nu, n.user_id);
  schrijf(zelf ? n.user_id : OWNER_ID, { soort: "noodhulp-stop", over: zelf ? OWNER_ID : n.user_id }, nu);
  if (zelf) meld(OWNER_ID, "veilig.noodhulp", { titel: `${naam(n.user_id)} is klaar met helpen`, tekst: "Het beheer van je cloud is weer alleen van jou.", link: "instellingen/noodhulp" }, nu);
  else bericht(n.user_id, s === "wacht" ? "De eigenaar zei nee tegen noodhulp" : "De noodhulp is gestopt", "Het beheer van de cloud is weer alleen van de eigenaar.", `noodhulp-stop:${n.gevraagd}`, nu);
}

/** Af en toe: wie nog bericht moet krijgen. Was de cloud een tijd uit, dan komt er één bericht en niet alles tegelijk. */
export function noodhulpRonde(nu = Date.now()) {
  if (!runtime.isLeader() || noodhulpDicht()) return;
  const n = noodhulp();
  if (!n || stand(n, nu) === "rust" || getUser(n.user_id)?.status !== "active") return;
  const nodig = MOMENTEN.filter((d) => n.gevraagd! + d * DAG <= nu).length;
  if (nodig <= n.gemeld) return;
  db.prepare("UPDATE noodhulp SET gemeld=? WHERE user_id=?").run(nodig, n.user_id);
  if (stand(n, nu) === "wacht") return waarschuw({ ...n, gemeld: nodig }, nu);
  schrijf(n.user_id, { soort: "noodhulp-open", over: OWNER_ID }, nu);
  bericht(OWNER_ID, `${naam(n.user_id)} kan nu bij het beheer van je cloud`, `Je reageerde ${WACHT_DAGEN} dagen niet. Dit duurt tot ${alsDag(n.tot!)}. Je kunt het altijd stoppen bij Noodhulp.`, `noodhulp-open:${n.gevraagd}`, nu, "Je mail, foto's, bestanden en wachtwoorden blijven dicht. Wat er gebeurt, staat in het logboek van je cloud.");
  bericht(n.user_id, "Je kunt nu helpen met het beheer", `${naam(OWNER_ID)} reageerde ${WACHT_DAGEN} dagen niet. Je kunt erbij tot ${alsDag(n.tot!)}.`, `noodhulp-open:${n.gevraagd}`, nu);
}
/** Voor "Wat moet er nog": wie wacht er op een antwoord? */
export const noodhulpVraagt = (nu = Date.now()) => { const n = noodhulp(); return n && stand(n, nu) === "wacht" ? naam(n.user_id) : null; };

// ───────── Routes ─────────

const requireNoodhulp = async (req: FastifyRequest, reply: FastifyReply) => { if (!helptNu(uid(req))) return reply.code(403).send({ error: "Dit kan alleen zolang de noodhulp open staat" }); };

export function noodhulpRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => { const why = req.method === "GET" ? null : noodhulpDicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });
  const timer = setInterval(() => { try { noodhulpRonde(); } catch (e) { console.error("noodhulp:", (e as Error).message); } }, 10 * 60_000);
  timer.unref(); app.addHook("onClose", async () => { clearInterval(timer); });

  /** Geen gasten van buiten en geen kinderaccounts. */
  const kan = () => listUsers().filter((u) => !u.owner && u.status === "active" && !gast(u.id) && !regelsVan(u.id)).map((u) => ({ id: u.id, naam: u.name }));
  const toon = (n: Noodhulp) => { const s = stand(n); return { id: n.user_id, naam: naam(n.user_id), stand: s, ...(s === "rust" ? {} : { gevraagd: n.gevraagd, reden: n.reden, vanaf: n.vanaf, tot: n.tot, akkoord: !!n.akkoord }) }; };
  const geef = (me: number) => {
    const n = noodhulp(), hoort = n && (me === OWNER_ID || n.user_id === me);
    return { eigenaar: me === OWNER_ID, van: naam(OWNER_ID), wie: hoort ? toon(n) : null, ...(me === OWNER_ID ? { kan: kan() } : {}), dagen: { wacht: WACHT_DAGEN, open: OPEN_DAGEN } };
  };
  app.get("/api/noodhulp", async (req) => geef(uid(req)));

  /** Aanwijzen vraagt het wachtwoord: wie een open scherm vindt, kan zichzelf dan niet aanwijzen. Weghalen kan altijd. */
  app.put<{ Body: { wie: number | null; password?: string; code?: string } }>("/api/noodhulp", {
    preHandler: requireOwner, schema: { body: object({ wie: { type: ["integer", "null"], minimum: 1 }, password: string(1024), code: string(100) }, ["wie"]) },
  }, async (req) => {
    const { wie, password, code } = req.body, was = noodhulp();
    if (wie === null) {
      if (was) { stop(); db.prepare("DELETE FROM noodhulp").run(); schrijf(OWNER_ID, { soort: "noodhulp-weg", over: was.user_id }); }
      return geef(OWNER_ID);
    }
    checkRateLimit(`security:${OWNER_ID}`);
    if (!kan().some((p) => p.id === wie)) throw fout(400, "Deze persoon kan geen noodhulp zijn");
    const hash = passwordHashOf(OWNER_ID);
    if (!hash || !verifyPassword(password ?? "", hash) || !secondFactor(OWNER_ID, code ?? "")) throw fout(400, "Controleer je wachtwoord en tweede inlogcode");
    if (was?.user_id === wie) return geef(OWNER_ID);
    if (was) stop();
    db.transaction(() => { db.prepare("DELETE FROM noodhulp").run(); db.prepare("INSERT INTO noodhulp (user_id, gekozen) VALUES (?,?)").run(wie, Date.now()); })();
    schrijf(OWNER_ID, { soort: "noodhulp-bij", over: wie });
    meld(wie, "veilig.noodhulp", { titel: `${naam(OWNER_ID)} heeft jou gekozen als noodhulp`, tekst: "Is er iets mis met de cloud en is de eigenaar er niet, dan kun jij vragen om te helpen.", link: "instellingen/noodhulp" });
    return geef(OWNER_ID);
  });
  app.post<{ Body: { reden?: string } }>("/api/noodhulp/vraag", { schema: { body: object({ reden: string(300) }) } }, async (req) => {
    vraagAan(uid(req), (req.body.reden ?? "").replace(/\s+/g, " ").trim()); return geef(uid(req));
  });
  app.post("/api/noodhulp/ja", { preHandler: requireOwner }, async () => { akkoord(); return geef(OWNER_ID); });
  /** De eigenaar zegt nee of stopt het, of wie helpt is klaar. */
  app.post("/api/noodhulp/stop", async (req) => {
    const me = uid(req);
    if (me !== OWNER_ID && noodhulp()?.user_id !== me) throw fout(403, "Jij bent hier niet aangewezen als noodhulp");
    stop(me !== OWNER_ID); return geef(me);
  });

  // ───────── Wat noodhulp kan, zolang het open staat ─────────

  app.get("/api/noodhulp/beheer", { preHandler: requireNoodhulp }, async () => {
    const checks = await health.runChecks(clusterHealth.info?.() ?? null);
    return {
      mis: ["fail", "warn"].flatMap((erg) => checks.filter((c) => c.status === erg)).map((c) => ({ id: c.id, titel: c.title, uitleg: c.detail, ...(c.fix && HERSTEL.includes(c.fix.action) && clusterHealth.fix ? { doe: c.fix.action, knop: c.fix.label } : {}) })),
      herstart: !!bewakingBron.herstart, servers: !!clusterHealth.fix,
    };
  });
  app.post<{ Body: { wat: string } }>("/api/noodhulp/doe", { preHandler: requireNoodhulp, schema: { body: object({ wat: { type: "string", enum: ["herstart", ...HERSTEL] } }, ["wat"]) } }, async (req, reply) => {
    const { wat } = req.body, log = () => schrijf(uid(req), { soort: "noodhulp-doet", over: OWNER_ID, detail: wat });
    if (wat === "herstart") { herstart(reply); log(); return { ok: true, bericht: "Je cloud start opnieuw. Dat duurt een paar minuten." }; }
    if (!clusterHealth.fix) throw fout(400, "Dit kan niet vanzelf bij deze cloud");
    let gedaan: string;
    try { gedaan = await clusterHealth.fix(wat); } catch (e) { throw fout(502, (e as Error).message); }
    log(); return { ok: true, bericht: gedaan };
  });
}
