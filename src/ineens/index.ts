/**
 * Ineens veel tegelijk: gaat er bij iemand in een uur veel weg of verandert er veel, dan zegt je cloud dat, en zet hij het op verzoek in één keer terug.
 * Worden bestanden daarbij onleesbaar (kern.ts), dan houdt hij bovendien elke wijziging tegen van de computers en gekoppelde mappen van die persoon, tot
 * die zegt wat er moet gebeuren. In de app zelf kan alles gewoon.
 *
 * Tellen gebeurt in tellen.ts, terugzetten in terug.ts. Een ronde van de cloud zelf telt niet mee (door.ts).
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { object } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { geldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { noteer } from "../centraallog/vang.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { db } from "../db.js";
import { blocked, meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { mijnPostvakken, postvak } from "../postvakken/toegang.js";
import { inPostvak } from "../security/logboek.js";
import { getUser, OWNER_ID } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { vanzelf, type Programma } from "./door.js";
import { bezig, bron, erbij, laatsteUur, niets, pak, ruim, som, STUK, UUR, vergeet, type Telling } from "./tellen.js";
import { zetTerug } from "./terug.js";

const FEATURE = "ineens-v1", DAG = 24 * UUR, BLIJFT = 90 * DAG;
FEATURES.push(FEATURE);
registreerVertrek({ id: "ineens", naam: "Ineens veel tegelijk", tabellen: ["ineens"], eigen: true });
registreerInstelling({ id: "ineens-veel", naam: "Waarschuwen als er ineens veel weg is of verandert", icoon: "bel", uitleg: "Mail, foto's, bestanden, afspraken en meer, bij elkaar in een uur. Je zet het dan in één keer terug. Worden bestanden ineens onleesbaar, dan hoor je dat altijd.",
  soort: "getal", vak: "bewaren", standaard: 300, strengst: (a: number, b: number) => (a && b ? Math.min(a, b) : a || b), keuzes: [[100, "Vanaf 100 in een uur"], [300, "Vanaf 300 in een uur"], [1000, "Vanaf 1.000 in een uur"], [0, "Niet waarschuwen"]] });
const LINK = "instellingen/ineens";
registreerSoort({ id: "veilig.ineens", onderdeel: "cloud", naam: "Er is ineens veel weg of veranderd", uitleg: "Meer dan je bij Regels koos, in een uur tijd. Of je bestanden worden onleesbaar.",
  doen: ["Deed je dit zelf? Kies dan Dit klopt.", "Was jij het niet? Kies Alles terugzetten.", "Wijzig daarna je wachtwoord, en sluit bij Toestellen af wat je niet kent."], knop: "Bekijken" });

/** open: gemeld. rem: gemeld, en programma's worden tegengehouden. klopt: het was de bedoeling. terug: wordt of is teruggezet. */
export interface Rij { id: string; user_id: number; van: number; tot: number; wat: string; door: string; stand: "open" | "rem" | "klopt" | "terug"; terug: number; klaar: number | null }
const kan = () => !runtime.featureMissing(FEATURE);
const laatste = (user: number, nu: number) => db.prepare("SELECT * FROM ineens WHERE user_id = ? AND tot > ? ORDER BY van DESC, tot DESC LIMIT 1").get(user, nu - UUR) as Rij | undefined;

