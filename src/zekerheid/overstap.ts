/** De vraag "Kan ik ook ergens anders verder?" op het scherm Back-uptests: de oefening met een proefcloud die van aanbieder wisselt (cluster/oefening/overstap.ts). */
import type { FastifyInstance } from "fastify";
import { getAdapter } from "../cluster/adapters.js";
import { ritme } from "../cluster/backupdoelen.js";
import { grens } from "../cluster/oefening/regie.js";
import { beginOverstap, kan, overstap, stopOverstap, uitslagenOverstap, volgendeOverstap, type FaseOverstap, type RijOverstap } from "../cluster/oefening/overstap.js";
import type { WaaromOverstap } from "../cluster/oefening/overstapkeuze.js";
import { place } from "../cluster/places.js";
import { clusterService } from "../cluster/routes.js";
import type { ClusterService } from "../cluster/service.js";

export interface OverstapNu {
  bezig: { fase: FaseOverstap; /** Waar hij nu is, en alle plekken waar hij langs gaat. */ nr: number; plekken: string[]; begin: number; tot: number; opslag: string | null } | null;
  /** Waarom het nu niet kan; null = het kan. */ waarom: WaaromOverstap | null; plekken: string[]; /** Waar hij zelf opslag laat maken; null = een tijdelijke map in een opslag van nu. */ opslag: string | null;
  /** Wat het ongeveer kost, in euro. */ prijs: number | null; grens: number; volgende: number | null; laatst: ({ at: number } & RijOverstap) | null; /** Voor het laatst helemaal goed. */ gelukt: number | null;
}
const naam = (id?: string) => (id ? getAdapter(id)?.name ?? id : null);

export async function overstapNu(svc: ClusterService): Promise<OverstapNu> {
  const s = overstap(svc), l = uitslagenOverstap(svc, 50), vast = { grens: grens(svc), volgende: volgendeOverstap(svc), laatst: l[0] ?? null, gelukt: l.find((x) => x.ok)?.at ?? null };
  if (s) {
    const plekken = s.route.map((r, i) => place(s.servers[i] ?? r[0]));
    return { ...vast, bezig: { fase: s.fase, nr: s.nr, plekken, begin: s.begin, tot: s.tot, opslag: s.map ? null : naam(s.nieuw?.aanbieder) }, waarom: "bezig", plekken, opslag: null, prijs: null };
  }
  const k = await kan(svc);
  return "waarom" in k ? { ...vast, bezig: null, waarom: k.waarom, plekken: [], opslag: null, prijs: k.prijs ?? null } : { ...vast, bezig: null, waarom: null, plekken: k.route.map((r) => place(r[0])), opslag: naam(k.opslag?.aanbieder), prijs: k.prijs };
}

/** Voor de rij op het scherm: hoe het ervoor staat, zonder iets op te zoeken. `at`: de laatste uitslag. */
export function overstapKort(svc: ClusterService, nu = Date.now()): { stand: "nooit" | "goed" | "mis" | "oud"; at: number | null; bezig: boolean } {
  const [l] = uitslagenOverstap(svc, 1), dagen = ritme(svc, "ramp");
  return { stand: !l ? "nooit" : !l.ok ? "mis" : dagen && nu - l.at > dagen * 1.5 * 864e5 ? "oud" : "goed", at: l?.at ?? null, bezig: !!overstap(svc) };
}

const nee = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });
const klaar = () => { const svc = clusterService(); if (!svc?.db) throw nee(400, "Deze cloud draait op één losse server. Daar zijn geen back-uptests."); return svc; };
/** Achter `requireOwner` (backuptests.ts). */
export function overstapRoutes(app: FastifyInstance) {
  app.get("/api/backuptests/overstap", async () => overstapNu(klaar()));
  app.post("/api/backuptests/overstap/nu", async () => {
    const waarom = await beginOverstap(klaar(), false);
    if (waarom) throw nee(409, waarom === "opslag" ? "Geen van je opslagplaatsen neemt nu iets aan. Probeer het later nog eens." : "De oefening kan nu niet beginnen. Bij de vraag zelf staat waarom.");
    return { ok: true };
  });
  app.post("/api/backuptests/overstap/stop", async () => { if (!stopOverstap(klaar())) throw nee(409, "Er loopt nu geen oefening."); return { ok: true }; });
}
