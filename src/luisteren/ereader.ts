import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { db } from "../db.js";
import { registreerVertrek } from "../vertrek/index.js";
import { deelSetup, fail, luisterDeel } from "./basis.js";
import { alsBytes, alsTekst } from "../bytes.js";

/** E-reader: de epub-boeken uit Bestanden lezen. Hier staan alleen je plek, bladwijzers en markeringen; het boek opent op je eigen toestel. */
export const EREADER_FEATURE = "ereader-v1";
luisterDeel("ereader", "E-reader", "Je eigen boeken (epub) lezen en laten voorlezen, op elk toestel verder waar je was.", "boek",
  ["Boeken uit Bestanden openen", "Laten voorlezen", "Bladwijzers en markeringen zetten"], "Je boeken staan in Bestanden, in je eigen cloud.", "bestanden");
registreerVertrek({ id: "ereader", naam: "E-reader", eigen: true, tabellen: ["ereader_merken", "ereader_boeken"] });

const MAX_KAFT = 80_000, MAX_MERKEN = 5000;
interface Boek { id: number; name: string; size: number; sha256: string; updated: number; titel: string | null; maker: string | null; kaft: number; hoofdstuk: number | null; teken: number | null; deel: number | null; klaar: number | null; gelezen: number | null }
const KIES = `SELECT f.id, f.name, f.size, f.sha256, f.updated, b.titel, b.maker, b.kaft IS NOT NULL AS kaft, b.hoofdstuk, b.teken, b.deel, b.klaar, b.gelezen
  FROM files f LEFT JOIN ereader_boeken b ON b.user_id = f.user_id AND b.sha256 = f.sha256 WHERE f.user_id = ? AND f.is_folder = 0 AND f.deleted_at IS NULL AND f.sha256 IS NOT NULL AND f.name LIKE '%.epub'`;
const toon = (b: Boek) => ({
  id: b.id, naam: b.name, grootte: b.size, gewijzigd: b.updated, titel: b.titel || b.name.replace(/\.epub$/i, "").replaceAll("_", " "), maker: b.maker ?? "", bekend: !!b.titel, kaft: b.kaft ? `/api/ereader/${b.id}/kaft?v=${b.sha256.slice(0, 12)}` : "",
  hoofdstuk: b.hoofdstuk ?? 0, teken: b.teken ?? 0, deel: b.deel ?? 0, klaar: !!b.klaar, gelezen: b.gelezen ?? 0,
});
const mijn = (me: number, id: unknown) => { const b = db.prepare(`${KIES} AND f.id = ?`).get(me, id) as Boek | undefined; if (!b) throw fail(404, "Dit boek staat niet meer in Bestanden"); return b; };
const merken = (me: number, sha: string) => db.prepare("SELECT id, hoofdstuk, van, tot, tekst, notitie, gemaakt FROM ereader_merken WHERE user_id = ? AND sha256 = ? ORDER BY hoofdstuk, van, id").all(me, sha);

