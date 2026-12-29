/**
 * Zelfcontrole: de app op je telefoon loopt zelf na of alles echt werkt (web/features/zelfcontrole.js, en Zelfcontrole.java voor wat alleen de app kan).
 * De cloud helpt daar op twee manieren bij: hij zegt van je nieuwste foto's of ze hier staan, en hij bewaart de laatste uitslag van elke telefoon. Zo zie
 * je die ook op je computer.
 *
 * Een controle verandert nooit iets aan je gegevens en zet niets aan. In het logboek van de cloud komt alleen welke onderdelen niet goed zijn.
 */
import type { FastifyInstance } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { absData } from "../blobs.js";
import { noteer } from "../centraallog/vang.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { db } from "../db.js";
import { staatHier } from "../ingepakt.js";
import { toestelKort, toestelVan } from "../toestellen/index.js";
import { registreerVertrek } from "../vertrek/index.js";

const FEATURE = "zelfcontrole-v1";
FEATURES.push(FEATURE);
registreerVertrek({ id: "zelfcontrole", naam: "Zelfcontrole", tabellen: ["zelfcontroles"], eigen: true });

/** Wat er nagekeken wordt, met hoe het heet. Dezelfde lijst als DELEN in web/features/zelfcontrole.js. */
export const DELEN: Record<string, string> = { verbinding: "Verbinding", achtergrond: "Op de achtergrond", fotos: "Foto's", mail: "Mail", agenda: "Agenda", contacten: "Contacten", kopie: "Kopie op deze telefoon",
  meebeslissen: "Meebeslissen", offline: "Zonder internet", herstelblad: "Herstelblad", bijwerken: "Bijwerken van de app", meldingen: "Meldingen" };
/** goed; let = werkt, met iets om te weten; mis; uit = staat uit, dus niets na te kijken; doen = jij moet er iets voor doen; later = nog niet te zeggen. */
const STANDEN = ["goed", "let", "mis", "uit", "doen", "later"] as const;
export interface Deel { id: string; stand: (typeof STANDEN)[number]; /** Welke zin erbij hoort (ZINNEN in de webapp). */ code: string; op: number; n?: Record<string, number>; wat?: string[]; fout?: string }
export interface Uitslag { toestel: string; naam: string; versie: string; op: number; delen: Deel[]; dit: boolean }

const naam = { type: "string", pattern: "^[a-z-]{1,24}$" };
const deelSchema = object({ id: { type: "string", enum: Object.keys(DELEN) }, stand: { type: "string", enum: [...STANDEN] }, code: naam, op: integer(0),
  n: { type: "object", maxProperties: 12, propertyNames: { pattern: "^[a-zA-Z]{1,20}$" }, additionalProperties: { type: "number" } }, wat: list(naam, 12), fout: string(300) }, ["id", "stand", "code", "op"]);

/** Een server die de tabel nog niet heeft, laat gewoon niets zien. */
const kan = () => !runtime.featureMissing(FEATURE);

/** De laatste uitslag van elke telefoon van deze persoon, de nieuwste eerst. Een afgesloten toestel telt niet meer mee. */
export function uitslagenVan(userId: number, dit?: string): Uitslag[] {
  if (!kan()) return [];
  const rijen = db.prepare("SELECT toestel, versie, op, delen FROM zelfcontroles WHERE user_id = ? ORDER BY op DESC").all(userId) as { toestel: string; versie: string; op: number; delen: string }[];
  return rijen.flatMap((r) => { const t = toestelKort(r.toestel); return t ? [{ toestel: r.toestel, naam: t.naam, versie: r.versie, op: r.op, delen: JSON.parse(r.delen) as Deel[], dit: r.toestel === dit }] : []; });
}

/** Hoe het met een foto staat: hier en veilig, hier maar nog zonder tweede kopie, in de prullenbak, of niet hier. */
type Staat = "er" | "wacht" | "prullenbak" | "nee";

export function zelfcontroleRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/zelfcontrole", async (req) => ({ kan: kan(), uitslagen: uitslagenVan(uid(req), toestelVan(req)) }));

  /**
   * Staan deze bestanden (SHA-256) hier? `proef` is er een om terug te halen: komt hij byte voor byte hetzelfde terug, dan doet je cloud het echt.
   * Anders dan /api/photos/aanwezig zegt dit ook waaróm iets er niet is; dat antwoord blijft alleen wat veilig van de telefoon af mag.
   */
  app.post<{ Body: { sha256: string[] } }>("/api/zelfcontrole/fotos", { schema: { body: object({ sha256: list({ type: "string", pattern: "^[0-9a-f]{64}$" }, 100) }, ["sha256"]) } }, async (req) => {
    const rij = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='blob_queue'").get() ? "EXISTS (SELECT 1 FROM blob_queue q WHERE q.rel = photos.path)" : "0";
    const zoek = db.prepare(`SELECT id, path, size, deleted_at IS NOT NULL AS weg, ${rij} AS wacht FROM photos WHERE sha256 = ? AND user_id = ? ORDER BY weg LIMIT 1`);
    let proef: { id: string; nr: number } | null = null, klein = 30e6;
    const staat = req.body.sha256.map((s, nr): Staat => {
      const p = zoek.get(s, uid(req)) as { id: string; path: string; size: number; weg: number; wacht: number } | undefined;
      if (!p || (!runtime.enabled && !staatHier(absData(p.path)))) return "nee";
      if (p.weg) return "prullenbak";
      if (!p.wacht && p.size < klein) { proef = { id: String(p.id), nr }; klein = p.size; } // de kleinste: dan kost het bijna geen data
      return p.wacht ? "wacht" : "er";
    });
    return { staat, proef };
  });

  app.put<{ Body: { versie: string; delen: Deel[] } }>("/api/zelfcontrole", { schema: { body: object({ versie: string(40), delen: list(deelSchema, 20) }, ["versie", "delen"]) } }, async (req, reply) => {
    const toestel = toestelVan(req), nu = Date.now(), { versie, delen } = req.body;
    if (!kan()) return reply.code(409).send({ error: "Je servers worden nog bijgewerkt. De uitslag bewaren kan zodra ze allemaal de nieuwste versie draaien." });
    if (!toestel) return reply.code(409).send({ error: "Je cloud kent dit toestel nog niet. Sluit de app en open hem opnieuw." });
    const eerder = uitslagenVan(uid(req)).find((u) => u.toestel === toestel), mis = (l: Deel[]) => l.filter((d) => d.stand === "mis").map((d) => DELEN[d.id]).join(", ");
    db.prepare("INSERT INTO zelfcontroles (toestel,user_id,versie,op,delen) VALUES (?,?,?,?,?) ON CONFLICT(toestel) DO UPDATE SET user_id=excluded.user_id, versie=excluded.versie, op=excluded.op, delen=excluded.delen")
      .run(toestel, uid(req), versie, nu, JSON.stringify(delen));
    // Alleen als er iets veranderde: je loopt soms een paar keer achter elkaar alles na.
    if (mis(delen) !== (eerder ? mis(eerder.delen) : "")) noteer(mis(delen) ? "warn" : "info", "taak", mis(delen) ? `Zelfcontrole op een telefoon: niet goed bij ${mis(delen)}.` : "Zelfcontrole op een telefoon: wat eerder niet goed was, is nu in orde.");
    return { ok: true, op: nu };
  });
}
