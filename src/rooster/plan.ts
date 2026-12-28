/** Het rooster maken: diensten zetten, een week overnemen, en delen met het team. Tot je deelt ziet niemand anders iets. */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { groep } from "../groepen/index.js";
import { parseDay } from "../taken/store.js";
import { fout, naam } from "../team/mensen.js";
import { agendaBij } from "./agenda.js";
import { afspraak, gedeeldTussen, hoortBij, kort, leden, maandag, magPlannen, netto, nietVan, plan, planTussen, planVan, plus, verzoekenBij, zelfde, type Dienst, type Gedeeld } from "./basis.js";
import { meldRooster, meldVrij } from "./berichten.js";
import { letOp, WET, wegTussen, type Bekend } from "./letop.js";
import { dagen } from "./week.js";

export const dagSoort = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const wie = { type: ["integer", "null"], minimum: 1 }, rooster = integer(0);
const DIENST = { begin: integer(0, 1439), eind: integer(1, 2879), pauze: integer(0, 600), taak: string(60), notitie: string(500) };
type Tijden = Pick<Dienst, "begin" | "eind" | "pauze" | "taak" | "notitie">;
const MEEST = 2000;

const mag = (ik: number, r: number) => { if (!magPlannen(ik, r) || (r && !groep(r))) throw fout(403, "Dit rooster maakt iemand anders"); };
const eigen = (ik: number, id: string) => { const d = plan(id); if (!d || !magPlannen(ik, d.rooster)) throw fout(404, "Deze dienst bestaat niet meer"); return d; };
function klopt(d: Dienst) {
  parseDay(d.dag); // een dag die niet bestaat gaat hier al terug
  if (d.eind <= d.begin || d.eind - d.begin > 1440) throw fout(400, "Het einde ligt voor het begin");
  if (d.pauze >= d.eind - d.begin) throw fout(400, "De pauze is langer dan de dienst");
  if (d.user_id !== null && !hoortBij(d.rooster, d.user_id)) throw fout(400, "Diegene zit niet in deze groep");
  if (d.user_id !== null && !leden(0).some((m) => m.id === d.user_id)) throw fout(400, "Kies mensen uit deze cloud");
}
const zet = (d: Dienst, door: number) => db.prepare("INSERT INTO rooster_plan (id,rooster,user_id,dag,begin,eind,pauze,taak,notitie,door,gewijzigd) VALUES (@id,@rooster,@user_id,@dag,@begin,@eind,@pauze,@taak,@notitie,@door,@nu) ON CONFLICT(id) DO UPDATE SET user_id=@user_id,dag=@dag,begin=@begin,eind=@eind,pauze=@pauze,taak=@taak,notitie=@notitie,door=@door,gewijzigd=@nu").run({ ...d, door, nu: Date.now() });

/** Wat er in deze week anders is dan het team ziet. */
function verschil(r: number, week: string) {
  const tot = plus(week, 6), ids = new Set([...planTussen(r, week, tot), ...gedeeldTussen(r, week, tot)].map((d) => d.id));
  const oud = db.prepare("SELECT * FROM diensten WHERE id = ?"), nieuw = db.prepare("SELECT * FROM rooster_plan WHERE id = ?");
  return [...ids].map((id) => ({ id, was: oud.get(id) as Gedeeld | undefined, wordt: nieuw.get(id) as Dienst | undefined })).filter((x) => !x.was || !x.wordt || !zelfde(x.was, x.wordt));
}
/** Vaste krachten horen het op tijd; voor een oproepkracht staat in de wet vier dagen. */
const telaat = (v: ReturnType<typeof verschil>) => { const grens = plus(dagHier(), WET.vooraf); return [...new Set(v.flatMap((x) => [x.was, x.wordt]).filter((d) => d && d.user_id !== null && d.dag < grens && d.dag >= dagHier()).map((d) => d!.user_id!))].filter((id) => afspraak(id).oproep).map(naam); };

