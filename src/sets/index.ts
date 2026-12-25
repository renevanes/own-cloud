/**
 * Klaarzetten: met één keuze staan de mappen, takenlijsten, agenda's en ruimtes klaar die bij een soort bedrijf of club horen.
 * Alles is daarna gewoon van jou: wijzigen of weggooien kan altijd. Wat er met dezelfde naam al staat, blijft zoals het is.
 *
 * Een nieuwe set is één blok bij SETS. Teksten in het Nederlands; bij het klaarzetten komen ze in de taal van de eigenaar.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { list, object, string } from "../apiContract.js";
import { childByName, createFolder } from "../bestanden/store.js";
import { STANDAARD, type Keuzes } from "../calendar/boeken.js";
import { SAMEN_FEATURE } from "../calendar/samen.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { today, type Repeat } from "../taken/store.js";

interface Taak { titel: string; herhaal?: Repeat }
interface Pakket {
  id: string; naam: string; uitleg: string; icoon: string;
  ruimtes?: { naam: string; soort: "ruimte" | "ding"; plekken?: number }[];
  mappen?: { naam: string; daarin: { naam: string }[] };
  agendas?: { naam: string; kleur: string }[];
  lijsten?: { naam: string; taken: Taak[] }[];
  boeken?: Partial<Keuzes> & { titel: string };
}
export const SETS: Pakket[] = [
  { id: "salon", naam: "Kapper of salon", uitleg: "Stoelen, een rooster en online een afspraak kiezen.", icoon: "kaart",
    ruimtes: [{ naam: "Stoel 1", soort: "ding" }, { naam: "Stoel 2", soort: "ding" }, { naam: "Behandelkamer", soort: "ruimte", plekken: 2 }],
    mappen: { naam: "Salon", daarin: [{ naam: "Leveranciers" }, { naam: "Personeel" }, { naam: "Kassa en bonnen" }] },
    agendas: [{ naam: "Rooster", kleur: "#0f766e" }],
    lijsten: [{ naam: "Openen en sluiten", taken: [{ titel: "Kassa tellen", herhaal: "werkdag" }, { titel: "Handdoeken wassen", herhaal: "werkdag" }, { titel: "Voorraad nakijken", herhaal: "week" }] }],
    boeken: { titel: "Afspraak in de salon", duur: 30, dagen: [2, 3, 4, 5, 6], vooraf: 2 } },
  { id: "praktijk", naam: "Coach of praktijk", uitleg: "Een spreekkamer, dossiers en gesprekken laten boeken.", icoon: "persoon",
    ruimtes: [{ naam: "Spreekkamer", soort: "ruimte", plekken: 3 }],
    mappen: { naam: "Praktijk", daarin: [{ naam: "Cliënten" }, { naam: "Formulieren" }, { naam: "Administratie" }] },
    lijsten: [{ naam: "Nieuwe cliënt", taken: [{ titel: "Kennismaking plannen" }, { titel: "Afspraken op papier zetten" }, { titel: "Toestemming laten tekenen" }] }],
    boeken: { titel: "Kennismaken", duur: 60, pauze: 15 } },
  { id: "vereniging", naam: "Vereniging of club", uitleg: "Een zaal, een jaarkalender en stukken voor het bestuur.", icoon: "personen",
    ruimtes: [{ naam: "Clubhuis", soort: "ruimte", plekken: 40 }, { naam: "Geluidsset", soort: "ding" }],
    mappen: { naam: "Vereniging", daarin: [{ naam: "Bestuur" }, { naam: "Notulen" }, { naam: "Statuten en regels" }, { naam: "Foto's en flyers" }] },
    agendas: [{ naam: "Activiteiten", kleur: "#b45309" }, { naam: "Bestuur", kleur: "#4338ca" }],
    lijsten: [{ naam: "Jaarvergadering", taken: [{ titel: "Datum prikken en zaal reserveren" }, { titel: "Uitnodiging en agenda sturen" }, { titel: "Jaarcijfers laten controleren" }, { titel: "Notulen rondsturen" }] },
      { naam: "Elk jaar", taken: [{ titel: "Contributie innen", herhaal: "jaar" }, { titel: "Ledenlijst nakijken", herhaal: "jaar" }] }] },
  { id: "kantoor", naam: "Klein kantoor", uitleg: "Vergaderruimte, vaste mappen en een lijst voor elke maand.", icoon: "bedrijf",
    ruimtes: [{ naam: "Vergaderruimte", soort: "ruimte", plekken: 8 }, { naam: "Belplek", soort: "ruimte", plekken: 1 }, { naam: "Beamer", soort: "ding" }],
    mappen: { naam: "Kantoor", daarin: [{ naam: "Offertes" }, { naam: "Contracten" }, { naam: "Personeel" }, { naam: "Handboek" }] },
    agendas: [{ naam: "Kantoor", kleur: "#1d4ed8" }],
    lijsten: [{ naam: "Elke maand", taken: [{ titel: "Facturen versturen", herhaal: "maand" }, { titel: "Openstaande facturen nabellen", herhaal: "maand" }, { titel: "Uren controleren", herhaal: "maand" }] }] },
];
const fout = (code: number, tekst: string) => Object.assign(new Error(tekst), { statusCode: code });
const DELEN = ["ruimtes", "mappen", "agendas", "lijsten", "boeken"] as const;
type Deel = (typeof DELEN)[number];

/** Per deel de namen zoals ze straks heten, en of ze er al zijn. */
function deelVan(s: Pakket, deel: Deel, t: (x: string) => string, me: number): { naam: string; er: boolean }[] {
  const er = (sql: string, ...w: unknown[]) => !!db.prepare(sql).get(...w), rij = (l: { naam: string }[] | undefined, sql: string, eigen = true) => (l ?? []).map((x) => ({ naam: t(x.naam), er: eigen ? er(sql, me, t(x.naam)) : er(sql, t(x.naam)) }));
  if (deel === "ruimtes") return rij(s.ruimtes, "SELECT 1 FROM ruimtes WHERE naam = ?", false);
  if (deel === "agendas") return rij(s.agendas, "SELECT 1 FROM calendars WHERE user_id = ? AND name = ?");
  if (deel === "lijsten") return rij(s.lijsten, "SELECT 1 FROM task_lists WHERE user_id = ? AND name = ?");
  if (deel === "boeken") return s.boeken ? [{ naam: t(s.boeken.titel), er: er("SELECT 1 FROM boekingspaginas WHERE user_id = ? AND titel = ?", me, t(s.boeken.titel)) }] : [];
  if (!s.mappen) return [];
  const top = childByName(me, null, t(s.mappen.naam));
  return [{ naam: t(s.mappen.naam), er: !!top }, ...s.mappen.daarin.map((m) => ({ naam: t(m.naam), er: !!top && !!childByName(me, top.id, t(m.naam)) }))];
}

