/**
 * Facturen naar het boekhoudpakket dat je al gebruikt. Het boeken, de aangifte en de jaarcijfers blijven daar; hier gaan alleen je
 * definitieve facturen en je nagekeken facturen van leveranciers heen, met de pdf erbij. Er gaat niets heen voordat je dat zelf aanzet of
 * op de knop drukt. Een nieuw pakket: een eigen bestand met registreerPakket en registreerKoppeling (zie moneybird.ts).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { object } from "../apiContract.js";
import { ensureLocal } from "../blobs.js";
import { runtime } from "../cluster/runtime.js";
import { db, getSetting, setSetting } from "../db.js";
import { pdfVoor } from "../facturen/index.js";
import { telOp, type Aan, type Btw, type Regel } from "../facturen/rekenen.js";
import { onderdeelAan } from "../gebruik/index.js";
import { koppeling, koppelingenVan } from "../koppelingen/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { hier, inZaak, koppelingBij, maakt, meerZaken, moetZaak, zaakSleutel } from "../omgevingen/zaken.js";
import { taalVoor } from "../taal/gebruiker.js";
import { taalVan } from "../taal/index.js";
import { parseDay } from "../taken/store.js";
import { listUsers } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { fail, werkSetup } from "../werk/basis.js";
import type { Koppeling } from "../koppelingen/basis.js";
import { getFile } from "../bestanden/basis.js";

export const BOEKHOUDEN_FEATURE = "boekhouden-v1";
registreerVertrek({ id: "boekhouden", naam: "Wat er naar je boekhoudpakket ging", eigen: true, tabellen: ["boekhoud_over", "boekhoud_relatie"], wissen: (wie) => { db.prepare("DELETE FROM settings WHERE key = ?").run(`boekhouden:${wie}`); } });
registreerSoort({ id: "werk.boekhouden", onderdeel: "werk", naam: "Factuur niet in je boekhoudpakket", uitleg: "Als een factuur niet vanzelf overgezet kon worden.", standaard: { belang: "stil" },
  doen: ["Open Geld en dan Boekhoudpakket. Bij elke factuur staat wat er mist.", "Vul dat aan en zet de factuur opnieuw over."], knop: "Naar Geld" });

// ───────── Wat een pakket moet kunnen ─────────

export type Soort = "verkoop" | "inkoop";
/** Btw zoals het pakket hem moet boeken. `geen`: er staat geen btw op, zoals bij een verzekering. `mix`: 21 en 9 procent door elkaar komen als losse regels. */
export interface Boekregel { tekst: string; excl: number; btw: Btw | "geen"; land: string }
export interface Relatie { sleutel: string; soort: Soort; naam: string; straat: string; postcode: string; plaats: string; land: string; mail: string; kvk: string; btw: string }
export interface Zending { soort: Soort; id: string; nummer: string; datum: string; vervalt: string | null; valuta: string; incl: number; regels: Boekregel[]; relatie: Relatie; /** Hetzelfde zolang we geen antwoord kregen: zo maakt een herhaling na een storing geen dubbele. */ sleutel: string; /** Wat iemand bij het instellen koos, zoals een grootboekrekening. */ keuzes: Record<string, string> }
/** De pdf voor pakketten die hem al bij het boeken willen. `lees` en `zet` onthouden een nummer, zodat een herhaling niets dubbel maakt. */
export interface Bijlage { inhoud(): Promise<{ naam: string; inhoud: Buffer } | null>; lees(wat: string): string | undefined; zet(wat: string, waarde: string): void }
export interface Vraag { id: string; naam: string; lijst: { id: string; naam: string }[]; standaard: string }
export interface Pakket {
  dienst: string;
  /** Welke administratie: blijft gelijk als je een nieuwe sleutel maakt. */
  doel(k: Koppeling): Promise<string>;
  relatie(k: Koppeling, doel: string, r: Relatie): Promise<string>;
  factuur(k: Koppeling, doel: string, z: Zending, relatie: string, bijlage: Bijlage): Promise<{ extern: string; adres: string; incl: number | null; opmerking?: string }>;
  /** Wat iemand per administratie kan kiezen, met wat wij zelf zouden nemen. */
  keuzes?(k: Koppeling, doel: string): Promise<Vraag[]>;
  /** Alleen als de pdf na het boeken komt. */
  pdf?(k: Koppeling, doel: string, soort: Soort, extern: string, naam: string, inhoud: Buffer): Promise<void>;
}
const pakketten = new Map<string, Pakket>();
export const registreerPakket = (p: Pakket) => { pakketten.set(p.dienst, p); };
/** Het pakket zegt dat het te snel gaat: we stoppen en gaan later verder. */
export class Wachten extends Error { constructor(readonly seconden: number) { super("Even wachten"); } }

