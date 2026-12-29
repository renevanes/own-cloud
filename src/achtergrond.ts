/**
 * Op de achtergrond: wat je cloud vanzelf aan het doen is, hoeveel er nog ligt en waarom iets wacht. De eigenaar kan elke taak even
 * stilzetten, laten verdergaan of meteen laten doen. Het om de beurt gaan, wachten en stilzetten zelf zit in druk.ts.
 *
 * Nieuwe taak in `TAKEN` (druk.ts)? Zet hier in `NOG` hoeveel er nog te doen is, en de naam in web/features/achtergrond.js.
 */
import type { FastifyInstance } from "fastify";
import { object } from "./apiContract.js";
import { requireOwner } from "./auth.js";
import { notitiesTeLezen } from "./betekenis/index.js";
import { overigWerk } from "./bewaking.js";
import { utcToWall, wallToUtc } from "./calendar/recurrence.js";
import { STANDAARD } from "./calendar/tijdzone.js";
import { runtime } from "./cluster/runtime.js";
import { db } from "./db.js";
import { documentenTeLezen } from "./documenttekst.js";
import { doeNu, gaVerder, magStil, TAKEN, taakStand, zetStil, type Taak } from "./druk.js";
import { kickBedrijf } from "./bedrijfover/index.js";
import { mailTeHalen } from "./bedrijfover/mail.js";
import { huidig } from "./bedrijfover/stand.js";
import { kijkNu } from "./bijhouden/index.js";
import { bestandenTeHalen, gauw, LATEN } from "./gdrive/index.js";
import { gmailConfig, kickGmail, readStatus } from "./gmail/sync.js";
import { bronnen, kickKopie, stand } from "./mail/kopie.js";
import { opnamesInRij } from "./persoonlijk/uitschrijven/index.js";
import { fototijdTeDoen } from "./photos/fototijd.js";
import { fotosTeZien } from "./photos/inhoud/index.js";
import { snelInpakken } from "./opslag/inpakken.js";
import { nogNaTeKijken } from "./virus/ronde.js";

const tel = (sql: string) => db.prepare(sql).pluck().get() as number;
const inRij = (tabel: string) => () => tel(`SELECT COUNT(*) FROM ${tabel} WHERE status IN ('queued','running')`);
const koppelt = () => bronnen().filter((b) => b.on);

/** Mappen uit een andere cloud horen niet bij je opslag elders: die gaan mee met Andere clouds. */
const OPSLAG = `(b.aan = 1 OR ${LATEN}) AND b.koppeling_id NOT IN (SELECT id FROM koppelingen WHERE dienst = 'andere-cloud')`;

/** Hoeveel er nog te doen is. null: deze taak wordt niet gebruikt, dan staat hij niet op het scherm. undefined: niet te tellen. */
const NOG: Record<Taak, () => number | null | undefined> = {
  import: inRij("import_jobs"),
  mailkopie: () => (koppelt().length ? koppelt().reduce((n, b) => { const p = stand(b.id).progress; return n + (p ? Math.max(0, p.total - p.done) : 0); }, 0) : null),
  gmail: () => { if (gmailConfig().mode === "uit") return null; const s = readStatus().initialSync; return s ? Math.max(0, s.total - s.done) : 0; },
  gdrive: () => (db.prepare(`SELECT 1 FROM gdrive_bron b WHERE ${OPSLAG} LIMIT 1`).get() ? bestandenTeHalen() : null),
  bedrijfover: () => (huidig()?.gestart ? mailTeHalen() : null),
  bijhouden: () => (db.prepare("SELECT 1 FROM bijhouden_plek WHERE aan = 1 LIMIT 1").get() ? 0 : null),
  fototekst: inRij("media_jobs"),
  scans: inRij("file_text"),
  documenten: documentenTeLezen,
  gezichten: () => (db.prepare("SELECT 1 FROM face_users WHERE enabled = 1 LIMIT 1").get()
    ? tel("SELECT COUNT(*) FROM photos p JOIN face_users u ON u.user_id = p.user_id AND u.enabled = 1 WHERE p.deleted_at IS NULL AND p.is_video = 0 AND NOT EXISTS (SELECT 1 FROM face_scans s WHERE s.photo_id = p.id)") : null),
  fotoinhoud: fotosTeZien,
  kleinefotos: () => undefined,
  fototijd: fototijdTeDoen,
  notities: notitiesTeLezen,
  uitschrijven: opnamesInRij,
  virusscan: nogNaTeKijken, webtaken: () => (db.prepare("SELECT 1 FROM webtaken WHERE waar = 'server' LIMIT 1").get() ? 0 : null),
  inpakken: () => undefined,
  backup: () => (runtime.enabled ? undefined : null),
  backuptest: () => (runtime.enabled ? tel("SELECT COUNT(*) FROM cluster_jobs WHERE type = 'drill' AND status IN ('pending','running')") : null),
  programma: () => (runtime.enabled ? undefined : null),
};
/** Wat er misging, in de woorden van het onderdeel zelf. */
export const FOUT: Partial<Record<Taak, () => string | null>> = {
  import: () => (db.prepare("SELECT error FROM import_jobs WHERE status = 'paused' ORDER BY updated DESC LIMIT 1").pluck().get() as string | undefined) ?? null,
  mailkopie: () => koppelt().map((b) => stand(b.id).error).find(Boolean) ?? null,
  gmail: () => readStatus().error,
  gdrive: () => (db.prepare(`SELECT COALESCE(k.fout, b.fout) AS f FROM gdrive_bron b JOIN koppelingen k ON k.id = b.koppeling_id WHERE ${OPSLAG} AND f IS NOT NULL LIMIT 1`).pluck().get() as string | undefined) ?? null,
  bedrijfover: () => { const o = huidig(); return (o && ((db.prepare("SELECT fout FROM koppelingen WHERE id = ?").pluck().get(o.koppeling_id) as string | null | undefined) ?? o.fout)) ?? null; },
  bijhouden: () => (db.prepare("SELECT COALESCE(k.fout, b.fout) AS f FROM bijhouden_bron b JOIN koppelingen k ON k.id = b.koppeling_id WHERE b.gekozen = 1 AND f IS NOT NULL LIMIT 1").pluck().get() as string | undefined) ?? null,
};
/** Wat niet binnen een paar tellen uit zichzelf begint. De rest kijkt elke tien seconden of er werk is. */
const BEGIN = new Map<Taak, () => unknown>(Object.entries({
  gmail: () => gmailConfig().mode !== "uit" && kickGmail(),
  mailkopie: () => kickKopie(koppelt().map((b) => b.id)),
  gdrive: () => { db.prepare(`UPDATE gdrive_bron AS b SET gekeken = 0, wacht = 0 WHERE b.aan = 1 OR ${LATEN}`).run(); gauw(); },
  bedrijfover: kickBedrijf,
  bijhouden: () => kijkNu(),
  inpakken: snelInpakken,
} satisfies Partial<Record<Taak, () => unknown>>) as [Taak, () => unknown][]);

