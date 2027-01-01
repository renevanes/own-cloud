/** Mededelingen voor iedereen of voor één groep. Met `bevestig` moet iedereen op Gelezen tikken, en ziet de schrijver wie dat nog niet deed. */
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { groep, ledenVan } from "../groepen/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { OWNER_ID } from "../users.js";
import { beheerdeGroepen, DEEL, fout, mensen, naam, zitIn } from "./mensen.js";

registreerSoort({ id: "team.mededeling", onderdeel: "team", deel: DEEL, naam: "Nieuwe mededeling", uitleg: "Van de eigenaar of de beheerder van je groep.", direct: true });

interface Rij { id: number; user_id: number; groep_id: number | null; titel: string; tekst: string; bevestig: number; created: number; herinnerd: number | null }
const LIJST = 30, DAG = 864e5;
const haal = (id: unknown) => db.prepare("SELECT * FROM mededelingen WHERE id = ?").get(Number(id)) as Rij | undefined;
const magZien = (r: Rij, ik: number) => r.user_id === ik || ik === OWNER_ID || zitIn(r.groep_id, ik);
const beheert = (r: Rij, ik: number) => r.user_id === ik || ik === OWNER_ID;
const gelezen = (id: number) => new Set(db.prepare("SELECT user_id FROM mededeling_gelezen WHERE mededeling_id = ?").pluck().all(id) as number[]);
/** Voor wie hij was toen hij verscheen: wie er later bij kwam, hoeft niets meer te bevestigen. */
function publiek(r: Rij) {
  const leden = r.groep_id === null ? null : new Set(ledenVan(r.groep_id).map((l) => l.id)), later = new Set(db.prepare("SELECT id FROM users WHERE created > ?").pluck().all(r.created) as number[]);
  return mensen().filter((m) => m.id !== r.user_id && !later.has(m.id) && (!leden || leden.has(m.id)));
}
function toon(r: Rij, ik: number) {
  const g = gelezen(r.id), voor = beheert(r, ik) ? publiek(r) : null;
  return { id: r.id, titel: r.titel, tekst: r.tekst, bevestig: !!r.bevestig, gemaakt: r.created, van: naam(r.user_id), groep: r.groep_id === null ? null : groep(r.groep_id)?.naam ?? null, gelezen: r.user_id === ik || g.has(ik), beheer: !!voor,
    ...(voor ? { aantal: voor.length, gelezenDoor: voor.filter((m) => g.has(m.id)).length, nogNiet: voor.filter((m) => !g.has(m.id)).map((m) => m.naam), herinnerd: r.herinnerd } : {}) };
}
/** De eigenaar kan een ander worden: daarom pas bij het vragen ingevuld. */
const voorMij = () => `(m.user_id = @ik OR @ik = ${OWNER_ID} OR m.groep_id IS NULL OR EXISTS (SELECT 1 FROM groep_leden l WHERE l.groep_id = m.groep_id AND l.user_id = @ik))`;
export const openMededelingen = (ik: number) => db.prepare(`SELECT COUNT(*) FROM mededelingen m WHERE m.user_id <> @ik AND (m.groep_id IS NULL OR EXISTS (SELECT 1 FROM groep_leden l WHERE l.groep_id = m.groep_id AND l.user_id = @ik))
  AND m.created >= COALESCE((SELECT created FROM users WHERE id = @ik), 0) AND NOT EXISTS (SELECT 1 FROM mededeling_gelezen g WHERE g.mededeling_id = m.id AND g.user_id = @ik)`).pluck().get({ ik }) as number;

const stuur = (r: Rij, wie: { id: number }[], sleutel: string) => { for (const m of wie) if (onderdeelAan(DEEL, m.id)) meld(m.id, "team.mededeling", { titel: `Mededeling van ${naam(r.user_id)}`, tekst: r.titel, link: `deel/team/mededelingen/${r.id}`, sleutel }); };

export function mededelingRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { vanaf?: number } }>("/api/team/mededelingen", { schema: { querystring: object({ vanaf: integer(0, 100_000) }) } }, async (req) => {
    const ik = uid(req), rijen = db.prepare(`SELECT m.* FROM mededelingen m WHERE ${voorMij()} ORDER BY m.id DESC LIMIT ${LIJST + 1} OFFSET @vanaf`).all({ ik, vanaf: req.query.vanaf ?? 0 }) as Rij[];
    return { items: rijen.slice(0, LIJST).map((r) => toon(r, ik)), meer: rijen.length > LIJST };
  });
  app.post<{ Body: { titel: string; tekst?: string; groep?: number | null; bevestig?: boolean } }>("/api/team/mededelingen", {
    schema: { body: object({ titel: string(200), tekst: string(10_000), groep: { ...integer(1), type: ["integer", "null"] }, bevestig: { type: "boolean" } }, ["titel"]) },
  }, async (req) => {
    const ik = uid(req), b = req.body, g = b.groep ?? null, titel = b.titel.trim();
    if (g === null ? ik !== OWNER_ID : !groep(g) || (ik !== OWNER_ID && !beheerdeGroepen(ik).includes(g))) throw fout(403, g === null ? "Alleen de eigenaar schrijft aan iedereen. Kies een groep die jij beheert." : "Je beheert deze groep niet");
    if (!titel) throw fout(400, "Geef een titel");
    const id = Number(db.prepare("INSERT INTO mededelingen (user_id,groep_id,titel,tekst,bevestig,created) VALUES (?,?,?,?,?,?)").run(ik, g, titel, b.tekst?.trim() ?? "", Number(!!b.bevestig), Date.now()).lastInsertRowid), r = haal(id)!;
    stuur(r, publiek(r), `mededeling:${id}`);
    return { id };
  });
  app.post<{ Params: { id: string } }>("/api/team/mededelingen/:id/gelezen", async (req) => {
    const ik = uid(req), r = haal(req.params.id); if (!r || !magZien(r, ik)) throw fout(404, "Deze mededeling bestaat niet meer");
    db.prepare("INSERT OR IGNORE INTO mededeling_gelezen VALUES (?,?,?)").run(r.id, ik, Date.now()); return { ok: true };
  });
  /** Hooguit één keer per dag, en alleen naar wie hem nog niet las. */
  app.post<{ Params: { id: string } }>("/api/team/mededelingen/:id/herinner", async (req) => {
    const ik = uid(req), r = haal(req.params.id), nu = Date.now(); if (!r || !beheert(r, ik)) throw fout(404, "Deze mededeling bestaat niet meer");
    if (r.herinnerd && nu - r.herinnerd < DAG) throw fout(429, "Vandaag is er al een herinnering verstuurd");
    const g = gelezen(r.id), nog = publiek(r).filter((m) => !g.has(m.id));
    db.prepare("UPDATE mededelingen SET herinnerd = ? WHERE id = ?").run(nu, r.id); stuur(r, nog, `mededeling:${r.id}:${nu}`);
    return { aantal: nog.length };
  });
  app.delete<{ Params: { id: string } }>("/api/team/mededelingen/:id", async (req) => {
    const r = haal(req.params.id); if (!r || !beheert(r, uid(req))) throw fout(404, "Deze mededeling bestaat niet meer");
    db.transaction(() => { db.prepare("DELETE FROM mededeling_gelezen WHERE mededeling_id = ?").run(r.id); db.prepare("DELETE FROM mededelingen WHERE id = ?").run(r.id); })(); return { ok: true };
  });
}
