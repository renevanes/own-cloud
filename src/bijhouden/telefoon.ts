/**
 * Agenda's van je telefoon bijhouden. Wie Google, Samsung of Outlook gebruikt, heeft die agenda's al op zijn telefoon staan. De Android-app
 * (TelefoonAgenda.java) leest ze daar, dus hoef je nergens in te loggen. Verder werkt het als bij elke andere dienst (index.ts), alleen gaan
 * wij er niet zelf langs: de app stuurt.
 *
 *  1. De app zegt welke agenda's er zijn. Wij zeggen welke iemand koos, en van elke het merk van de vorige keer.
 *  2. Is het merk op de telefoon anders, dan vraagt de app wat wij al kennen en stuurt hij wat nieuw of gewijzigd is.
 *  3. Aan het eind stuurt hij de nummers van alles wat er staat. Wat daar niet bij zit, is op de telefoon weg.
 *
 * Een telefoon bewaart van Google maar een deel van wat voorbij is. Daarom blijft hier staan wat langer dan een maand geleden was. En is er
 * ineens veel weg, bijvoorbeeld omdat het account even van de telefoon af was, dan wachten we een dag voor het hier ook weggaat.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { expand } from "../calendar/recurrence.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { dicht, fout } from "../koppelingen/basis.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { afspraakWeg, afsprakenVan, begin, blocked, bron, dingenVan, klaarMet, OVERNEMEN, plek, plekkenVan, wordtVanJou, zetAfspraak, zetBron, zetPlekken, zetRij, type Bron, type Ding, type PlekRij } from "./index.js";
import { registreerLezer } from "./lezer.js";

export const TELEFOON = "telefoon", TELEFOONAGENDA_FEATURE = "telefoonagenda-v1";
const DAG = 864e5, OUD = 31 * DAG, VOORUIT = 5 * 365 * DAG;

registreerLezer(TELEFOON, {
  naam: "Je telefoon", stuurt: true, plekken: async () => [], lees: async () => null,
  // De herinneringen staan op de telefoon. Die stuurt ze mee als hij zich weer meldt; is hij al een tijd stil, dan wachten we daar niet op.
  neemOver(id) { const p = plek(id)!; if (!p.gelukt) throw fout("Wacht tot alles is opgehaald"); if (Date.now() - (p.gekeken ?? 0) > DAG) wordtVanJou(p); else zetRij(p, { merk: OVERNEMEN }); },
});

const vanTelefoon = (me: number) => db.prepare("SELECT id FROM koppelingen WHERE user_id = ? AND dienst = ? ORDER BY gemaakt LIMIT 1").pluck().get(me, TELEFOON) as string | undefined;
function bronVan(me: number, naam: string): Bron {
  const er = vanTelefoon(me); if (er) { if (!bron(er)) begin(me, er); return bron(er)!; }
  const id = crypto.randomUUID(), nu = Date.now();
  db.transaction(() => { db.prepare("INSERT INTO koppelingen (id, user_id, dienst, naam, velden, gedeeld, gemaakt, gelukt, fout) VALUES (?,?,?,?,?,0,?,?,NULL)").run(id, me, TELEFOON, naam, dicht(id, {}), nu, nu); begin(me, id); })();
  return bron(id)!;
}

/** Voorbij, of komt er de komende tijd nog iets van? */
const voorbij = (p: PlekRij, d: Ding, grens: number) => afsprakenVan(p, d).every((e) => (e.rrule ? !expand(e, grens, grens + VOORUIT).length : Math.max(e.end, e.start + 1) <= grens));
/** Haalt hier weg wat op de telefoon weg is. Geeft terug of er nog iets op een dag bedenktijd wacht. */
function ruimAf(p: PlekRij, daar: Set<string>, nu: number): boolean {
  const alles = dingenVan(p), los = db.prepare("DELETE FROM bijhouden_ding WHERE plek_id = ? AND extern = ?"), zet = db.prepare("UPDATE bijhouden_ding SET weg = ? WHERE plek_id = ? AND extern = ?");
  const weg = alles.filter((d) => { if (daar.has(d.extern)) { if (d.weg) zet.run(0, p.id, d.extern); return false; } if (voorbij(p, d, nu - OUD)) { los.run(p.id, d.extern); return false; } return true; });
  const veel = weg.length > Math.max(10, alles.length / 4);
  let wacht = false;
  for (const d of weg) if (!veel || (d.weg && nu - d.weg >= DAG)) afspraakWeg(p, d); else { wacht = true; if (!d.weg) zet.run(nu, p.id, d.extern); }
  return wacht;
}

