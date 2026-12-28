/**
 * Problemen makkelijk doorgeven. Gaat er in de cloud zelf iets mis, dan krijgt die fout een kort kenmerk ("EC-7K3Q9X") dat meegaat in het antwoord.
 * De knop "Probleem kopiëren" (web/features/probleem.js) zoekt daar hier de oorzaak bij: welk verzoek, welke fout en waar in de code. Zo hoeft
 * niemand in het logboek van een server te zoeken.
 *
 * Het staat in problemen.json op de server zelf: de laatste MAX, opgeschoond met web/shared/schoon.js vóór het bewaren. Er staat nooit in wat
 * iemand meestuurde (geen inhoud, geen zoekwoorden) en ook niet wie het was. Alleen de eigenaar ziet het, en er gaat niets vanzelf naar buiten.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { foutHaak } from "./afronden.js";
import { string, object } from "./apiContract.js";
import { requireAuth, uid } from "./auth.js";
import { regels } from "./centraallog/routes.js";
import { noteer } from "./centraallog/vang.js";
import { runtime } from "./cluster/runtime.js";
import { config } from "./config.js";
import { db } from "./db.js";
import { OWNER_ID } from "./users.js";
import { taalVan } from "./taal/index.js";
import { VERSION } from "./version.js";
import { plekken } from "./webbundel.js";
import { schilVan } from "./webschil.js";

export interface Probleem { kenmerk: string; at: number; versie: string; /** "POST /api/health/fix" */ wat: string; status: number; keer: number; tekst: string }
export const MAX = 100;
const SAMEN_MS = 10 * 60_000, SCHRIJF_MS = 2_000, REGELS = 12, DAG = 864e5;

let schoon = (_tekst: string, _max?: number) => "";
let lijst: Probleem[] | null = null, wacht: NodeJS.Timeout | undefined;
const file = () => path.join(config.dataDir, "problemen.json");

function alles(): Probleem[] {
  if (lijst) return lijst;
  try { const l = JSON.parse(fs.readFileSync(file(), "utf8")) as unknown; lijst = Array.isArray(l) ? (l as Probleem[]).filter((p) => typeof p?.kenmerk === "string").slice(0, MAX) : []; } catch { lijst = []; }
  return lijst;
}
function schrijf() {
  clearTimeout(wacht); wacht = undefined;
  try { fs.writeFileSync(`${file()}.tmp`, JSON.stringify(alles()), { mode: 0o600 }); fs.renameSync(`${file()}.tmp`, file()); } catch { /* schijf vol of weg: het staat nog in het geheugen */ }
}

/** Zonder letters en cijfers die op elkaar lijken, zodat je het ook kunt voorlezen. */
const TEKENS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const nieuwKenmerk = () => `EC-${Array.from({ length: 6 }, () => TEKENS[crypto.randomInt(TEKENS.length)]).join("")}`;

/** De fout met zijn oorzaak, elk met de eerste regels van de plek in de code. */
function uitleg(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const stukken: string[] = [];
  for (let x: unknown = e, i = 0; x instanceof Error && i < 3; x = x.cause, i++) {
    const code = (x as { code?: unknown }).code, plekken = (x.stack ?? "").split("\n").filter((r) => /^\s*at /.test(r) && !/node:internal/.test(r)).slice(0, REGELS);
    stukken.push(`${i ? "Oorzaak: " : ""}${x.name}: ${x.message.slice(0, 1000)}${typeof code === "string" ? ` (${code})` : ""}`, ...plekken.map((r) => r.replace(/file:\/\/\S*?\/(?=(?:dist|src|node_modules)\/)/, "")));
  }
  return stukken.join("\n");
}

/** Bewaart de fout en geeft het kenmerk. Dezelfde fout op dezelfde plek binnen tien minuten houdt zijn kenmerk. `alGenoteerd`: staat al in het centrale logboek. */
export function bewaarProbleem(wat: string, status: number, fout: unknown, nu = Date.now(), alGenoteerd = false): string {
  const tekst = schoon(uitleg(fout), 3000), l = alles(), oud = l.find((p) => p.wat === wat && p.tekst === tekst && nu - p.at < SAMEN_MS);
  if (oud) { oud.keer++; oud.at = nu; }
  const p = oud ?? { kenmerk: nieuwKenmerk(), at: nu, versie: VERSION(), wat, status, keer: 1, tekst };
  lijst = [p, ...l.filter((x) => x !== oud)].slice(0, MAX);
  wacht ??= setTimeout(schrijf, SCHRIJF_MS).unref();
  if (!alGenoteerd) { const [een, ...rest] = tekst.split("\n"); noteer("error", "techniek", [`${wat}, antwoord ${status}: ${een} (${p.kenmerk})`, ...rest].join("\n")); }
  return p.kenmerk;
}
/** Welk verzoek: de route zoals hij in de code staat, dus zonder namen of nummers. */
export const verzoek = (req: FastifyRequest) => `${req.method} ${req.routeOptions?.url ?? "?"}`;