// ───────── Wat er heen moet ─────────

interface Keuze { koppeling: string; doel: string; vanaf: string; vanzelf: boolean; keuzes?: Record<string, string> }
const keuzeVan = (me: number): Keuze | null => { try { return JSON.parse(getSetting(zaakSleutel(me, "boekhouden")) ?? "null") as Keuze | null; } catch { return null; } };
const dagVan = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const begin = () => { const d = new Date(); return dagVan(Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / 3) * 3, 1)); };

interface VRij { id: string; soort: string; nummer: string; datum: string; vervalt: string | null; regels: string; kop: string; klant_id: string; incl: number }
interface IRij { id: string; leverancier: string; leverancier_id: string | null; nummer: string; datum: string; vervalt: string | null; incl: number; btw: number | null; valuta: string; kenmerken: string | null; file_id: number | null; naam: string }
const verkoop = (me: number, vanaf: string) => db.prepare(`SELECT id, soort, nummer, datum, vervalt, regels, kop, klant_id, incl FROM facturen WHERE user_id = ? AND definitief IS NOT NULL AND datum >= ? AND NOT EXISTS (SELECT 1 FROM factuur_oud o WHERE o.factuur_id = facturen.id)${hier(me, "maker", "maker")} ORDER BY datum, definitief`).all(me, vanaf) as VRij[];
const inkoop = (me: number, vanaf: string) => db.prepare(`SELECT i.id, i.leverancier, i.leverancier_id, i.nummer, i.datum, i.vervalt, i.incl, i.btw, i.valuta, i.file_id, i.naam, l.kenmerken FROM inkoop i LEFT JOIN leveranciers l ON l.id = i.leverancier_id WHERE i.user_id = ? AND i.status = 'goed' AND i.incl IS NOT NULL AND i.datum >= ?${hier(me, "inkoop", "i.id")} ORDER BY i.datum, i.gemaakt`).all(me, vanaf) as IRij[];

