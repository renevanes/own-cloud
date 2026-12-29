/**
 * Wat een bedrijf van iedereen kan eisen, als instelling met lagen (src/beleid): een tweede inlogstap, hoe lang iemand ingelogd
 * blijft en hoe lang een link hooguit werkt. En één overzicht van hoe veilig iedereen inlogt.
 *
 * Een tweede inlogstap eisen sluit niemand meteen buiten: wie hem nog niet heeft, krijgt een week vanaf het eerste bezoek. Daarna
 * kan diegene alleen nog bij Beveiliging, om hem in te stellen.
 */
import type { FastifyInstance } from "fastify";
import { passwordHashOf, requireAuth } from "../auth.js";
import { geldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { runtime } from "../cluster/runtime.js";
import { db, getSetting, setSetting } from "../db.js";
import { regels } from "../inlogregels.js";
import { requireRecht } from "../rollen/index.js";
import { OWNER_ID, getUser, listUsers } from "../users.js";
import { hasMfa } from "./account.js";

const DAG = 864e5, UITSTEL = 7 * DAG;
const kleinste = (a: number, b: number) => Math.min(a, b);
registreerInstelling({ id: "tweede-stap", naam: "Tweede inlogstap nodig", icoon: "beveiligd", uitleg: "Wie hem nog niet heeft, krijgt een week om hem in te stellen. Een wachtwoord alleen is dan niet meer genoeg.", soort: "aan", vak: "toegang", standaard: false, alleenBeheer: true, strengst: (a, b) => a || b });
registreerInstelling({ id: "ingelogd-blijven", naam: "Hoe lang je ingelogd blijft", icoon: "inloggen", uitleg: "Daarna log je opnieuw in, ook in de app. Tot je weer inlogt, bewaart je telefoon geen nieuwe foto's.", soort: "getal", vak: "toegang", standaard: 30, strengst: kleinste, keuzes: [[1, "1 dag"], [7, "7 dagen"], [14, "14 dagen"], [30, "30 dagen"]] });
registreerInstelling({ id: "link-einddatum", naam: "Hoe lang een link hooguit werkt", icoon: "zandloper", uitleg: "Geldt voor nieuwe links naar bestanden, mappen en albums.", soort: "getal", vak: "delen", standaard: 90, alleenBeheer: true, strengst: kleinste, keuzes: [[1, "1 dag"], [7, "7 dagen"], [30, "30 dagen"], [90, "90 dagen"]] });

/** Vraagt inloggen al om iets extra's? Wie geen wachtwoord heeft, komt alleen binnen met het bedrijfsaccount; dat kan het zelf al vragen. */
export function heeftTweedeStap(id: number): boolean {
  if (hasMfa(id)) return true;
  if (passwordHashOf(id) || db.prepare("SELECT 1 FROM passkeys WHERE user_id = ?").get(id)) return false;
  const s = db.prepare("SELECT COUNT(*) AS n, MIN(a.tweestap) AS allemaal FROM inlog_koppelingen k JOIN inlog_aanbieders a ON a.id = k.aanbieder_id WHERE k.user_id = ? AND a.aan = 1").get(id) as { n: number; allemaal: number | null };
  return s.n > 0 && s.allemaal === 1;
}

const sinds = (id: number) => `tweede_stap_sinds:${id}`;
/** Moet deze persoon nog een tweede stap instellen? `tot` is wanneer het uitstel voorbij is. */
export function moetTweedeStap(id: number, nu = Date.now()): { tot: number; nu: boolean } | null {
  const begon = Number(getSetting(sinds(id)) || 0), schrijf = runtime.isLeader() && !runtime.featuresBlocked();
  if (geldt("tweede-stap", id).waarde !== true || heeftTweedeStap(id)) {
    if (begon && schrijf) setSetting(sinds(id), ""); // komt de regel later terug, dan begint het uitstel opnieuw
    return null;
  }
  if (!begon && schrijf) setSetting(sinds(id), String(nu));
  const tot = (begon || nu) + UITSTEL;
  return { tot, nu: tot <= nu };
}

/** Wat dan nog mag: zien wie je bent, de tweede stap of een wachtwoord instellen, en uitloggen. Geen app-wachtwoorden: die gaan om de tweede stap heen. */
const MAG = /^\/api\/(?:me|logout|settings\/taal|security\/mfa\/(?:enrol|confirm)|settings\/password)(?:\?|$)/;
const LEZEN = /^\/api\/(?:security(?:\/(?:check|passkeys|bedrijf|telefoon))?|beleid\/mij|doen)(?:\?|$)/;
regels.eisen = {
  dagen: (id) => geldt("ingelogd-blijven", id).waarde as number,
  nodig: (id) => geldt("tweede-stap", id).waarde === true, wacht: (id) => moetTweedeStap(id),
  dicht: (id, method, url) => !(MAG.test(url) || (method === "GET" && LEZEN.test(url))) && !!moetTweedeStap(id)?.nu,
};

export function eisenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  /** Hoe veilig iedereen inlogt, voor de eigenaar en de controleur. Niet waar of wanneer precies: alleen de laatste dag. */
  app.get("/api/security/iedereen", { preHandler: requireRecht("logboek") }, async () => {
    const nu = Date.now(), tel = (sql: string, ...p: unknown[]) => db.prepare(sql).pluck().get(...p) as number;
    const mensen = listUsers().filter((u) => u.status === "active").map((u) => {
      const gen = getUser(u.id)!.sessionGen, laatst = tel("SELECT MAX(last_used) FROM auth_sessions WHERE user_id = ?", u.id) || null;
      const stap = heeftTweedeStap(u.id), oud = tel("SELECT COUNT(*) FROM auth_sessions WHERE user_id = ? AND revoked = 0 AND generation = ? AND expires > ? AND last_used < ?", u.id, gen, nu, nu - 14 * DAG);
      const moet = !stap && geldt("tweede-stap", u.id).waarde === true, begon = Number(getSetting(sinds(u.id)) || 0);
      return {
        id: u.id, naam: u.name, adres: u.address, tweedeStap: stap, moet, dicht: moet && !!begon && begon + UITSTEL <= nu,
        passkeys: tel("SELECT COUNT(*) FROM passkeys WHERE user_id = ?", u.id), bedrijf: tel("SELECT COUNT(*) FROM inlog_koppelingen WHERE user_id = ?", u.id) > 0,
        apps: tel("SELECT COUNT(*) FROM app_credentials WHERE user_id = ? AND generation = ? AND expires > ?", u.id, gen, nu),
        apparaten: tel("SELECT COUNT(*) FROM auth_sessions WHERE user_id = ? AND revoked = 0 AND generation = ? AND expires > ?", u.id, gen, nu), oud,
        laatst: laatst && Math.floor(laatst / DAG) * DAG, stil: !laatst || laatst < nu - 90 * DAG,
      };
    });
    return { mensen, zonder: mensen.filter((m) => !m.tweedeStap).length, eis: geldt("tweede-stap", OWNER_ID).stand === "verplicht" && geldt("tweede-stap", OWNER_ID).waarde === true };
  });
}
