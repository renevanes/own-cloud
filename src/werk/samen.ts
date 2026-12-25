/**
 * Samen uren schrijven op één project. Wie het project maakte, kiest welke collega's meeschrijven. Zij zien alleen de naam van het project en de
 * klant, niet zijn dossier, tarieven of facturen. Hun uren blijven van henzelf (week, jaardoel); na akkoord komt er een kopie bij de eigenaar van
 * het project, en die gaat gewoon mee op zijn factuur. Zolang er geen akkoord is, kan de schrijver ze nog wijzigen.
 */
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { groepenVan, ledenVan } from "../groepen/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { getUser, listUsers } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { fail, werkSetup } from "./basis.js";
import { projectVan } from "./klanten.js";
import { voegUren, type UrenSoort } from "./uren.js";

export const SAMEN_FEATURE = "uren-samen-v1";
registreerSoort({ id: "werk.samen", onderdeel: "werk", naam: "Samen uren schrijven", uitleg: "Als een collega uren schrijft op jouw project, of je uren op zijn project terugkrijgt." });
registreerVertrek({ id: "werk-samen", naam: "Uren op het project van een ander", tabellen: ["uren_samen"] });
registreerVertrek({ id: "werk-team", naam: "Meeschrijven op een project", eigen: true, tabellen: ["project_team"] });

/** Uren die je zelf schreef: dus niet de kopie van een collega. Tel hiermee je eigen week en je jaardoel. */
export const ZELF_UREN = "NOT EXISTS (SELECT 1 FROM uren_samen z WHERE z.kopie_id = uren.id)";

export interface Samen { uren_id: string; user_id: number; project_id: string; stand: "open" | "goed" | "terug"; reden: string; kopie_id: string | null }
interface Gedeeld { id: string; naam: string; klant: string; eigenaar: number }
const PROJECT = "SELECT p.id, p.naam, k.naam AS klant, p.user_id AS eigenaar FROM project_team t JOIN klant_projecten p ON p.id = t.project_id JOIN klanten k ON k.id = p.klant_id WHERE t.user_id = ? AND p.user_id != t.user_id AND p.klaar IS NULL";
/** Op welke projecten van anderen mag je uren schrijven? */
export const gedeeldMet = (me: number) => (db.prepare(`${PROJECT} ORDER BY k.naam COLLATE NOCASE, p.naam COLLATE NOCASE`).all(me) as Gedeeld[]).map((p) => ({ id: p.id, naam: p.naam, klant: p.klant, van: getUser(p.eigenaar)?.name ?? "" }));
export const gedeeldProject = (me: number, id: string) => db.prepare(`${PROJECT} AND p.id = ?`).get(me, id) as Gedeeld | undefined;
const rijVan = (id: string) => db.prepare("SELECT * FROM uren_samen WHERE uren_id = ?").get(id) as Samen | undefined;
const kopieVan = (id: string) => db.prepare("SELECT * FROM uren_samen WHERE kopie_id = ?").get(id) as Samen | undefined;

/** Wat er bij een regel uren hoort te staan: van wie het project is, of wie de uren schreef. */
export function samenBij(urenId: string) {
  const s = rijVan(urenId), k = s ? undefined : kopieVan(urenId);
  if (k) return { door: getUser(k.user_id)?.name ?? "" };
  const p = s && (db.prepare("SELECT p.naam, k.naam AS klant, p.user_id AS eigenaar FROM klant_projecten p JOIN klanten k ON k.id = p.klant_id WHERE p.id = ?").get(s.project_id) as Omit<Gedeeld, "id"> | undefined);
  return s && p ? { project: s.project_id, samen: { project: p.naam, klant: p.klant, van: getUser(p.eigenaar)?.name ?? "", stand: s.stand, reden: s.reden } } : {};
}
/** Voor het wijzigen of weghalen: uren met akkoord liggen vast, en de kopie haal je niet zomaar weg. */
export function magNog(urenId: string, weg = false) {
  const s = rijVan(urenId); if (s?.stand === "goed") throw fail(409, "Deze uren zijn goedgekeurd. Vraag om ze terug te geven als er iets niet klopt.");
  if (weg && kopieVan(urenId)) throw fail(409, "Deze uren schreef een collega. Geef ze terug als er iets niet klopt.");
}
/** Zet uren bij het project van een ander (of haalt ze daar weg met null). Wat je wijzigt, moet opnieuw nagekeken worden. */
export function zetSamen(me: number, urenId: string, projectId: string | null) {
  if (!projectId) { db.prepare("DELETE FROM uren_samen WHERE uren_id = ?").run(urenId); return; }
  db.prepare("INSERT INTO uren_samen (uren_id,user_id,project_id,gewijzigd) VALUES (?,?,?,?) ON CONFLICT(uren_id) DO UPDATE SET project_id=excluded.project_id, stand='open', reden='', gewijzigd=excluded.gewijzigd").run(urenId, me, projectId, Date.now());
  const p = gedeeldProject(me, projectId); if (!p) return;
  const zeg = (s: string) => vertaalBericht(taalVoor(p.eigenaar), s, { los: true });
  meld(p.eigenaar, "werk.samen", { titel: p.naam, tekst: zeg(`${getUser(me)?.name ?? "Iemand"} schreef uren. Kijk je ze na?`), vertaald: true, link: "werk", sleutel: `samen:${p.id}:${me}:${new Date().toISOString().slice(0, 10)}` });
}

