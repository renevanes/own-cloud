/**
 * Wat een technisch beheerder ziet van hoe de cloud ervoor staat. Alles wordt hier uitgezocht op wat mee mag: een controle over ieders mail kan een
 * mailadres noemen, en een foutmelding van een aanbieder een sleutel. Wat hier niet staat, gaat dus niet mee.
 */
import { lopend } from "../cluster/backupronde.js";
import { lopendeTest } from "../cluster/backuptest.js";
import type { ClusterService } from "../cluster/service.js";
import { laatsteTest } from "../cluster/testuitslag.js";
import { updateSummary } from "../cluster/updates.js";
import * as health from "../health.js";
import { vragen, wachttijd, type Vraag } from "../onderhoud/keuze.js";
import { clusterHealth } from "../settingsRoutes.js";
import { VERSION } from "../version.js";

/** Wat een beheerder kan laten herstellen (clusterHealth.fix), net als bij noodhulp. Hoe het in het logboek heet staat in web/features/techniek.js. */
export const HERSTEL = ["dns:publish", "dkim:generate", "ptr:set", "update:run", "snapshot:run", "drill:run"];
/** Van deze controles mag de uitleg mee: die gaat over de cloud zelf. Van de rest zie je alleen dat er iets is. */
const UITLEG = /^(?:domain|tls|firewall|software|echtheid|mail\.relay|dns\..+|disk\..+|backup(?:\..+)?|cluster\.[a-z]+|credit\..+|cost[a-z.]*)$/;
/** Deze gebeurtenissen gaan over de servers. Niet: berichten per mail, de tijdmachine, en losse back-ups (die heten zoals de eigenaar wil). */
const SOORTEN = ["update", "node", "spawn", "transfer", "leader", "job", "heal", "stil", "herstart", "snapshot", "drill", "health", "dns", "ptr", "vast", "doorloop", "plaats"];

let schoon = (t: string, _max?: number) => t;
export async function laad() { ({ schoon } = await import(new URL("../../web/shared/schoon.js", import.meta.url).href) as { schoon: typeof schoon }); }

/** Een ronde vraagt ook dingen buiten de cloud na (DNS), en het scherm kijkt elke paar tellen: dus even onthouden, tot er iets gedaan is. */
const VERS = 30_000;
let gekeken: { at: number; checks: health.Check[] } | null = null;
export const opnieuw = () => { gekeken = null; };
export async function controles() {
  if (!gekeken || Date.now() - gekeken.at > VERS) gekeken = { at: Date.now(), checks: await health.runChecks(clusterHealth.info?.() ?? null) };
  const { checks } = gekeken;
  return ["fail", "warn"].flatMap((erg) => checks.filter((c) => c.status === erg)).map((c) => ({
    id: c.id, erg: c.status === "fail", titel: c.title, uitleg: UITLEG.test(c.id) ? schoon(c.detail) : "Wat er precies is, ziet alleen de eigenaar.",
    ...(c.fix && HERSTEL.includes(c.fix.action) && clusterHealth.fix ? { doe: c.fix.action, knop: c.fix.label } : {}),
  }));
}

export function versie(svc: ClusterService | null) {
  if (!svc) return { nu: VERSION(), klaar: null, komt: null, loopt: null, mislukt: null, terug: [] };
  const u = updateSummary(svc);
  return {
    nu: u.current, klaar: u.available, komt: u.komt && { versie: u.komt.version, om: u.komt.om }, mislukt: u.failed?.version ?? null, terug: u.terug.slice(0, 3).map((t) => ({ versie: t.version, laatst: t.laatst })),
    loopt: u.running && { versie: u.running.version, terug: u.running.terug, proef: u.running.proef && { op: u.running.proef.op, tot: u.running.proef.tot } },
  };
}

/** Voorgoed iets weggooien, en wat altijd de eigenaar moet zeggen, staat hier niet bij. */
export const magAntwoorden = (v: Vraag) => !v.antwoord && !v.altijd && v.actie !== "wissen";
export const openVragen = (svc: ClusterService) => vragen(svc).filter(magAntwoorden).map((v) => ({ id: v.id, titel: v.titel, tekst: v.tekst, ...(wachttijd(svc, v) ? { vanzelf: v.sinds + wachttijd(svc, v) * 3600_000 } : {}) }));

export function backups(svc: ClusterService) {
  if (!svc.stores.length) return null;
  const t = laatsteTest(svc.db!), licht = lopend(svc);
  return {
    laatste: svc.lastSnapshotAt || null, volgende: svc.lastSnapshotAt ? svc.lastSnapshotAt + svc.policy().snapshotEveryHours * 3600_000 : null, plekken: svc.stores.length,
    bezig: !!svc.db!.prepare("SELECT 1 FROM cluster_jobs WHERE type = 'snapshot' AND status IN ('pending','running')").get(), test: t && { at: t.ts, uit: t.oordeel }, test_loopt: !!lopendeTest(svc.db!) || !!licht,
  };
}

/** Wat er nu loopt: alleen welk soort werk en sinds wanneer. */
export const taken = (svc: ClusterService) => svc.db!.prepare("SELECT type AS wat, created AS sinds FROM cluster_jobs WHERE status IN ('pending','running') ORDER BY created LIMIT 10").all() as { wat: string; sinds: number }[];
export const gebeurd = (svc: ClusterService, aantal = 12) => (svc.db!.prepare(`SELECT ts AS at, level AS niveau, message AS tekst FROM cluster_events WHERE kind IN (${SOORTEN.map(() => "?").join(",")}) ORDER BY id DESC LIMIT ?`).all(...SOORTEN, aantal) as { at: number; niveau: string; tekst: string }[])
  .map((g) => ({ ...g, tekst: schoon(g.tekst, 300) }));