/** Op een factuur van een leverancier kennen we alleen het totaal en de btw. Daaruit volgt het tarief, of de verdeling als er twee op staan. */
export function splits(incl: number, btw: number | null): { excl: number; btw: "hoog" | "laag" | "nul" | "geen" }[] {
  const b = btw ?? 0, excl = incl - b; if (!b) return [{ excl: incl, btw: "geen" }];
  const klopt = (pct: number) => Math.abs((excl * pct) / 100 - b) <= Math.max(2, Math.abs(incl) * 0.0005);
  if (klopt(21)) return [{ excl, btw: "hoog" }]; if (klopt(9)) return [{ excl, btw: "laag" }];
  const s = Math.sign(incl), e = excl * s, t = b * s, hoog = Math.round((t - e * 0.09) / 0.12);
  if (hoog > 0 && hoog < e) return [{ excl: hoog * s, btw: "hoog" }, { excl: (e - hoog) * s, btw: "laag" }];
  // Minder btw dan 9 procent over alles: een deel is zonder btw, zoals statiegeld of verzendkosten.
  const belast = Math.round(t / 0.21); if (t > 0 && belast < e) return [{ excl: belast * s, btw: "hoog" }, { excl: (e - belast) * s, btw: "nul" }];
  throw fail(400, "De btw past niet bij het totaal. Kijk de bedragen nog eens na.");
}
const vast = (doel: string, soort: Soort, id: string, poging: number) => crypto.createHash("sha256").update(`${doel}|${soort}|${id}|${poging}`).digest("hex").replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, "$1-$2-4$3-8$4-$5");
function vanVerkoop(k: Keuze, f: VRij, poging: number): Zending {
  const kop = JSON.parse(f.kop) as { bedrijf: { kor: boolean }; aan: Aan }, min = f.soort === "credit" ? -1 : 1, a = kop.aan, t = telOp(JSON.parse(f.regels) as Regel[], kop.bedrijf.kor);
  return { soort: "verkoop", id: f.id, nummer: f.nummer, datum: f.datum, vervalt: f.vervalt, valuta: "EUR", incl: min * t.incl, regels: t.per.map((p) => ({ tekst: `Factuur ${f.nummer}`, excl: min * p.grondslag, btw: p.soort, land: a.land })), sleutel: vast(k.doel, "verkoop", f.id, poging), keuzes: k.keuzes ?? {},
    relatie: { sleutel: `klant:${f.klant_id}`, soort: "verkoop", naam: a.naam, straat: a.straat, postcode: a.postcode, plaats: a.plaats, land: a.land, mail: a.mail, kvk: a.kvk, btw: a.btw } };
}
function vanInkoop(keuze: Keuze, i: IRij, poging: number): Zending {
  const k = JSON.parse(i.kenmerken ?? "[]") as string[], na = (l: string) => k.filter((x) => x.startsWith(l)).at(-1)?.slice(2) ?? "", land = na("b:").slice(0, 2);
  return { soort: "inkoop", id: i.id, nummer: i.nummer, datum: i.datum, vervalt: i.vervalt, valuta: i.valuta, incl: i.incl, regels: splits(i.incl, i.btw).map((r) => ({ tekst: i.leverancier, land, excl: r.excl, btw: r.btw === "geen" && land && land !== "NL" ? "verlegd" as const : r.btw })), sleutel: vast(keuze.doel, "inkoop", i.id, poging), keuzes: keuze.keuzes ?? {},
    relatie: { sleutel: `lev:${i.leverancier_id ?? i.leverancier.toLowerCase()}`, soort: "inkoop", naam: i.leverancier, straat: "", postcode: "", plaats: "", land: "", mail: "", kvk: na("k:"), btw: na("b:") } };
}
interface Over { soort: Soort; ding: string; extern: string | null; adres: string; pdf: number; vinger: string; fout: string; /** Hoe vaak het pakket hem weigerde. */ poging: number; tijd: number }
const overVan = (me: number, doel: string) => new Map((db.prepare("SELECT * FROM boekhoud_over WHERE user_id = ? AND doel = ?").all(me, doel) as Over[]).map((o) => [`${o.soort}:${o.ding}`, o]));
const vingerV = (f: VRij) => JSON.stringify([f.nummer, f.datum, f.incl]), vingerI = (i: IRij) => JSON.stringify([i.nummer, i.datum, i.incl, i.btw, i.valuta]);
interface Kandidaat { soort: Soort; id: string; naam: string; nummer: string; vinger: string; over?: Over; maak: () => Zending; pdf: () => Promise<{ naam: string; inhoud: Buffer } | null> }
function kandidaten(me: number, k: Keuze): Kandidaat[] {
  const over = overVan(me, k.doel);
  return [...verkoop(me, k.vanaf).map((f) => ({ soort: "verkoop" as const, id: f.id, naam: (JSON.parse(f.kop) as { aan: Aan }).aan.naam, nummer: f.nummer, vinger: vingerV(f), over: over.get(`verkoop:${f.id}`), maak: () => vanVerkoop(k, f, over.get(`verkoop:${f.id}`)?.poging ?? 0), pdf: async () => ({ naam: `${f.nummer}.pdf`.replace(/[^\w .-]/g, "-"), inhoud: pdfVoor(me, f.id) }) })),
    ...inkoop(me, k.vanaf).map((i) => ({ soort: "inkoop" as const, id: i.id, naam: i.leverancier, nummer: i.nummer, vinger: vingerI(i), over: over.get(`inkoop:${i.id}`), maak: () => vanInkoop(k, i, over.get(`inkoop:${i.id}`)?.poging ?? 0),
      pdf: async () => { const f = i.file_id ? getFile(i.file_id) : undefined, local = f && !f.deleted_at && f.path ? await ensureLocal(f.path, { stil: true }) : null; return local ? { naam: f!.name.replace(/[^\w .-]/g, "-"), inhoud: fs.readFileSync(local) } : null; } }))];
}
const klaar = (c: Kandidaat) => !!c.over?.extern && !!c.over.pdf;

// Eén blijvende blokkade per administratie, ook bij een andere aanmelding of na een herstart.
interface Controle { id: string; soort: Soort; ding: string; nummer: string; hier: number; daar: number; valuta: string }
const SLOT = "controle:totaal";
function controle(me: number, doel: string): Controle | null {
  const waarde = leesRelatie(me, doel, SLOT);
  return waarde ? JSON.parse(waarde) as Controle : null;
}

