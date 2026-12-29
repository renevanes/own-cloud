/**
 * Bewijs vastzetten bij een voorval (ISO 27001, 5.28). Een logboek wordt na een tijd opgeruimd, en dan is niet meer te zien wat er gebeurde. Daarom bewaart je cloud
 * bij elk voorval wat er in de dagen ervoor in de logboeken stond, met een controlegetal. Hij doet dat meteen als iemand het opschrijft, en nog eens als je dat vraagt.
 */
import crypto from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { FastifyInstance } from "fastify";
import { regels as logregels } from "../centraallog/routes.js";
import { requireOwner, uid } from "../auth.js";
import { alsBytes, alsTekst } from "../bytes.js";
import { db } from "../db.js";
import { HEET, lees } from "../rollen/logboek.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { getUser, OWNER_ID } from "../users.js";
import { DAG, eis, fout, type T } from "./basis.js";
import { houdTot, schrijfOp } from "./gedaan.js";
import { niveau } from "./zelf.js";

const DAGEN = 3, MEEST = 10, PER_LOG = 4000;
export interface Vast { id: string; voorval: string; at: number; van: number; naam: string; aantal: number; som: string }
const som = (inhoud: Buffer) => crypto.createHash("sha256").update(inhoud).digest("hex"), VELDEN = "id, voorval, at, van, naam, aantal, som";
export const vastgezet = (voorval?: string) => (voorval ? db.prepare(`SELECT ${VELDEN} FROM compliance_vastgezet WHERE voorval = ? ORDER BY at DESC, id`).all(voorval) : db.prepare(`SELECT ${VELDEN} FROM compliance_vastgezet ORDER BY at DESC, id`).all()) as Vast[];

/** Eén regel per gebeurtenis, van oud naar nieuw: het logboek van de cloud (wie deed wat, wie logde in) en dat van de servers. */
function verzamel(van: number, nu: number): string[] {
  const kort = (s: string) => s.replace(/\s+/g, " ").trim(), rij = (at: number, bron: string, tekst: string) => ({ at, tekst: `${new Date(at).toISOString()}\t${bron}\t${kort(tekst)}` });
  const cloud = lees({ aantal: PER_LOG }).regels.filter((r) => r.at >= van && r.at <= nu).map((r) => rij(r.at, "cloud", [r.wie, HEET[r.soort] ?? r.soort, r.over, r.detail, r.aantal > 1 && `${r.aantal} keer`].filter(Boolean).join(", ")));
  const servers = logregels({ welke: "alles", aantal: PER_LOG }, OWNER_ID, nu).regels.filter((r) => r.tot >= van && r.tot <= nu).map((r) => rij(r.tot, r.waar ?? "servers", `${r.niveau}: ${r.detail ?? r.tekst}${r.keer > 1 ? ` (${r.keer} keer)` : ""}`));
  return [...cloud, ...servers].sort((a, b) => a.at - b.at).map((r) => r.tekst);
}

/** Vanaf drie dagen voor het ontdekken tot nu. */
export function zetVast(voorval: string, ontdekt: number, door: number | undefined, nu = Date.now()): Vast {
  const van = Math.min(ontdekt, nu) - DAGEN * DAG, l = verzamel(van, nu), inhoud = Buffer.from(l.join("\n"), "utf8"), v: Vast = { id: crypto.randomUUID(), voorval, at: nu, van, naam: door === undefined ? "" : getUser(door)?.name ?? "", aantal: l.length, som: som(inhoud) };
  db.prepare("INSERT INTO compliance_vastgezet (id, voorval, at, van, naam, aantal, inhoud, som) VALUES (?,?,?,?,?,?,?,?)").run(v.id, voorval, nu, van, v.naam, v.aantal, alsTekst(gzipSync(inhoud)), v.som);
  schrijfOp(door === undefined ? "cloud" : "jij", "Bewijs vastgezet bij een voorval", `${l.length}`, door, nu); return v;
}
/** Meteen als een voorval wordt opgeschreven, tenzij de eigenaar bewijs zelf bijhoudt. Lukt het niet, dan staat het voorval er wel. */
export function bijNieuw(voorval: string, ontdekt: unknown, nu = Date.now()) {
  if (niveau("bewijs") !== "zelf") return;
  try { zetVast(voorval, typeof ontdekt === "number" ? ontdekt : nu, undefined, nu); } catch (e) { console.warn("Compliance: bewijs vastzetten lukte niet:", (e as Error).message); }
}
/** Zo lang een certificaat geldt, net als de rest van het bewijs. */
export const ruimVastOp = (nu: number) => void db.prepare("DELETE FROM compliance_vastgezet WHERE at < ?").run(houdTot(nu));
export function inhoudVan(id: string): { v: Vast; tekst: string; klopt: boolean } | null {
  const r = db.prepare("SELECT * FROM compliance_vastgezet WHERE id = ?").get(id) as (Vast & { inhoud: string | Buffer }) | undefined; if (!r) return null;
  let b = Buffer.alloc(0); try { b = gunzipSync(alsBytes(r.inhoud)); } catch { /* dan klopt het niet */ }
  const { inhoud: _i, ...v } = r; return { v, tekst: b.toString("utf8"), klopt: som(b) === r.som };
}

export function vastzetRoutes(app: FastifyInstance, voorval: (id: string) => Promise<{ waarden: { ontdekt?: unknown } } | undefined>) {
  type Id = { Params: { id: string } };
  app.get<Id>("/api/compliance/voorval/:id/bewijs", async (req) => ({ regels: vastgezet(req.params.id).map((v) => ({ ...v, klopt: !!inhoudVan(v.id)?.klopt })), meest: MEEST }));
  app.post<Id>("/api/compliance/voorval/:id/bewijs", { preHandler: requireOwner }, async (req) => {
    eis(); const { id } = req.params, r = await voorval(id); if (!r) throw fout(404, "Deze regel bestaat niet meer");
    if (vastgezet(id).length >= MEEST) throw fout(409, `Bij dit voorval is al ${MEEST} keer bewijs vastgezet`);
    zetVast(id, typeof r.waarden.ontdekt === "number" ? r.waarden.ontdekt : Date.now(), uid(req)); return { ok: true };
  });
  // Er staan namen in, dus alleen voor de eigenaar.
  app.get<Id>("/api/compliance/bewijs/:id", { preHandler: requireOwner }, async (req, reply) => {
    const r = inhoudVan(req.params.id), t: T = (s) => vertaalBericht(taalVan(req), s, { los: true }); if (!r) throw fout(404, "Dit bewijs is er niet meer");
    return reply.header("Content-Disposition", `attachment; filename="bewijs-${new Date(r.v.at).toISOString().slice(0, 10)}.txt"`).type("text/plain; charset=utf-8")
      .send([t("Logboeken rond een voorval"), [t("Van"), new Date(r.v.van).toISOString()].join(": "), [t("Tot"), new Date(r.v.at).toISOString()].join(": "), [t("Controlegetal"), "SHA-256", r.v.som].join(" "), t(r.klopt ? "Dit is niet gewijzigd sinds het werd vastgezet." : "Let op: dit is gewijzigd nadat het werd vastgezet."), "", r.tekst, ""].join("\n"));
  });
}