/** Van een gedeeld postvak hoort iedereen die erin mag het. */
const wie = (user: number) => (postvak(user) ? db.prepare("SELECT user_id FROM postvak_leden WHERE postvak_id = ?").pluck().all(user) as number[] : [user]);
function zeg(r: Rij) {
  const t = JSON.parse(r.wat) as Telling, weg = som(t.weg) + som(t.leeg), rem = r.stand === "rem";
  const [titel, tekst] = rem ? ["Je bestanden worden onleesbaar gemaakt", `Al ${som(t.stuk)} bestanden zijn ineens niet meer te lezen. Je cloud houdt daarom tegen wat je computers en gekoppelde mappen veranderen. Je zet alles in één keer terug.`]
    : weg >= som(t.anders) ? ["Er is ineens veel weg", `In een uur is er ${weg} keer iets weggegooid. Klopt dat niet, dan zet je het in één keer terug.`]
      : ["Er is ineens veel veranderd", `In een uur kregen ${som(t.anders)} bestanden een andere inhoud. Kijk of dat klopt. De vorige inhoud is er nog.`];
  for (const u of wie(r.user_id)) {
    meld(u, "veilig.ineens", { titel, tekst, link: LINK, sleutel: `${r.id}:${r.stand}`, altijd: rem });
    if (rem) void inPostvak(u, titel, `${tekst}\n\nOpen je cloud en ga naar Instellingen, Beveiliging. Koppel de computer waar het op gebeurt los van het netwerk.`);
  }
  // Bij gijzelsoftware loopt meer gevaar dan van één persoon: dan weet ook de eigenaar het.
  if (rem && !wie(r.user_id).includes(OWNER_ID)) meld(OWNER_ID, "veilig.ineens", { titel, tekst: `Dit gebeurt bij ${getUser(r.user_id)?.name ?? ""}. Je cloud houdt tegen wat computers en gekoppelde mappen daar veranderen. Vraag diegene om te kijken.`, link: "instellingen/ieders", sleutel: `${r.id}:eigenaar` });
  noteer("warn", "cloud", rem ? "Bij iemand worden ineens veel bestanden onleesbaar. Wijzigingen van programma's worden tegengehouden" : "Bij iemand is er ineens veel weg of veranderd");
}

/** Kijkt naar het laatste uur van deze persoon. Net na een wijziging, en elke minuut zolang er iets loopt. */
export function kijk(user: number, nu = Date.now()) {
  if (!runtime.isLeader() || blocked() || !kan()) return;
  const { alles, van } = laatsteUur(user, nu), stuk = som(alles.stuk) >= STUK, grens = geldt("ineens-veel", user).waarde as number, veel = grens > 0 && (som(alles.weg) + som(alles.anders) >= grens || som(alles.leeg) >= grens);
  let r = laatste(user, nu);
  // Dat het weggooien klopte, zegt niets over bestanden die daarna onleesbaar worden. En wat na het terugzetten gebeurt, is een nieuwe keer.
  if (r && ((r.stand === "klopt" && stuk && som((JSON.parse(r.wat) as Telling).stuk) < STUK) || (r.stand === "terug" && r.klaar))) r = undefined;
  if (r?.stand === "terug" || (!r && !stuk && !veel)) return;
  const nieuw = pak(user); if (!nieuw) return;
  const wat = r ? erbij(JSON.parse(r.wat) as Telling, nieuw.los) : alles, door = new Map((JSON.parse(r?.door ?? "[]") as Programma[]).map((p) => [p.id, p])); for (const p of nieuw.door) door.set(p.id, p);
  const eerst = r?.stand, rij: Rij = { id: r?.id ?? crypto.randomUUID(), user_id: user, van: r?.van ?? van, tot: nu, wat: JSON.stringify(wat), door: JSON.stringify([...door.values()]), stand: r?.stand === "klopt" ? "klopt" : stuk || r?.stand === "rem" ? "rem" : "open", terug: 0, klaar: null };
  db.transaction(() => {
    db.prepare("INSERT INTO ineens (id, user_id, van, tot, wat, door, stand) VALUES (@id, @user_id, @van, @tot, @wat, @door, @stand) ON CONFLICT (id) DO UPDATE SET tot = @tot, wat = @wat, door = @door, stand = @stand").run({ id: rij.id, user_id: user, van: rij.van, tot: rij.tot, wat: rij.wat, door: rij.door, stand: rij.stand });
    const zet = db.prepare("INSERT OR IGNORE INTO ineens_mail (ineens_id, message_id, folder) VALUES (?, ?, ?)"); for (const m of nieuw.mail) zet.run(rij.id, m.id, m.folder);
  })();
  if (rij.stand !== eerst) zeg(rij);
}
bron.kijk = kijk;