function stand(me: number) {
  const lijst = koppelingenVan(me, "boekhouden").filter((k) => k.vanMij && pakketten.has(k.dienst) && koppelingBij(me, k, maakt(me))).map((k) => ({ id: k.id, naam: k.naam, dienst: k.dienst, fout: k.fout })), k = keuzeVan(me), gekozen = k && lijst.some((x) => x.id === k.koppeling) ? k : null;
  if (!gekozen) return { koppelingen: lijst, keuze: null, begin: begin() };
  const alle = kandidaten(me, gekozen), open = alle.filter((c) => !klaar(c));
  return { koppelingen: lijst, controle: controle(me, gekozen.doel), begin: begin(), keuze: { koppeling: gekozen.koppeling, vanaf: gekozen.vanaf, vanzelf: gekozen.vanzelf, keuzes: gekozen.keuzes ?? {} }, verkoop: open.filter((c) => c.soort === "verkoop").length, inkoop: open.filter((c) => c.soort === "inkoop").length, over: alle.length - open.length, bezig: bezig.has(me),
    fouten: alle.filter((c) => c.over?.fout).slice(0, 50).map((c) => ({ soort: c.soort, id: c.id, naam: c.naam, nummer: c.nummer, fout: c.over!.fout })),
    anders: alle.filter((c) => c.over?.extern && c.over.vinger !== c.vinger).slice(0, 50).map((c) => ({ soort: c.soort, id: c.id, naam: c.naam, nummer: c.nummer, adres: c.over!.adres })) };
}

// ───────── Oversturen ─────────

