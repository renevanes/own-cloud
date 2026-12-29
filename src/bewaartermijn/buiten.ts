/**
 * Hoe lang blijft wat anderen bij je invullen: antwoorden op een vragenlijst, een afspraak die iemand zelf maakte, een aanvraag en een vraag van een klant. Je kiest het
 * bij Regels (src/bewaren.ts); zonder keuze blijft alles. Hier is geen prullenbak voor, dus het begint pas `RUIM` dagen nadat je het koos, of nadat je de tijd korter maakte.
 *
 * De tijd telt vanaf dat iets voorbij is: de vragenlijst sloot, de afspraak was er, de aanvraag is klaar of de vraag is beantwoord. Wat nog loopt, gaat nooit weg.
 * Een bestelling, offerte of factuur hoort bij je administratie en gaat hier nooit mee weg.
 */
import crypto from "node:crypto";
import { buitenDagen } from "../bewaren.js";
import { runtime } from "../cluster/runtime.js";
import { db, getSetting, setSetting } from "../db.js";
import { adem } from "../druk.js";
import { FEATURE } from "./vast.js";

const DAG = 864e5;
/** Zo lang kun je je nog bedenken, of eerst nog iets downloaden. */
export const RUIM = 14;

/** Wanneer een vragenlijst sloot; leeg zolang iemand nog kan antwoorden. Alleen met een link gedeeld en die link is verlopen: dan sloot hij toen. */
const DICHT = `CASE WHEN l.status = 'dicht' THEN l.gewijzigd WHEN l.status = 'open' AND l.tot <= @nu THEN l.tot
  WHEN l.status = 'open' AND l.tot IS NULL AND l.link_tot <= @nu AND NOT EXISTS (SELECT 1 FROM vragenlijst_wie w WHERE w.lijst_id = l.id) THEN l.link_tot END`;
interface Soort { /** Alles wat voorbij is, met `n` (het nummer) en `m` (sinds wanneer). */ sql: string; weg: (id: string, user: number) => void }
const wis = (sql: string) => (id: string) => { db.prepare(sql).run(id); };
export const SOORTEN: Record<"antwoorden" | "boekingen" | "aanvragen" | "klantvragen", Soort> = {
  antwoorden: { sql: `SELECT a.id AS n, ${DICHT} AS m FROM vragenlijsten l JOIN vragenlijst_antwoorden a ON a.lijst_id = l.id WHERE l.user_id = @wie`, weg: wis("DELETE FROM vragenlijst_antwoorden WHERE id = ?") },
  boekingen: { sql: "SELECT id AS n, MAX(eind, COALESCE(afgezegd, 0)) AS m FROM boekingen WHERE user_id = @wie AND eind <= @nu", weg: boekingWeg },
  aanvragen: { sql: "SELECT id AS n, gewijzigd AS m FROM bestellingen WHERE user_id = @wie AND soort = 'aanvraag' AND status = 'klaar' AND offerte_id IS NULL AND factuur_id IS NULL", weg: wis("DELETE FROM bestellingen WHERE id = ?") },
  klantvragen: { sql: "SELECT id AS n, beantwoord AS m FROM klant_vragen WHERE user_id = @wie AND beantwoord IS NOT NULL", weg: wis("DELETE FROM klant_vragen WHERE id = ?") },
};
export type Wat = keyof typeof SOORTEN;

/**
 * De afspraak blijft in je agenda, zonder de naam en zonder wat iemand invulde. Wijzigde je hem zelf, dan staat er misschien iets van jou in en blijft de tekst staan;
 * alleen de naam die je cloud ervoor zette gaat dan weg.
 */
function boekingWeg(id: string, user: number) {
  const b = db.prepare("SELECT uid, naam, gemaakt FROM boekingen WHERE id = ?").get(id) as { uid: string; naam: string; gemaakt: number }, e = db.prepare("SELECT id, title, updated FROM events WHERE user_id = ? AND uid = ?").get(user, b.uid) as { id: number; title: string; updated: number | null } | undefined;
  if (e) {
    const titel = e.title.startsWith(`${b.naam}: `) ? e.title.slice(b.naam.length + 2) : e.title, zelf = e.updated !== b.gemaakt;
    db.prepare("UPDATE events SET title = ?, description = CASE WHEN ? THEN description END, updated = MAX(?, COALESCE(updated, 0) + 1) WHERE id = ?").run(titel, Number(zelf), Date.now(), e.id);
  }
  db.prepare("DELETE FROM boekingen WHERE id = ?").run(id);
}