const nummers = { params: object({ id: integer(1) }) }, plaats = { hoofdstuk: integer(0, 10_000), teken: integer(0, 100_000_000) };
export function ereaderRoutes(app: FastifyInstance) {
  deelSetup(app, "ereader", EREADER_FEATURE);

  app.get("/api/ereader", async (req) => ({ boeken: (db.prepare(`${KIES} GROUP BY f.sha256 ORDER BY COALESCE(b.gelezen, 0) DESC, f.created DESC, f.id DESC LIMIT 5000`).all(uid(req)) as Boek[]).map(toon) }));
  app.get<{ Params: { id: string } }>("/api/ereader/:id", { schema: nummers }, async (req) => { const me = uid(req), b = mijn(me, req.params.id); return { ...toon(b), merken: merken(me, b.sha256) }; });
  /** Titel, schrijver en kaft: die leest je toestel uit het boek als het de eerste keer open gaat. */
  app.put<{ Params: { id: string }; Body: { titel: string; maker?: string; kaft?: string } }>("/api/ereader/:id", { schema: { ...nummers, body: object({ titel: string(300), maker: string(300), kaft: string(120_000) }, ["titel"]) } }, async (req) => {
    const me = uid(req), b = mijn(me, req.params.id), kaft = req.body.kaft ? Buffer.from(req.body.kaft, "base64") : null;
    if (kaft && (kaft.length > MAX_KAFT || kaft.readUIntBE(0, 3) !== 0xffd8ff)) throw fail(400, "Deze kaft kan niet bewaard worden");
    db.prepare("INSERT INTO ereader_boeken (user_id, sha256, titel, maker, kaft) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET titel = excluded.titel, maker = excluded.maker, kaft = COALESCE(excluded.kaft, kaft)").run(me, b.sha256, req.body.titel.trim(), (req.body.maker ?? "").trim(), kaft && alsTekst(kaft));
    return toon(mijn(me, b.id));
  });
  app.get<{ Params: { id: string } }>("/api/ereader/:id/kaft", { schema: { ...nummers, querystring: object({ v: string(64) }) } }, async (req, reply) => {
    const me = uid(req), kaft = db.prepare("SELECT kaft FROM ereader_boeken WHERE user_id = ? AND sha256 = ?").pluck().get(me, mijn(me, req.params.id).sha256) as string | Buffer | null | undefined;
    if (!kaft) throw fail(404, "Dit boek heeft geen kaft");
    return reply.type("image/jpeg").header("Cache-Control", "private, max-age=2592000").send(alsBytes(kaft));
  });
  /** Waar je bent. `op` is wanneer je daar las: een toestel dat later weer verbinding krijgt, zet je dan niet terug. */
  app.put<{ Params: { id: string }; Body: { hoofdstuk: number; teken: number; deel: number; klaar?: boolean; op?: number } }>("/api/ereader/:id/plek", {
    schema: { ...nummers, body: object({ ...plaats, deel: { type: "number", minimum: 0, maximum: 1 }, klaar: { type: "boolean" }, op: integer(0) }, ["hoofdstuk", "teken", "deel"]) },
  }, async (req) => {
    const me = uid(req), b = mijn(me, req.params.id), p = req.body, op = Math.min(p.op ?? Date.now(), Date.now());
    if (op >= (b.gelezen ?? 0)) db.prepare("INSERT INTO ereader_boeken (user_id, sha256, hoofdstuk, teken, deel, klaar, gelezen) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET hoofdstuk = excluded.hoofdstuk, teken = excluded.teken, deel = excluded.deel, klaar = excluded.klaar, gelezen = excluded.gelezen").run(me, b.sha256, p.hoofdstuk, p.teken, p.deel, Number(p.klaar ?? false), op);
    return toon(mijn(me, b.id));
  });
  app.post<{ Params: { id: string }; Body: { hoofdstuk: number; van: number; tot: number; tekst?: string; notitie?: string } }>("/api/ereader/:id/merken", {
    schema: { ...nummers, body: object({ hoofdstuk: plaats.hoofdstuk, van: plaats.teken, tot: plaats.teken, tekst: string(2000), notitie: string(5000) }, ["hoofdstuk", "van", "tot"]) },
  }, async (req) => {
    const me = uid(req), b = mijn(me, req.params.id), m = req.body; if (m.tot < m.van) throw fail(400, "Deze plek in het boek klopt niet");
    if ((db.prepare("SELECT COUNT(*) FROM ereader_merken WHERE user_id = ? AND sha256 = ?").pluck().get(me, b.sha256) as number) >= MAX_MERKEN) throw fail(400, "Dit boek heeft al heel veel markeringen. Haal er eerst een paar weg.");
    db.prepare("INSERT INTO ereader_merken (user_id, sha256, hoofdstuk, van, tot, tekst, notitie, gemaakt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(me, b.sha256, m.hoofdstuk, m.van, m.tot, m.tekst ?? "", m.notitie ?? "", Date.now());
    return { merken: merken(me, b.sha256) };
  });
  const merk = (me: number, id: unknown) => { const m = db.prepare("SELECT id, sha256 FROM ereader_merken WHERE id = ? AND user_id = ?").get(id, me) as { id: number; sha256: string } | undefined; if (!m) throw fail(404, "Deze markering is er niet meer"); return m; };
  app.patch<{ Params: { id: string }; Body: { notitie: string } }>("/api/ereader/merken/:id", { schema: { ...nummers, body: object({ notitie: string(5000) }, ["notitie"]) } }, async (req) => { const me = uid(req), m = merk(me, req.params.id); db.prepare("UPDATE ereader_merken SET notitie = ? WHERE id = ?").run(req.body.notitie, m.id); return { merken: merken(me, m.sha256) }; });
  app.delete<{ Params: { id: string } }>("/api/ereader/merken/:id", { schema: nummers }, async (req) => { const me = uid(req), m = merk(me, req.params.id); db.prepare("DELETE FROM ereader_merken WHERE id = ?").run(m.id); return { merken: merken(me, m.sha256) }; });
}
