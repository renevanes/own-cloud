/**
 * Namens een ander: iemand laat een collega of partner namens zich mailen, of zijn agenda bijhouden. Alleen de persoon zelf geeft dat, en
 * beiden kunnen er elk moment mee stoppen. Wat er dan mag staat in stand.ts, de mail in post.ts en de agenda in agenda.ts.
 */
import type { FastifyInstance } from "fastify";
import { integer, list, object } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { geldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { FEATURES } from "../cluster/updates.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { regelsVan } from "../gezin/stil.js";
import { gast } from "../groepen/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { postvak } from "../postvakken/toegang.js";
import { lees as logboek, schrijf } from "../rollen/logboek.js";
import { vertaalBericht, vertaalOm } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { getUser, listUsers } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { nogOpen, zetAgendas } from "./agenda.js";
import { houAllesTegen } from "./post.js";
import { geldig, machtigingen, regel, type Machtiging, type Mailrecht } from "./stand.js";

export const MACHTIGEN_FEATURE = "machtigen-v1";
FEATURES.push(MACHTIGEN_FEATURE);
const REGEL = "machtigen", LINK = "instellingen/namens", GEDAAN = ["namens-mail", "namens-agenda", "namens-lezen"];
registreerInstelling({ id: REGEL, soort: "aan", standaard: true, strengst: (a, b) => a && b, alleenBeheer: true, recht: true, vak: "mail", naam: "Namens een ander mailen en de agenda bijhouden", icoon: "wissel",
  uitleg: "Iemand mag een ander namens zich laten mailen of zijn agenda laten bijhouden. Zet je dit uit, dan stopt het ook voor wie het al deed." });
registreerSoort({ id: "delen.namens", onderdeel: "delen", naam: "Namens een ander", uitleg: "Iemand laat jou namens zich mailen of zijn agenda bijhouden, of dat stopt.", standaard: { telefoon: false, computer: false },
  doen: ["Je hoeft niets te doen. Bij Namens jou zie je wat er nu mag, en tot wanneer."], knop: "Bekijken", naar: LINK });

const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(MACHTIGEN_FEATURE) ? "Je servers worden nog bijgewerkt. Iemand namens je laten mailen kan daarna." : null);
/** Een gewoon account: geen gast, groep of postvak, en geen kind waarvoor een ouder de regels maakt. */
const gewoon = (id: number) => getUser(id)?.status === "active" && !gast(id) && !postvak(id) && !regelsVan(id);
const mag = (gever: number) => geldt(REGEL, gever).waarde !== false;
regel.mag = (gever, wie) => gewoon(gever) && gewoon(wie) && mag(gever);

const naam = (id: number) => getUser(id)?.name ?? "";
const eerder = (gever: number, wie: number) => JSON.parse(db.prepare("SELECT eerder FROM machtigingen WHERE user_id=? AND wie=?").pluck().get(gever, wie) as string | undefined ?? "{}");
const zeg = (aan: number, over: number, titel: (naam: string) => string, tekst: string) => meld(aan, "delen.namens", { titel: vertaalOm(taalVoor(aan), (vast) => titel(vast(naam(over)))), tekst: vertaalBericht(taalVoor(aan), tekst, { los: true }), vertaald: true, link: LINK });

interface Wil { mail: Mailrecht; zichtbaar: boolean; agendas: number[]; tot: number | null }
function geef(gever: number, wie: number, wil: Wil, nu = Date.now()) {
  const was = machtigingen({ gever, wie })[0];
  db.transaction(() => {
    const e = zetAgendas(gever, wie, wil.agendas, eerder(gever, wie));
    db.prepare(`INSERT INTO machtigingen (user_id, wie, mail, zichtbaar, agendas, eerder, tot, sinds) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(user_id, wie) DO UPDATE SET mail=excluded.mail, zichtbaar=excluded.zichtbaar, agendas=excluded.agendas, eerder=excluded.eerder, tot=excluded.tot`)
      .run(gever, wie, wil.mail, wil.zichtbaar ? 1 : 0, JSON.stringify(wil.agendas), JSON.stringify(e), wil.tot, nu);
    if (wil.mail === "nee") houAllesTegen(gever, wie);
  })();
  schrijf(gever, { soort: "namens-bij", over: wie, detail: [wil.mail === "nee" ? "" : wil.mail, wil.agendas.length ? "agenda" : ""].filter(Boolean).join(" ") });
  if (was) zeg(wie, gever, (n) => `Wat je namens ${n} mag, is veranderd`, "Bij Namens jou zie je wat er nu mag, en tot wanneer.");
  else zeg(wie, gever, (n) => `Je mag nu dingen doen namens ${n}`, "Bij Namens jou zie je wat er nu mag, en tot wanneer.");
}
/** Haalt alles weg wat erbij hoort. Geeft terug hoeveel berichten er daardoor niet meer weggaan. Binnen een transactie. */
function haalWeg(gever: number, wie: number, e = eerder(gever, wie)): number {
  db.prepare("DELETE FROM machtigingen WHERE user_id=? AND wie=?").run(gever, wie);
  zetAgendas(gever, wie, [], e);
  return houAllesTegen(gever, wie);
}
/** `door`: wie het stopte; null als het vanzelf stopt. Wie het niet zelf deed, hoort het. */
export function stop(m: Pick<Machtiging, "gever" | "wie">, door: number | null, waarom: "" | "einde" | "regel" = "") {
  const gestopt = db.transaction(() => haalWeg(m.gever, m.wie))();
  schrijf(door ?? m.gever, { soort: "namens-weg", over: door === m.wie ? m.gever : m.wie, detail: waarom || (door === m.wie ? "zelf" : door !== null && door !== m.gever ? "eigenaar" : "") });
  const reden = waarom === "einde" ? "De einddatum is voorbij." : waarom === "regel" ? "Het mag niet meer in deze cloud." : door !== null && door !== m.gever && door !== m.wie ? "De eigenaar van de cloud heeft het gestopt." : "";
  if (door !== m.wie) zeg(m.wie, m.gever, (n) => `Je doet niets meer namens ${n}`, gestopt ? "Mail die nog klaarstond is niet verstuurd." : reden || "Het is gestopt.");
  if (door !== m.gever) zeg(m.gever, m.wie, (n) => `${n} doet niets meer namens jou`, reden || "Het is gestopt.");
}
registreerVertrek({ id: "namens", naam: "Namens een ander", eigen: true, wissen: (id) => { for (const m of [...machtigingen({ gever: id }), ...machtigingen({ wie: id })]) haalWeg(m.gever, m.wie, {}); } });

