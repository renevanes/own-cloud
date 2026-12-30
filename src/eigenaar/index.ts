/**
 * De cloud gaat over naar een nieuwe eigenaar. De eigenaar vraagt het, de ander neemt het aan; allebei met hun wachtwoord en tweede
 * stap. Er verhuist geen enkel gegeven: iedereen houdt zijn eigen mail, foto's en bestanden. Alleen wie de eigenaar is verandert
 * (OWNER_ID in users.ts, de instelling owner_id).
 *
 * De eigenaar staat niet in de tabel users maar in settings (users.ts). Bij de overdracht wisselen die twee dus van plek: de vorige
 * eigenaar krijgt een rij, die van de nieuwe eigenaar gaat naar settings. Alles gebeurt in één transactie.
 */
import type { FastifyInstance } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { passwordHashOf, requireAuth, requireOwner, uid, verifyPassword } from "../auth.js";
import { runtime } from "../cluster/runtime.js";
import { allesWeg } from "../kastjes/leden.js";
import { db, getSetting, setSetting } from "../db.js";
import { gmailConfig } from "../gmail/sync.js";
import { regels } from "../inlogregels.js";
import { bronnen } from "../mail/kopie.js";
import { meld } from "../meldingen/index.js";
import { stop as stopNoodhulp } from "../noodhulp/index.js";
import { schrijf } from "../rollen/logboek.js";
import { secondFactor } from "../security/account.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { OWNER_ID, getUser, listUsers, userRow, verversEigenaar } from "../users.js";

export const EIGENAAR_FEATURE = "eigenaar-v1", GELDIG_MS = 14 * 864e5;
const VRAAG = "eigenaar_vraag";
const fail = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });

interface Vraag { van: number; naar: number; gevraagd: number }
/** De vraag die nu loopt. Na twee weken zonder antwoord vervalt hij, en ook als de ander intussen niet meer kan. */
function vraag(): Vraag | null {
  let v: Vraag | null = null;
  try { v = JSON.parse(getSetting(VRAAG) || "null") as Vraag | null; } catch { /* geen vraag */ }
  return v && v.van === OWNER_ID && v.gevraagd + GELDIG_MS > Date.now() && kan(v.naar) ? v : null;
}
/** Een lid met een eigen adres en wachtwoord. Geen gast, geen kind en geen groep of postvak. */
function kan(id: number): boolean {
  const u = listUsers().find((x) => x.id === id);
  return !!u && !u.owner && u.status === "active" && !!u.localpart && !!passwordHashOf(id) && !db.prepare("SELECT 1 FROM kinderen WHERE user_id=?").get(id) && !db.prepare("SELECT 1 FROM vertrek WHERE user_id=?").get(id);
}
/** Voor "Wat moet er nog" en het menu: is deze persoon gevraagd? */
export const eigenaarGevraagd = (id: number) => vraag()?.naar === id;

const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(EIGENAAR_FEATURE) ? "Je servers worden nog bijgewerkt. Overdragen kan zodra alle dataservers de nieuwste versie draaien." : null);
/** Wat aan de mail van de eigenaar zelf hangt, moet eerst los. */
function eerst(): string | null {
  const g = gmailConfig();
  if (g.mode !== "uit" || g.sendViaGmail || getSetting("gmail_own_from")) return "Je cloud is nog gekoppeld aan jouw Gmail. Zet dat eerst uit bij Gmail.";
  if (bronnen().length) return "Er wordt nog mail uit een ander postvak gekopieerd. Haal dat eerst weg bij Mail kopiëren.";
  return null;
}

/** Draagt de cloud over. Wie kan, is al gecontroleerd. */
export function draagCloudOver(naar: number) {
  db.transaction(() => {
    stopNoodhulp(); // loopt die, dan hoort de helper het
    const oud = getUser(OWNER_ID)!, rij = userRow(naar)!, adres = getUser(naar)!.address, nu = Date.now();
    const begin = db.prepare("SELECT MIN(created) FROM users").pluck().get() as number; // de vorige eigenaar was er het eerst
    db.prepare("DELETE FROM users WHERE id=?").run(naar);
    db.prepare("INSERT INTO users (id, localpart, name, password_hash, status, session_gen, created, updated) VALUES (?,?,?,?,'active',?,?,?)")
      .run(oud.id, oud.localpart, oud.name, getSetting("password_hash") ?? null, oud.sessionGen, begin - 1, nu);
    setSetting("owner_name", rij.name); setSetting("password_hash", rij.password_hash!); setSetting("owner_session_gen", String(rij.session_gen)); setSetting("mail_from", adres);
    // Een rol, een grens aan de ruimte en de afspraken van een lid gelden niet voor de eigenaar.
    for (const t of ["rollen", "rechten"]) db.prepare(`DELETE FROM ${t} WHERE user_id=?`).run(naar);
    db.prepare("DELETE FROM settings WHERE key=?").run(`storage_limit:${naar}`);
    // Inlogsleutels van de vorige eigenaar bij Google of Microsoft, het adres voor waarschuwingen en de kopie thuis blijven niet achter.
    db.prepare("DELETE FROM settings WHERE key='alert_email' OR substr(key,1,6)='gmail_' OR substr(key,1,10)='mailkopie_'").run();
    db.prepare("DELETE FROM app_credentials WHERE scopes=?").run(JSON.stringify(["thuiskopie"])); allesWeg(); // ook een kastje staat bij de vorige eigenaar thuis
    // Facturen uit de mail halen staat bij de eigenaar vanzelf aan. Voor allebei blijft het zoals het was.
    for (const [id, aan] of [[oud.id, true], [naar, false]] as const) {
      let k: Record<string, unknown> = {}; try { k = JSON.parse(getSetting(`inkoop:${id}`) ?? "{}"); } catch { /* dan de gewone */ }
      setSetting(`inkoop:${id}`, JSON.stringify({ mail: aan, ...k }));
    }
    // Wie de vorige eigenaar voor noodhulp koos, koos hij. De nieuwe eigenaar kiest zelf.
    db.prepare("DELETE FROM noodhulp").run();
    db.prepare("DELETE FROM settings WHERE key=?").run(VRAAG);
    setSetting("owner_id", String(naar));
  }).immediate();
  verversEigenaar();
}

