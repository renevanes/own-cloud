/**
 * Nabestaanden: wie bij je gegevens mag als jij er niet meer bent. Je kiest iemand, wat die mag zien en hoe lang de wachttijd is, en
 * geeft een blad met een code. Met die code vraagt iemand toegang aan (paginas.ts). Jij krijgt dan meteen bericht, en daarna nog
 * een paar keer. Log je in of tik je op "Ik ben er nog", dan stopt het. Hoor je niets, dan kan die persoon na de wachttijd 90 dagen
 * bekijken en downloaden, en verder niets. De kluis hoort er nooit bij: die is alleen met je eigen wachtwoord te openen.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { sha } from "../bestanden/linkslot.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { bijInloggen, inPostvak } from "../security/logboek.js";
import { schrijf } from "../rollen/logboek.js";
import { getUser } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { publicBase } from "../adres.js";

export const NABESTAANDEN_FEATURE = "nabestaanden-v1";
export const DELEN = ["fotos", "bestanden", "contacten", "agenda", "notities", "mail"] as const;
export type Deel = (typeof DELEN)[number];
export const WACHTTIJDEN = [7, 14, 30, 90] as const;
export const DAG = 864e5, OPEN_DAGEN = 90, RUST_NA_STOP = 7 * DAG;
const MAX = 5;

export interface Nabestaande {
  id: string; user_id: number; naam: string; delen: string; dagen: number; code_hash: string; gemaakt: number;
  gevraagd: number | null; aanvrager: string | null; vanaf: number | null; tot: number | null; gemeld: number; gestopt: number | null; geopend: number | null;
}
export type Stand = "rust" | "wacht" | "open";
const fout = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
export const nabestaandenDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(NABESTAANDEN_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan daarna." : null);

registreerVertrek({ id: "nabestaanden", naam: "Nabestaanden", tabellen: ["nabestaanden"], eigen: true });
registreerSoort({ id: "veilig.nabestaande", onderdeel: "cloud", naam: "Iemand vraagt toegang als nabestaande", uitleg: "Je hebt dan de tijd om te zeggen dat je er nog bent. Het komt ook altijd in je postvak.", standaard: { belang: "dringend", altijd: true },
  doen: (m) => (m.sleutel ? ["Ben je er nog? Open Nabestaanden en tik op Ik ben er nog. Dan stopt de aanvraag meteen.", "Vertrouw je het niet? Haal die persoon daarna weg bij Nabestaanden."] : ["Je hoeft niets te doen.", "Was de aanvraag niet de bedoeling? Haal die persoon dan weg bij Nabestaanden en maak een nieuw blad."]), knop: "Naar Nabestaanden" });

export const stand = (n: Nabestaande, nu = Date.now()): Stand => (n.vanaf === null || n.tot === null || nu >= n.tot ? "rust" : nu < n.vanaf ? "wacht" : "open");
export const delenVan = (n: Nabestaande): Deel[] => { const d = JSON.parse(n.delen) as string[]; return DELEN.filter((x) => d.includes(x)); };

// ───────── De code ─────────

/** Zonder letters en cijfers die op elkaar lijken: iemand typt dit over van papier. 20 tekens uit 32 is 100 bits. */
const TEKENS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const nieuweCode = () => Array.from(crypto.randomBytes(20), (b) => TEKENS[b % 32]).join("").replace(/(.{4})(?=.)/g, "$1-");
export const codeHash = (code: string) => sha(`nabestaande:${code.toUpperCase().replace(/[^A-Z0-9]/g, "")}`);
export const opCode = (code: string) => { const n = db.prepare("SELECT * FROM nabestaanden WHERE code_hash=?").get(codeHash(code)) as Nabestaande | undefined; return n && getUser(n.user_id)?.status === "active" ? n : undefined; };
export const opId = (id: string) => { const n = db.prepare("SELECT * FROM nabestaanden WHERE id=?").get(id) as Nabestaande | undefined; return n && getUser(n.user_id)?.status === "active" ? n : undefined; };

// ───────── Aanvragen, stoppen en waarschuwen ─────────

const alsDag = (ms: number) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Amsterdam" });

/** Dagen na de aanvraag waarop de eigenaar bericht krijgt: meteen, halverwege en de laatste drie dagen. */
export const momenten = (dagen: number) => [...new Set([0, Math.floor(dagen / 2), dagen - 3, dagen - 2, dagen - 1])].filter((d) => d >= 0).sort((a, b) => a - b);

