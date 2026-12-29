/** Opslag laten maken met een sterke sleutel, en die sleutels bewaren of wissen. */
import { begin, stand, vergeet } from "../opslaglaten.js";
import * as sterk from "../sterk.js";
import type { Kluis, Routes } from "./basis.js";

export function sterkRoutes(s: Routes, k: Kluis) {
  s.get("/api/sterk", async () => ({ ...sterk.lijst(k.cfg()), bezig: stand() }));
  s.delete<{ Params: { id: string } }>("/api/sterk/:id", async (req, reply) => {
    try { sterk.wis(k.cfg(), req.params.id); k.save(); return { ok: true }; } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });
  s.post<{ Body: { id?: string; plek?: string; doel?: string; velden?: Record<string, unknown>; bewaren?: boolean } }>("/api/sterk/opslag", async (req, reply) => {
    const c = k.cfg(), b = req.body ?? {};
    try {
      const a = sterk.kies(b.id ?? ""), { velden, nieuw } = sterk.kiesVelden(c, a, b.velden);
      if (b.bewaren && nieuw && !c.console.herstel) throw new Error("Maak eerst een nieuw herstelblad. Alleen daarmee gaan je sterke sleutels open.");
      void begin(c, a, b.plek ?? "", b.doel === "werk", velden, (store) => {
        // Pas bewaren als hij het deed: een verkeerde sleutel hoort niet in je kluis.
        const d = k.nu();
        if (!d.stores.some((x) => x.name === store.name)) d.stores.push(store);
        if (b.bewaren && nieuw) sterk.bewaar(d, a.id, velden);
        k.save();
      }, process.env.EIGEN_TEST_WACHT ? Number(process.env.EIGEN_TEST_WACHT) : undefined);
      return { ok: true };
    } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });
  /** Gezien: de melding dat het klaar is of misging mag weg. */
  s.post("/api/sterk/gezien", async () => { vergeet(); return { ok: true }; });
}
