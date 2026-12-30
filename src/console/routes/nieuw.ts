/** Na een inbraak: de nieuwe opslag klaarzetten voordat je cloud met nieuwe sleutels ergens anders begint (../nieuwesleutels.ts). Starten doet /api/verder. */
import { koppelaar, type StoreInput } from "../koppelen.js";
import { alsNieuw, concept } from "../nieuwesleutels.js";
import { begin, stand } from "../opslaglaten.js";
import * as sterk from "../sterk.js";
import type { Kluis, Routes } from "./basis.js";

export function nieuwRoutes(s: Routes, k: Kluis) {
  const net = async (reply: { code(n: number): { send(b: unknown): unknown } }, werk: () => unknown) => { try { return await werk(); } catch (e) { return reply.code(400).send({ error: (e as Error).message }); } };
  /** Wat er al klaarstaat. De sterke sleutel bewaren kan bij Instellingen; hier is er haast. */
  s.get("/api/verder/nieuw", (_req, reply) => net(reply, () => {
    const er = !!k.cfg().console.nieuweStart, c = alsNieuw(k.cfg()), { aanbod } = sterk.lijst(c); if (!er) k.bewaar();
    return { kan: false, aanbod, bezig: stand(), opslag: c.stores.map((x) => x.name) };
  }));
  s.post<{ Body: { id?: string; plek?: string; velden?: Record<string, unknown>; /** Alleen in tests met een cloud op deze computer. */ zelf?: StoreInput } }>("/api/verder/opslag", (req, reply) => net(reply, async () => {
    const b = req.body ?? {}, c = alsNieuw(k.cfg()), erbij = (d: ReturnType<typeof k.cfg>, st: (typeof c.stores)[number]) => { const n = concept(d); if (!n.stores.some((x) => x.name === st.name)) n.stores.push(st); k.bewaar(); };
    if (b.zelf && k.testmap) {
      const r = await koppelaar(k).addStore(b.zelf, c); if (!r.ok) throw new Error("De opslag werkt niet");
      erbij(k.cfg(), c.stores.find((x) => x.name === r.name)!); return { ok: true };
    }
    const a = sterk.kies(b.id ?? ""), { velden } = sterk.kiesVelden(c, a, b.velden);
    void begin(c, a, b.plek ?? "", false, velden, (st) => erbij(k.nu(), st), process.env.EIGEN_TEST_WACHT ? Number(process.env.EIGEN_TEST_WACHT) : undefined);
    return { ok: true };
  }));
}
