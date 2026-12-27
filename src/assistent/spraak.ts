/**
 * Praten met de assistent: je ingesproken vraag wordt op deze server tekst, met hetzelfde spraakprogramma en model als Gesprekken
 * uitschrijven (spraak/). Het geluid blijft in het geheugen, komt niet op schijf en gaat naar niemand anders. In de app kan de telefoon het
 * ook zelf (AiSpraak.java).
 */
import os from "node:os";
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { object } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { kanHier, verstaVraag } from "../persoonlijk/uitschrijven/luisteraar.js";
import { aanrader, gekozen, haalModel, kies, klaar, MODELLEN, modelPad, past, stand, stopOphalen } from "../persoonlijk/uitschrijven/model.js";
import { taalVan } from "../taal/index.js";
import { geheugen } from "./modellen.js";
import { fail, geefRuimte } from "./motor.js";

const HZ = 16_000, MAX = 2 * 60 * HZ * 2, MIN = HZ / 2; // hooguit twee minuten, minstens een kwart seconde
/** Op een server met één kern duurt het betere model te lang om op te wachten. */
const advies = () => (os.availableParallelism() < 2 ? MODELLEN.find((m) => m.id === "klein" && past(m)) ?? null : aanrader());

export function spraakStand(eigenaar: boolean) {
  if (!kanHier()) return { kan: false, stand: "uit" as const };
  const s = stand();
  return { kan: true, ...s, model: gekozen()?.id ?? null,
    ...(eigenaar ? { aanrader: advies()?.id ?? null, modellen: MODELLEN.map((m) => ({ id: m.id, versie: m.versie, grootte: m.grootte, past: past(m) })) } : {}) };
}

/** Haalt het model op als het er nog niet is (elke server die leider wordt, doet dat zelf). */
export const spraakRonde = () => (runtime.isLeader() && kanHier() ? haalModel() : Promise.resolve());
export const stopSpraak = stopOphalen;

const bezig = new Set<number>(); let rij: Promise<unknown> = Promise.resolve();
export function spraakRoutes(app: FastifyInstance, wijzigbaar: () => void) {
  // Alleen de eigenaar (apiContract.ts). Gesprekken uitschrijven gebruikt hetzelfde model.
  app.put<{ Body: { model: string | null } }>("/api/assistent/spraakmodel", { schema: { body: object({ model: { type: ["string", "null"], maxLength: 20 } }, ["model"]) } }, async (req) => {
    wijzigbaar(); kies(req.body.model); void spraakRonde();
    return { spraak: spraakStand(true) };
  });

  app.post("/api/assistent/spraak", { bodyLimit: MAX }, async (req, reply) => {
    const me = uid(req), m = gekozen(), pcm = req.body as Buffer;
    if (!m || !klaar(m) || !kanHier()) throw fail(409, "Er staat nog geen spraakmodel in je cloud");
    if (!Buffer.isBuffer(pcm) || pcm.length % 2) throw fail(400, "Dit is geen geluid");
    if (pcm.length < MIN) return { tekst: "" };
    if (bezig.has(me)) throw fail(429, "Je vorige vraag wordt nog verstaan. Probeer het zo opnieuw.");
    if (bezig.size >= 4) throw fail(429, "De assistent is druk met andere vragen. Probeer het zo opnieuw.");
    const stop = new AbortController(); reply.raw.once("close", () => stop.abort());
    bezig.add(me);
    const beurt = rij.then(async () => {
      if (stop.signal.aborted) return "";
      if (geheugen().vrij < m.geheugen) await geefRuimte();
      if (geheugen().vrij < m.geheugen) throw fail(507, "Je server heeft nu te weinig vrij geheugen om je te verstaan. Typ je vraag, of probeer het straks opnieuw.");
      return verstaVraag({ pcm, model: modelPad(m), taal: taalVan(req), signaal: stop.signal });
    });
    rij = beurt.catch(() => {});
    try { return { tekst: await beurt }; }
    catch (e) { if (stop.signal.aborted) return { tekst: "" }; throw e; }
    finally { bezig.delete(me); }
  });
}
