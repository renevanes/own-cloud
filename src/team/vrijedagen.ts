/**
 * De dagen waarop het bedrijf dicht is. Ze tellen niet mee als iemand verlof neemt. Feestdagen rekenen we uit (dezelfde als in de
 * agenda met feestdagen); de eigenaar kiest welke vrij zijn en zet er eigen dagen bij, zoals een sluiting tussen kerst en nieuwjaar.
 * In het weekend verandert er niets: die dagen tellen toch al niet.
 */
import type { FastifyInstance } from "fastify";
import { requireOwner, uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { feestdagen } from "../calendar/volgen.js";
import { db, getSetting, setSetting } from "../db.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { formatDay, parseDay } from "../taken/store.js";
import { fout } from "./mensen.js";

const SLEUTEL = "team_vrije_dagen", MAX_EIGEN = 100;
/** Wat in de meeste cao's geen vrije dag is, staat uit tot de eigenaar het aanzet. */
const MEESTAL_NIET = ["Goede Vrijdag", "Bevrijdingsdag"];
interface Eigen { dag: string; naam: string }
interface Keuze { niet: string[]; eigen: Eigen[] }
let laatst: { ruw: string; keuze: Keuze; jaren: Map<number, Map<number, string>> } | null = null;
function lees() {
  const ruw = getSetting(SLEUTEL) ?? "";
  if (laatst?.ruw === ruw) return laatst;
  let keuze: Keuze = { niet: MEESTAL_NIET, eigen: [] };
  try { if (ruw) keuze = { ...keuze, ...JSON.parse(ruw) as Partial<Keuze> }; } catch { /* dan de gewone feestdagen */ }
  return (laatst = { ruw, keuze, jaren: new Map() });
}
function vanJaar(jaar: number): Map<number, string> {
  const l = lees(); let uit = l.jaren.get(jaar);
  if (!uit) {
    uit = new Map([...feestdagen(jaar).filter(([naam]) => !l.keuze.niet.includes(naam)).map(([naam, dag]) => [dag, naam] as const),
      ...l.keuze.eigen.filter((e) => e.dag.startsWith(`${jaar}-`)).map((e) => [parseDay(e.dag), e.naam] as const)]);
    l.jaren.set(jaar, uit);
  }
  return uit;
}
/** Is het bedrijf deze dag (middernacht UTC) dicht? */
export const vrijeDag = (dag: number) => vanJaar(new Date(dag).getUTCFullYear()).has(dag);
/** Waarom, bijvoorbeeld "Tweede kerstdag". */
export const vrijeNaam = (dag: number) => vanJaar(new Date(dag).getUTCFullYear()).get(dag) ?? null;

export function vrijeDagenRoutes(app: FastifyInstance) {
  const jaar = integer(2000, 2200);
  const toon = (j: number, wie: number) => { const { keuze } = lees(); return {
    feest: feestdagen(j).map(([naam, dag]) => ({ naam, heet: vertaalBericht(taalVoor(wie), naam, { los: true }), dag: formatDay(dag), vrij: !keuze.niet.includes(naam) })),
    eigen: keuze.eigen.filter((e) => e.dag.startsWith(`${j}-`)).sort((a, b) => a.dag.localeCompare(b.dag)) }; };
  /** Voor iedereen in het team: dit bepaalt hoeveel dagen je verlof kost. */
  app.get<{ Querystring: { jaar: number } }>("/api/team/vrij", { schema: { querystring: object({ jaar }, ["jaar"]) } }, async (req) => toon(req.query.jaar, uid(req)));
  /** De feestdagen gelden voor elk jaar; de eigen dagen alleen voor het jaar dat je meestuurt. */
  app.put<{ Body: { jaar: number; niet: string[]; eigen: Eigen[] } }>("/api/team/vrij", {
    preHandler: requireOwner, schema: { body: object({ jaar, niet: list(string(40), 20), eigen: list(object({ dag: string(10), naam: string(60) }, ["dag", "naam"]), MAX_EIGEN) }, ["jaar", "niet", "eigen"]) },
  }, async (req) => {
    const { jaar: j, niet, eigen } = req.body, namen = feestdagen(j).map(([naam]) => naam);
    for (const e of eigen) { parseDay(e.dag); if (!e.dag.startsWith(`${j}-`)) throw fout(400, `Kies een dag in ${j}`); }
    const uniek = new Map(eigen.map((e) => [e.dag, { dag: e.dag, naam: e.naam.replace(/[\u0000-\u001f\u007f]/g, " ").trim() || "Dicht" }]));
    db.transaction(() => {
      const rest = lees().keuze.eigen.filter((e) => !e.dag.startsWith(`${j}-`));
      if (rest.length + uniek.size > MAX_EIGEN * 5) throw fout(400, "Er staan te veel eigen vrije dagen");
      setSetting(SLEUTEL, JSON.stringify({ niet: niet.filter((n) => namen.includes(n)), eigen: [...rest, ...uniek.values()] }));
    })();
    return toon(j, uid(req));
  });
}