/** Aanroepen vóór de routes. Elk antwoord met een storing (500 en hoger) krijgt een kenmerk, ook als de route zelf de zin maakte. */
export async function installProblemen(app: FastifyInstance) {
  ({ schoon } = await import(new URL("../web/shared/schoon.js", import.meta.url).href) as { schoon: typeof schoon });
  foutHaak.bewaar = (soort, e, stopt) => { bewaarProbleem(soort, 500, e, Date.now(), true); if (stopt) schrijf(); };
  // Zonder async, om dezelfde reden als in src/taal/berichten.ts.
  app.addHook("preSerialization", (req, reply, inhoud, klaar) => {
    const x = inhoud as { error?: unknown; kenmerk?: unknown } | null;
    if (reply.statusCode < 500 || !x || typeof x !== "object" || typeof x.error !== "string" || x.kenmerk) return klaar(null, inhoud);
    klaar(null, { ...x, kenmerk: bewaarProbleem(verzoek(req), reply.statusCode, x.error) });
  });
  app.addHook("onClose", async () => { if (wacht) schrijf(); });
}

export function probleemRoutes(app: FastifyInstance) {
  /** De app komt als één bestand op een toestel. Een fout in een scherm vraagt hier in welk los bestand en op welke regel het was (web/features/fouten.js). */
  app.get<{ Querystring: { app: string; waar: string } }>("/api/probleem/plek", { preHandler: requireAuth, schema: { querystring: object({ app: string(12), waar: { ...string(300), pattern: "^\\d+:\\d+(,\\d+:\\d+)*$" } }, ["app", "waar"]) } }, async (req, reply) => {
    const schil = await schilVan(taalVan(req));
    return schil.app && schil.app === req.query.app ? { plekken: plekken(schil.kaart, req.query.waar.split(",")) } : reply.code(404).send({ error: "Deze app hoort bij een andere versie van je cloud." });
  });
  /** Wat het rapport over de cloud vertelt. Een ander dan de eigenaar krijgt alleen de versie: de rest gaat over de servers. */
  app.get<{ Querystring: { kenmerk?: string } }>("/api/probleem", { preHandler: requireAuth, schema: { querystring: object({ kenmerk: string(20) }) } }, async (req) => {
    const nu = Date.now(), eigenaar = uid(req) === OWNER_ID, basis = { versie: VERSION(), eigenaar };
    if (!eigenaar) return basis;
    const l = alles(), gezocht = l.find((p) => p.kenmerk === req.query.kenmerk);
    const kort = (s: string | null) => schoon(s ?? "", 400);
    // Een andere server maakte het kenmerk: dan staat het in het centrale logboek.
    const elders = gezocht || !req.query.kenmerk ? undefined : regels({ welke: "techniek", aantal: 1, zoek: req.query.kenmerk }, uid(req)).regels.find((r) => r.tekst.includes(`(${req.query.kenmerk})`));
    return {
      ...basis, gestart: Math.round(nu - process.uptime() * 1000), server: runtime.server || null,
      servers: (db.prepare("SELECT name, id, kind, provider, region, status, last_error FROM nodes WHERE status != 'removed' ORDER BY created").all() as { name: string | null; id: string; kind: string; provider: string; region: string | null; status: string; last_error: string | null }[])
        .map((n) => ({ naam: n.name || n.id, soort: n.kind, waar: [n.provider, n.region].filter(Boolean).join(" "), stand: n.status, mis: kort(n.last_error) || null })),
      probleem: gezocht ?? (elders ? { kenmerk: req.query.kenmerk!, at: elders.tot, versie: "?", wat: elders.waar ?? "?", status: 500, keer: elders.keer, tekst: elders.detail ?? elders.tekst } satisfies Probleem : null),
      eerder: l.filter((p) => p !== gezocht && nu - p.at < 2 * DAG).slice(0, 4).map((p) => ({ ...p, tekst: p.tekst.split("\n").slice(0, 4).join("\n") })),
      // Van alle servers en taken samen; wat de app zelf meldde staat hieronder.
      gebeurd: regels({ welke: "mis", aantal: 20 }, uid(req), nu).regels.filter((r) => r.soort !== "app" && r.tot > nu - 2 * DAG).slice(0, 12)
        .map((r) => ({ at: r.tot, tekst: `${r.waar ? `${r.waar}: ` : ""}${kort(r.tekst)}${r.keer > 1 ? ` (${r.keer} keer)` : ""}` })),
      app: (db.prepare("SELECT at, version, soort, text FROM app_errors WHERE user_id = ? AND at > ? ORDER BY at DESC LIMIT 2").all(uid(req), nu - 2 * DAG) as { at: number; version: string; soort: string; text: string }[])
        .map((f) => ({ at: f.at, versie: f.version, soort: f.soort, tekst: schoon(f.text.split("\n").slice(0, 8).join("\n"), 1200) })),
    };
  });
}
