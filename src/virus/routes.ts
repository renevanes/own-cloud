/** Het scherm Virusscanner, voor de eigenaar: hoe er gescand wordt, wat er op slot staat, en alles een keer nakijken. */
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { requireOwner } from "../auth.js";
import { db } from "../db.js";
import { getUser, OWNER_ID } from "../users.js";
import { metClamav } from "./bij.js";
import { bron, draait, kanNiet, lijst, NODIG_MB } from "./clamav.js";
import { alles, begin, plekken, wachtOp } from "./ronde.js";
import { eis, keuze, OP_SLOT_SQL, zetKeuze, type Keuze, type Vondst } from "./stand.js";

const GB = (mb: number) => Math.round(mb / 102.4) / 10;
/** Van een ander ziet de eigenaar alleen bij wie het staat, niet hoe het bestand heet of in welke mail het zit. */
function waar(sha: string) {
  const alle = plekken(sha), mijn = alle.filter((p) => p.user_id === OWNER_ID);
  return { naam: mijn[0]?.naam ?? null, mail: mijn.find((p) => p.mail !== null)?.mail ?? null, bij: [...new Set(alle.filter((p) => p.user_id !== OWNER_ID).map((p) => getUser(p.user_id)?.name ?? ""))].filter(Boolean).slice(0, 5) };
}
export function virusRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);
  app.get("/api/virusscanner", async () => {
    const a = alles(), l = lijst(), clamav = metClamav(), rijen = db.prepare(`SELECT * FROM virus_vondst WHERE ${OP_SLOT_SQL} ORDER BY at DESC, sha LIMIT 100`).all() as Vondst[];
    return {
      ...keuze(), clamav, kanNiet: kanNiet(), geheugen: GB(bron.geheugen().totaal), nodig: Math.ceil(GB(NODIG_MB)), draait: draait(), lijst: l.at, lijstFout: clamav ? l.fout : null, wacht: clamav ? wachtOp() : null,
      nog: db.prepare("SELECT COUNT(*) FROM virus_wacht").pluck().get(), letop: db.prepare(`SELECT COUNT(*) FROM virus_vondst WHERE NOT ${OP_SLOT_SQL}`).pluck().get(),
      alles: a && { gezien: a.gezien, klaar: a.klaar }, vondsten: rijen.map((v) => ({ id: v.sha, soort: v.soort, virus: v.naam, at: v.at, vrij: v.vrij, ...waar(v.sha) })).filter((v) => v.naam !== null || v.bij.length),
    };
  });
  app.put<{ Body: Partial<Keuze> }>("/api/virusscanner", { schema: { body: object({ hoe: { enum: ["vanzelf", "licht", "uit"] } }, ["hoe"]) } }, async (req) => { eis(); zetKeuze({ hoe: req.body.hoe }); return { ok: true }; });
  app.post("/api/virusscanner/alles", async (_req, reply) => { eis(); if (keuze().hoe === "uit") return reply.code(409).send({ error: "Zet de virusscanner eerst aan" }); begin(); return { ok: true }; });
  /** Van het slot halen, of er weer op doen. */
  app.post<{ Params: { sha: string }; Body: { vrij: boolean } }>("/api/virusscanner/:sha/vrij", { schema: { params: object({ sha: string(64) }, ["sha"]), body: object({ vrij: { type: "boolean" } }, ["vrij"]) } }, async (req, reply) => {
    eis();
    const r = db.prepare("UPDATE virus_vondst SET vrij=?, vrij_door=? WHERE sha=?").run(req.body.vrij ? Date.now() : null, req.body.vrij ? OWNER_ID : null, req.params.sha);
    return r.changes ? { ok: true } : reply.code(404).send({ error: "Dit bestand staat niet meer in de lijst" });
  });
}
/** Wat nergens meer staat, hoeft ook niet in de lijst. Een melding van een virus blijft 30 dagen, zodat hetzelfde bestand niet nog eens door hoeft. */
export function ruimVondsten(now = Date.now()) {
  for (const sha of db.prepare("SELECT sha FROM virus_vondst WHERE at<? ORDER BY at LIMIT 2000").pluck().all(now - 30 * 864e5) as string[])
    if (!db.prepare("SELECT 1 FROM attachments WHERE path=? UNION ALL SELECT 1 FROM files WHERE path=? UNION ALL SELECT 1 FROM file_versions WHERE path=? LIMIT 1").get(`mail/attachments/${sha.slice(0, 2)}/${sha}`, `files/${sha.slice(0, 2)}/${sha}`, `files/${sha.slice(0, 2)}/${sha}`)) db.prepare("DELETE FROM virus_vondst WHERE sha=?").run(sha);
}
