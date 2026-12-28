/**
 * Mijn week: wat je deed, wat er nog mist en wat er aankomt, in één oogopslag. En de seintjes die daarbij horen: je week op vrijdagmiddag,
 * een stopwatch die nog loopt en een project dat bijna aan zijn uren zit. Er is geen eigen opslag; alles komt uit uren, facturen en taken.
 */
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { object } from "../apiContract.js";
import { STANDAARD as ZONE } from "../calendar/tijdzone.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { ernaast } from "../leesdraad.js";
import { onderdeelAan } from "../gebruik/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { hier as bijZaak } from "../omgevingen/zaken.js";
import { taalVoor } from "../taal/gebruiker.js";
import { parseDay } from "../taken/store.js";
import { listUsers } from "../users.js";
import { mijnPostvakken } from "../postvakken/toegang.js";
import { adressenIn, alleKlanten, klantAfspraken, klantBij } from "./klanten.js";
import { ZELF_UREN } from "./samen.js";
import { blocked, OPEN_UREN, werkSetup } from "./basis.js";

registreerSoort({ id: "werk.week", onderdeel: "werk", naam: "Je week op vrijdagmiddag", uitleg: "Hoeveel uren je schreef en welke dagen nog leeg zijn.", standaard: { belang: "stil" }, direct: true });
registreerSoort({ id: "werk.klok", onderdeel: "werk", naam: "Je stopwatch loopt nog", uitleg: "Als hij al tien uur aanstaat. Waarschijnlijk vergat je hem te stoppen.",
  doen: ["Stop de stopwatch.", "Was je eerder klaar? Pas dan de tijd aan."], knop: "Naar Werk" });
registreerSoort({ id: "werk.budget", onderdeel: "werk", naam: "Een project is bijna aan zijn uren", uitleg: "Bij negentig procent van de afgesproken uren, en nog eens als ze op zijn.",
  doen: ["Spreek met je klant af of er uren bij komen.", "Pas daarna bij het project aan hoeveel uren jullie afspraken."], knop: "Naar de klant" });