/** Tellen kan met honderdduizend foto's merkbaar duren; dan geldt de uitkomst wat langer. */
const geteld = new Map<Taak, { tot: number; n: number | null | undefined }>();
function nog(taak: Taak) {
  const er = geteld.get(taak); if (er && er.tot > Date.now()) return er.n;
  const start = performance.now(), n = NOG[taak](), duur = performance.now() - start;
  if (duur > 10) geteld.set(taak, { tot: Date.now() + Math.min(60_000, duur * 100), n }); else geteld.delete(taak);
  return n;
}

export type Stand = "bezig" | "tweede" | "stil" | "rem" | "vol" | "beurt" | "nacht" | "straks" | "klaar";
function toon(taak: Taak, over: number | undefined) {
  const s = taakStand(taak), ligt = over === undefined ? false : over > 0;
  const nu: Stand = s.pauze ? "stil" : s.bezig !== null && !s.inRij ? (s.houdtIn ? "tweede" : "bezig") : s.rem ? "rem" : s.vol ? "vol" : s.inRij ? "beurt" : s.nacht && ligt ? "nacht" : ligt ? "straks" : "klaar";
  // Stilgezet, maar het stukje waar hij aan bezig was moet nog af.
  return { id: taak, stand: nu, afronden: !!s.pauze && s.bezig !== null, sinds: s.bezig, over: over ?? null, tot: s.pauze ? s.pauze.tot || null : s.rem, laatst: s.laatst, fout: FOUT[taak]?.() ?? null, magStil: magStil(taak) };
}
export const achtergrond = () => ({
  taken: (Object.keys(TAKEN) as Taak[]).map((t) => ({ t, n: nog(t) })).filter(({ n }) => n !== null).map(({ t, n }) => toon(t, n as number | undefined)),
  cluster: runtime.enabled, werk: overigWerk(),
});

/** Morgenochtend acht uur, Nederlandse tijd. */
export function morgen(nu = Date.now()): number {
  const d = new Date(utcToWall(nu, STANDAARD)); d.setUTCDate(d.getUTCDate() + 1); d.setUTCHours(8, 0, 0, 0);
  return wallToUtc(d.getTime(), STANDAARD);
}

type Doe = { doe: "stil" | "verder" | "nu"; tot?: "uur" | "morgen" | "zelf" };
export function achtergrondRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);
  app.get("/api/achtergrond", async () => achtergrond());
  app.post<{ Params: { taak: string }; Body: Doe }>("/api/achtergrond/:taak", { schema: { body: object({ doe: { enum: ["stil", "verder", "nu"] }, tot: { enum: ["uur", "morgen", "zelf"] } }, ["doe"]) } }, async (req, reply) => {
    const { taak } = req.params, { doe, tot = "zelf" } = req.body, alles = taak === "alles";
    // De naam uit onze eigen lijst, niet die uit het adres.
    const welke = (Object.keys(TAKEN) as Taak[]).filter((t) => alles || t === taak);
    if (!welke.length) return reply.code(404).send({ error: "Deze taak bestaat niet" });
    if (taak === "backup") return reply.code(400).send({ error: "Back-ups gaan altijd door. Zo raak je bij pech niets kwijt." });
    if (doe === "nu" && alles) return reply.code(400).send({ error: "Kies één taak om meteen te doen" });
    if (doe === "stil") zetStil(welke, tot === "uur" ? Date.now() + 3600_000 : tot === "morgen" ? morgen() : 0);
    else if (doe === "verder") gaVerder(welke);
    else { doeNu(welke[0]); void Promise.resolve(BEGIN.get(welke[0])?.()).catch((e) => console.error("achtergrond:", (e as Error).message)); }
    return achtergrond();
  });
}
