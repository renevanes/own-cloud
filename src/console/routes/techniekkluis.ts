/** Wat de beperkte kluis van het technisch beheer in Beheer kan: kijken, en een server opnieuw starten. */
import { herstartServer, isTechniekKluis, techniekStand } from "../techniekkluis.js";
import type { Kluis, Routes } from "./basis.js";

export function techniekKluisConsoleRoutes(s: Routes, k: Kluis) {
  const eis = () => { if (!isTechniekKluis(k.cfg())) throw Object.assign(new Error("Deze kluis is niet van het technisch beheer."), { statusCode: 403 }); };

  s.get("/api/techniek-kluis", async (_req, reply) => {
    try { eis(); return await techniekStand(k.cfg()); } catch (e) { return reply.code((e as { statusCode?: number }).statusCode ?? 400).send({ error: (e as Error).message, weg: !!(e as { weg?: boolean }).weg }); }
  });
  s.post<{ Body: { id?: string } }>("/api/techniek-kluis/herstart", async (req, reply) => {
    try { eis(); return await herstartServer(k.cfg(), String(req.body?.id ?? "")); } catch (e) { return reply.code((e as { statusCode?: number }).statusCode ?? 400).send({ error: (e as Error).message, weg: !!(e as { weg?: boolean }).weg }); }
  });
}
