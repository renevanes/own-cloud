/**
 * Hoe elk onderwerp ervoor staat: wat je cloud mat (meten.ts), wat de eigenaar zelf vastlegde, en of de lijsten zijn nagekeken. Wat iemand vastlegt wordt
 * nooit overschreven: de nieuwste regel telt en de oudere blijven staan. Een auditor wil ook zien hoe het vorig jaar was.
 */
import crypto from "node:crypto";
import { logboekDagen } from "../bewaren.js";
import { db, getSetting, setSetting } from "../db.js";
import { getUser } from "../users.js";
import { DAG, type Feit, fout, magSchrijven } from "./basis.js";
import { MAATREGELEN } from "./iso.js";
import { laadFeiten, leveranciersNu } from "./leveranciers.js";
import { feitenVan, meet } from "./meten.js";
import { KIESBAAR, type NormId, STANDAARD } from "./normen.js";
import { isoVan, type Lijst, ONDERWERPEN, type Onderwerp, onderwerpVan, verwijst } from "./onderwerpen.js";
import { begonnen, lijst, type Rij, zwaarte } from "./registers.js";

/** goed = geregeld; let = je cloud ziet iets wat beter kan; jij = nog in te vullen of opnieuw na te kijken; aanvaard = bewust zo gelaten; nvt = geldt hier niet. */
export type Stand = "goed" | "let" | "jij" | "aanvaard" | "nvt";
/** Van erg naar goed. */
const ERNST: Stand[] = ["let", "jij", "aanvaard", "goed", "nvt"];
export const KEUZES = ["gedaan", "aanvaard", "nvt"] as const;
export type Keuze = (typeof KEUZES)[number];
export const MAANDEN = [3, 6, 12, 24];
export interface Verklaring { stand: Keuze | "leeg"; tekst: string; naam: string; at: number; maanden: number; /** Tot wanneer hij telt. */ tot: number; oud: boolean }

interface VRij { onderwerp: string; stand: Keuze | "leeg"; tekst: string; naam: string; at: number; maanden: number }
const lees = (r: VRij, nu: number): Verklaring => { const d = new Date(r.at); d.setUTCMonth(d.getUTCMonth() + r.maanden); return { stand: r.stand, tekst: r.tekst, naam: r.naam, at: r.at, maanden: r.maanden, tot: d.getTime(), oud: d.getTime() < nu }; };
/** De nieuwste verklaring per onderwerp en per maatregel. */
function verklaringen(nu: number): Map<string, Verklaring> {
  const r = db.prepare("SELECT onderwerp, stand, tekst, naam, at, maanden FROM compliance_verklaringen v WHERE NOT EXISTS (SELECT 1 FROM compliance_verklaringen n WHERE n.onderwerp = v.onderwerp AND (n.at > v.at OR (n.at = v.at AND n.id > v.id)))").all() as VRij[];
  return new Map(r.filter((x) => x.stand !== "leeg").map((x) => [x.onderwerp, lees(x, nu)]));
}
export const eerder = (onderwerp: string, nu = Date.now()) => (db.prepare("SELECT onderwerp, stand, tekst, naam, at, maanden FROM compliance_verklaringen WHERE onderwerp = ? ORDER BY at DESC, id DESC LIMIT 50").all(onderwerp) as VRij[]).map((r) => lees(r, nu));

/** `stand` leeg = haal weg wat er stond. */
export function verklaar(onderwerp: string, v: { stand: Keuze | "leeg"; tekst: string; maanden: number }, door: number, nu = Date.now()) {
  const tekst = v.tekst.trim();
  if (!onderwerpVan(onderwerp)) {
    if (!MAATREGELEN.some((m) => m.nr === onderwerp)) throw fout(404, "Dit onderwerp bestaat niet");
    if (v.stand !== "nvt" && v.stand !== "leeg") throw fout(400, "Een maatregel volgt zijn onderwerpen. Je kunt alleen vastleggen dat hij niet van toepassing is.");
  }
  if (v.stand !== "leeg" && tekst.length < 3) throw fout(400, v.stand === "gedaan" ? "Schrijf op hoe jullie het doen" : "Schrijf op waarom");
  db.prepare("INSERT INTO compliance_verklaringen (id, onderwerp, stand, tekst, maanden, door, naam, at) VALUES (?,?,?,?,?,?,?,?)").run(crypto.randomUUID(), onderwerp, v.stand, tekst, v.maanden, door, getUser(door)?.name ?? "", nu);
}

