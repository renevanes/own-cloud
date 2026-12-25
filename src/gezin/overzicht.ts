/** Wat er vandaag thuis speelt (voor het scherm Vandaag), en voor ouders: hoeveel ruimte ieder gebruikt en wat dat kost. */
import type { FastifyInstance } from "fastify";
import { db } from "../db.js";
import { gebruikersZien, kostenPerPersoon } from "../kosten.js";
import { heeftRecht } from "../rollen/index.js";
import { OWNER_ID, storageUsage } from "../users.js";
import { dagVan, gezinSetup, ouder, thuisVan } from "./basis.js";
import { week } from "./eten.js";
import { openVragen } from "./kinderen.js";
import { klusjesOp } from "./klusjes.js";

export function overzichtRoutes(app: FastifyInstance) {
  gezinSetup(app);
  /** Alleen je eigen klusjes en die van niemand in het bijzonder; `wacht` en `vragen` zijn voor ouders. */
  app.get("/api/gezin/vandaag", async (req) => {
    const t = thuisVan(req), dag = dagVan();
    if (!t) return { gezin: null };
    return {
      gezin: { id: t.id, naam: t.naam }, dag, eten: week(t.id, dag, 1)[0].naam, klusjes: klusjesOp(t, dag).filter((k) => !k.klaar && (k.wie === null || k.wie === t.ik)).map((k) => ({ id: k.id, naam: k.naam })),
      wacht: t.ouder ? db.prepare("SELECT COUNT(*) FROM klus_gedaan WHERE user_id=? AND goed=0").pluck().get(t.id) as number : 0, vragen: openVragen(t),
    };
  });
  /** Een ouder ziet zichzelf en de kinderen, niet wat een andere volwassene gebruikt; de eigenaar van de cloud ziet dat bij Gebruikers toch al. */
  app.get("/api/gezin/ruimte", async (req) => {
    const t = ouder(req), wie = t.leden.filter((l) => t.ik === OWNER_ID || l.id === t.ik || !l.ouder), ruimte = storageUsage();
    const kosten = heeftRecht(t.ik, "kosten") || gebruikersZien() ? await kostenPerPersoon() : null;
    return { mensen: wie.map((l) => { const r = ruimte.get(l.id); return { id: l.id, naam: l.naam, mail: r?.mail ?? 0, fotos: r?.photos ?? 0, bestanden: r?.files ?? 0, bytes: r?.total ?? 0, bedrag: kosten?.bedrag.get(l.id) ?? null }; }), compleet: kosten?.compleet ?? true };
  });
}
