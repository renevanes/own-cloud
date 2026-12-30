import { regels } from "../inlogregels.js";
import type { FastifyInstance } from "fastify";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { db, getSetting, setSetting } from "../db.js";
import { getUser, OWNER_ID } from "../users.js";
import { previousHealth, type Status } from "../health.js";
import { hostLevel, HOST_LEVEL } from "../cluster/hostlevel.js";
import { mailOutOpen } from "../mail/slot.js";
import { blokkades, deblokkeer } from "./blokkade.js";
import { regels as logregels, netwerk } from "./logboek.js";
import { integer, object } from "../apiContract.js";
import { linksOn } from "../bestanden/linksaan.js";

/**
 * Veiligheidscheck: in één scherm wat er goed staat en wat je zelf beter kunt zetten. Alles komt uit wat de cloud al weet;
 * er gaat niets naar buiten. `naar` is het scherm waar je het oplost, `actie` een knop op dit scherm zelf.
 */
export interface Punt { id: string; status: Status; titel: string; uitleg: string; naar?: string; actie?: "bekend"; /** Kan niet zomaar van de lijst met wat er nog moet. */ moet?: boolean; /** Bij `bekend`: om welke aanmeldingen het gaat, de laatste eerst. */ wie?: Aanmelding[]; tot?: number }
/** Eén soort apparaat dat voor het eerst of vanaf een nieuwe plek inlogde; `ip` en `at` zijn van de laatste keer. */
export interface Aanmelding { apparaat: string; keer: number; plekken: number; ip: string; at: number }

const OUD_MS = 60 * 864e5;
/** Punten uit de gezondheidscontrole die over beveiliging gaan. */
const GEZOND: Record<string, [goed: string, fout: string]> = {
  tls: ["De verbinding is versleuteld", "Er is iets met het certificaat van je cloud"],
  firewall: ["De firewall staat aan", "De firewall bij je aanbieder klopt niet"],
  software: ["Je cloud heeft de nieuwste versie", "Je cloud loopt achter met bijwerken"],
  echtheid: ["Je servers draaien een echte versie", "Je cloud hield een versie tegen die niet echt was"],
  backup: ["Er is een recente back-up", "De back-up vraagt aandacht"],
};

const gezien = (id: number) => `veilig_gezien:${id}`;
/** Wat er deze week voor het eerst inlogde en waarvan je nog niet zei dat jij het was, per soort apparaat. */
function nieuweAanmeldingen(id: number, now: number): Aanmelding[] {
  const rijen = db.prepare("SELECT at,ip,apparaat FROM security_events WHERE user_id=? AND soort='nieuw' AND at>? ORDER BY at DESC").all(id, Math.max(now - 7 * 864e5, Number(getSetting(gezien(id))) || 0)) as { at: number; ip: string; apparaat: string }[];
  const per = new Map<string, Aanmelding & { net: Set<string> }>();
  for (const r of rijen) {
    const a = per.get(r.apparaat) ?? { apparaat: r.apparaat, keer: 0, plekken: 0, ip: r.ip, at: r.at, net: new Set<string>() };
    a.keer++; a.net.add(netwerk(r.ip)); a.plekken = a.net.size; per.set(r.apparaat, a);
  }
  return [...per.values()].map(({ net: _, ...a }) => a);
}

