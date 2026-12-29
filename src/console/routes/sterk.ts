/** Opslag laten maken en oude back-ups opruimen met een sterke sleutel, en die sleutels bewaren of wissen. */
import { begin, stand, vergeet } from "../opslaglaten.js";
import * as opruimen from "../opruimen.js";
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

  // ── Oude back-ups opruimen waar je cloud het niet mag ──
  s.get("/api/opruimen", async () => {
    const c = k.cfg(), w = opruimen.waar(c), { kan, aanbod } = sterk.lijst(c);
    return { kan, namen: w?.stores.map((x) => x.name) ?? [], aanbieder: aanbod.find((x) => x.id === w?.a.id) ?? null, nu: opruimen.stand() };
  });
  s.post("/api/opruimen/kijk", async (_req, reply) => {
    try { void opruimen.kijk(k.cfg()); return { ok: true }; } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });
  s.post<{ Body: { velden?: Record<string, unknown>; bewaren?: boolean } }>("/api/opruimen", async (req, reply) => {
    const c = k.cfg(), b = req.body ?? {};
    try {
      const w = opruimen.waar(c); if (!w) throw new Error("Er is geen back-up waar je cloud zelf niets mag weghalen.");
      const { velden, nieuw } = sterk.kiesVelden(c, w.a, b.velden);
      if (b.bewaren && nieuw && !c.console.herstel) throw new Error("Maak eerst een nieuw herstelblad. Alleen daarmee gaan je sterke sleutels open.");
      void opruimen.ruim(c, velden, () => { if (b.bewaren && nieuw) { sterk.bewaar(k.nu(), w.a.id, velden); k.save(); } });
      return { ok: true };
    } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });
  s.post("/api/opruimen/gezien", async () => { opruimen.vergeet(); return { ok: true }; });
}