const sleutel = (user: number) => `buiten_sinds:${user}`;
/** Vanaf wanneer deze keuze telt. Korter maken begint opnieuw, langer niet. Alleen de ronde onthoudt het. */
function sinds(user: number, dagen: number, nu: number, onthoud = false): number {
  const was = (() => { try { return JSON.parse(getSetting(sleutel(user)) ?? "null") as { dagen: number; op: number } | null; } catch { return null; } })();
  if (was && was.dagen === dagen) return was.op;
  const op = was && was.dagen && dagen > was.dagen ? was.op : nu;
  if (onthoud) setSetting(sleutel(user), JSON.stringify({ dagen, op }));
  return op;
}
const tel = (wat: Wat, wie: number, nu: number, voor: number) => db.prepare(`SELECT COUNT(*) FROM (${SOORTEN[wat].sql}) WHERE m < @voor`).pluck().get({ wie, nu, voor }) as number;
/** Voor het scherm: de keuze, hoeveel er nu aan de beurt is en wanneer dat weggaat. Leeg als er niets van anderen is en niemand iets koos. */
export function buitenStand(user: number, nu = Date.now()) {
  const dagen = buitenDagen(user), soorten = Object.keys(SOORTEN) as Wat[], per = Object.fromEntries(soorten.map((s) => [s, tel(s, user, nu, dagen ? nu - dagen * DAG : nu)])) as Record<Wat, number>;
  const aantal = soorten.reduce((n, s) => n + per[s], 0);
  return dagen || aantal ? { dagen, aantal, per, op: dagen && aantal ? Math.max(nu, sinds(user, dagen, nu) + RUIM * DAG) : null } : null;
}
/** Wanneer de antwoorden van deze lijst weggaan. Leeg als ze blijven of als hij nog open is. */
export function antwoordenWegOp(user: number, lijst: string, nu = Date.now()): number | null {
  const dagen = buitenDagen(user); if (!dagen) return null;
  const m = db.prepare(`SELECT ${DICHT} FROM vragenlijsten l WHERE l.id = @lijst`).pluck().get({ lijst, nu }) as number | null;
  return m === null ? null : Math.max(m + dagen * DAG, sinds(user, dagen, nu) + RUIM * DAG);
}
/** Voor wie iets invult: hoe lang het blijft. Leeg als daar niets voor gekozen is, want dan valt er niets te beloven. */
export const zegBewaard = (user: number) => { const n = buitenDagen(user); return n ? `Wat je invult, gaat ${n} dagen na afloop vanzelf weg.` : ""; };

/** Elk uur, na de andere bewaartermijnen. */
export async function buitenRonde(nu = Date.now()) {
  if ((runtime.enabled && !runtime.isLeader()) || runtime.featuresBlocked() || runtime.featureMissing(FEATURE)) return;
  const verslag = db.prepare("INSERT INTO bewaar_verslag (id, user_id, naam, soort, termijn, aantal, bytes, oudste, nieuwste, door, op) VALUES (?,?,?,'buiten',?,?,0,?,?,NULL,?)");
  const mensen = db.prepare("SELECT user_id FROM vragenlijsten UNION SELECT user_id FROM boekingen UNION SELECT user_id FROM bestellingen UNION SELECT user_id FROM klant_vragen").pluck().all() as number[];
  for (const wie of mensen) {
    const dagen = buitenDagen(wie);
    if (!dagen) { if (getSetting(sleutel(wie))) setSetting(sleutel(wie), ""); continue; }
    if (sinds(wie, dagen, nu, true) + RUIM * DAG > nu) continue;
    const wanneer = { wie, nu, voor: nu - dagen * DAG };
    for (const wat of Object.keys(SOORTEN) as Wat[]) {
      const rijen = db.prepare(`SELECT * FROM (${SOORTEN[wat].sql}) WHERE m < @voor ORDER BY m LIMIT 5000`).all(wanneer) as { n: string; m: number }[]; if (!rijen.length) continue;
      for (let i = 0; i < rijen.length; i += 200) { db.transaction(() => { for (const r of rijen.slice(i, i + 200)) SOORTEN[wat].weg(r.n, wie); })(); await adem(); }
      verslag.run(crypto.randomUUID(), wie, wat, `${dagen}d`, rijen.length, rijen[0].m, rijen.at(-1)!.m, nu);
    }
    // Wie de vragen kreeg, is ook een gegeven van iemand. De vragen zelf blijven, om nog eens te gebruiken.
    db.prepare(`DELETE FROM vragenlijst_wie WHERE lijst_id IN (SELECT l.id FROM vragenlijsten l WHERE l.user_id = @wie AND ${DICHT} < @voor)`).run(wanneer);
  }
}