const erbij = (dag: string, n: number) => new Date(Date.parse(`${dag}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const maandag = (dag: string) => erbij(dag, -((new Date(`${dag}T00:00:00Z`).getUTCDay() + 6) % 7));
interface Budget { id: string; klant_id: string; naam: string; budget: number; minuten: number }
/** Projecten die negentig procent of meer van hun afgesproken uren hebben gebruikt. */
const bijnaOp = (me: number) => db.prepare(`SELECT p.id, p.klant_id, p.naam, p.budget, (SELECT COALESCE(SUM(u.minuten),0) FROM uren u WHERE u.project_id = p.id) AS minuten FROM klant_projecten p
  WHERE p.user_id = ?${bijZaak(me, "klant", "p.klant_id")} AND p.klaar IS NULL AND p.budget > 0 AND (SELECT COALESCE(SUM(u.minuten),0) FROM uren u WHERE u.project_id = p.id) >= p.budget * 0.9 ORDER BY minuten * 1.0 / p.budget DESC`).all(me) as Budget[];

/** Mail van een klant in je inbox waar je nog niets op terugstuurde. Archiveer je hem, dan is het klaar. De laatste halve dag telt nog niet mee. */
export async function wachtOpAntwoord(me: number, nu = Date.now()) {
  const klanten = alleKlanten(me).filter((k) => k.status !== "archief"), vak = mijnPostvakken(me).join(","), van = nu - 21 * 864e5; if (!klanten.length) return [];
  const rijen = await ernaast<{ id: number; adres: string; subject: string | null; date: number }>(`SELECT id, lower(from_addr) AS adres, subject, MAX(date) AS date FROM messages WHERE user_id IN (${vak}) AND folder = 'inbox' AND from_addr IS NOT NULL AND date BETWEEN ? AND ? GROUP BY lower(from_addr) ORDER BY date`).all(van, nu - 12 * 36e5);
  const vanKlant = rijen.flatMap((r) => { const k = klantBij(klanten, r.adres); return k ? [{ ...r, klant: k.naam }] : []; }); if (!vanKlant.length) return [];
  const terug = new Map<string, number>();
  for (const r of await ernaast<{ to_addrs: string | null; cc_addrs: string | null; date: number }>(`SELECT to_addrs, cc_addrs, date FROM messages WHERE user_id IN (${vak}) AND folder = 'sent' AND date > ?`).all(van))
    for (const a of [...adressenIn(r.to_addrs), ...adressenIn(r.cc_addrs)]) { const x = a.address.toLowerCase(); terug.set(x, Math.max(terug.get(x) ?? 0, r.date)); }
  return vanKlant.filter((r) => (terug.get(r.adres) ?? 0) < r.date).map((r) => ({ id: r.id, klant: r.klant, onderwerp: r.subject ?? "", sinds: r.date }));
}

/** `vandaag` is de dag waar jij bent. Een lege dag telt alleen als je op die dag van de week meestal wel uren schrijft. */
export async function weekStand(me: number, van: string, vandaag: string) {
  const bijUur = bijZaak(me, "uur", "uren.id", "uren.klant_id"), tot = erbij(van, 6), eind = tot < vandaag ? tot : vandaag, per = new Map((db.prepare(`SELECT dag, SUM(minuten) AS n, SUM(CASE WHEN declarabel = 1 AND klant_id IS NOT NULL THEN minuten ELSE 0 END) AS klant FROM uren WHERE user_id = ? AND dag BETWEEN ? AND ? AND ${ZELF_UREN}${bijUur} GROUP BY dag`).all(me, erbij(van, -28), tot) as { dag: string; n: number; klant: number }[]).map((r) => [r.dag, r]));
  const dagen = Array.from({ length: 7 }, (_, i) => { const dag = erbij(van, i), r = per.get(dag); return { dag, minuten: r?.n ?? 0, klant: r?.klant ?? 0 }; });
  const gewoon = (dag: string) => [7, 14, 21, 28].filter((n) => per.has(erbij(dag, -n))).length >= 2;
  const straks = [erbij(tot < vandaag ? vandaag : tot, 1), erbij(tot < vandaag ? vandaag : tot, 7)] as const, tel = (sql: string, ...w: unknown[]) => db.prepare(sql).pluck().get(me, ...w) as number;
  return { van, tot, dagen, minuten: dagen.reduce((n, d) => n + d.minuten, 0), klant: dagen.reduce((n, d) => n + d.klant, 0), vorige: Array.from({ length: 7 }, (_, i) => per.get(erbij(van, i - 7))?.n ?? 0).reduce((a, b) => a + b, 0),
    leeg: dagen.filter((d) => d.dag <= eind && !d.minuten && gewoon(d.dag)).map((d) => d.dag),
    open: tel(`SELECT COALESCE(SUM(minuten),0) FROM uren WHERE user_id = ? AND klant_id IS NOT NULL AND ${OPEN_UREN}${bijUur}`),
    budget: bijnaOp(me).slice(0, 5).map((p) => ({ klant: p.klant_id, naam: p.naam, budget: p.budget, minuten: p.minuten })),
    offertes: db.prepare(`SELECT id, nummer, klant_id AS klant, geldig_tot AS tot FROM offertes WHERE user_id = ? AND status = 'open' AND geldig_tot BETWEEN ? AND ?${bijZaak(me, "maker", "maker")} ORDER BY geldig_tot LIMIT 5`).all(me, vandaag, straks[1]) as { id: string; nummer: string; klant: string; tot: string }[],
    antwoord: (await wachtOpAntwoord(me)).slice(0, 20),
    straks: { afspraken: klantAfspraken(me, alleKlanten(me), Date.now(), Date.now() + 7 * 864e5).length, taken: tel("SELECT COUNT(*) FROM tasks WHERE user_id = ? AND done_at IS NULL AND deleted_at IS NULL AND due BETWEEN ? AND ?", ...straks), betalen: tel(`SELECT COUNT(*) FROM inkoop WHERE user_id = ? AND status = 'goed' AND betaald IS NULL AND betalen = 'zelf' AND vervalt BETWEEN ? AND ?${bijZaak(me, "inkoop", "inkoop.id")}`, ...straks) } };
}

// ───────── Seintjes ─────────

const KLOK_LANG = 10 * 36e5;
/** Dag, uur en weekdag in Nederland: de server zelf draait op wereldtijd. */
const hier = (nu: number) => { const d = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(nu).map((x) => [x.type, x.value])); return { dag: `${d.year}-${d.month}-${d.day}`, uur: Number(d.hour), vrijdag: d.weekday === "Fri" }; };
export async function weekRonde(nu = Date.now()) {
  if (!runtime.isLeader() || blocked() || !onderdeelAan("werk")) return;
  const t = hier(nu);
  for (const { id: me } of listUsers().filter((u) => u.status === "active" && onderdeelAan("werk", u.id))) {
    const taal = taalVoor(me), zeg = (s: string) => vertaalBericht(taal, s, { los: true });
    const klok = db.prepare("SELECT begin FROM uren_klok WHERE user_id = ?").pluck().get(me) as number | undefined;
    if (klok && nu - klok >= KLOK_LANG) meld(me, "werk.klok", { titel: zeg("Je stopwatch loopt nog"), tekst: zeg("Al meer dan tien uur. Stop hem en pas de tijd aan als dat nodig is."), vertaald: true, link: "werk", buitenWerktijd: true, sleutel: `klok:${klok}` }, nu);
    for (const p of bijnaOp(me)) { const op = p.minuten >= p.budget; meld(me, "werk.budget", { titel: p.naam, tekst: zeg(op ? "De afgesproken uren zijn op." : "Bijna alle afgesproken uren zijn gebruikt."), vertaald: true, link: `werk/klant/${p.klant_id}`, sleutel: `budget:${p.id}:${p.budget}:${op ? "op" : "bijna"}` }, nu); }
    if (!t.vrijdag || t.uur < 15) continue;
    const w = await weekStand(me, maandag(t.dag), t.dag); if (!w.minuten && !w.leeg.length) continue; // schrijf je geen uren, dan ook geen bericht
    const uren = `${Math.floor(w.minuten / 60)}:${String(w.minuten % 60).padStart(2, "0")}`;
    meld(me, "werk.week", { titel: zeg("Je week"), tekst: w.leeg.length === 1 ? zeg(`${uren} uur geschreven, nog één dag leeg.`) : w.leeg.length ? zeg(`${uren} uur geschreven, nog ${w.leeg.length} dagen leeg.`) : zeg(`${uren} uur geschreven.`), vertaald: true, link: "werk/week", sleutel: `week:${w.van}` }, nu);
  }
}

export function weekRoutes(app: FastifyInstance) {
  werkSetup(app);
  const dag = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
  app.get<{ Querystring: { van: string; vandaag: string } }>("/api/werk/week", { schema: { querystring: object({ van: dag, vandaag: dag }, ["van", "vandaag"]) } }, async (req) => { const q = req.query; parseDay(q.van); parseDay(q.vandaag); return weekStand(uid(req), maandag(q.van), q.vandaag); });
}