/** Mag een programma nu iets van deze persoon veranderen? Zo niet, dan de zin die het programma laat zien. */
export function tegengehouden(user: number): string | null {
  return kan() && db.prepare("SELECT 1 FROM ineens WHERE user_id = ? AND stand = 'rem'").get(user) ? "Je cloud houdt dit tegen, want er worden ineens veel bestanden onleesbaar. Open je cloud, Instellingen, Beveiliging, en kies wat er moet gebeuren." : null;
}
/** Wacht er iets op een antwoord van deze persoon? Voor Vandaag (doen.ts). */
export const openRem = (user: number) => kan() && !!db.prepare("SELECT 1 FROM ineens WHERE user_id = ? AND stand = 'rem'").get(user);

const lopend = new Set<string>();
/** Zet terug, ook als het na een herstart nog niet klaar was. */
async function terug(r: Rij) {
  if (lopend.has(r.id)) return; lopend.add(r.id);
  try {
    await vanzelf(() => zetTerug(r, (n) => db.prepare("UPDATE ineens SET terug = terug + ? WHERE id = ?").run(n, r.id)));
    db.transaction(() => { db.prepare("UPDATE ineens SET klaar = ? WHERE id = ?").run(Date.now(), r.id); db.prepare("DELETE FROM ineens_mail WHERE ineens_id = ?").run(r.id); })(); vergeet(r.user_id);
  } catch (e) { console.error("ineens veel, terugzetten:", (e as Error).message); } finally { lopend.delete(r.id); }
}
/** Elke minuut. */
export async function ineensRonde(nu = Date.now()) {
  if (!runtime.isLeader() || blocked() || !kan()) return;
  for (const u of [...bezig()]) if (laatste(u, nu)) kijk(u, nu);
  ruim(nu);
  for (const r of db.prepare("SELECT * FROM ineens WHERE stand = 'terug' AND klaar IS NULL").all() as Rij[]) await terug(r);
  if (db.prepare("SELECT 1 FROM ineens WHERE tot < ? AND stand <> 'rem'").get(nu - BLIJFT)) db.transaction(() => {
    db.prepare("DELETE FROM ineens WHERE tot < ? AND stand <> 'rem'").run(nu - BLIJFT); db.prepare("DELETE FROM ineens_mail WHERE ineens_id NOT IN (SELECT id FROM ineens)").run();
  })();
}

export function ineensRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const van = (me: number) => mijnPostvakken(me), vraag = (n: number) => Array(n).fill("?").join(",");
  const toon = (me: number) => ({
    grens: geldt("ineens-veel", me).waarde as number,
    keren: !kan() ? [] : (db.prepare(`SELECT * FROM ineens WHERE user_id IN (${vraag(van(me).length)}) ORDER BY van DESC LIMIT 20`).all(...van(me)) as Rij[]).map((r) => ({
      id: r.id, van: r.van, tot: r.tot, stand: r.stand, terug: r.terug, klaar: !!r.klaar, wat: JSON.parse(r.wat) as Telling, postvak: r.user_id === me ? null : getUser(r.user_id)?.name ?? null,
      door: (JSON.parse(r.door) as Programma[]).map((p) => ({ naam: p.naam, soort: p.soort, los: p.user === me })),
    })),
  });
  app.get("/api/ineens", async (req) => toon(uid(req)));
  app.post<{ Params: { id: string }; Body: { doe: "klopt" | "terug" } }>("/api/ineens/:id", { schema: { body: object({ doe: { enum: ["klopt", "terug"] } }, ["doe"]) } }, async (req) => {
    const me = uid(req), zoek = () => (kan() ? db.prepare("SELECT * FROM ineens WHERE id = ?").get(req.params.id) as Rij | undefined : undefined); let r = zoek();
    if (!r || !van(me).includes(r.user_id)) throw Object.assign(new Error("Dit is er niet meer"), { statusCode: 404 });
    if (r.stand === "terug") return toon(me);
    if (r.tot > Date.now() - UUR) { kijk(r.user_id); r = zoek()!; } // wat er de laatste minuut nog bij kwam, hoort er ook bij
    db.prepare("UPDATE ineens SET stand = ? WHERE id = ?").run(req.body.doe, r.id);
    if (req.body.doe === "terug") void terug({ ...r, stand: "terug" });
    return toon(me);
  });
}
