/**
 * Hoe elk onderwerp ervoor staat: wat je cloud mat (meten.ts), wat de eigenaar zelf vastlegde, en of de lijsten zijn nagekeken. Wat iemand vastlegt wordt
 * nooit overschreven: de nieuwste regel telt en de oudere blijven staan. Een auditor wil ook zien hoe het vorig jaar was.
 */
import crypto from "node:crypto";
import { logboekDagen } from "../bewaren.js";
import { db, getSetting, setSetting } from "../db.js";
import { getUser } from "../users.js";
import { DAG, type Feit, fout } from "./basis.js";
import { MAATREGELEN } from "./iso.js";
import { bezittingenNu } from "./bezittingen.js";
import { gemeten } from "./doelen.js";
import { laadFeiten, leveranciersNu } from "./leveranciers.js";
import { feitenVan, meet, type Meting } from "./meten.js";
import { KIESBAAR, type NormId, STANDAARD } from "./normen.js";
import { isoVan, type Lijst, ONDERWERPEN, type Onderwerp, onderwerpVan, verwijst } from "./onderwerpen.js";
import { lekFeiten } from "./lekken.js";
import { antwoordVoor, begonnen, lijst, REGISTERS, type Rij, RISICOS, zwaarte } from "./registers.js";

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
/** De nieuwste verklaring per onderwerp, per maatregel en per stuk (`doc:`, zie documenten.ts). */
export function verklaringen(nu: number): Map<string, Verklaring> {
  const r = db.prepare("SELECT onderwerp, stand, tekst, naam, at, maanden FROM compliance_verklaringen v WHERE NOT EXISTS (SELECT 1 FROM compliance_verklaringen n WHERE n.onderwerp = v.onderwerp AND (n.at > v.at OR (n.at = v.at AND n.id > v.id)))").all() as VRij[];
  return new Map(r.filter((x) => x.stand !== "leeg").map((x) => [x.onderwerp, lees(x, nu)]));
}
export const eerder = (onderwerp: string, nu = Date.now()) => (db.prepare("SELECT onderwerp, stand, tekst, naam, at, maanden FROM compliance_verklaringen WHERE onderwerp = ? ORDER BY at DESC, id DESC LIMIT 50").all(onderwerp) as VRij[]).map((r) => lees(r, nu));

/** Een stuk dat iemand nalas en vastlegde, zoals de privacyverklaring. Het telt niet als onderwerp, maar blijft net zo bewaard. */
export const STUK = /^doc:(privacyverklaring|afspraken|dpia:[a-z0-9-]{1,60})$/;
/** `stand` leeg = haal weg wat er stond. */
export function verklaar(onderwerp: string, v: { stand: Keuze | "leeg"; tekst: string; maanden: number }, door: number, nu = Date.now()) {
  const tekst = v.tekst.trim();
  if (!onderwerpVan(onderwerp) && !STUK.test(onderwerp)) {
    if (!MAATREGELEN.some((m) => m.nr === onderwerp)) throw fout(404, "Dit onderwerp bestaat niet");
    if (v.stand !== "nvt" && v.stand !== "leeg") throw fout(400, "Een maatregel volgt zijn onderwerpen. Je kunt alleen vastleggen dat hij niet van toepassing is.");
  }
  if (v.stand !== "leeg" && tekst.length < 3) throw fout(400, v.stand === "gedaan" ? "Schrijf op hoe jullie het doen" : "Schrijf op waarom");
  if (v.stand === "gedaan" && /\[[^\]]{3,}\]/.test(tekst)) throw fout(400, "Er staat nog iets tussen blokhaken. Vul dat eerst in of haal het weg.");
  db.prepare("INSERT INTO compliance_verklaringen (id, onderwerp, stand, tekst, maanden, door, naam, at) VALUES (?,?,?,?,?,?,?,?)").run(crypto.randomUUID(), onderwerp, v.stand, tekst, v.maanden, door, getUser(door)?.name ?? "", nu);
}

// ───────── Jouw normen ─────────

export const normen = (): NormId[] => { try { const l = JSON.parse(getSetting("compliance_normen") ?? "") as NormId[]; return KIESBAAR.filter((n) => l.includes(n)); } catch { return STANDAARD; } };
/** Vraagt een norm die je koos om een heel systeem met doelen en een lijst van alles wat je hebt? De AVG vraagt dat niet. */
export const metIso = () => normen().some((n) => n === "iso27001" || n === "nen7510" || n === "bio2");
export const zetNormen = (l: string[]) => setSetting("compliance_normen", JSON.stringify(KIESBAAR.filter((n) => l.includes(n))));

// ───────── De stand ─────────

export interface OnderwerpNu extends Onderwerp { stand: Stand; feiten: Feit[]; verklaring: Verklaring | null; /** Vraagt een norm die je koos hierom? */ telt: boolean }
export interface Alles { onderwerpen: OnderwerpNu[]; lijsten: Record<Lijst, Rij[]>; meting: Meting; /** Staat alles bij bedrijven in Europa, voor zover je cloud dat weet? */ europa: boolean }

