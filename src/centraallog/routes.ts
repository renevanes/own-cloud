/**
 * Het scherm Centraal logboek: alles wat je servers, de achtergrondtaken en de app op je telefoon meldden, op volgorde van tijd. Alleen voor de
 * eigenaar. De regels komen uit drie bronnen: het logboek van de servers (opslag.ts), de gebeurtenissen van je cloud (cluster_events, die de
 * leidende server in de database zet) en het foutlogboek van je eigen telefoons (fouten.ts). Wie wat deed staat hier niet bij; dat is het
 * logboek van de cloud (src/rollen/logboek.ts).
 */
import type { FastifyInstance } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { requireOwner, uid } from "../auth.js";
import { cloudGeldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { centraallogDagen } from "../bewaren.js";
import { place } from "../cluster/places.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { titel } from "../fouten.js";
import { plat } from "../plat.js";
import { gehoord } from "./delen.js";
import type { Niveau, Soort } from "./opslag.js";
import { TAAKSOORTEN } from "./soorten.js";
import { bewaar, logdoos } from "./vang.js";

registreerInstelling({ id: "logboek-meelezen", naam: "Meelezen in het centrale logboek bij onderhoud", icoon: "gereedschap", uitleg: "Vraag je Claude om hulp, dan kan die via het onderhoud vanuit GitHub meelezen. Het gaat versleuteld, en alleen op dat moment.",
  soort: "aan", vak: "server", standaard: true, alleenCloud: true });
bewaar.dagen = centraallogDagen;

const PER_KEER = 30, MEEST = 200, RUIM = 40, KORT = 300, DAG = 864e5;
export const WELKE = ["alles", "mis", "cloud", "taak", "app", "techniek"] as const;
type Welke = (typeof WELKE)[number];
export interface LogRegel { id: string; at: number; tot: number; keer: number; niveau: Niveau; soort: Soort | "app"; /** De server of telefoon; null is je cloud als geheel. */ waar: string | null; tekst: string; /** De rest, als er meer is dan één korte regel. */ detail: string | null }
interface Vraag { welke: Welke; voor?: number; aantal: number; server?: string; zoek?: string }

/** Hoe elke server heet: waar hij staat, en zijn nummer erbij als er meer op dezelfde plek staan of stonden. */
export function serverNamen(ids: string[]): Map<string, string> {
  const rijen = new Map((db.prepare("SELECT id, name, provider, region FROM nodes").all() as { id: string; name: string | null; provider: string; region: string | null }[]).map((n) => [n.id, place(n)]));
  const namen = ids.map((id) => rijen.get(id) ?? id);
  return new Map(ids.map((id, i) => [id, namen.filter((n) => n === namen[i]).length > 1 && namen[i] !== id ? `${namen[i]} (${id})` : namen[i]]));
}
const knip = (tekst: string) => { const [een] = tekst.split("\n", 1), kort = een.length > KORT ? `${een.slice(0, KORT)}…` : een; return { tekst: kort, detail: kort === tekst ? null : tekst }; };

/** Haalt uit elke bron genoeg op, en houdt daar het nieuwste van over. */
export function regels(v: Vraag, me: number, nu = Date.now()): { regels: LogRegel[]; meer: boolean } {
  const { welke, server, zoek } = v, voor = Math.min(v.voor ?? Infinity, nu + DAG), n = v.aantal + RUIM, uit: LogRegel[] = [], mis = welke === "mis", d = logdoos();
  const vanaf = nu - centraallogDagen() * DAG, namen = d ? serverNamen(d.servers().map((s) => s.server)) : new Map<string, string>();
  if (d && welke !== "app") {
    const soorten: Soort[] = welke === "cloud" || welke === "taak" || welke === "techniek" ? [welke] : ["cloud", "taak", "techniek"];
    for (const r of d.lees({ voor, aantal: n, soorten, mis, alles: welke === "techniek", server, zoek })) if (r.tot >= vanaf)
      uit.push({ id: r.id, at: r.at, tot: r.tot, keer: r.keer, niveau: r.niveau, soort: r.soort, waar: namen.get(r.server) ?? (r.server || null), ...knip(r.tekst) });
  }
  if (!server && welke !== "app" && welke !== "techniek") {
    const taak = [...TAAKSOORTEN], waar = ["ts < ?", "ts >= ?"], p: (string | number)[] = [voor, vanaf];
    if (mis) waar.push("level IN ('warn', 'error')");
    if (welke === "taak" || welke === "cloud") { waar.push(`kind ${welke === "cloud" ? "NOT " : ""}IN (${taak.map(() => "?").join(",")})`); p.push(...taak); }
    if (zoek) { waar.push("instr(plat(message), ?)"); p.push(plat(zoek)); }
    for (const e of db.prepare(`SELECT id, ts, level, kind, message FROM cluster_events WHERE ${waar.join(" AND ")} ORDER BY id DESC LIMIT ?`).all(...p, n) as { id: number; ts: number; level: Niveau; kind: string; message: string }[])
      uit.push({ id: `c${e.id}`, at: e.ts, tot: e.ts, keer: 1, niveau: e.level, soort: TAAKSOORTEN.has(e.kind) ? "taak" : "cloud", waar: null, ...knip(e.message) });
  }
  if (!server && (welke === "alles" || mis || welke === "app")) {
    for (const f of db.prepare(`SELECT id, at, device, version, soort, text FROM app_errors WHERE user_id = ? AND at < ? AND at >= ? ${zoek ? "AND instr(plat(concat_ws(' ', device, version, text)), ?)" : ""} ORDER BY at DESC, id LIMIT ?`)
      .all(me, voor, vanaf, ...(zoek ? [plat(zoek)] : []), n) as { id: string; at: number; device: string; version: string; soort: string; text: string }[])
      uit.push({ id: `a${f.id}`, at: f.at, tot: f.at, keer: 1, niveau: "error", soort: "app", waar: f.device, tekst: titel(f.text), detail: `Versie ${f.version}\n${f.text}` });
  }
  uit.sort((a, b) => b.tot - a.tot || (a.id < b.id ? 1 : -1));
  // Nooit ophouden midden in één moment: de volgende bladzijde begint bij wat daarvoor kwam.
  let eind = Math.min(v.aantal, uit.length);
  while (eind && eind < uit.length && uit[eind].tot === uit[eind - 1].tot) eind++;
  return { regels: uit.slice(0, eind), meer: uit.length > eind };
}
export const magMeelezen = () => cloudGeldt("logboek-meelezen") as boolean;

export function centraallogRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);
  app.get<{ Querystring: { welke?: Welke; voor?: number; aantal?: number; server?: string; zoek?: string } }>("/api/centraallog", {
    schema: { querystring: object({ welke: { type: "string", enum: [...WELKE] }, voor: integer(1), aantal: { ...integer(1), maximum: MEEST }, server: string(80), zoek: string(100) }) },
  }, async (req) => {
    const nu = Date.now(), { welke = "alles", voor, aantal = PER_KEER, server, zoek } = req.query, d = logdoos(), servers = d?.servers() ?? [], namen = serverNamen(servers.map((s) => s.server));
    const vandaag = voor ? null : regels({ welke: "mis", aantal: MEEST }, uid(req), nu).regels.filter((r) => r.tot > nu - DAG);
    return {
      ...regels({ welke, voor, aantal, server, zoek: zoek?.trim() || undefined }, uid(req), nu),
      /** Hoeveel verschillende dingen er de laatste 24 uur misgingen. */
      mis: vandaag && { fout: vandaag.filter((r) => r.niveau === "error").length, let: vandaag.filter((r) => r.niveau === "warn").length },
      servers: servers.map((s) => ({ id: s.server, naam: namen.get(s.server), laatst: s.laatst, /** Net gestart en nog niet rondgevraagd: dan is er niets te zeggen over een ander. */ gehoord: s.server === runtime.server || !gehoord.has(s.server) && process.uptime() < 300 ? nu : gehoord.get(s.server) ?? null })),
      bewaarDagen: centraallogDagen(), meelezen: magMeelezen(), cluster: runtime.enabled,
    };
  });
}