const bezig = new Set<number>();
const leesRelatie = (me: number, doel: string, sleutel: string) => db.prepare("SELECT extern FROM boekhoud_relatie WHERE user_id = ? AND doel = ? AND sleutel = ?").pluck().get(me, doel, sleutel) as string | undefined;
const zetRelatie = (me: number, doel: string, sleutel: string, extern: string) => { db.prepare("INSERT OR REPLACE INTO boekhoud_relatie (user_id,doel,sleutel,extern) VALUES (?,?,?,?)").run(me, doel, sleutel, extern); };
/** Zoveel keer achter elkaar mis, dan stoppen we: een pakket blokkeert wie blijft proberen, en meestal is de oorzaak dan dezelfde. */
const GENOEG = 5;
/** Stuurt wat er openstaat, op volgorde, en wat eerder misging als laatste. Eén factuur die niet lukt, houdt de rest niet tegen. Klopt een totaal niet, dan stoppen we wel: zo gaat er hooguit één verkeerd. `vanzelf`: wat eerder misging pas opnieuw als je het wijzigde of zelf op de knop drukt. */
export async function stuurOver(me: number, eind: number, vanzelf = false): Promise<{ gedaan: number; mis: number; wacht: number }> {
  const uit = { gedaan: 0, mis: 0, wacht: 0 }, k = keuzeVan(me); if (!k || bezig.has(me) || controle(me, k.doel)) return uit; bezig.add(me);
  try {
    const kop = koppeling(me, k.koppeling), p = pakketten.get(kop.dienst.id); if (!p) return uit;
    const zet = (c: Kandidaat, w: Partial<Over>) => { const o = { extern: null, adres: "", pdf: 0, fout: "", poging: 0, ...c.over, ...w }; c.over = { soort: c.soort, ding: c.id, vinger: c.vinger, tijd: Date.now(), ...o };
      db.prepare("INSERT INTO boekhoud_over (user_id,doel,soort,ding,extern,adres,pdf,vinger,fout,poging,tijd) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,doel,soort,ding) DO UPDATE SET extern=excluded.extern, adres=excluded.adres, pdf=excluded.pdf, vinger=excluded.vinger, fout=excluded.fout, poging=excluded.poging, tijd=excluded.tijd").run(me, k.doel, c.soort, c.id, o.extern, o.adres, o.pdf, c.over.vinger, o.fout, o.poging, Date.now()); };
    let achterElkaar = 0; const mis = (c: Kandidaat) => (c.over?.fout ? 1 : 0);
    for (const c of kandidaten(me, k).sort((a, b) => mis(a) - mis(b))) {
      if (klaar(c) || (vanzelf && c.over?.fout && c.over.vinger === c.vinger)) continue;
      if (Date.now() > eind || !runtime.isLeader()) return uit;
      try {
        let let_ = "", anders = false;
        if (!c.over?.extern) {
          const z = c.maak(); let rel = leesRelatie(me, k.doel, z.relatie.sleutel);
          if (!rel) { rel = await p.relatie(kop, k.doel, z.relatie); zetRelatie(me, k.doel, z.relatie.sleutel, rel); }
          const geheugen = (wat: string) => `${c.soort}:${c.id}:${wat}`;
          const r = await p.factuur(kop, k.doel, z, rel, { inhoud: c.pdf, lees: (wat) => leesRelatie(me, k.doel, geheugen(wat)), zet: (wat, w) => zetRelatie(me, k.doel, geheugen(wat), w) });
          let_ = r.opmerking ?? "";
          if (r.incl !== null && Math.abs(r.incl - z.incl) > 1) anders = true, let_ = "Het totaal is in je boekhoudpakket anders. Kijk hem daar even na.";
          db.transaction(() => {
            zet(c, { extern: r.extern, adres: r.adres, vinger: c.vinger, fout: let_, pdf: p.pdf ? 0 : 1 });
            if (anders) {
              const check: Controle = { id: crypto.randomUUID(), soort: c.soort, ding: c.id, nummer: z.nummer, hier: z.incl, daar: r.incl!, valuta: z.valuta };
              zetRelatie(me, k.doel, SLOT, JSON.stringify(check));
            }
          })();
          if (anders) {
            meld(me, "werk.boekhouden", { titel: "Facturen overzetten gepauzeerd", tekst: "Een totaal wijkt af. Controleer de bedragen bij Geld en kies daarna of je verder wilt.", link: "werk/geld", sleutel: `bedrag:${c.id}`, eigen: true });
            uit.gedaan++;
            return uit;
          }
        }
        const pdf = p.pdf ? await c.pdf() : null; if (pdf) await p.pdf!(kop, k.doel, c.soort, c.over!.extern!, pdf.naam, pdf.inhoud);
        zet(c, { pdf: 1, fout: let_ }); uit.gedaan++; achterElkaar = 0;
      } catch (e) {
        if (e instanceof Wachten) { uit.wacht = e.seconden; return uit; }
        // Is de factuur of de klant daar weggehaald, dan zoeken we die de volgende keer opnieuw.
        const status = (e as { pakket?: number }).pakket; if (status === 401 || status === 403) throw e;
        if (status) db.prepare("DELETE FROM boekhoud_relatie WHERE user_id = ? AND doel = ? AND sleutel = ?").run(me, k.doel, (() => { try { return c.maak().relatie.sleutel; } catch { return ""; } })());
        zet(c, { fout: String((e as Error).message).slice(0, 300), poging: (c.over?.poging ?? 0) + (status ? 1 : 0), vinger: c.over?.extern ? c.over.vinger : c.vinger }); uit.mis++; if (++achterElkaar >= GENOEG) return uit;
      }
    }
    return uit;
  } finally { bezig.delete(me); }
}
const dicht = () => !!runtime.featuresBlocked() || !!runtime.featureMissing(BOEKHOUDEN_FEATURE);
/** Wie nu even niet mag van zijn pakket, proberen we een uur niet. */
const pauze = new Map<string, number>();
/** Voor wie het aanzette: nieuwe facturen gaan vanzelf. */
export async function drainBoekhouden(): Promise<void> {
  if (!runtime.isLeader() || dicht() || !onderdeelAan("werk")) return;
  for (const u of listUsers().filter((x) => x.status === "active" && onderdeelAan("werk", x.id))) {
    const l = meerZaken(u.id); if (l.length) for (const z of l) await inZaak(u.id, z.id, () => vanzelfOver(u.id, z.maker === u.id ? "" : `:${z.id}`)); else await vanzelfOver(u.id, "");
  }
}
async function vanzelfOver(me: number, ander: string) {
    const wie = zaakSleutel(me, "boekhouden"), k = keuzeVan(me); if (!k?.vanzelf || (pauze.get(wie) ?? 0) > Date.now() || koppelingenVan(me, "boekhouden").find((x) => x.id === k.koppeling && koppelingBij(me, x, maakt(me)))?.fout !== null) return;
    try { const r = await stuurOver(me, Date.now() + 20_000, true); if (r.mis) { const taal = taalVoor(me); meld(me, "werk.boekhouden", { titel: vertaalBericht(taal, "Een factuur kon niet naar je boekhoudpakket"), tekst: vertaalBericht(taal, "Kijk bij Geld, Boekhoudpakket wat er mist."), link: "werk/geld", sleutel: `boekhouden:${dagVan(Date.now())}${ander}`, vertaald: true }); } }
    catch (e) { pauze.set(wie, Date.now() + 3600_000); console.error("boekhouden:", (e as Error).message); }
}

