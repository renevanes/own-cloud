/** Het herstelblad: afdrukken, en een nieuw blad maken dat het oude vervangt. */
import { herstelblad } from "../herstelblad.js";
import { leesBladCode, metNieuw, neemNieuw, noteerBlad, proefBlad, zetKlaar } from "../herstelsleutel.js";
import type { Kluis, Routes } from "./basis.js";
import { keyCheckCode, keyGroups, normGroup } from "./sleutel.js";

export function bladRoutes(s: Routes, k: Kluis) {
  /** Wie dit opvraagt drukt het af: dan weten we welke sleutel en welke opslag erop staan. */
  s.get("/api/herstelblad", async () => {
    const html = herstelblad(k.cfg(), false);
    noteerBlad(k.cfg()); k.save();
    return { html };
  });

  /** Haalt het blad dat je hebt echt alles terug? Met de gescande code, of met de overgetypte sleutel. */
  s.post<{ Body: { blad?: string; sleutel?: string } }>("/api/blad/proef", async (req, reply) => {
    let wat: { sleutel: string; stores?: ReturnType<typeof leesBladCode>["stores"] };
    try { wat = req.body?.blad ? leesBladCode(req.body.blad) : { sleutel: normGroup(String(req.body?.sleutel ?? "").replace(/-/g, "")) }; } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    if (!/^[0-9a-f]{64}$/.test(wat.sleutel)) return reply.code(400).send({ error: "Dit is geen herstelsleutel. Hij bestaat uit 8 groepen van 8 tekens." });
    const c = k.cfg(), voor = JSON.stringify(c.console), r = await proefBlad(c, wat.sleutel, wat.stores);
    if (r.stand !== "mis") { c.console.keyConfirmed = true; delete c.console.keyCheckLater; delete c.console.keyAsk; }
    if (JSON.stringify(c.console) !== voor) k.save();
    return r;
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