interface Wacht { id: string; user_id: number; project_id: string; project: string; klant: string; dag: string; minuten: number; tekst: string; soort: UrenSoort | null }
const WACHT = `FROM uren_samen s JOIN uren u ON u.id = s.uren_id JOIN klant_projecten p ON p.id = s.project_id JOIN klanten k ON k.id = p.klant_id WHERE p.user_id = ? AND s.user_id != p.user_id AND s.stand = 'open'`;
export const wachtOpAkkoord = (me: number) => db.prepare(`SELECT COUNT(*) AS aantal, COALESCE(SUM(u.minuten),0) AS minuten ${WACHT}`).get(me) as { aantal: number; minuten: number };
/** Uren die je terugkreeg en nog niet aanpaste. */
export const teruggekregen = (me: number) => db.prepare("SELECT COUNT(*) FROM uren_samen WHERE user_id = ? AND stand = 'terug'").pluck().get(me) as number;

export function urenSamenRoutes(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (_req, reply) => { if (runtime.featureMissing(SAMEN_FEATURE)) return reply.code(503).header("Retry-After", "30").send({ error: "Je servers worden nog bijgewerkt. Samen uren schrijven kan zodra alle dataservers de nieuwste versie draaien." }); });
  type Id = { Params: { id: string } }; const uuid = { type: "string", pattern: "^[0-9a-f-]{36}$" };

  const team = (me: number, project: string) => {
    const leden = db.prepare("SELECT user_id AS id, tarief FROM project_team WHERE project_id = ? ORDER BY erbij, user_id").all(project) as { id: number; tarief: number | null }[], in_ = new Map(leden.map((l) => [l.id, l]));
    const uren = new Map((db.prepare("SELECT s.user_id AS id, SUM(u.minuten) AS n FROM uren_samen s JOIN uren u ON u.id = s.uren_id WHERE s.project_id = ? AND s.stand = 'goed' GROUP BY s.user_id").all(project) as { id: number; n: number }[]).map((r) => [r.id, r.n]));
    return { mensen: listUsers().filter((u) => u.id !== me && (u.status === "active" || in_.has(u.id))).map((u) => ({ id: u.id, naam: u.name, mee: in_.has(u.id), tarief: in_.get(u.id)?.tarief ?? null, minuten: uren.get(u.id) ?? 0, werk: onderdeelAan("werk", u.id) })),
      groepen: groepenVan(me).map((g) => ({ id: g.id, naam: g.naam, leden: ledenVan(g.id).map((l) => l.id).filter((id) => id !== me) })).filter((g) => g.leden.length) };
  };
  app.get<Id>("/api/projecten/:id/team", async (req) => team(uid(req), projectVan(uid(req), req.params.id).id));
  app.put<Id & { Body: { leden: { id: number; tarief?: number | null }[] } }>("/api/projecten/:id/team", { schema: { body: object({ leden: list(object({ id: integer(1), tarief: { type: ["integer", "null"], minimum: 0, maximum: 1_000_000 } }, ["id"]), 200) }, ["leden"]) } }, async (req) => {
    const me = uid(req), p = projectVan(me, req.params.id), mag = new Set(listUsers().filter((u) => u.status === "active" && u.id !== me).map((u) => u.id)), leden = new Map(req.body.leden.map((l) => [l.id, l.tarief ?? null]));
    const was = new Set(db.prepare("SELECT user_id FROM project_team WHERE project_id = ?").pluck().all(p.id) as number[]);
    for (const id of leden.keys()) if (!mag.has(id) && !was.has(id)) throw fail(400, "Deze persoon kan niet meeschrijven.");
    db.transaction(() => {
      for (const id of was) if (!leden.has(id)) { db.prepare("DELETE FROM project_team WHERE project_id = ? AND user_id = ?").run(p.id, id); db.prepare("UPDATE uren_klok SET project_id = NULL WHERE project_id = ? AND user_id = ?").run(p.id, id); }
      for (const [id, tarief] of leden) db.prepare("INSERT INTO project_team (project_id,user_id,tarief,erbij) VALUES (?,?,?,?) ON CONFLICT(project_id,user_id) DO UPDATE SET tarief=excluded.tarief").run(p.id, id, tarief, Date.now());
    })();
    for (const id of leden.keys()) if (!was.has(id)) meld(id, "werk.samen", { titel: p.naam, tekst: vertaalBericht(taalVoor(id), `Je kunt uren schrijven op dit project van ${getUser(me)?.name ?? "een ander"}.`, { los: true }), vertaald: true, link: onderdeelAan("werk", id) ? "werk/uren" : "instellingen/uitbreidingen", sleutel: `samen-erbij:${p.id}:${id}:${Date.now()}` });
    return team(me, p.id);
  });

  app.get("/api/uren/samen", async (req) => {
    const me = uid(req), rijen = db.prepare(`SELECT u.id, s.user_id, p.id AS project_id, p.naam AS project, k.naam AS klant, u.dag, u.minuten, u.tekst, (SELECT soort FROM uren_soort x WHERE x.uren_id = u.id) AS soort ${WACHT} ORDER BY k.naam COLLATE NOCASE, p.naam COLLATE NOCASE, s.user_id, u.dag, u.gemaakt LIMIT 500`).all(me) as Wacht[];
    return { items: rijen.map((r) => ({ id: r.id, wie: getUser(r.user_id)?.name ?? "", project: r.project, klant: r.klant, dag: r.dag, minuten: r.minuten, tekst: r.tekst, soort: r.soort ?? "werk" })) };
  });
  /** Akkoord, of terug met een reden. Ook uren met akkoord kunnen terug, zolang ze niet op een factuur staan. */
  app.post<{ Body: { ids: string[]; goed: boolean; reden?: string } }>("/api/uren/samen", { schema: { body: object({ ids: list(uuid, 500), goed: { type: "boolean" }, reden: string(500) }, ["ids", "goed"]) } }, async (req) => {
    const me = uid(req), { goed } = req.body, reden = (req.body.reden ?? "").trim(), nu = Date.now(), terug = new Map<number, string>(); let aantal = 0;
    db.transaction(() => {
      for (const id of new Set(req.body.ids)) {
        // `id` is de regel van de schrijver, of de kopie die bij jou staat.
        const s = rijVan(id) ?? kopieVan(id), p = s && (db.prepare("SELECT id, naam, user_id FROM klant_projecten WHERE id = ? AND user_id = ?").get(s.project_id, me) as { id: string; naam: string } | undefined);
        if (!s || !p || s.user_id === me) throw fail(404, "Deze uren bestaan niet meer");
        const zet = (stand: string, kopie: string | null) => db.prepare("UPDATE uren_samen SET stand = ?, reden = ?, kopie_id = ?, gewijzigd = ? WHERE uren_id = ?").run(stand, goed ? "" : reden, kopie, nu, s.uren_id);
        if (goed) {
          if (s.stand !== "open") continue; // al gedaan, of net teruggegeven
          const u = db.prepare("SELECT dag, minuten, tekst FROM uren WHERE id = ?").get(s.uren_id) as { dag: string; minuten: number; tekst: string }, soort = db.prepare("SELECT soort FROM uren_soort WHERE uren_id = ?").pluck().get(s.uren_id) as UrenSoort | undefined;
          const lid = db.prepare("SELECT tarief FROM project_team WHERE project_id = ? AND user_id = ?").pluck().get(p.id, s.user_id) as number | null | undefined;
          const k = voegUren(me, { project: p.id, dag: u.dag, minuten: u.minuten, tekst: u.tekst, soort }); if (lid != null) db.prepare("UPDATE uren SET tarief = ? WHERE id = ?").run(lid, k.id);
          zet("goed", k.id);
        } else {
          if (s.kopie_id) {
            if (db.prepare("SELECT 1 FROM uren WHERE id = ? AND gefactureerd IS NOT NULL").get(s.kopie_id)) throw fail(409, "Deze uren staan al op een factuur. Zet ze eerst weer open.");
            for (const t of ["uren_soort", "uren_dekking"]) db.prepare(`DELETE FROM ${t} WHERE uren_id = ?`).run(s.kopie_id); db.prepare("DELETE FROM uren WHERE id = ? AND user_id = ?").run(s.kopie_id, me);
          }
          zet("terug", null); terug.set(s.user_id, p.naam);
        }
        aantal++;
      }
    })();
    for (const [wie, project] of terug) meld(wie, "werk.samen", { titel: project, tekst: reden || vertaalBericht(taalVoor(wie), "Je uren zijn teruggegeven. Kijk ze nog eens na.", { los: true }), vertaald: true, link: "werk/uren", sleutel: `samen-terug:${wie}:${nu}` });
    return { ok: true, aantal };
  });
}
