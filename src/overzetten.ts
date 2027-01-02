import type { FastifyInstance } from "fastify";
import { object } from "./apiContract.js";
import { persoon, requireAuth } from "./auth.js";
import { googleLoopt } from "./contacten/bron.js";
import { db, getSetting, setSetting } from "./db.js";
import { gmailConfig } from "./gmail/sync.js";
import { plaats } from "./krapste.js";
import { sources } from "./mail/start.js";
import { opgehaald, telFout, telling, telZoNodig, wordtGeteld } from "./mail/telling.js";
import { clusterHealth } from "./settingsRoutes.js";
import { OWNER_ID } from "./users.js";

/**
 * Wat mist er nog? Per gekoppeld postvak wat er binnen is, en één lijst met wat er nog te doen is. Wat de cloud zelf kan zien
 * (is alle mail er, is er een back-up) gaat vanzelf op klaar; de rest vink je af. Wat afgevinkt is, onthouden we per persoon.
 */
export interface Punt { id: string; soort: "mail" | "fout" | "plan" | "agenda" | "contacten" | "fotos" | "bestanden" | "lijstjes" | "accounts" | "backup"; bron?: string; af: boolean; /** Zelf af te vinken. */ zelf: boolean; aantal?: number }

const sleutel = (userId: number) => `overzetten_af:${userId}`;
const afgevinkt = (userId: number): string[] => { try { return JSON.parse(getSetting(sleutel(userId)) ?? "[]"); } catch { return []; } };

const tel = (sql: string, userId: number) => db.prepare(sql).pluck().get(userId) as number;

/** Van het vangnet (na het overstappen) halen we niets op, dus daar kan ook niets missen. */
const bronnen = (userId: number) => sources(userId).filter((s) => s.id !== "gmail" || gmailConfig().mode === "naast")
  .map((s) => ({ ...s, complete: opgehaald(s.id), telling: telling(s.id, s.address), telt: wordtGeteld(s.id), telFout: telFout(s.id) }));

function view(userId: number) {
  const eigenaar = userId === OWNER_ID, lijst = bronnen(userId), vink = new Set(afgevinkt(userId)), punten: Punt[] = [];
  const zelf = (id: string, soort: Punt["soort"], meer: Partial<Punt> = {}) => punten.push({ id, soort, zelf: true, af: vink.has(id), ...meer });
  for (const s of lijst) {
    if (s.error) punten.push({ id: `fout:${s.id}`, soort: "fout", bron: s.id, zelf: false, af: false });
    const t = s.telling, binnen = t ? t.hier >= t.totaal : !!s.finished && !s.days;
    if (binnen) punten.push({ id: `mail:${s.id}`, soort: "mail", bron: s.id, zelf: false, af: true });
    else zelf(`mail:${s.id}`, "mail", { bron: s.id });
    if (s.plan) punten.push({ id: `plan:${s.id}`, soort: "plan", bron: s.id, zelf: false, af: s.plan.includes("klaar") });
  }
  // Van een andere dienst vanzelf bijgehouden (bijhouden/index.ts): dan mist er niets.
  const bij = new Set(db.prepare("SELECT DISTINCT soort FROM bijhouden_plek WHERE user_id = ? AND aan = 1 AND gelukt IS NOT NULL").pluck().all(userId) as string[]);
  if (eigenaar) zelf("accounts", "accounts", { aantal: lijst.length });
  const volgt = eigenaar && gmailConfig().mode === "naast" && gmailConfig().calendars.length > 0;
  zelf("agenda", "agenda", { aantal: tel("SELECT COUNT(*) FROM events e JOIN calendars c ON c.id = e.calendar_id WHERE c.user_id = ?", userId), ...(volgt || bij.has("agenda") ? { af: true, zelf: false } : {}) });
  zelf("contacten", "contacten", { aantal: tel("SELECT COUNT(*) FROM contacts WHERE user_id = ?", userId), ...(googleLoopt(userId) || bij.has("contacten") ? { af: true, zelf: false } : {}) });
  zelf("fotos", "fotos", { aantal: tel("SELECT COUNT(*) FROM photos WHERE user_id = ? AND deleted_at IS NULL", userId) });
  zelf("bestanden", "bestanden", { aantal: tel("SELECT COUNT(*) FROM files WHERE user_id = ? AND path IS NOT NULL", userId) });
  zelf("lijstjes", "lijstjes", { aantal: tel("SELECT COUNT(*) FROM (SELECT user_id FROM user_notes WHERE deleted_at IS NULL UNION ALL SELECT user_id FROM tasks WHERE deleted_at IS NULL) WHERE user_id = ?", userId) });
  const cluster = eigenaar ? clusterHealth.info?.() : undefined;
  if (cluster) punten.push({ id: "backup", soort: "backup", zelf: false, af: cluster.stores.some((s) => s.purpose === "backup") });
  return { owner: eigenaar, bronnen: lijst, punten };
}

/** Voor het scherm hoort daar bij hoeveel er nog past, op de server met de minste ruimte. */
const scherm = async (userId: number) => ({ ...view(userId), ...await plaats(userId) });

/** Hoeveel er nog openstaat, voor de lijst met alles wat nog moet (doen.ts). */
export const openPunten = (userId: number) => view(userId).punten.filter((p) => !p.af).length;

export function overzettenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  /** Het scherm vraagt dit elke paar seconden; tellen gebeurt alleen als het nodig is, en op de achtergrond. */
  app.post("/api/overzetten/stand", async (req) => {
    for (const s of bronnen(persoon(req))) void telZoNodig(s.id, s.address);
    return scherm(persoon(req));
  });
  app.put<{ Body: { id: string; af: boolean } }>("/api/overzetten/af", {
    schema: { body: object({ id: { type: "string", pattern: "^[a-z]+(:[a-z0-9]{1,20})?$" }, af: { type: "boolean" } }, ["id", "af"]) },
  }, async (req, reply) => {
    const me = persoon(req), { id, af } = req.body, kan = new Set(view(me).punten.filter((p) => p.zelf).map((p) => p.id));
    if (!kan.has(id)) return reply.code(404).send({ error: "Dit staat niet meer op je lijst" });
    // Vinkjes van postvakken die weg zijn, ruimen we meteen op.
    setSetting(sleutel(me), JSON.stringify([...afgevinkt(me).filter((x) => x !== id && kan.has(x)), ...(af ? [id] : [])]));
    return scherm(me);
  });
}