/** Stopt wat voorbij is of niet meer mag. Mag iemand nergens meer bij (de agenda is weg, of niet meer gedeeld), dan blijft er ook niets over. */
export function machtigRonde(nu = Date.now()) {
  if (!runtime.isLeader() || dicht()) return;
  for (const m of machtigingen()) {
    if (!geldig(m, nu)) stop(m, null, m.tot && m.tot <= nu ? "einde" : "regel");
    else if (m.mail === "nee" && !nogOpen(m.wie, m.agendas).length) stop(m, null);
  }
}

/** Voor het overzicht van de eigenaar: wie er namens wie iets mag. */
export const wieNamensWie = () => machtigingen().map((m) => ({ id: `${m.gever}-${m.wie}`, van: naam(m.gever), met: naam(m.wie), mail: m.mail, agenda: nogOpen(m.wie, m.agendas).length > 0, tot: m.tot }));
/** De eigenaar van de cloud trekt het in. Was het er nog? */
export function trekIn(id: string, door: number): boolean {
  const [gever, wie] = id.split("-").map(Number), m = gever && wie ? machtigingen({ gever, wie })[0] : undefined;
  if (m) stop(m, door);
  return !!m;
}

export function machtigRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const agendasVan = (id: number) => db.prepare("SELECT id, name AS naam, color AS kleur FROM calendars WHERE user_id=? AND id NOT IN (SELECT calendar_id FROM agenda_volgen) ORDER BY id").all(id) as { id: number; naam: string; kleur: string }[];
  const toon = (m: Machtiging, ander: number) => ({ id: ander, naam: naam(ander), adres: getUser(ander)?.address ?? "", mail: m.mail, zichtbaar: m.zichtbaar, tot: m.tot, sinds: m.sinds, agendas: agendasVan(m.gever).filter((a) => nogOpen(m.wie, m.agendas).includes(a.id)) });
  const overzicht = (me: number) => {
    const nu = Date.now(), van = machtigingen({ gever: me }).filter((m) => geldig(m, nu)), kan = gewoon(me) && mag(me);
    return {
      reden: dicht(), kan, mijn: van.map((m) => toon(m, m.wie)), voor: machtigingen({ wie: me }).filter((m) => geldig(m, nu)).map((m) => toon(m, m.gever)),
      agendas: agendasVan(me), mensen: kan ? listUsers().filter((u) => u.id !== me && gewoon(u.id) && !van.some((m) => m.wie === u.id)).map((u) => ({ id: u.id, naam: u.name })) : [],
      log: logboek({ over: me, aantal: 5, soorten: GEDAAN }).regels.map(({ at, soort, wie, detail }) => ({ at, soort, wie, detail })),
    };
  };
  app.get("/api/namens", async (req) => overzicht(uid(req)));
  app.put<{ Params: { wie: string }; Body: Wil }>("/api/namens/:wie", {
    schema: { body: object({ mail: { type: "string", enum: ["nee", "sturen", "lezen"] }, zichtbaar: { type: "boolean" }, agendas: list(integer(1), 50), tot: { type: ["integer", "null"], minimum: 1, maximum: Number.MAX_SAFE_INTEGER } }, ["mail", "zichtbaar", "agendas", "tot"]) },
  }, async (req, reply) => {
    const me = uid(req), wie = Number(req.params.wie), b = req.body, weg = dicht(), fout = (code: number, error: string) => reply.code(code).send({ error });
    if (weg) return fout(409, weg);
    if (!mag(me)) return fout(403, "De eigenaar van deze cloud heeft dit uitgezet");
    if (!gewoon(me)) return fout(403, "Dit kan niet met jouw account");
    if (wie === me || !gewoon(wie)) return fout(400, "Kies een ander met een eigen account in deze cloud");
    const agendas = [...new Set(b.agendas)], eigen = agendasVan(me).map((a) => a.id);
    if (agendas.some((a) => !eigen.includes(a))) return fout(400, "Kies een agenda van jezelf");
    if (b.mail === "nee" && !agendas.length) return fout(400, "Kies wat diegene mag: mailen, je agenda bijhouden, of allebei");
    if (b.tot !== null && b.tot <= Date.now()) return fout(400, "Kies een einddatum die nog komt");
    geef(me, wie, { ...b, agendas });
    return overzicht(me);
  });
  /** Stoppen, door wie het gaf (`wie`) of door wie het deed (`voor`). */
  app.delete<{ Params: { wie: string } }>("/api/namens/:wie", async (req) => { for (const m of machtigingen({ gever: uid(req), wie: Number(req.params.wie) })) stop(m, m.gever); return overzicht(uid(req)); });
  app.delete<{ Params: { gever: string } }>("/api/namens/voor/:gever", async (req) => { for (const m of machtigingen({ gever: Number(req.params.gever), wie: uid(req) })) stop(m, m.wie); return overzicht(uid(req)); });
}