export function planRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { week: string; rooster: number } }>("/api/rooster/plan", { schema: { querystring: object({ week: dagSoort, rooster }, ["week", "rooster"]) } }, async (req) => {
    const ik = uid(req), r = req.query.rooster, week = maandag(req.query.week), tot = plus(week, 6); mag(ik, r);
    const rijen = planTussen(r, week, tot), anders = verschil(r, week), nieuw = new Set(anders.map((x) => x.id)), weg = wegTussen(week, plus(tot, 1)), per = new Map<number, Bekend>();
    const over = (id: number) => { let b = per.get(id); if (!b) per.set(id, (b = { andere: planVan(id, plus(week, -8), plus(tot, 8)), weg: weg.filter((a) => a.user_id === id), niet: nietVan(id) })); return b; };
    const er = leden(r), extra = [...new Set(rijen.map((d) => d.user_id))].filter((id): id is number => id !== null && !er.some((m) => m.id === id)).map((id) => ({ id, naam: naam(id) }));
    const vaak = db.prepare("SELECT begin, eind, pauze, taak, COUNT(*) AS n FROM rooster_plan WHERE rooster = ? AND dag > ? GROUP BY begin, eind, pauze, taak ORDER BY n DESC, begin LIMIT 6").all(r, plus(week, -90)) as (Tijden & { n: number })[];
    return { week, dagen: dagen(ik, week), rooster: r, diensten: rijen.map((d) => ({ ...kort(d), nieuw: nieuw.has(d.id), let: letOp(d, d.user_id === null ? undefined : over(d.user_id)), verzoeken: verzoekenBij(d.id).map((v) => ({ id: v.id, stand: v.stand, naar: v.naar === null ? null : { id: v.naar, naam: naam(v.naar) } })) })),
      weggehaald: anders.filter((x) => !x.wordt).length, teDelen: anders.length, telaat: telaat(anders), leden: er.length,
      mensen: [...er, ...extra].map((m) => { const a = afspraak(m.id); return { ...m, uren: a.uren, oproep: !!a.oproep, gepland: over(m.id).andere.filter((d) => d.dag >= week && d.dag <= tot).reduce((n, d) => n + netto(d), 0),
        weg: over(m.id).weg.filter((x) => x.van <= tot).map((x) => ({ van: x.van, tot: x.tot, soort: x.soort, half: !!x.half, stand: x.stand })), niet: over(m.id).niet.map((n) => ({ weekdag: n.weekdag, dag: n.dag, begin: n.begin, eind: n.eind })) }; }),
      vaak: vaak.map(({ n: _, ...v }) => v), taken: db.prepare("SELECT taak FROM rooster_plan WHERE rooster = ? AND dag > ? AND taak <> '' GROUP BY taak ORDER BY MAX(dag) DESC LIMIT 12").pluck().all(r, plus(week, -180)) };
  });

  /** Waar je op moet letten, terwijl je een dienst invult. */
  app.post<{ Body: Partial<Tijden> & { id?: string; rooster: number; wie: number | null; dagen: string[]; begin: number; eind: number } }>("/api/rooster/plan/kijk", { schema: { body: object({ ...DIENST, id: string(40), rooster, wie, dagen: list(dagSoort, 7) }, ["rooster", "wie", "dagen", "begin", "eind"]) } }, async (req) => {
    const ik = uid(req), b = req.body; mag(ik, b.rooster); if (b.wie !== null && !hoortBij(b.rooster, b.wie)) return { let: [] };
    return { let: b.dagen.flatMap((dag) => letOp({ id: b.id ?? "", rooster: b.rooster, user_id: b.wie, dag, begin: b.begin, eind: b.eind, pauze: b.pauze ?? 0, taak: "", notitie: "" }).map((l) => ({ ...l, dag }))) };
  });
  app.post<{ Body: Tijden & { rooster: number; wie: number | null; dagen: string[] } }>("/api/rooster/plan", { schema: { body: object({ ...DIENST, rooster, wie, dagen: list(dagSoort, 31) }, ["rooster", "wie", "dagen", "begin", "eind"]) } }, async (req) => {
    const ik = uid(req), b = req.body; mag(ik, b.rooster); if (!b.dagen.length) throw fout(400, "Kies een dag");
    if ((db.prepare("SELECT COUNT(*) FROM rooster_plan WHERE rooster = ? AND dag BETWEEN ? AND ?").pluck().get(b.rooster, maandag(b.dagen[0]), plus(maandag(b.dagen[0]), 6)) as number) > MEEST) throw fout(400, "Er staan te veel diensten in deze week");
    const nieuw = [...new Set(b.dagen)].map((dag): Dienst => ({ id: crypto.randomUUID(), rooster: b.rooster, user_id: b.wie, dag, begin: b.begin, eind: b.eind, pauze: b.pauze ?? 0, taak: b.taak?.trim() ?? "", notitie: b.notitie?.trim() ?? "" }));
    nieuw.forEach(klopt); db.transaction(() => nieuw.forEach((d) => zet(d, ik)))(); return { ids: nieuw.map((d) => d.id) };
  });
  app.patch<{ Params: { id: string }; Body: Partial<Tijden> & { wie?: number | null; dag?: string } }>("/api/rooster/plan/:id", { schema: { body: object({ ...DIENST, wie, dag: dagSoort }) } }, async (req) => {
    const ik = uid(req), d = eigen(ik, req.params.id), { wie: w, ...b } = req.body, n: Dienst = { ...d, ...b, user_id: w === undefined ? d.user_id : w }; n.taak = n.taak.trim(); n.notitie = n.notitie.trim();
    klopt(n); zet(n, ik); return kort(n);
  });
  app.delete<{ Params: { id: string } }>("/api/rooster/plan/:id", async (req) => { const d = eigen(uid(req), req.params.id); db.prepare("DELETE FROM rooster_plan WHERE id = ?").run(d.id); return { dienst: kort(d) }; });
  /** Net weggehaald en toch niet: met hetzelfde nummer terug, zodat het team er niets van merkt. */
  app.put<{ Params: { id: string }; Body: Tijden & { rooster: number; wie: number | null; dag: string } }>("/api/rooster/plan/:id", { schema: { params: object({ id: string(40) }), body: object({ ...DIENST, rooster, wie, dag: dagSoort }, ["rooster", "wie", "dag", "begin", "eind", "pauze", "taak", "notitie"]) } }, async (req) => {
    const ik = uid(req), { wie: w, ...b } = req.body, er = plan(req.params.id); mag(ik, b.rooster); if (er) throw fout(409, "Deze dienst staat er al");
    const was = db.prepare("SELECT rooster FROM diensten WHERE id = ?").pluck().get(req.params.id) as number | undefined; if (was !== undefined && was !== b.rooster) throw fout(409, "Deze dienst hoort bij een ander rooster");
    const d: Dienst = { ...b, id: req.params.id, user_id: w }; klopt(d); zet(d, ik); return kort(d);
  });

  /** Een eerdere week nog eens. Wie dan verlof heeft of weg is, krijgt hem niet: dan staat de dienst open. */
  app.post<{ Body: { rooster: number; van: string; naar: string } }>("/api/rooster/plan/kopie", { schema: { body: object({ rooster, van: dagSoort, naar: dagSoort }, ["rooster", "van", "naar"]) } }, async (req) => {
    const ik = uid(req), b = req.body, van = maandag(b.van), naar = maandag(b.naar); mag(ik, b.rooster); if (van === naar) throw fout(400, "Kies een andere week");
    const bron = planTussen(b.rooster, van, plus(van, 6)); if (!bron.length) throw fout(404, "In die week staat nog niets");
    const verschuif = Math.round((Date.parse(naar) - Date.parse(van)) / 864e5), er = planTussen(b.rooster, naar, plus(naar, 6)), mensen = new Set(leden(b.rooster).map((m) => m.id)), weg = wegTussen(naar, plus(naar, 6)).filter((a) => a.stand === "goed" && !a.half); let open = 0, gemaakt = 0;
    db.transaction(() => { for (const d of bron) {
      const dag = plus(d.dag, verschuif), wie = d.user_id !== null && mensen.has(d.user_id) && !weg.some((a) => a.user_id === d.user_id && a.van <= dag && a.tot >= dag) ? d.user_id : null;
      if (er.some((x) => x.dag === dag && x.begin === d.begin && x.eind === d.eind && x.taak === d.taak && x.user_id === wie)) continue; // die staat er al
      zet({ ...d, id: crypto.randomUUID(), dag, user_id: wie }, ik); gemaakt++; if (d.user_id !== null && wie === null) open++;
    } })();
    return { gemaakt, open };
  });

  /** Vanaf nu ziet het team het, en wie er iets aan heeft krijgt één bericht. */
  app.post<{ Body: { rooster: number; week: string } }>("/api/rooster/delen", { schema: { body: object({ rooster, week: dagSoort }, ["rooster", "week"]) } }, async (req) => {
    const ik = uid(req), r = req.body.rooster, week = maandag(req.body.week); mag(ik, r); const nu = Date.now(), vandaag = dagHier();
    const had = new Set(gedeeldTussen(r, week, plus(week, 6)).map((d) => d.user_id)), v = db.transaction(() => {
      const l = verschil(r, week);
      for (const { id, was, wordt } of l) {
        if (!wordt || (was && was.user_id !== wordt.user_id)) db.prepare("DELETE FROM rooster_verzoek WHERE dienst_id = ?").run(id);
        if (!wordt) db.prepare("DELETE FROM diensten WHERE id = ?").run(id);
        else db.prepare("INSERT INTO diensten (id,rooster,user_id,dag,begin,eind,pauze,taak,notitie,gedeeld) VALUES (@id,@rooster,@user_id,@dag,@begin,@eind,@pauze,@taak,@notitie,@nu) ON CONFLICT(id) DO UPDATE SET rooster=@rooster,user_id=@user_id,dag=@dag,begin=@begin,eind=@eind,pauze=@pauze,taak=@taak,notitie=@notitie,gedeeld=@nu").run({ ...wordt, nu });
      }
      return l;
    })();
    const straks = v.filter((x) => [x.was, x.wordt].some((d) => d && d.dag >= vandaag)), raakt = new Set(straks.flatMap((x) => [x.was?.user_id, x.wordt?.user_id]).filter((id): id is number => typeof id === "number"));
    for (const id of raakt) if (id !== ik) meldRooster(id, week, had.has(id), nu);
    const vrij = straks.filter((x) => x.wordt?.user_id === null && (!x.was || x.was.user_id !== null)).map((x) => x.wordt!); if (vrij.length) meldVrij(vrij, ik);
    await agendaBij(v.flatMap((x) => [x.was?.user_id ?? null, x.wordt?.user_id ?? null]));
    return { gedeeld: v.length, mensen: [...raakt].filter((id) => id !== ik).length };
  });

  app.put<{ Params: { wie: number }; Body: { uren: number | null; oproep: boolean } }>("/api/rooster/mensen/:wie", { schema: { params: object({ wie: integer(1) }), body: object({ uren: { type: ["integer", "null"], minimum: 0, maximum: 10080 }, oproep: { type: "boolean" } }, ["uren", "oproep"]) } }, async (req) => {
    const ik = uid(req), w = req.params.wie; if (!leden(0).some((m) => m.id === w) || !(magPlannen(ik, 0) || leden(0).length && magVoor(ik, w))) throw fout(403, "Dit is voor wie het rooster maakt");
    db.prepare("INSERT INTO rooster_mens (user_id, uren, oproep) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET uren = excluded.uren, oproep = excluded.oproep").run(w, req.body.uren, Number(req.body.oproep)); return { ok: true };
  });
}
/** Maakt iemand een rooster waar deze persoon in staat? */
export const magVoor = (ik: number, w: number) => (db.prepare("SELECT groep_id FROM groep_leden WHERE user_id = ?").pluck().all(w) as number[]).some((g) => magPlannen(ik, g));