// ───────── Jouw normen ─────────

export const normen = (): NormId[] => { try { const l = JSON.parse(getSetting("compliance_normen") ?? "") as NormId[]; return KIESBAAR.filter((n) => l.includes(n)); } catch { return STANDAARD; } };
export const zetNormen = (l: string[]) => setSetting("compliance_normen", JSON.stringify(KIESBAAR.filter((n) => l.includes(n))));

// ───────── De stand ─────────

export interface OnderwerpNu extends Onderwerp { stand: Stand; feiten: Feit[]; verklaring: Verklaring | null; /** Vraagt een norm die je koos hierom? */ telt: boolean }
export interface Alles { onderwerpen: OnderwerpNu[]; lijsten: Record<Lijst, Rij[]> }

function lijstFeiten(soort: Lijst, rijen: Rij[]): Feit[] {
  const uit: Feit[] = [], open = rijen.filter((r) => r.open).length;
  if (soort === "voorvallen") {
    if (rijen.some((r) => r.let)) uit.push({ stand: "let", tekst: "Er staat een datalek open dat je misschien moet melden." });
    uit.push(open ? { stand: "let", tekst: open === 1 ? "Er is nog één voorval niet afgerond." : `Er zijn nog ${open} voorvallen niet afgerond.` } : { stand: "goed", tekst: rijen.length ? "Alle voorvallen zijn afgerond." : "Er zijn geen voorvallen opgeschreven." });
    return uit;
  }
  uit.push(open ? { stand: "jij", tekst: open === 1 ? "Nog één regel om na te kijken." : `Nog ${open} regels om na te kijken.` } : rijen.length ? { stand: "goed", tekst: "Alle regels zijn dit jaar nagekeken." } : { stand: "jij", tekst: "Er staat nog niets in deze lijst." });
  const nagekeken = rijen.filter((r) => !r.open);
  if (soort === "risicos") { const hoog = nagekeken.filter((r) => zwaarte(r.waarden) === "hoog" && r.waarden.doen !== "aanvaard").length; if (hoog) uit.push({ stand: "let", tekst: hoog === 1 ? "Eén risico is nog te groot." : `${hoog} risico's zijn nog te groot.` }); }
  if (soort === "leveranciers") { const zonder = nagekeken.filter((r) => r.waarden.contract === "nee" || r.waarden.contract === "zoek").length; if (zonder) uit.push({ stand: "let", tekst: zonder === 1 ? "Met één leverancier is er nog geen verwerkersovereenkomst." : `Met ${zonder} leveranciers is er nog geen verwerkersovereenkomst.` }); }
  if (soort === "verwerkingen") { const zoek = nagekeken.filter((r) => ["grondslag", "buiten", "hoog"].some((v) => r.waarden[v] === "zoek")).length; if (zoek) uit.push({ stand: "let", tekst: zoek === 1 ? "Bij één verwerking moet je nog iets uitzoeken." : `Bij ${zoek} verwerkingen moet je nog iets uitzoeken.` }); }
  return uit;
}

/** Aanvaard of niet van toepassing gaat voor: dan heeft iemand er bewust naar gekeken. Tot het weer tijd is om het na te kijken. */
export function standVan(o: Pick<Onderwerp, "vraag">, feiten: Feit[], v: Verklaring | null): Stand {
  if (v && !v.oud && v.stand !== "gedaan") return v.stand as Stand;
  if (feiten.some((f) => f.stand === "let")) return "let";
  return feiten.some((f) => f.stand === "jij") || (o.vraag && (!v || v.oud)) || (v?.oud && v.stand !== "gedaan") ? "jij" : "goed";
}

