/**
 * Een dienst naar een ander. Wie niet kan vraagt of iemand hem overneemt; wie wil, meldt zich. Zo ook bij een open dienst. Moet de planner het
 * goedvinden (de standaard), dan verandert er pas iets als die ja zegt.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { object } from "../apiContract.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { fout, naam } from "../team/mensen.js";
import { agendaBij } from "./agenda.js";
import { dienst, dienstenVan, hoortBij, leden, magPlannen, plus, regels, verzoekenBij, type Gedeeld, type Verzoek } from "./basis.js";
import { meldNietOver, meldOvergenomen, meldVraag, meldZoekt } from "./berichten.js";
import { botst } from "./letop.js";

type Id = { Params: { id: string } };
const komt = (id: string) => { const d = dienst(id); if (!d) throw fout(404, "Deze dienst bestaat niet meer"); if (d.dag < dagHier()) throw fout(409, "Deze dienst is al geweest"); return d; };
const nieuw = (d: Gedeeld, van: number | null, naar: number | null, stand: Verzoek["stand"]) => db.prepare("INSERT INTO rooster_verzoek (id,dienst_id,van,naar,stand,gemaakt) VALUES (?,?,?,?,?,?)").run(crypto.randomUUID(), d.id, van, naar, stand, Date.now());

/** Zet de dienst op een ander: in wat het team ziet, en in het plan als de planner daar intussen niets anders koos. */
async function geef(d: Gedeeld, naar: number, door: number) {
  if (botst(d, dienstenVan(naar, plus(d.dag, -1), plus(d.dag, 1)))) throw fout(409, naar === door ? "Je werkt dan al" : `${naam(naar)} werkt dan al`);
  const anderen = verzoekenBij(d.id).filter((v) => v.stand === "wacht" && v.naar !== naar);
  db.transaction(() => {
    db.prepare("UPDATE diensten SET user_id = ? WHERE id = ?").run(naar, d.id); db.prepare("UPDATE rooster_plan SET user_id = ?, gewijzigd = ? WHERE id = ? AND user_id IS ?").run(naar, Date.now(), d.id, d.user_id);
    db.prepare("DELETE FROM rooster_verzoek WHERE dienst_id = ?").run(d.id);
  })();
  meldOvergenomen(d, d.user_id, naar, door); for (const v of anderen) meldNietOver(d, v.naar!); await agendaBij([d.user_id, naar]);
}

export function ruilRoutes(app: FastifyInstance) {
  const aan = () => { if (regels().ruilen === "uit") throw fout(403, "Diensten overnemen staat uit. Vraag het aan wie het rooster maakt."); };
  app.post<Id & { Body: { aan?: number | null } }>("/api/rooster/diensten/:id/zoekt", { schema: { body: object({ aan: { type: ["integer", "null"], minimum: 1 } }) } }, async (req) => {
    aan(); const ik = uid(req), d = komt(req.params.id), naar = req.body.aan ?? null; if (d.user_id !== ik) throw fout(404, "Deze dienst bestaat niet meer");
    if (naar !== null && (naar === ik || !hoortBij(d.rooster, naar) || !leden(0).some((m) => m.id === naar))) throw fout(400, "Kies mensen uit deze cloud");
    db.transaction(() => { db.prepare("DELETE FROM rooster_verzoek WHERE dienst_id = ? AND stand = 'zoekt'").run(d.id); nieuw(d, ik, naar, "zoekt"); })(); meldZoekt(d, ik, naar); return { ok: true };
  });
  /** Toch niet: je eigen vraag, of dat je je meldde. */
  app.delete<Id>("/api/rooster/diensten/:id/zoekt", async (req) => {
    const ik = uid(req), d = komt(req.params.id); if (d.user_id === ik) for (const v of verzoekenBij(d.id)) if (v.stand === "wacht") meldNietOver(d, v.naar!);
    db.prepare(d.user_id === ik ? "DELETE FROM rooster_verzoek WHERE dienst_id = ?" : "DELETE FROM rooster_verzoek WHERE dienst_id = ? AND stand = 'wacht' AND naar = ?").run(...(d.user_id === ik ? [d.id] : [d.id, ik])); return { ok: true };
  });
  app.post<Id>("/api/rooster/diensten/:id/neem", async (req) => {
    aan(); const ik = uid(req), d = komt(req.params.id), v = verzoekenBij(d.id), zoekt = v.find((x) => x.stand === "zoekt" && (x.naar === null || x.naar === ik));
    if (d.user_id === ik) throw fout(409, "Deze dienst is al van jou"); if (!hoortBij(d.rooster, ik) || (d.user_id !== null && !zoekt)) throw fout(409, "Deze dienst is niet meer vrij");
    if (botst(d, dienstenVan(ik, plus(d.dag, -1), plus(d.dag, 1)))) throw fout(409, "Je werkt dan al");
    if (regels().ruilen === "vrij" || magPlannen(ik, d.rooster)) { await geef(d, ik, ik); return { klaar: true }; }
    if (!v.some((x) => x.stand === "wacht" && x.naar === ik)) { nieuw(d, d.user_id, ik, "wacht"); meldVraag(d, ik, Date.now()); }
    return { klaar: false };
  });
  app.post<{ Params: { id: string }; Body: { goed: boolean } }>("/api/rooster/verzoeken/:id/besluit", { schema: { body: object({ goed: { type: "boolean" } }, ["goed"]) } }, async (req) => {
    const ik = uid(req), v = db.prepare("SELECT * FROM rooster_verzoek WHERE id = ? AND stand = 'wacht'").get(req.params.id) as Verzoek | undefined, d = v && dienst(v.dienst_id);
    if (!v || !d || !magPlannen(ik, d.rooster)) throw fout(404, "Deze vraag is al beantwoord");
    if (req.body.goed) await geef(d, v.naar!, ik); else { db.prepare("DELETE FROM rooster_verzoek WHERE id = ?").run(v.id); meldNietOver(d, v.naar!); }
    return { ok: true };
  });
}
/** De vragen waar iemand over beslist, van vandaag af. */
export const teBeslissen = (ik: number) => (db.prepare("SELECT v.*, d.rooster, d.dag, d.begin, d.eind, d.pauze, d.taak FROM rooster_verzoek v JOIN diensten d ON d.id = v.dienst_id WHERE v.stand = 'wacht' AND d.dag >= ? ORDER BY d.dag, d.begin, v.gemaakt").all(dagHier()) as (Verzoek & Pick<Gedeeld, "rooster" | "dag" | "begin" | "eind" | "pauze" | "taak">)[]).filter((v) => magPlannen(ik, v.rooster));