function maakDeel(s: Pakket, deel: Deel, t: (x: string) => string, me: number): number {
  const nieuw = new Set(deelVan(s, deel, t, me).filter((x) => !x.er).map((x) => x.naam)), nu = Date.now();
  if (deel === "ruimtes") for (const r of s.ruimtes ?? []) if (nieuw.has(t(r.naam))) db.prepare("INSERT INTO ruimtes (soort,naam,plekken,uitleg,created) VALUES (?,?,?,'',?)").run(r.soort, t(r.naam), r.plekken ?? null, nu);
  if (deel === "agendas") for (const a of s.agendas ?? []) if (nieuw.has(t(a.naam))) db.prepare("INSERT INTO calendars (user_id,name,color) VALUES (?,?,?)").run(me, t(a.naam), a.kleur);
  if (deel === "lijsten") for (const l of s.lijsten ?? []) if (nieuw.has(t(l.naam))) {
    const id = db.prepare("INSERT INTO task_lists (user_id, name, created) VALUES (?,?,?)").run(me, t(l.naam), nu).lastInsertRowid, vandaag = today("Europe/Amsterdam");
    for (const k of l.taken) db.prepare("INSERT INTO tasks (user_id, list_id, title, due, repeat, repeat_day, tz, created, updated) VALUES (?,?,?,?,?,?,'Europe/Amsterdam',?,?)")
      .run(me, id, t(k.titel), k.herhaal ? vandaag : null, k.herhaal ?? "", k.herhaal ? Number(vandaag.slice(8)) : null, nu, nu);
  }
  if (deel === "boeken" && s.boeken && nieuw.size) {
    // Staat uit tot je hem zelf aanzet: dan pas kan iemand van buiten iets kiezen.
    const { titel, ...keuzes } = s.boeken;
    db.prepare("INSERT INTO boekingspaginas (id,user_id,token,titel,keuzes,aan,gemaakt) VALUES (?,?,?,?,?,0,?)").run(crypto.randomUUID(), me, crypto.randomBytes(16).toString("base64url"), t(titel), JSON.stringify({ ...STANDAARD, ...keuzes }), nu);
  }
  if (deel === "mappen" && s.mappen) {
    const naam = t(s.mappen.naam), top = childByName(me, null, naam) ?? createFolder(me, null, naam);
    if (!top.is_folder) return 0; // er staat al een bestand dat zo heet
    for (const m of s.mappen.daarin) if (!childByName(me, top.id, t(m.naam))) createFolder(me, top.id, t(m.naam));
  }
  return nieuw.size;
}

export async function setsRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth); app.addHook("preHandler", requireOwner);
  const voor = (me: number) => { const taal = taalVoor(me); return (x: string) => vertaalBericht(taal, x, { los: true }); };
  app.get("/api/sets", async (req) => {
    const me = uid(req), t = voor(me);
    return { sets: SETS.map((s) => ({ id: s.id, naam: t(s.naam), uitleg: t(s.uitleg), icoon: s.icoon, delen: DELEN.map((d) => ({ id: d, dingen: deelVan(s, d, t, me) })).filter((d) => d.dingen.length) })) };
  });
  app.post<{ Params: { id: string }; Body: { delen: Deel[] } }>("/api/sets/:id", { schema: { params: object({ id: string(30) }), body: object({ delen: { ...list({ enum: DELEN }, DELEN.length), minItems: 1 } }, ["delen"]) } }, async (req) => {
    const s = SETS.find((x) => x.id === req.params.id), me = uid(req), t = voor(me); if (!s) throw fout(404, "Niet gevonden");
    const why = runtime.featuresBlocked() ?? (runtime.featureMissing(SAMEN_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null); if (why) throw fout(503, why);
    return { gemaakt: db.transaction(() => [...new Set(req.body.delen)].reduce((n, d) => n + maakDeel(s, d, t, me), 0))() };
  });
}