export function telefoonAgendaRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req) => {
    const why = blocked() ?? (runtime.featureMissing(TELEFOONAGENDA_FEATURE) ? "Je servers worden nog bijgewerkt. Agenda's van je telefoon ophalen kan daarna." : null);
    if (why) throw fout(why, 503);
    checkRateLimit(`telefoonagenda:${uid(req)}`, 300);
  });
  const params = object({ toestel: { type: "string", pattern: "^[0-9a-f]{16}$" }, id: integer(1) }), nummer = { ...string(300), minLength: 1 }, versie = { type: "string", pattern: "^[0-9a-f]{16}$" };
  type Stuk = { id: string; versie: string; ics: string };
  /** Alleen een agenda die iemand koos, en alleen van de telefoon waar hij bij hoort. */
  const eigen = (req: FastifyRequest<{ Params: { toestel: string; id: number } }>) => {
    const p = plek(req.params.id); if (!p || p.user_id !== uid(req) || !p.aan || p.adres !== req.params.toestel || p.koppeling_id !== vanTelefoon(uid(req))) throw fout("Deze agenda hoort niet meer bij deze telefoon", 404);
    return p;
  };

  app.post<{ Params: { toestel: string }; Body: { agendas: { extern: string; naam: string; kleur?: string; eigen: boolean; voorstel: boolean }[] } }>("/api/bijhouden/telefoon/:toestel", {
    schema: { params, body: object({ agendas: list(object({ extern: { ...string(400), minLength: 1 }, naam: string(500), kleur: string(9), eigen: { type: "boolean" }, voorstel: { type: "boolean" } }, ["extern", "naam", "eigen", "voorstel"]), 200) }, ["agendas"]) },
  }, async (req) => {
    const me = uid(req), { toestel } = req.params, b = bronVan(me, vertaalBericht(taalVan(req), "Je telefoon", { los: true })), nu = Date.now();
    zetPlekken(b, req.body.agendas.map(({ eigen, ...a }) => ({ ...a, soort: "agenda" as const, adres: toestel, vanAnder: !eigen })), toestel); zetBron(b.koppeling_id, { fout: null });
    const mijn = plekkenVan(b.koppeling_id).filter((p) => p.aan && p.adres === toestel && !p.weg);
    db.transaction(() => { for (const p of mijn) if (p.merk && p.merk !== OVERNEMEN) zetRij(p, { gekeken: nu, gelukt: nu }); })();
    return { id: b.koppeling_id, gekozen: !!b.gekozen, agendas: mijn.map((p) => ({ id: p.id, extern: p.extern, merk: p.merk })) };
  });
  /** Wat wij al hebben. Neemt iemand de agenda over, dan niets: dan komt alles nog één keer, met de herinneringen. */
  app.get<{ Params: { toestel: string; id: number } }>("/api/bijhouden/telefoon/:toestel/:id", { schema: { params } }, async (req) => {
    const p = eigen(req); return { stand: p.merk === OVERNEMEN ? {} : Object.fromEntries(dingenVan(p).map((d) => [d.extern, d.versie])) };
  });
  app.post<{ Params: { toestel: string; id: number }; Body: { afspraken: Stuk[] } }>("/api/bijhouden/telefoon/:toestel/:id", {
    bodyLimit: 8 * 1024 ** 2, schema: { params, body: object({ afspraken: list(object({ id: nummer, versie, ics: string(2 * 1024 ** 2) }, ["id", "versie", "ics"]), 100) }, ["afspraken"]) },
  }, async (req) => { const p = eigen(req); db.transaction(() => { for (const s of req.body.afspraken) zetAfspraak(p, s, p.merk === OVERNEMEN); })(); return { ok: true }; });
  /** Alles is gestuurd: dit staat er nu op de telefoon. */
  app.post<{ Params: { toestel: string; id: number }; Body: { ids: string[]; merk: string } }>("/api/bijhouden/telefoon/:toestel/:id/klaar", {
    bodyLimit: 8 * 1024 ** 2, schema: { params, body: object({ ids: list(nummer, 20_000), merk: versie }, ["ids", "merk"]) },
  }, async (req) => {
    const p = eigen(req), over = p.merk === OVERNEMEN;
    db.transaction(() => {
      const wacht = ruimAf(p, new Set(req.body.ids), Date.now()); klaarMet(p, { merk: wacht ? null : req.body.merk });
      db.prepare("UPDATE agenda_volgen SET gelukt = ?, fout = NULL WHERE calendar_id = ? AND soort = 'dienst'").run(p.gelukt, p.doel);
      if (over) wordtVanJou(p);
    })();
    return { ok: true };
  });
}
