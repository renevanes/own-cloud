/**
 * Je bedrijf inrichten: wat er na de keuze voor een bedrijf nog te doen is, met bij elke stap het scherm waar je het regelt. De
 * server kijkt zelf wat er al staat; wat je niet nodig hebt sla je over. Een nieuwe stap is één regel bij STAPPEN.
 */
import type { FastifyInstance } from "fastify";
import { object } from "./apiContract.js";
import { requireAuth, requireOwner } from "./auth.js";
import { beleidVan } from "./beleid/index.js";
import { db, getSetting, setSetting } from "./db.js";
import { gebruik, onderdeelAan } from "./gebruik/index.js";
import { alleGroepen } from "./groepen/index.js";
import { heeftTweedeStap } from "./security/eisen.js";
import { countUsers, listUsers } from "./users.js";

interface Stap { id: string; naam: string; uitleg: string; icoon: string; naar: string; klaar: () => boolean; als?: () => boolean }
const er = (sql: string) => !!db.prepare(sql).get();
const regel = (id: string) => beleidVan("cloud")[id] !== undefined;
const wachtOp = () => listUsers().filter((u) => u.status === "invited").length;
const STAPPEN: Stap[] = [
  { id: "mensen", naam: "Mensen toevoegen", uitleg: "Eén voor één, of een lijst in één keer.", icoon: "personen", naar: "instellingen/gebruikers", klaar: () => countUsers() > 1 },
  { id: "overzetten", naam: "Alles uit Microsoft 365 overzetten", uitleg: "Mail, agenda's en bestanden van iedereen in één keer.", icoon: "verhuis", naar: "instellingen/bedrijfover", klaar: () => er("SELECT 1 FROM bedrijf_over WHERE stand = 'klaar'") },
  { id: "groepen", naam: "Teams maken", uitleg: "Elk team een eigen map, agenda, takenlijst en als je wilt een mailadres.", icoon: "contacten", naar: "instellingen/groepen", klaar: () => alleGroepen().length > 0 },
  { id: "sets", naam: "Mappen en lijsten klaarzetten", uitleg: "Kant-en-klaar voor een kantoor, salon, praktijk of club.", icoon: "pakket", naar: "instellingen/klaarzetten", klaar: () => getSetting("sets_klaar") === "1" },
  { id: "veilig", naam: "Tweede inlogstap van iedereen", uitleg: "Iedereen krijgt een week om hem in te stellen. Daarna kan wie hem mist nergens meer bij.", icoon: "beveiligd", naar: "instellingen/iedereen", klaar: () => listUsers().filter((u) => u.status === "active").every((u) => heeftTweedeStap(u.id)) },
  { id: "inloggen", naam: "Inloggen met het bedrijfsaccount", uitleg: "Met Microsoft of Google van je bedrijf, als je dat hebt.", icoon: "sleutel", naar: "instellingen/inloggen", klaar: () => er("SELECT 1 FROM inlog_aanbieders WHERE aan = 1") },
  { id: "ruimtes", naam: "Ruimtes en spullen", uitleg: "Zoals een vergaderkamer of een auto, om te reserveren.", icoon: "kaart", naar: "instellingen/samenplannen", klaar: () => er("SELECT 1 FROM ruimtes") },
  { id: "gasten", naam: "Kiezen wie gasten uitnodigt", uitleg: "Nu mag alleen jij iemand van buiten laten meewerken.", icoon: "contacten", naar: "instellingen/afspraken", klaar: () => regel("gasten-uitnodigen") || er("SELECT 1 FROM gasten") },
  { id: "verlof", naam: "Vrije dagen per persoon", uitleg: "Vul in hoeveel dagen iemand heeft, dan telt de rest vanzelf mee.", icoon: "zon", naar: "deel/team/verlof", als: () => onderdeelAan("team"), klaar: () => er("SELECT 1 FROM verlof_recht") },
];
const OVER = "inrichten_over";
const overgeslagen = (): string[] => { try { return JSON.parse(getSetting(OVER) || "[]"); } catch { return []; } };
const stand = () => {
  const over = overgeslagen();
  return { stappen: STAPPEN.filter((s) => s.als?.() ?? true).map(({ klaar, als: _, ...s }) => { const k = klaar(); return { ...s, klaar: k, over: !k && over.includes(s.id) }; }), wachtOp: wachtOp() };
};
/** Hoeveel stappen er nog openstaan; 0 als dit geen bedrijf is. */
export const bedrijfOpen = () => (gebruik() === "bedrijf" ? stand().stappen.filter((s) => !s.klaar && !s.over).length : 0);

export async function bedrijfInrichtRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth); app.addHook("preHandler", requireOwner);
  app.get("/api/bedrijf-inrichten", async () => stand());
  app.put<{ Body: { id: string; over: boolean } }>("/api/bedrijf-inrichten", { schema: { body: object({ id: { enum: STAPPEN.map((s) => s.id) }, over: { type: "boolean" } }, ["id", "over"]) } }, async (req) => {
    const { id, over } = req.body, rest = overgeslagen().filter((x) => x !== id);
    setSetting(OVER, JSON.stringify(over ? [...rest, id] : rest));
    return stand();
  });
}