/** `t` vertaalt wat van ons is, zie registers.ts. */
export async function alles(t = (s: string) => s, nu = Date.now()): Promise<Alles> {
  await laadFeiten();
  const leveranciers = leveranciersNu(), v = verklaringen(nu), gekozen = normen(), feiten = feitenVan(meet(nu));
  const lijsten = Object.fromEntries((["verwerkingen", "risicos", "voorvallen", "leveranciers"] as const).map((l) => [l, lijst(l, leveranciers, t, nu)])) as Record<Lijst, Rij[]>;
  if (leveranciers.length) feiten.leveranciers = [leveranciers.every((l) => l.europa) ? { stand: "goed", tekst: "Je cloud staat bij bedrijven in Europa." } : { stand: "info", tekst: "Niet elk bedrijf waar je cloud staat, zit in Europa.", naar: "soevereiniteit" }];
  if (leveranciers.some((l) => l.weetjes.length)) (feiten.gebouw ??= []).push({ stand: "info", tekst: "Bij Leveranciers staat welke keurmerken je aanbieders hebben." });
  return { lijsten, onderwerpen: ONDERWERPEN.map((o) => {
    const f = [...(feiten[o.id] ?? []), ...(o.lijst ? lijstFeiten(o.lijst, lijsten[o.lijst]) : [])], verklaring = v.get(o.id) ?? null;
    return { ...o, feiten: f, verklaring, stand: standVan(o, f, verklaring), telt: gekozen.some((n) => verwijst(o, n).length > 0) };
  }) };
}

export interface MaatregelNu { nr: string; naam: string; stand: Stand; onderwerpen: string[]; verklaring: Verklaring | null }
/** Alle 93 maatregelen. Eén maatregel kan bij meer onderwerpen horen; dan telt de slechtste stand. Voor een maatregel zelf leg je alleen vast dat hij hier niet geldt. */
export function maatregelen(l: OnderwerpNu[], nu = Date.now()): MaatregelNu[] {
  const v = verklaringen(nu);
  return MAATREGELEN.map(({ nr, naam }) => {
    const bij = l.filter((o) => isoVan(o).includes(nr)), eigen = v.get(nr) ?? null;
    return { nr, naam, onderwerpen: bij.map((o) => o.id), verklaring: eigen, stand: eigen && !eigen.oud ? (eigen.stand === "nvt" ? "nvt" : "aanvaard") : ERNST.find((s) => bij.some((o) => o.stand === s)) ?? "jij" };
  });
}

// ───────── Het verloop ─────────

/** Eens per dag (hij kijkt elk uur of het al gebeurd is): wat veranderde er sinds de vorige keer? Alleen dat komt erbij, dus de lijst blijft klein. */
export async function verloopRonde(nu = Date.now()) {
  const dag = new Date(nu).toISOString().slice(0, 10);
  if (!magSchrijven() || getSetting("compliance_ronde") === dag) return;
  const { onderwerpen } = await alles(undefined, nu);
  const was = new Map(db.prepare("SELECT onderwerp, stand FROM compliance_verloop v WHERE at = (SELECT MAX(at) FROM compliance_verloop WHERE onderwerp = v.onderwerp)").raw().all() as [string, string][]);
  const nieuw = onderwerpen.filter((o) => was.get(o.id) !== o.stand);
  db.transaction(() => {
    setSetting("compliance_ronde", dag);
    for (const o of nieuw) db.prepare("INSERT INTO compliance_verloop (id, onderwerp, stand, at) VALUES (?,?,?,?)").run(crypto.randomUUID(), o.id, o.stand, nu);
    // Net zo lang als het logboek van de cloud, maar minstens drie jaar: zo lang geldt een certificaat. De laatste stand blijft altijd.
    db.prepare("DELETE FROM compliance_verloop WHERE at < ? AND at < (SELECT MAX(at) FROM compliance_verloop n WHERE n.onderwerp = compliance_verloop.onderwerp)").run(nu - Math.max(logboekDagen(), 3 * 365) * DAG);
  })();
}
export const verloop = (onderwerp?: string) => db.prepare(`SELECT onderwerp, stand, at FROM compliance_verloop ${onderwerp ? "WHERE onderwerp = ?" : ""} ORDER BY at DESC, onderwerp LIMIT ?`).all(...(onderwerp ? [onderwerp, 20] : [5000])) as { onderwerp: string; stand: Stand; at: number }[];

/** Voor "Wat moet er nog": alleen als de eigenaar hier al mee begon, en alleen wat over zijn datum is. */
export function teDoen(nu = Date.now()): { lek: boolean; opnieuw: number } | null {
  if (!begonnen()) return null;
  const oud = [...verklaringen(nu)].filter(([, v]) => v.oud).length;
  return { lek: lijst("voorvallen", [], undefined, nu).some((r) => r.let), opnieuw: oud };
}
