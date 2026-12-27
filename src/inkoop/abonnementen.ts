/** Abonnementen: leveranciers die steeds met dezelfde tussenpoos een factuur sturen. We rekenen het uit je facturen uit; je hoeft niets in te vullen. */
import type { FastifyInstance } from "fastify";
import { dagHier } from "../dag.js";
import { hier, perZaak } from "../omgevingen/zaken.js";
import { uid } from "../auth.js";
import { object } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { listUsers } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { fail, werkSetup } from "../werk/basis.js";

registreerVertrek({ id: "abonnementen", naam: "Abonnementen", tabellen: ["inkoop_los"], eigen: true });
registreerSoort({ id: "werk.abonnement", onderdeel: "werk", naam: "Iets met een abonnement", uitleg: "Als een vaste factuur uitblijft, of duurder is dan de vorige keer.", standaard: { telefoon: false, belang: "stil" },
  doen: (m) => (m.link.startsWith("werk/inkoop/") ? ["Kijk op de factuur waarom het bedrag hoger is.", "Klopt het niet met wat je afsprak? Neem dan contact op met de leverancier."] : ["Kijk of de factuur in je mail zit, of haal hem op bij de leverancier.", "Opgezegd? Zeg dat dan bij Abonnementen, dan hoor je er niets meer over."]), knop: "Bekijken" });

const DAG = 864e5, RITMES = { maand: [26, 35, 12], kwartaal: [80, 100, 4], jaar: [345, 385, 1] } as const;
export type Ritme = keyof typeof RITMES;
export interface Abonnement { leverancier: string; naam: string; ritme: Ritme; bedrag: number; vorige: number | null; perJaar: number; laatst: string; volgende: string; factuur: string; mist: boolean; duurder: boolean; valuta: string }
interface Rij { id: string; leverancier_id: string; leverancier: string; datum: string; incl: number; valuta: string }
const erbij = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAG).toISOString().slice(0, 10);

/** Uit een rij facturen van één leverancier, oud naar nieuw. Drie keer hetzelfde ritme is genoeg, en twee keer bij een jaar. */
export function abonnement(rijen: Rij[], dag: string): Abonnement | null {
  const per = [...new Map(rijen.map((r) => [r.datum, r])).values()], laatste = per.at(-1); if (!laatste || per.length < 2) return null;
  const tussen = per.slice(1).map((r, i) => (Date.parse(r.datum) - Date.parse(per[i].datum)) / DAG).slice(-4);
  for (const [ritme, [van, tot, keer]] of Object.entries(RITMES) as [Ritme, (typeof RITMES)[Ritme]][]) {
    if (tussen.length < (ritme === "jaar" ? 1 : 2) || !tussen.every((n) => n >= van && n <= tot)) continue;
    const volgende = erbij(laatste.datum, Math.round(tussen.reduce((a, b) => a + b, 0) / tussen.length)), vorige = per.at(-2)!;
    // Al twee keer overgeslagen: dan is het vermoedelijk opgezegd.
    if (dag > erbij(laatste.datum, tot * 2 + 10)) return null;
    return { leverancier: laatste.leverancier_id, naam: laatste.leverancier, ritme, bedrag: laatste.incl, vorige: vorige.valuta === laatste.valuta ? vorige.incl : null, perJaar: laatste.incl * keer, laatst: laatste.datum, volgende, factuur: laatste.id, mist: dag > erbij(laatste.datum, tot + 7), duurder: vorige.valuta === laatste.valuta && laatste.incl > vorige.incl * 1.05 && laatste.incl - vorige.incl >= 100, valuta: laatste.valuta };
  }
  return null;
}
export function abonnementen(me: number, dag: string): Abonnement[] {
  const uit: Abonnement[] = []; perZaak(me, () => uit.push(...vanEen(me, dag))); return uit.sort((a, b) => b.perJaar - a.perJaar);
}
function vanEen(me: number, dag: string): Abonnement[] {
  const per = new Map<string, Rij[]>();
  for (const r of db.prepare(`SELECT id, leverancier_id, leverancier, datum, incl, valuta FROM inkoop i WHERE user_id = ? AND status = 'goed' AND leverancier_id IS NOT NULL AND datum IS NOT NULL AND incl > 0 AND NOT EXISTS (SELECT 1 FROM inkoop_los l WHERE l.user_id = i.user_id AND l.leverancier_id = i.leverancier_id)${hier(me, "inkoop", "i.id")} ORDER BY datum, gemaakt`).all(me) as Rij[]) per.set(r.leverancier_id, [...(per.get(r.leverancier_id) ?? []), r]);
  return [...per.values()].map((r) => abonnement(r, dag)).filter((a): a is Abonnement => !!a);
}
const gekeken = new Map<number, string>();
export const vergeetAbonnementRonde = () => gekeken.clear();
/** Eén keer per dag per persoon. */
export function abonnementRonde(nu = Date.now()) {
  if (!runtime.isLeader() || runtime.featuresBlocked() || runtime.featureMissing("offertes-v1") || !onderdeelAan("werk")) return;
  const dag = dagHier(nu);
  for (const { id: me } of listUsers().filter((u) => u.status === "active")) {
    if (gekeken.get(me) === dag || !onderdeelAan("werk", me)) continue; gekeken.set(me, dag); const taal = taalVoor(me);
    for (const a of abonnementen(me, dag)) {
      const geld = (c: number) => (c / 100).toLocaleString(taal === "en" ? "en-GB" : "nl-NL", { style: "currency", currency: a.valuta }), stuur = (titel: string, tekst: string, link: string, sleutel: string) => meld(me, "werk.abonnement", { titel: vertaalBericht(taal, titel, { los: true }), tekst, vertaald: true, link, sleutel }, nu);
      if (a.mist) stuur("Er ontbreekt een vaste factuur", a.naam, "werk/abonnementen", `mist:${a.leverancier}:${a.laatst}`);
      if (a.duurder && a.laatst > erbij(dag, -45)) stuur("Een vaste factuur is duurder", `${a.naam}, ${geld(a.bedrag)}`, `werk/inkoop/${a.factuur}`, `duurder:${a.factuur}`);
    }
  }
}
export function abonnementRoutes(app: FastifyInstance) {
  werkSetup(app);
  const dag = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
  app.get<{ Querystring: { vandaag?: string } }>("/api/abonnementen", { schema: { querystring: object({ vandaag: dag }) } }, async (req) => { const items = abonnementen(uid(req), req.query.vandaag ?? new Date().toISOString().slice(0, 10)); return { items, perJaar: items.filter((a) => a.valuta === "EUR").reduce((n, a) => n + a.perJaar, 0) }; });
  /** Geen abonnement, of opgezegd. Met `terug` toch weer wel. */
  app.put<{ Params: { id: string }; Body: { los: boolean } }>("/api/abonnementen/:id", { schema: { body: object({ los: { type: "boolean" } }, ["los"]) } }, async (req) => {
    const me = uid(req); if (!db.prepare("SELECT 1 FROM leveranciers WHERE id = ? AND user_id = ?").get(req.params.id, me)) throw fail(404, "Deze leverancier bestaat niet meer");
    db.prepare(req.body.los ? "INSERT OR IGNORE INTO inkoop_los (user_id, leverancier_id) VALUES (?,?)" : "DELETE FROM inkoop_los WHERE user_id = ? AND leverancier_id = ?").run(me, req.params.id); return { ok: true };
  });
}