const lijstFeiten = (soort: Lijst, rijen: Rij[]) => watErSpeelt(soort, rijen).map((f): Feit => ({ ...f, lijst: true }));
function watErSpeelt(soort: Lijst, rijen: Rij[]): Feit[] {
  const uit: Feit[] = [], open = rijen.filter((r) => r.open).length;
  if (soort === "verzoeken") {
    const laat = rijen.filter((r) => r.let).length;
    return [laat ? { stand: "let", tekst: laat === 1 ? "Eén vraag moet snel beantwoord worden." : `${laat} vragen moeten snel beantwoord worden.` } : open ? { stand: "jij", tekst: open === 1 ? "Er staat nog één vraag open." : `Er staan nog ${open} vragen open.` } : { stand: "goed", tekst: rijen.length ? "Alle vragen zijn beantwoord." : "Niemand heeft een vraag open staan." }];
  }
  if (soort === "voorvallen") {
    if (rijen.some((r) => r.let)) uit.push({ stand: "let", tekst: "Er staat een datalek open dat je misschien moet melden." });
    uit.push(open ? { stand: "let", tekst: open === 1 ? "Er is nog één voorval niet afgerond." : `Er zijn nog ${open} voorvallen niet afgerond.` } : { stand: "goed", tekst: rijen.length ? "Alle voorvallen zijn afgerond." : "Er zijn geen voorvallen opgeschreven." });
    return uit;
  }
  if (soort === "verbeteringen") {
    const laat = rijen.filter((r) => r.let).length;
    return [laat ? { stand: "let", tekst: laat === 1 ? "Eén verbeterpunt had al klaar moeten zijn." : `${laat} verbeterpunten hadden al klaar moeten zijn.` } : { stand: "info", tekst: open ? (open === 1 ? "Er staat één verbeterpunt open." : `Er staan ${open} verbeterpunten open.`) : rijen.length ? "Alle verbeterpunten zijn afgerond." : "Er zijn nog geen verbeterpunten opgeschreven." }];
  }
  if ((soort === "doelen" || soort === "bezittingen") && !metIso()) return [];
  uit.push(open ? { stand: "jij", tekst: open === 1 ? "Nog één regel om na te kijken." : `Nog ${open} regels om na te kijken.` } : rijen.length ? { stand: "goed", tekst: "Alle regels zijn dit jaar nagekeken." } : { stand: "jij", tekst: "Er staat nog niets in deze lijst." });
  const nagekeken = rijen.filter((r) => !r.open);
  if (soort === "risicos") { const hoog = nagekeken.filter((r) => zwaarte(r.waarden) === "hoog" && r.waarden.doen !== "aanvaard").length; if (hoog) uit.push({ stand: "let", tekst: hoog === 1 ? "Eén risico is nog te groot." : `${hoog} risico's zijn nog te groot.` }); }
  const anders = rijen.filter((r) => r.anders.length).length; if (anders) uit.push({ stand: "let", tekst: anders === 1 ? "Eén regel klopt niet meer met je cloud." : `${anders} regels kloppen niet meer met je cloud.` });
  if (soort === "leveranciers") { const zonder = nagekeken.filter((r) => r.waarden.contract === "nee" || r.waarden.contract === "zoek").length; if (zonder) uit.push({ stand: "let", tekst: zonder === 1 ? "Met één leverancier is er nog geen verwerkersovereenkomst." : `Met ${zonder} leveranciers is er nog geen verwerkersovereenkomst.` }); }
  if (soort === "bezittingen") { const open_ = nagekeken.filter((r) => r.waarden.beveiligd === "nee" || r.waarden.bij === "nee").length; if (open_) uit.push({ stand: "let", tekst: open_ === 1 ? "Eén apparaat is niet beveiligd of krijgt geen updates meer." : `${open_} apparaten zijn niet beveiligd of krijgen geen updates meer.` }); }
  if (soort === "verwerkingen") { const zoek = nagekeken.filter((r) => ["grondslag", "buiten", "hoog"].some((v) => r.waarden[v] === "zoek")).length; if (zoek) uit.push({ stand: "let", tekst: zoek === 1 ? "Bij één verwerking moet je nog iets uitzoeken." : `Bij ${zoek} verwerkingen moet je nog iets uitzoeken.` }); }
  return uit;
}

/** Aanvaard of niet van toepassing gaat voor: dan heeft iemand er bewust naar gekeken. Tot het weer tijd is om het na te kijken. */
export function standVan(o: Pick<Onderwerp, "vraag">, feiten: Feit[], v: Verklaring | null): Stand {
  if (v && !v.oud && v.stand !== "gedaan") return v.stand as Stand;
  if (feiten.some((f) => f.stand === "let")) return "let";
  return feiten.some((f) => f.stand === "jij") || (o.vraag && (!v || v.oud)) || (v?.oud && v.stand !== "gedaan") ? "jij" : "goed";
}

