/**
 * Afvinklijstjes in een notitie. Een regel die begint met ☐ of ☑ is een punt van het lijstje; verder is een notitie gewoon tekst,
 * dus zoeken, delen, exporteren en de tijdmachine werken vanzelf (de import uit Google Keep schrijft het ook zo).
 *
 * Een lijstje kan vanzelf weer opengaan: elke dag, elke werkdag, op maandag of op de eerste van de maand.
 */
import type { FastifyInstance } from "fastify";
import { db } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { registreerVertrek } from "../vertrek/index.js";
import { blocked, checkZone, formatDay, nextDue, parseDay, today } from "./store.js";
import { fail } from "./basis.js";

export const HERHAAL_FEATURE = "notitie-herhaal-v1";
FEATURES.push(HERHAAL_FEATURE); // hier en niet in de lijst zelf: daar botst elke nieuwe regel met die van een ander
const ELKE = ["", "dag", "werkdag", "week", "maand"] as const;
type Elke = (typeof ELKE)[number];
const kanNiet = () => blocked() ?? (runtime.featureMissing(HERHAAL_FEATURE) ? "Je servers worden nog bijgewerkt. Lijstjes die vanzelf weer opengaan kunnen daarna." : null);
registreerVertrek({ id: "notitie-herhaal", naam: "Lijstjes die vanzelf weer opengaan", tabellen: ["notitie_herhaal"] });

export const herhaalt = (noteId: number) => (db.prepare("SELECT elke FROM notitie_herhaal WHERE note_id = ?").pluck().get(noteId) as Elke | undefined) ?? "";
export const weerOpen = (tekst: string) => tekst.replace(/^(\s*)☑/gm, "$1☐");

/** De eerste dag na `dag` waarop het lijstje weer opengaat. Een week begint op maandag, een maand op de eerste. */
export function volgendeKeer(elke: Elke, dag: string): string {
  if (elke === "maand") return `${nextDue(`${dag.slice(0, 7)}-01`, "maand", dag).slice(0, 7)}-01`;
  if (elke !== "week") return nextDue(dag, elke, dag);
  const d = new Date(parseDay(dag)); return formatDay(d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7)));
}

export function notitieHerhaalRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.put<{ Params: { id: string }; Body: { elke: Elke; tz?: string } }>("/api/notities/:id/herhaal", { schema: { body: object({ elke: { enum: ELKE }, tz: string(100) }, ["elke"]) } }, async (req) => {
    const why = kanNiet(); if (why) throw fail(503, why);
    const id = Number(req.params.id), { elke } = req.body, tz = checkZone(req.body.tz || "Europe/Amsterdam");
    if (!db.prepare("SELECT 1 FROM user_notes WHERE id = ? AND user_id = ? AND deleted_at IS NULL").get(id, uid(req))) throw fail(404, "Deze notitie bestaat niet meer");
    if (!elke) db.prepare("DELETE FROM notitie_herhaal WHERE note_id = ?").run(id);
    else db.prepare("INSERT INTO notitie_herhaal (note_id, user_id, elke, tz, volgende) VALUES (?,?,?,?,?) ON CONFLICT(note_id) DO UPDATE SET elke = excluded.elke, tz = excluded.tz, volgende = excluded.volgende")
      .run(id, uid(req), elke, tz, volgendeKeer(elke, today(tz)));
    return { herhaal: elke };
  });
}

/** Lijstjes waarvan de dag er is. Was de cloud toen uit, dan gebeurt het alsnog één keer. */
export function openLijstjes(now = Date.now()): number {
  if (!runtime.isLeader() || kanNiet()) return 0;
  let n = 0;
  for (const h of db.prepare("SELECT h.*, n.body, n.updated FROM notitie_herhaal h JOIN user_notes n ON n.id = h.note_id WHERE h.volgende <= ? AND n.deleted_at IS NULL LIMIT 500").all(formatDay(now + 14 * 36e5)) as { note_id: number; elke: Elke; tz: string; volgende: string; body: string; updated: number }[]) {
    const dag = today(h.tz, now); if (h.volgende > dag) continue; // daar is het nog gisteren
    const tekst = weerOpen(h.body);
    db.transaction(() => {
      if (tekst !== h.body) db.prepare("UPDATE user_notes SET body = ?, updated = ? WHERE id = ?").run(tekst, Math.max(now, h.updated + 1), h.note_id);
      db.prepare("UPDATE notitie_herhaal SET volgende = ? WHERE note_id = ?").run(volgendeKeer(h.elke, dag), h.note_id);
    })();
    n++;
  }
  return n;
}
