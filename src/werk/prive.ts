/**
 * Werk en privé uit elkaar. Welke agenda's privé zijn: die afspraken komen nooit in Werk (dossier, laatste contact, uren overnemen). Welk postvak
 * voor werk is, en of meldingen van je werk alleen onder werktijd komen (src/meldingen/werktijd.ts). Iedereen kiest dat voor zichzelf.
 */
import type { FastifyInstance } from "fastify";
import { integer, list, object } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { getSetting, setSetting } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { bewaarWerktijd, werktijd, type Werktijd } from "../meldingen/werktijd.js";
import { mijnPostvakken } from "../postvakken/toegang.js";
import { fail } from "./basis.js";

const sleutel = (me: number) => `werk-prive:${me}`;
export const priveAgendas = (me: number): Set<number> => { try { return new Set(JSON.parse(getSetting(sleutel(me)) ?? "[]") as number[]); } catch { return new Set(); } };
const stand = (me: number) => ({ aan: onderdeelAan("werk", me), agendas: [...priveAgendas(me)], ...werktijd(me) });
export function priveRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/werk-prive", async (req) => stand(uid(req)));
  const uur = { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" };
  app.put<{ Body: { postvak?: number | null; uren?: Partial<Werktijd["uren"]> } }>("/api/werk-prive", { schema: { body: object({ postvak: { type: ["integer", "null"], minimum: 1 },
    uren: object({ aan: { type: "boolean" }, van: uur, tot: uur, dagen: list(integer(0, 6), 7) }) }) } }, async (req) => {
    const me = uid(req), w = werktijd(me), { postvak, uren } = req.body;
    if (postvak && !mijnPostvakken(me).includes(postvak)) throw fail(404, "Dit postvak is er niet meer.");
    bewaarWerktijd(me, { postvak: postvak === undefined ? w.postvak : postvak, uren: { ...w.uren, ...uren } }); return stand(me);
  });
  app.put<{ Params: { id: number }; Body: { prive: boolean } }>("/api/werk-prive/:id", { schema: { params: object({ id: integer(1) }, ["id"]), body: object({ prive: { type: "boolean" } }, ["prive"]) } }, async (req) => {
    const me = uid(req), s = priveAgendas(me); if (req.body.prive) s.add(req.params.id); else s.delete(req.params.id);
    setSetting(sleutel(me), JSON.stringify([...s].slice(-200))); return stand(me);
  });
}
