import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { db } from "./db.js";
import { requireAuth, uid } from "./auth.js";
import { integer, list, object, string } from "./apiContract.js";
import { runtime } from "./cluster/runtime.js";

/**
 * Foutlogboek: liep de app op je telefoon vast, dan stuurt hij dat (opgeschoond, zie Foutlogboek.java) naar je eigen
 * cloud. Iedereen ziet alleen de fouten van zijn eigen telefoons. Dezelfde fout komt maar één keer in de lijst, met
 * hoe vaak hij voorkwam. Hooguit MAX_ROWS meldingen per gebruiker, en niet langer dan KEEP_MS.
 */
export const FOUTEN_FEATURE = "fouten-v1";
export const MAX_ROWS = 200;
export const KEEP_MS = 90 * 864e5;
const SOORTEN = ["CRASH", "HANGT", "DRAAD", "SCHERM"];

const blocked = () => runtime.featuresBlocked() ?? (runtime.featureMissing(FOUTEN_FEATURE) ? "Je servers worden nog bijgewerkt. Het foutlogboek kan zodra alle dataservers de nieuwste versie draaien." : null);
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 32);

/** De eerste regel met inhoud, zonder het package ervoor: "NullPointerException: …". */
export function titel(tekst: string): string {
  const regel = tekst.split("\n").map((r) => r.trim()).find((r) => r && !r.startsWith("at ") && !r.startsWith("Draad: ")) ?? "Onbekende fout";
  return regel.replace(/^(?:[a-z][\w$]*\.)+(?=[A-Z])/, "").slice(0, 200);
}

/** Zelfde soort, zelfde fout en zelfde plek in de code = dezelfde groep; getallen en regelnummers tellen niet mee. */
export function groep(soort: string, tekst: string): string {
  const plek = tekst.split("\n").filter((r) => /^\s*at /.test(r)).slice(0, 3).map((r) => r.trim().replace(/[:\d]+\)?$/, "")).join("|");
  return sha(`${soort}|${titel(tekst).replace(/\d+/g, "#")}|${plek}`);
}

interface Fout { soort: string; at: number; versie: string; tekst: string }
interface Row { id: string; device: string; android: string; version: string; soort: string; text: string; groep: string; at: number; seen: number }

function overzicht(userId: number) {
  const rows = db.prepare("SELECT id,device,android,version,soort,text,groep,at,seen FROM app_errors WHERE user_id = ? ORDER BY at DESC, id").all(userId) as Row[];
  const groepen = new Map<string, { id: string; soort: string; titel: string; aantal: number; nieuw: number; laatst: number; versie: string; toestel: string; android: string; tekst: string }>();
  for (const r of rows) {
    const g = groepen.get(r.groep);
    if (g) { g.aantal++; g.nieuw += r.seen ? 0 : 1; }
    else groepen.set(r.groep, { id: r.groep, soort: r.soort, titel: titel(r.text), aantal: 1, nieuw: r.seen ? 0 : 1, laatst: r.at, versie: r.version, toestel: r.device, android: r.android, tekst: r.text });
  }
  return { fouten: [...groepen.values()], nieuw: rows.filter((r) => !r.seen).length, bewaarDagen: KEEP_MS / 864e5 };
}

export function foutenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/fouten", async (req) => overzicht(uid(req)));

  app.post<{ Body: { toestel?: string; android?: string; fouten: Fout[] } }>("/api/fouten", {
    bodyLimit: 1024 * 1024,
    schema: { body: object({ toestel: string(120), android: string(20),
      fouten: list(object({ soort: { enum: SOORTEN }, at: integer(), versie: string(40), tekst: { ...string(10_000), minLength: 1 } }, ["soort", "at", "versie", "tekst"]), 50) }, ["fouten"]) },
  }, async (req, reply) => {
    const why = blocked();
    if (why) return reply.code(409).send({ error: why });
    const me = uid(req), now = Date.now(), toestel = req.body.toestel?.trim() || "Telefoon", android = req.body.android ?? "";
    let nieuw = 0;
    db.transaction(() => {
      // Zelfde melding nog een keer (antwoord kwam niet aan): zelfde id, dus geen dubbele.
      const put = db.prepare("INSERT OR IGNORE INTO app_errors (id,user_id,device,android,version,soort,text,groep,at,received,seen) VALUES (?,?,?,?,?,?,?,?,?,?,0)");
      for (const f of req.body.fouten) {
        const at = Math.min(f.at, now);
        if (at < now - KEEP_MS) continue;
        nieuw += put.run(sha(`${me}|${toestel}|${f.at}|${f.soort}|${f.tekst}`), me, toestel, android, f.versie, f.soort, f.tekst, groep(f.soort, f.tekst), at, now).changes;
      }
      db.prepare("DELETE FROM app_errors WHERE user_id = ? AND at < ?").run(me, now - KEEP_MS);
      db.prepare("DELETE FROM app_errors WHERE user_id = ? AND id NOT IN (SELECT id FROM app_errors WHERE user_id = ? ORDER BY at DESC, id LIMIT ?)").run(me, me, MAX_ROWS);
    })();
    return { ok: true, nieuw };
  });

  app.post("/api/fouten/gezien", async (req) => {
    db.prepare("UPDATE app_errors SET seen = 1 WHERE user_id = ? AND seen = 0").run(uid(req));
    return { ok: true };
  });

  app.delete("/api/fouten", async (req) => {
    db.prepare("DELETE FROM app_errors WHERE user_id = ?").run(uid(req));
    return overzicht(uid(req));
  });
  app.delete<{ Params: { id: string } }>("/api/fouten/:id", async (req, reply) => {
    const r = db.prepare("DELETE FROM app_errors WHERE user_id = ? AND groep = ?").run(uid(req), req.params.id);
    if (!r.changes) return reply.code(404).send({ error: "Niet gevonden" });
    return overzicht(uid(req));
  });
}