function waarschuw(n: Nabestaande, nu: number) {
  const titel = `${n.aanvrager} vraagt toegang tot je gegevens als nabestaande`, tekst = `Ben je er nog? Log dan in, of open Nabestaanden en tik op Ik ben er nog. Anders gaat de toegang open op ${alsDag(n.vanaf!)}.`;
  meld(n.user_id, "veilig.nabestaande", { titel, tekst, link: "instellingen/nabestaanden", altijd: true, sleutel: `nabestaande:${n.id}:${n.gevraagd}:${n.gemeld}` }, nu);
  inPostvak(n.user_id, titel, `${tekst}\n\nDeze persoon heeft het blad met de code die jij hebt gemaakt voor ${n.naam}. Heeft iemand anders dat blad? Haal ${n.naam} dan weg bij Nabestaanden en maak een nieuw blad.`);
}

export function vraagAan(n: Nabestaande, aanvrager: string, nu = Date.now()): Nabestaande {
  const dicht = nabestaandenDicht();
  if (dicht) throw fout(503, dicht);
  if (stand(n, nu) !== "rust") return n;
  if (n.gestopt && nu < n.gestopt + RUST_NA_STOP) throw fout(409, "Er is pas nog gezegd dat dit niet nodig is. Vragen kan een week later weer.");
  const vanaf = nu + n.dagen * DAG;
  const r = db.prepare("UPDATE nabestaanden SET gevraagd=?, aanvrager=?, vanaf=?, tot=?, gemeld=1, geopend=NULL WHERE id=? AND (tot IS NULL OR tot<=?) RETURNING *").get(nu, aanvrager, vanaf, vanaf + OPEN_DAGEN * DAG, n.id, nu) as Nabestaande | undefined;
  if (!r) return opId(n.id)!;
  waarschuw(r, nu);
  schrijf(aanvrager, { soort: "nabestaande-vraagt", over: n.user_id }, nu);
  return r;
}
/** `zelf`: de nabestaande trekt de vraag in; dan hoeft er geen week tussen te zitten. */
export function stop(n: Nabestaande, zelf = false, nu = Date.now()) {
  db.prepare("UPDATE nabestaanden SET gevraagd=NULL, aanvrager=NULL, vanaf=NULL, tot=NULL, gemeld=0, geopend=NULL, gestopt=? WHERE id=?").run(zelf ? null : nu, n.id);
}
const lopend = (wie: number, nu: number) => (db.prepare("SELECT * FROM nabestaanden WHERE user_id=? AND vanaf IS NOT NULL").all(wie) as Nabestaande[]).filter((n) => stand(n, nu) !== "rust");

/** Inloggen is genoeg bewijs dat je er nog bent. */
bijInloggen((wie, nu) => {
  if (nabestaandenDicht()) return;
  const l = lopend(wie, nu); if (!l.length) return;
  for (const n of l) stop(n, false, nu);
  meld(wie, "veilig.nabestaande", { titel: "De aanvraag van je nabestaande is gestopt", tekst: "Je hebt ingelogd, dus je bent er nog.", link: "instellingen/nabestaanden" }, nu);
});

/** Eén keer per uur: wie nog een bericht moet krijgen. Was de cloud een tijd uit, dan komt er één bericht en niet alles tegelijk. */
export function nabestaandenRonde(nu = Date.now()) {
  if (!runtime.isLeader() || nabestaandenDicht()) return;
  for (const n of db.prepare("SELECT * FROM nabestaanden WHERE vanaf>?").all(nu) as Nabestaande[]) {
    const nodig = momenten(n.dagen).filter((d) => n.gevraagd! + d * DAG <= nu).length;
    if (nodig <= n.gemeld || !getUser(n.user_id)) continue;
    db.prepare("UPDATE nabestaanden SET gemeld=? WHERE id=?").run(nodig, n.id);
    waarschuw({ ...n, gemeld: nodig }, nu);
  }
}
/** Wie er nu als nabestaande bij kan, in de hele cloud (src/rollen/toegang.ts). */
export const openVoorNabestaanden = (nu = Date.now()) => db.prepare("SELECT id, user_id, tot FROM nabestaanden WHERE vanaf<=? AND tot>? ORDER BY tot").all(nu, nu) as { id: string; user_id: number; tot: number }[];
/** Voor "Wat moet er nog": loopt er een aanvraag? */
export const aanvraagLoopt = (wie: number, nu = Date.now()) => lopend(wie, nu)[0]?.aanvrager ?? null;