/** Waar je cloud iets mis ziet, is de kans op een risico een stap groter. Alleen onderwerpen die niet elke dag heen en weer gaan, anders verandert de lijst steeds. */
const VAST = ["inloggen", "rechten", "beheer", "toestellen", "delen", "mensen", "versleuteling", "backup", "uitval"];
const kansenVan = (feiten: Record<string, Feit[]>) => Object.fromEntries(RISICOS.map((r) => [r.id, r.bij.some((id) => VAST.includes(id) && feiten[id]?.some((f) => f.stand === "let")) ? Math.min(3, r.kans + 1) : r.kans])) as Record<string, 1 | 2 | 3>;

/** `t` vertaalt wat van ons is, zie registers.ts. */
export async function alles(t = (s: string) => s, nu = Date.now(), taal = "nl"): Promise<Alles> {
  await laadFeiten();
  const leveranciers = leveranciersNu(), v = verklaringen(nu), gekozen = normen(), meting = meet(nu), feiten = feitenVan(meting), europa = leveranciers.every((l) => l.europa !== false);
  const bij = { leveranciers, bezittingen: bezittingenNu(!!meting.cluster?.schijven.length && meting.cluster.schijven.every((s) => s !== "nee" && s !== "onbekend"), nu), kansen: kansenVan(feiten) };
  const lijsten = Object.fromEntries((Object.keys(REGISTERS) as Lijst[]).map((l) => [l, lijst(l, bij, t, nu, taal)])) as Record<Lijst, Rij[]>;
  for (const r of lijsten.doelen) { const g = gemeten(r.id, meting, lijsten.voorvallen, lijsten.verzoeken, (v) => { const uiterlijk = antwoordVoor({ ...v.waarden, klaar: "nee", beantwoord: null }); return !uiterlijk || (Date.parse(String(v.waarden.beantwoord ?? "")) || (v.open ? nu : 0)) <= uiterlijk + DAG; }, nu); if (g) r.gemeten = { goed: g.goed, tekst: t(g.tekst) }; }
  if (metIso()) (feiten.risico ??= []).push(...lekFeiten(nu));
  if (leveranciers.length) feiten.leveranciers = [leveranciers.every((l) => l.europa) ? { stand: "goed", tekst: "Je cloud staat bij bedrijven in Europa." } : { stand: "info", tekst: "Niet elk bedrijf waar je cloud staat, zit in Europa.", naar: "soevereiniteit" }];
  if (leveranciers.some((l) => l.weetjes.length)) (feiten.gebouw ??= []).push({ stand: "info", tekst: "Bij Leveranciers staat welke keurmerken je aanbieders hebben." });
  return { lijsten, meting, europa, onderwerpen: ONDERWERPEN.map((o) => {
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

/** Wat veranderde er sinds de vorige keer? Alleen dat komt erbij, dus de lijst blijft klein. ronde.ts roept dit eens per dag aan. */
export function bewaarVerloop({ onderwerpen }: Alles, nu: number) {
  const was = new Map(db.prepare("SELECT onderwerp, stand FROM compliance_verloop v WHERE at = (SELECT MAX(at) FROM compliance_verloop WHERE onderwerp = v.onderwerp)").raw().all() as [string, string][]);
  const nieuw = onderwerpen.filter((o) => was.get(o.id) !== o.stand);
  db.transaction(() => {
    for (const o of nieuw) db.prepare("INSERT INTO compliance_verloop (id, onderwerp, stand, at) VALUES (?,?,?,?)").run(crypto.randomUUID(), o.id, o.stand, nu);
    // Net zo lang als het logboek van de cloud, maar minstens drie jaar: zo lang geldt een certificaat. De laatste stand blijft altijd.
    db.prepare("DELETE FROM compliance_verloop WHERE at < ? AND at < (SELECT MAX(at) FROM compliance_verloop n WHERE n.onderwerp = compliance_verloop.onderwerp)").run(nu - Math.max(logboekDagen(), 3 * 365) * DAG);
  })();
}
export const verloop = (onderwerp?: string) => db.prepare(`SELECT onderwerp, stand, at FROM compliance_verloop ${onderwerp ? "WHERE onderwerp = ?" : ""} ORDER BY at DESC, onderwerp LIMIT ?`).all(...(onderwerp ? [onderwerp, 20] : [5000])) as { onderwerp: string; stand: Stand; at: number }[];

/** Voor "Wat moet er nog": alleen als de eigenaar hier al mee begon, en alleen wat over zijn datum is. */
export function teDoen(nu = Date.now()): { lek: boolean; vraag: boolean; gemeld: boolean; opnieuw: number } | null {
  if (!begonnen()) return null; // een vraag van buiten is er pas als de eigenaar zijn verklaring vastlegde
  const oud = [...verklaringen(nu)].filter(([, v]) => v.oud).length;
  const voorval = lijst("voorvallen", undefined, undefined, nu);
  return { lek: voorval.some((r) => r.let), gemeld: voorval.some((r) => r.open && r.waarden.melder && r.nieuw), vraag: lijst("verzoeken", undefined, undefined, nu).some((r) => r.let || (r.open && !r.door)), opnieuw: oud };
}