export function punten(id: number, now = Date.now()): Punt[] {
  const uit: Punt[] = [], gen = getUser(id)!.sessionGen;
  const zet = (p: Punt) => void uit.push(p);
  const mfa = db.prepare("SELECT secret,recovery FROM user_mfa WHERE user_id=?").get(id) as { secret: string | null; recovery: string } | undefined;
  const passkeys = db.prepare("SELECT COUNT(*) FROM passkeys WHERE user_id=?").pluck().get(id) as number;
  const wacht = regels.eisen.wacht(id), dagen = wacht ? Math.max(1, Math.ceil((wacht.tot - now) / 864e5)) : 0;
  if (wacht) zet({ id: "tweestap", status: "fail", titel: "Stel de tweede inlogstap in", uitleg: `In deze cloud is dat verplicht. ${wacht.nu ? "Daarna kun je weer overal bij." : dagen === 1 ? "Doe je het niet, dan kun je er morgen nergens meer bij." : `Doe je het niet, dan kun je er over ${dagen} dagen nergens meer bij.`}`, naar: "beveiliging", moet: true });
  else zet(mfa?.secret ? { id: "tweestap", status: "ok", titel: "De tweede inlogstap staat aan", uitleg: "Met alleen je wachtwoord komt niemand binnen." }
    : { id: "tweestap", status: "warn", titel: "Zet de tweede inlogstap aan", uitleg: `Nu is je wachtwoord genoeg om in te loggen${passkeys ? ", ook al heb je een passkey" : ""}. Met een tweede stap heeft een ander daar niets aan.`, naar: "beveiliging" });
  if (mfa?.secret) {
    const over = (JSON.parse(mfa.recovery) as string[]).length;
    if (over < 3) zet({ id: "herstelcodes", status: "warn", titel: over ? `Nog maar ${over} ${over === 1 ? "herstelcode" : "herstelcodes"}` : "Je herstelcodes zijn op", uitleg: "Zet de tweede stap uit en weer aan voor nieuwe codes. Zonder codes kom je er niet in als je je telefoon kwijt bent.", naar: "beveiliging" });
  }
  const oud = db.prepare("SELECT COUNT(*) FROM auth_sessions WHERE user_id=? AND revoked=0 AND generation=? AND expires>? AND last_used<?").pluck().get(id, gen, now, now - OUD_MS) as number;
  zet(oud ? { id: "apparaten", status: "warn", titel: `${oud} ${oud === 1 ? "apparaat" : "apparaten"} lang niet gebruikt`, uitleg: "Al twee maanden niet gebruikt, maar nog wel ingelogd. Sluit af wat je niet meer kent.", naar: "toestellen" }
    : { id: "apparaten", status: "ok", titel: "Geen vergeten apparaten", uitleg: "Alles wat is ingelogd, gebruik je ook." });
  const apps = db.prepare("SELECT COUNT(*) FROM app_credentials WHERE user_id=? AND generation=? AND expires>?").pluck().get(id, gen, now) as number;
  if (apps) zet({ id: "apps", status: "ok", titel: `${apps} ${apps === 1 ? "andere app heeft" : "andere apps hebben"} een eigen wachtwoord`, uitleg: "Trek een wachtwoord in als je die app niet meer gebruikt.", naar: "beveiliging" });
  const wie = nieuweAanmeldingen(id, now), nieuw = wie.reduce((n, w) => n + w.keer, 0);
  if (nieuw) {
    const namen = wie.slice(0, 3).map((w) => w.apparaat).join(", ") + (wie.length > 3 ? "…" : "");
    zet({ id: "nieuw", status: "warn", titel: nieuw === 1 ? "Deze week logde een nieuw apparaat of een nieuwe plek in" : `Deze week ${nieuw} keer een nieuw apparaat of een nieuwe plek`,
      uitleg: `Het gaat om: ${namen}. Was jij dat niet? Log dan overal uit en wijzig je wachtwoord.`, actie: "bekend", moet: true, wie, tot: Math.max(...wie.map((w) => w.at)) });
  }
  if (id !== OWNER_ID) return uit;

  const gezond = previousHealth();
  for (const [k, [goed, fout]] of Object.entries(GEZOND)) {
    const s = gezond[k]; if (s === undefined || (s as string) === "off") continue;
    zet(s === "ok" ? { id: k, status: "ok", titel: goed, uitleg: "" } : { id: k, status: s, titel: fout, uitleg: "Bij Gezondheid staat wat er is en wat je eraan doet.", naar: "gezondheid" });
  }
  const niveau = hostLevel();
  if (niveau !== null) zet(niveau >= HOST_LEVEL ? { id: "server", status: "ok", titel: "De server zelf zit dicht", uitleg: "Versleutelde schijf waar de aanbieder dat kan, niemand kan op afstand inloggen, en updates gaan vanzelf." }
    : { id: "server", status: "warn", titel: "De server heeft nog de oude inrichting", uitleg: "Je cloud is beveiligd, maar een vernieuwde server zit nog dichter. Dat gebeurt als de server een keer vervangen wordt." });
  const links = db.prepare("SELECT (SELECT COUNT(*) FROM file_links WHERE expires>?) + (SELECT COUNT(*) FROM album_links WHERE expires>?) + (SELECT COUNT(*) FROM ontvang_links WHERE expires>?) + (SELECT COUNT(*) FROM klant_paginas WHERE token_hash IS NOT NULL AND expires>?) + (SELECT COUNT(*) FROM boekingspaginas WHERE aan=1) + (SELECT COUNT(*) FROM bestelformulieren WHERE aan=1) + (SELECT COUNT(*) FROM ticket_loket_buiten WHERE link=1 OR klantpagina=1)").pluck().get(now, now, now, now) as number;
  zet({ id: "links", status: "ok", titel: linksOn() ? `Delen met een link staat aan${links ? `, ${links} ${links === 1 ? "link werkt" : "links werken"} nu` : ""}` : "Delen met een link staat uit", uitleg: linksOn() ? "Wie zo'n link heeft, kan erbij zonder account." : "Niemand zonder account kan bij je bestanden en foto's." });
  zet({ id: "mailuit", status: "ok", titel: mailOutOpen() ? "Mail naar buiten staat open" : "Mail naar buiten staat dicht", uitleg: mailOutOpen() ? "Met een maximum per uur en per dag, zodat niemand je cloud kan gebruiken voor spam." : "Niemand kan via jouw cloud spam versturen." });
  return uit;
}

export function veiligheidRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/security/check", async (req) => ({
    punten: punten(uid(req)),
    ...(uid(req) === OWNER_ID ? { geblokkeerd: blokkades() } : {}),
  }));
  app.get("/api/security/log", async (req) => ({ regels: logregels(uid(req)) }));
  /** "Dat was ik": tot en met de laatste aanmelding die je zag. Wat daarna kwam, blijft staan. */
  app.post<{ Body: { tot: number } }>("/api/security/gezien", { schema: { body: object({ tot: integer(1) }, ["tot"]) } }, async (req) => {
    const id = uid(req);
    setSetting(gezien(id), String(Math.max(Number(getSetting(gezien(id))) || 0, Math.min(req.body.tot, Date.now()))));
    return { ok: true };
  });
  app.post("/api/security/deblokkeer", { preHandler: requireOwner }, async () => { deblokkeer(); return { ok: true }; });
}
