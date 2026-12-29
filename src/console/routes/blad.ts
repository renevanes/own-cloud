/** Het herstelblad: afdrukken, en een nieuw blad maken dat het oude vervangt. */
import { herstelblad } from "../herstelblad.js";
import { metNieuw, neemNieuw, noteerBlad, zetKlaar } from "../herstelsleutel.js";
import type { Kluis, Routes } from "./basis.js";
import { keyCheckCode, keyGroups, normGroup } from "./sleutel.js";

export function bladRoutes(s: Routes, k: Kluis) {
  /** Wie dit opvraagt drukt het af: dan weten we welke sleutel en welke opslag erop staan. */
  s.get("/api/herstelblad", async () => {
    const html = herstelblad(k.cfg(), false);
    noteerBlad(k.cfg()); k.save();
    return { html };
  });

  // ── Een nieuw blad ── Eerst klaarzetten en afdrukken; het oude geldt tot je een groep van het nieuwe hebt overgetypt.
  s.post("/api/blad/nieuw", async () => {
    const n = zetKlaar(k.cfg()), c = metNieuw(k.cfg());
    k.bewaar();
    return { groups: keyGroups(c), check: keyCheckCode(c), ask: n.vraag };
  });
  s.get("/api/blad/nieuw", async (_req, reply) => {
    if (!k.cfg().console.herstelNieuw) return reply.code(404).send({ error: "Begin opnieuw met een nieuw blad" });
    const c = metNieuw(k.cfg()), html = herstelblad(c, false);
    noteerBlad(c); k.bewaar();
    return { html };
  });
  s.post<{ Body: { value?: string } }>("/api/blad/klaar", async (req, reply) => {
    const n = k.cfg().console.herstelNieuw;
    if (!n) return reply.code(404).send({ error: "Begin opnieuw met een nieuw blad" });
    if (normGroup(req.body?.value) !== keyGroups(metNieuw(k.cfg()))[n.vraag - 1]) return reply.code(400).send({ error: `Dat is niet groep ${n.vraag}. Kijk nog eens op je nieuwe blad.` });
    neemNieuw(k.cfg()); k.save();
    return { ok: true };
  });
}
