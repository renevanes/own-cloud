/**
 * Dingen die opvallen in het logboek (ISO 27001, 5.25 en 8.16): veel mislukte pogingen om in te loggen, en een nieuw apparaat vlak daarna. Je cloud beslist niet of
 * het een voorval is. Hij legt het voor, en iemand zegt dat het klopt of schrijft het op. Alleen dat antwoord wordt bewaard.
 */
import type { FastifyInstance } from "fastify";
import { object } from "../apiContract.js";
import { requireOwner, uid } from "../auth.js";
import { db } from "../db.js";
import { getUser } from "../users.js";
import { DAG, eis, fout, type T } from "./basis.js";
import { houdTot, schrijfOp } from "./gedaan.js";
import { bewaar } from "./registers.js";
import { bijNieuw } from "./vastzetten.js";

/** Zoveel mislukte pogingen op één dag bij één persoon. Een paar keer mis typen hoort erbij. */
const VEEL = 25, TERUG = 14 * DAG;
export interface Signaal { id: string; at: number; wie: string; titel: string; uitleg: string; erg: boolean }

/** Wat er de laatste twee weken opviel en waar nog niemand iets van zei. */
export function signalen(t: T = (s) => s, nu = Date.now()): Signaal[] {
  const rijen = db.prepare("SELECT user_id, at, soort, aantal FROM security_events WHERE at > ? AND soort IN ('mislukt','nieuw') ORDER BY at").all(nu - TERUG) as { user_id: number; at: number; soort: string; aantal: number }[], beslist = new Set(db.prepare("SELECT id FROM compliance_signaal").pluck().all() as string[]);
  const per = new Map<string, { wie: number; at: number; mis: number }>();
  for (const r of rijen.filter((x) => x.soort === "mislukt")) { const id = ["inlog", r.user_id, new Date(r.at).toISOString().slice(0, 10)].join(":"), p = per.get(id) ?? { wie: r.user_id, at: r.at, mis: 0 }; p.mis += r.aantal; p.at = r.at; per.set(id, p); }
  return [...per].filter(([id, p]) => p.mis >= VEEL && !beslist.has(id)).flatMap(([id, p]) => {
    const naam = getUser(p.wie)?.name; if (!naam) return [];
    const erg = rijen.some((r) => r.soort === "nieuw" && r.user_id === p.wie && r.at >= p.at - DAG && r.at <= p.at + DAG);
    return [{ id, at: p.at, erg, wie: naam, titel: t(`Er is ${p.mis} keer vergeefs ingelogd bij ${naam}`), uitleg: t(erg ? "Rond die tijd is er ook ingelogd op een nieuw apparaat. Vraag of dat klopt." : "Er is daarna niet ingelogd op een nieuw apparaat. Vraag of het een vergeten wachtwoord was.") }];
  }).sort((a, b) => Number(b.erg) - Number(a.erg) || b.at - a.at);
}
/** Wat er eerder opviel en wie zei wat het was, voor het dossier. */
export const beslist = () => db.prepare("SELECT id, at, besluit, naam, voorval FROM compliance_signaal ORDER BY at DESC").all() as { id: string; at: number; besluit: "voorval" | "klopt"; naam: string; voorval: string }[];
export const ruimSignalenOp = (nu: number) => void db.prepare("DELETE FROM compliance_signaal WHERE at < ?").run(houdTot(nu));

export function signaalRoutes(app: FastifyInstance, vertaler: (req: Parameters<typeof uid>[0]) => T) {
  /** `voorval`: het komt in de lijst, met wat je cloud weet. De naam staat in een eigen veld: dat blijft weg uit een dossier zonder namen. Anders blijft alleen staan wie zei dat het klopte. */
  app.post<{ Params: { id: string }; Body: { besluit: "voorval" | "klopt" } }>("/api/compliance/signaal/:id", { preHandler: requireOwner, schema: { body: object({ besluit: { type: "string", enum: ["voorval", "klopt"] } }, ["besluit"]) } }, async (req) => {
    eis(); const nu = Date.now(), t = vertaler(req), s = signalen(t, nu).find((x) => x.id === req.params.id), ik = uid(req); if (!s) throw fout(404, "Hier is al naar gekeken");
    const voorval = req.body.besluit === "voorval" ? bewaar("voorvallen", null, { naam: t("Veel mislukte pogingen om in te loggen"), bij: s.wie, soort: "anders", ontdekt: nu, wat: s.uitleg, risico: "zoek" }, ik, false) : "";
    if (voorval) bijNieuw(voorval, s.at, nu);
    db.prepare("INSERT INTO compliance_signaal (id, at, besluit, naam, voorval) VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING").run(s.id, nu, req.body.besluit, getUser(ik)?.name ?? "", voorval);
    schrijfOp("jij", voorval ? "Iets opvallends opgeschreven als voorval" : "Iets opvallends nagekeken, het klopte", s.titel, ik, nu); return { voorval };
  });
}
