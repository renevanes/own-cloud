/** Overstappen naar een andere aanbieder of naar zelf beheren (../overstap.ts doet het werk, op de achtergrond). */
import { koppelaar } from "../koppelen.js";
import * as overstap from "../overstap.js";
import { startLaunch } from "../starten.js";
import type { Kluis, Routes } from "./basis.js";

export function overstapRoutes(s: Routes, k: Kluis) {
  const { addStore, linkProvider, choosePreset } = koppelaar(k);
  const deps: overstap.Deps = {
    cfg: k.cfg, save: k.save, saveVault: k.bewaar, addStore, linkProvider, choosePreset,
    localKit: (kit, orderId) => k.pakket?.(kit, orderId) ?? kit,
    launch: async (c, first, term, adminOverride) => {
      await startLaunch(k, c, first, term, adminOverride);
      return { clusterUrl: c.console.firstLaunch!.clusterUrl! };
    },
  };
  /** Doet `f` en zet dan de kluis weg; een fout komt als tekst op het scherm. */
  const op = <B>(pad: string, f: (b: B) => unknown, bewaar?: () => void) => s.post<{ Body: B }>(pad, async (req, reply) => {
    try { const r = await f(req.body ?? ({} as B)); bewaar?.(); return r; } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });

  s.get("/api/overstap", async () => {
    const c = k.cfg();
    if (await overstap.refresh(c).catch(() => false)) k.bewaar();
    overstap.ensureRunning(deps);
    return overstap.view(c);
  });
  op<{ naar?: string }>("/api/overstap/start", (b) => overstap.start(k.cfg(), b.naar ?? ""), k.save);
  op<{ email?: string }>("/api/overstap/login", (b) => overstap.login(k.cfg(), b.email ?? ""), k.bewaar);
  op<{ code?: string }>("/api/overstap/verify", (b) => overstap.verify(k.cfg(), b.code ?? ""), k.bewaar);
  op<Parameters<typeof overstap.order>[1]>("/api/overstap/order", (b) => overstap.order(k.cfg(), b), k.bewaar);
  op("/api/overstap/betalen", () => overstap.betalen(k.cfg()), k.bewaar);
  op<Parameters<typeof overstap.zelf>[1]>("/api/overstap/zelf", (b) => overstap.zelf(k.cfg(), b), k.bewaar);
  op<{ confirm?: boolean }>("/api/overstap/nu", (b) => overstap.overzetten(deps, b.confirm));
  op("/api/overstap/terug", () => overstap.terug(deps));
  op("/api/overstap/stoppen", () => overstap.stoppen(deps));
}