// ───────── De app ─────────

export function boekhoudRoutes(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (req) => { moetZaak(uid(req)); });
  app.addHook("preHandler", async (req, reply) => {
    if (!["GET", "HEAD"].includes(req.method) && dicht()) return reply.code(503).header("Retry-After", "30").send({ error: "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." });
  });
  app.get("/api/boekhouden", async (req) => stand(uid(req)));
  const kies = async (me: number, id: string) => {
    const mijn = koppelingenVan(me, "boekhouden").find((k) => k.id === id && k.vanMij && koppelingBij(me, k, maakt(me))), p = mijn && pakketten.get(mijn.dienst); if (!p) throw fail(404, "Deze koppeling bestaat niet meer");
    const k = koppeling(me, id), doel = await p.doel(k); return { doel, vragen: (await p.keuzes?.(k, doel)) ?? [] };
  };
  /** Wat er in dit pakket te kiezen is, zoals op welke rekening je omzet komt. */
  app.get<{ Querystring: { koppeling: string } }>("/api/boekhouden/keuzes", async (req) => { const me = uid(req), { doel, vragen } = await kies(me, String(req.query.koppeling ?? "")), nu = keuzeVan(me); return { vragen: vragen.map((v) => ({ ...v, naam: vertaalBericht(taalVan(req), v.naam, { los: true }), nu: (nu?.doel === doel && v.lijst.find((x) => x.id === nu.keuzes?.[v.id])?.id) || v.standaard })) }; });
  app.put<{ Body: { koppeling: string; vanaf: string; vanzelf: boolean; keuzes?: Record<string, string> } }>("/api/boekhouden", { schema: { body: object({ koppeling: { type: "string", minLength: 1, maxLength: 60 }, vanaf: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, vanzelf: { type: "boolean" }, keuzes: { type: "object", additionalProperties: { type: "string", maxLength: 80 }, maxProperties: 10 } }, ["koppeling", "vanaf", "vanzelf"]) } }, async (req) => {
    const me = uid(req), b = req.body; parseDay(b.vanaf); const { doel, vragen } = await kies(me, b.koppeling);
    const eerder = keuzeVan(me), oud = eerder?.doel === doel ? eerder.keuzes : undefined, keur = (v: Vraag, id?: string) => v.lijst.find((x) => x.id === id)?.id;
    const keuzes = Object.fromEntries(vragen.map((v) => [v.id, keur(v, b.keuzes?.[v.id]) ?? keur(v, oud?.[v.id]) ?? v.standaard]));
    setSetting(zaakSleutel(me, "boekhouden"), JSON.stringify({ koppeling: b.koppeling, doel, vanaf: b.vanaf, vanzelf: b.vanzelf, keuzes })); pauze.delete(zaakSleutel(me, "boekhouden")); return stand(me);
  });
  app.post<{ Body: { id: string } }>("/api/boekhouden/controle", { schema: { body: object({ id: { type: "string", maxLength: 40 } }, ["id"]) } }, async (req) => {
    const me = uid(req), k = keuzeVan(me), c = k && controle(me, k.doel);
    if (!k || !c || c.id !== req.body.id || bezig.has(me)) throw fail(409, "De controle is gewijzigd. Open het overzicht opnieuw.");
    db.transaction(() => {
      db.prepare("DELETE FROM boekhoud_relatie WHERE user_id = ? AND doel = ? AND sleutel = ?").run(me, k.doel, SLOT);
      db.prepare("UPDATE boekhoud_over SET fout = '', pdf = ? WHERE user_id = ? AND doel = ? AND soort = ? AND ding = ?")
        .run(pakketten.get(koppeling(me, k.koppeling).dienst.id)?.pdf ? 0 : 1, me, k.doel, c.soort, c.ding);
    })();
    return stand(me);
  });
  /** Hooguit een kwart minuut per keer; de app vraagt door zolang er nog iets openstaat. */
  app.post("/api/boekhouden/stuur", async (req) => { const me = uid(req); if (!stand(me).keuze) throw fail(409, "Kies eerst je boekhoudpakket."); const r = await stuurOver(me, Date.now() + 15_000); return { ...r, stand: stand(me) }; });
}
