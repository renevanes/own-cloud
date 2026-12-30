/** Opslag laten maken, een back-up op slot zetten, back-ups nakijken en oude opruimen, en sterke sleutels bewaren of wissen. */
import { begin, stand, vergeet } from "../opslaglaten.js";
import { DIENST_URL } from "../extras.js";
import { pushAdminConfig } from "../gelijk.js";
import * as nakijken from "../nakijken.js";
import * as opruimen from "../opruimen.js";
import * as opslot from "../opslot.js";
import * as sterk from "../sterk.js";
import type { Kluis, Routes } from "./basis.js";

const WACHT = () => (process.env.EIGEN_TEST_WACHT ? Number(process.env.EIGEN_TEST_WACHT) : undefined);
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
      }, WACHT());
      return { ok: true };
    } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });
  /** Gezien: de melding dat het klaar is of misging mag weg. */
  s.post("/api/sterk/gezien", async () => { vergeet(); return { ok: true }; });

  // ── Een back-up die er al staat op slot ──
  s.get("/api/opslot", async () => {
    const c = k.cfg(), l = opslot.open(c), { kan, aanbod } = sterk.lijst(c);
    return { kan, bezig: opslot.stand(), open: l.map((x) => ({ aanbieder: aanbod.find((y) => y.id === x.a.id), namen: x.stores.map((y) => y.name), servers: x.servers })) };
  });
  s.post<{ Body: { id?: string; velden?: Record<string, unknown>; bewaren?: boolean } }>("/api/opslot", async (req, reply) => {
    const c = k.cfg(), b = req.body ?? {};
    try {
      const a = sterk.kies(b.id ?? ""), { velden, nieuw } = sterk.kiesVelden(c, a, b.velden);
      if (b.bewaren && nieuw && !c.console.herstel) throw new Error("Maak eerst een nieuw herstelblad. Alleen daarmee gaan je sterke sleutels open.");
      // De sleutel van je servers blijft wel de sterke sleutel. Bewaar je die niet, dan vult Beheer hem de volgende keer niet meer in.
      void opslot.begin(c, a.id, velden, { doorgeven: (d) => pushAdminConfig(d, DIENST_URL()), bewaar: (zet) => { const d = k.nu(); zet(d); if (b.bewaren && nieuw) sterk.bewaar(d, a.id, velden); k.save(); } }, WACHT());
      return { ok: true };
    } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });
  s.post("/api/opslot/gezien", async () => { opslot.vergeet(); return { ok: true }; });

  // ── Je back-ups nakijken van buiten je servers. `vanzelf`: Beheer begon er zelf aan. ──
  s.get("/api/nakijken", async () => { const c = k.nu(); return { bezig: nakijken.stand(), uitslag: c.console.nagekeken ?? null, opslot: opslot.open(c).length > 0 }; });
  s.post<{ Body: { vanzelf?: boolean } }>("/api/nakijken", async (req, reply) => {
    try {
      const c = k.cfg(); if (req.body?.vanzelf && !nakijken.kort(c)?.tijd) return { ok: true };
      void nakijken.begin(c, (zet) => { zet(k.nu()); k.bewaar(); }); return { ok: true };
    } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });
  s.post("/api/nakijken/bekend", async () => { nakijken.bekend(k.cfg()); k.bewaar(); return { ok: true }; });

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