export function eigenaarRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const bewijs = object({ password: string(1024), code: string(100) }, ["password"]);
  const controleer = (id: number, b: { password: string; code?: string }) => {
    checkRateLimit(`security:${id}`);
    const hash = passwordHashOf(id);
    if (!hash || !verifyPassword(b.password, hash) || !secondFactor(id, b.code ?? "")) throw fail("Controleer je wachtwoord en tweede inlogcode");
  };
  const toon = (me: number) => {
    const v = vraag();
    if (me === OWNER_ID) return { eigenaar: true, vraag: v ? { naar: getUser(v.naar)!.name, tot: v.gevraagd + GELDIG_MS } : null, mensen: listUsers().filter((u) => kan(u.id)).map((u) => ({ id: u.id, naam: u.name })), reden: dicht() ?? eerst() };
    return { eigenaar: false, vraag: v?.naar === me ? { van: getUser(OWNER_ID)!.name, tot: v.gevraagd + GELDIG_MS } : null };
  };
  app.get("/api/eigenaar", async (req) => toon(uid(req)));

  app.post<{ Body: { naar: number; password: string; code?: string } }>("/api/eigenaar", { preHandler: requireOwner, schema: { body: object({ naar: integer(1), ...bewijs.properties }, ["naar", "password"]) } }, async (req) => {
    const me = uid(req), reden = dicht() ?? eerst(), naar = req.body.naar;
    if (reden) throw fail(reden, 409);
    if (!kan(naar)) throw fail("Kies iemand met een eigen account en wachtwoord in deze cloud");
    controleer(me, req.body);
    setSetting(VRAAG, JSON.stringify({ van: me, naar, gevraagd: Date.now() } satisfies Vraag));
    schrijf(me, { soort: "eigenaar-vraag", over: naar });
    meld(naar, "cloud.vertrek", { eigen: true, titel: vertaalBericht(taalVoor(naar), `${getUser(me)!.name} vraagt of jij de cloud overneemt`), vertaald: true, tekst: vertaalBericht(taalVoor(naar), "Bekijk wat dat betekent en zeg ja of nee."), link: "instellingen/eigenaar" });
    return toon(me);
  });

  /** De eigenaar bedenkt zich, of de ander wil niet. */
  app.delete("/api/eigenaar", async (req) => {
    const me = uid(req), v = vraag();
    if (me !== OWNER_ID && v?.naar !== me) throw fail("Er is niets gevraagd", 404);
    db.prepare("DELETE FROM settings WHERE key=?").run(VRAAG);
    if (me !== OWNER_ID) meld(OWNER_ID, "cloud.vertrek", { titel: vertaalBericht(taalVoor(OWNER_ID), `${getUser(me)!.name} wil de cloud niet overnemen`), vertaald: true, link: "instellingen/eigenaar" });
    return toon(me);
  });

  app.post<{ Body: { password: string; code?: string } }>("/api/eigenaar/aannemen", { schema: { body: bewijs } }, async (req) => {
    const me = uid(req), v = vraag();
    if (v?.naar !== me) throw fail("Er is niets gevraagd", 404);
    const reden = dicht() ?? (eerst() ? "De cloud is nog gekoppeld aan andere mail van de eigenaar. Vraag of dat eerst uit kan." : null);
    if (reden) throw fail(reden, 409);
    if (regels.eisen.wacht(me)) throw fail("Stel eerst de tweede inlogstap in. Dat staat bij Beveiliging.", 409);
    controleer(me, req.body);
    const oud = OWNER_ID;
    draagCloudOver(me);
    schrijf(oud, { soort: "eigenaar", over: me });
    meld(oud, "cloud.vertrek", { eigen: true, titel: vertaalBericht(taalVoor(oud), `${getUser(me)!.name} is nu de eigenaar van de cloud`), vertaald: true, tekst: vertaalBericht(taalVoor(oud), "Jij bent gewoon lid. Je mail, foto's en bestanden zijn van jou gebleven."), link: "vandaag" });
    return toon(me);
  });
}
