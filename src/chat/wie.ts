/**
 * Wie er in een gesprek zit. Tussen twee mensen, of met mensen die je zelf koos, staat dat vast. Bij een groep, klant, project of bestand praten
 * de mensen mee die daar nu bij mogen: gaat iemand uit de groep, dan ziet hij het gesprek meteen niet meer.
 *
 * Ook de eigenaar van de cloud komt alleen in gesprekken waar hij zelf in zit. Gasten doen alleen mee als iemand ze er zelf bij zette.
 */
import { pathOf } from "../bestanden/store.js";
import { getFile } from "../bestanden/basis.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { gast, groep, ledenVan } from "../groepen/index.js";
import { postvak } from "../postvakken/toegang.js";
import { getUser } from "../users.js";
import { isSchaduw } from "../verbonden/schaduw.js";

export const DEEL = "chat", CHAT_FEATURE = "chat-v1";
FEATURES.push(CHAT_FEATURE);
export const fout = (code: number, tekst: string) => Object.assign(new Error(tekst), { statusCode: code });
export const chatDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(CHAT_FEATURE) ? "Je servers worden nog bijgewerkt. Chatten kan daarna." : null);

export const OVER = ["groep", "klant", "project", "bestand"] as const;
export type Over = (typeof OVER)[number];
export interface Gesprek { id: number; soort: "mens" | "mensen" | Over; ding: string | null; naam: string; sleutel: string | null; user_id: number; gemaakt: number; laatst: number; anders: number; nr: number }
export interface Lid { user_id: number; vanaf: number; gelezen: number; stil: number }

export const haal = (id: unknown) => db.prepare("SELECT * FROM chat_gesprekken WHERE id = ?").get(Number(id)) as Gesprek | undefined;
/** Zelf gekozen mensen, in plaats van wie ergens bij mag. */
export const zelfGekozen = (g: Gesprek) => g.soort === "mens" || g.soort === "mensen";
/** Een mens die Chat aan heeft staan. Wie nog niet binnen is geweest leest het later. */
export const kanChatten = (id: number) => ["active", "invited"].includes(getUser(id)?.status ?? "") && !postvak(id) && !isSchaduw(id) && onderdeelAan(DEEL, id);
export const heet = (id: number) => getUser(id)?.name || "";

/** Wie erbij mag, en hoe het nu heet. Null: het bestaat niet meer. */
function over(g: Pick<Gesprek, "soort" | "ding">): { naam: string; wie: number[] } | null {
  const wie = (sql: string, ...w: unknown[]) => db.prepare(sql).pluck().all(...w) as number[];
  if (g.soort === "groep") { const x = groep(Number(g.ding)); return x ? { naam: x.naam, wie: ledenVan(x.id).map((l) => l.id) } : null; }
  if (g.soort === "bestand") {
    const f = getFile(Number(g.ding)); if (!f) return null;
    const pad = f.deleted_at ? [] : pathOf(db, f.id).map((p) => p.id);
    return { naam: f.name, wie: [f.user_id, ...wie("SELECT member_id FROM resource_shares WHERE kind = 'file' AND status = 'accepted' AND owner_id = ? AND resource_id IN (SELECT value FROM json_each(?))", f.user_id, JSON.stringify(pad))] };
  }
  const x = db.prepare(g.soort === "klant" ? "SELECT naam, user_id FROM klanten WHERE id = ?" : "SELECT naam, user_id FROM klant_projecten WHERE id = ?").get(g.ding) as { naam: string; user_id: number } | undefined;
  return x ? { naam: x.naam, wie: [x.user_id, ...(g.soort === "klant" ? wie("SELECT t.user_id FROM project_team t JOIN klant_projecten p ON p.id = t.project_id WHERE p.klant_id = ?", g.ding) : wie("SELECT user_id FROM project_team WHERE project_id = ?", g.ding))] } : null;
}
const mogen = (o: { wie: number[] }) => new Set(o.wie.filter((id) => !gast(id) && kanChatten(id)));
export const magOver = (soort: Over, ding: string, ik: number) => { const o = over({ soort, ding }); return !!o && mogen(o).has(ik); };

/** Wie er nu in zit. Wie ergens niet meer bij mag gaat er meteen uit; wie bij een groep komt, ziet wat er vanaf dan geschreven wordt. */
export function leden(g: Gesprek): Lid[] {
  const er = db.prepare("SELECT user_id, vanaf, gelezen, stil FROM chat_leden WHERE gesprek_id = ? ORDER BY sinds, user_id").all(g.id) as Lid[], o = zelfGekozen(g) ? null : over(g);
  if (!o) return er;
  const mag = mogen(o), weg = er.filter((l) => !mag.has(l.user_id)), bij = [...mag].filter((id) => !er.some((l) => l.user_id === id)).map((id): Lid => ({ user_id: id, vanaf: g.soort === "groep" ? g.nr : 0, gelezen: g.nr, stil: 0 }));
  if ((weg.length || bij.length || o.naam !== g.naam) && runtime.isLeader() && !chatDicht()) db.transaction(() => {
    for (const l of weg) db.prepare("DELETE FROM chat_leden WHERE gesprek_id = ? AND user_id = ?").run(g.id, l.user_id);
    for (const l of bij) db.prepare("INSERT OR IGNORE INTO chat_leden (gesprek_id, user_id, vanaf, gelezen, sinds) VALUES (?,?,?,?,?)").run(g.id, l.user_id, l.vanaf, l.gelezen, Date.now());
    if (o.naam !== g.naam) db.prepare("UPDATE chat_gesprekken SET naam = ? WHERE id = ?").run(o.naam, g.id);
  })();
  g.naam = o.naam; return [...er.filter((l) => mag.has(l.user_id)), ...bij];
}
/** Een gesprek waar deze persoon in zit; anders bestaat het voor hem niet. */
export function mijn(id: unknown, ik: number): { g: Gesprek; ik: Lid; leden: Lid[] } {
  const g = haal(id), l = g ? leden(g) : [], zelf = l.find((x) => x.user_id === ik); if (!g || !zelf) throw fout(404, "Dit gesprek is er niet meer, of je zit er niet meer in");
  return { g, ik: zelf, leden: l };
}
/** Alle gesprekken waar deze persoon nu in zit, de nieuwste eerst. */
export function mijne(ik: number): { g: Gesprek; ik: Lid; leden: Lid[] }[] {
  const er = db.prepare(`SELECT * FROM chat_gesprekken WHERE id IN (SELECT gesprek_id FROM chat_leden WHERE user_id = @ik) OR (soort = 'groep' AND ding IN (SELECT CAST(groep_id AS TEXT) FROM groep_leden WHERE user_id = @ik))
    OR (soort = 'project' AND ding IN (SELECT project_id FROM project_team WHERE user_id = @ik)) ORDER BY laatst DESC, id DESC`).all({ ik }) as Gesprek[];
  return er.flatMap((g) => { const l = leden(g), zelf = l.find((x) => x.user_id === ik); return zelf ? [{ g, ik: zelf, leden: l }] : []; });
}
/** Waar het over ging is weg: dan blijft het een gewoon gesprek van wie erin zaten. */
export const maakLos = (g: Gesprek, naam = g.naam) => db.prepare("UPDATE chat_gesprekken SET soort = 'mensen', ding = NULL, sleutel = NULL, naam = ? WHERE id = ?").run(naam, g.id);
/** Bestaat de groep, de klant, het project of het bestand nog? */
export const bestaatNog = (g: Gesprek) => zelfGekozen(g) || !!over(g);