// ───────── Instellen ─────────

export function nabestaandenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => { const why = req.method === "GET" ? null : nabestaandenDicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });
  const toon = (n: Nabestaande) => { const s = stand(n); return { id: n.id, naam: n.naam, delen: delenVan(n), dagen: n.dagen, gemaakt: n.gemaakt, stand: s, ...(s === "rust" ? {} : { aanvrager: n.aanvrager, gevraagd: n.gevraagd, vanaf: n.vanaf, tot: n.tot, geopend: n.geopend }) }; };
  const alle = (wie: number) => (db.prepare("SELECT * FROM nabestaanden WHERE user_id=? ORDER BY gemaakt").all(wie) as Nabestaande[]).map(toon);
  const mijn = (id: string, wie: number) => { const n = opId(id); if (n?.user_id !== wie) throw fout(404, "Deze persoon staat er niet meer bij"); return n; };
  const naamVan = (s: string) => { const n = s.normalize("NFC").replace(/\s+/g, " ").trim(); if (!n) throw fout(400, "Vul een naam in"); return n; };
  const velden = { naam: string(80), delen: { type: "array", minItems: 1, maxItems: DELEN.length, uniqueItems: true, items: { type: "string", enum: DELEN } }, dagen: { type: "integer", enum: WACHTTIJDEN } };
  type Body = { naam: string; delen: Deel[]; dagen: number };

  app.get("/api/nabestaanden", async (req) => ({ mensen: alle(uid(req)), max: MAX }));
  /** Het antwoord bevat de code één keer; daarna is hij nergens meer op te vragen (zie ook operations.ts). */
  app.post<{ Body: Body }>("/api/nabestaanden", { schema: { body: object(velden, ["naam", "delen", "dagen"]) } }, async (req) => {
    const wie = uid(req), b = req.body, naam = naamVan(b.naam), id = crypto.randomUUID(), code = nieuweCode();
    if ((db.prepare("SELECT COUNT(*) FROM nabestaanden WHERE user_id=?").pluck().get(wie) as number) >= MAX) throw fout(400, `Je kunt hooguit ${MAX} mensen kiezen`);
    db.prepare("INSERT INTO nabestaanden (id,user_id,naam,delen,dagen,code_hash,gemaakt) VALUES (?,?,?,?,?,?,?)").run(id, wie, naam, JSON.stringify(b.delen), b.dagen, codeHash(code), Date.now());
    return { id, code, adres: `${publicBase(req)}/d/nabestaanden` };
  });
  /** Loopt er een aanvraag, dan verandert die niet meer van wachttijd; wat iemand mag zien wel. */
  app.patch<{ Params: { id: string }; Body: Partial<Body> }>("/api/nabestaanden/:id", { schema: { body: object(velden) } }, async (req) => {
    const n = mijn(req.params.id, uid(req)), b = req.body;
    db.prepare("UPDATE nabestaanden SET naam=?, delen=?, dagen=? WHERE id=?").run(b.naam === undefined ? n.naam : naamVan(b.naam), b.delen ? JSON.stringify(b.delen) : n.delen, b.dagen ?? n.dagen, n.id);
    return toon(opId(n.id)!);
  });
  /** Een nieuw blad: het oude werkt dan niet meer, en een aanvraag met het oude blad stopt. */
  app.post<{ Params: { id: string } }>("/api/nabestaanden/:id/code", async (req) => {
    const n = mijn(req.params.id, uid(req)), code = nieuweCode();
    db.transaction(() => { stop(n, true); db.prepare("UPDATE nabestaanden SET code_hash=?, gestopt=NULL WHERE id=?").run(codeHash(code), n.id); })();
    return { id: n.id, code, adres: `${publicBase(req)}/d/nabestaanden` };
  });
  app.post<{ Params: { id: string } }>("/api/nabestaanden/:id/stop", async (req) => { const n = mijn(req.params.id, uid(req)); if (stand(n) !== "rust") stop(n); return toon(opId(n.id)!); });
  app.delete<{ Params: { id: string } }>("/api/nabestaanden/:id", async (req) => { db.prepare("DELETE FROM nabestaanden WHERE id=?").run(mijn(req.params.id, uid(req)).id); return { ok: true }; });
}
