/**
 * Nieuws over lekken (ISO 27001, 5.7 en 8.8). Eén keer per dag leest je cloud de beveiligingsadviezen van het Nationaal Cyber Security Centrum. Hij houdt alleen over
 * wat gaat over iets wat jullie gebruiken: de systemen op jullie toestellen, de programma's uit de lijst en eigen woorden. Er gaat niets over jullie naar buiten.
 */
import { list, object, string } from "../apiContract.js";
import { requireOwner, uid } from "../auth.js";
import { db, getSetting, setSetting } from "../db.js";
import type { FastifyInstance } from "fastify";
import { leesFeed } from "../persoonlijk/signalen/pagina.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { getUser, OWNER_ID } from "../users.js";
import { haalOp } from "../veiligophalen.js";
import { DAG, eis, type Feit, fout } from "./basis.js";
import { houdTot, schrijfOp } from "./gedaan.js";
import { begonnen } from "./registers.js";
import type { Rij } from "./registers.js";
import { niveau } from "./zelf.js";

/** De openbare lijst van het NCSC, zonder sleutel of account. Een test zet hier een nagebootste neer. */
export const BRON = { adres: "https://advisories.ncsc.nl/rss/advisories" };
/** Hoe iets in een advies heet. "iOS" alleen is te kort: zo heet ook de software in netwerkapparaten van Cisco. */
const SYSTEMEN: [string, RegExp][] = [
  ["Windows", /\bWindows\b/i], ["iPhone", /\biPadOS\b|\bApple iOS\b/i], ["iPad", /\biPadOS\b|\bApple iOS\b/i], ["Mac", /\bmacOS\b/i], ["Android", /\bAndroid\b/i], ["Chromebook", /\bChromeOS\b/i], ["Linux", /\bLinux(?: |-)?kernel\b|\bUbuntu\b|\bDebian\b/i],
  ["Chrome", /\bChrome\b/i], ["Edge", /\bMicrosoft Edge\b/i], ["Firefox", /\bFirefox\b/i], ["Safari", /\bSafari\b/i], ["Opera", /\bOpera\b/i],
];
const veilig = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), heelWoord = (s: string) => new RegExp(`(?<![\\p{L}\\p{N}])${veilig(s)}(?![\\p{L}\\p{N}])`, "iu");

/** Woorden die de eigenaar er zelf bij zette. */
export const eigenWoorden = (): string[] => { try { return JSON.parse(getSetting("compliance_lekken_woorden") ?? "[]") as string[]; } catch { return []; } };
/** Wat hier gebruikt wordt. Van toestellen alleen welke systemen er zijn, niet van wie. */
export function inGebruik(bezittingen: Rij[] = []): { naam: string; past: RegExp }[] {
  const modellen = (db.prepare("SELECT DISTINCT model FROM toestellen WHERE dicht_op IS NULL").pluck().all() as string[]).join(" | "), uit = new Map<string, RegExp>();
  for (const [naam, past] of SYSTEMEN) if (new RegExp(`\\b${naam}\\b`, "i").test(modellen)) uit.set(naam, past);
  const zelf = [...bezittingen.filter((r) => r.waarden.soort === "programma" && !r.open).map((r) => String(r.waarden.naam ?? "")), ...eigenWoorden()];
  for (const w of zelf.map((x) => x.trim()).filter((x) => x.length >= 3)) uit.set(w, SYSTEMEN.find(([n]) => n.toLowerCase() === w.toLowerCase())?.[1] ?? heelWoord(w));
  return [...uit].map(([naam, past]) => ({ naam, past }));
}

export interface Lek { id: string; at: number; titel: string; link: string; tekst: string; raakt: string[]; besluit: "" | "gedaan" | "niet"; naam: string; besloten: number | null }
/** Oud nieuws hoeft niemand meer na te lopen; wat er is besloten blijft bewaard. */
const VERS = 60 * DAG;
export const lekken = (aantal = 200): Lek[] => (db.prepare("SELECT * FROM compliance_lekken ORDER BY at DESC, id LIMIT ?").all(aantal) as (Omit<Lek, "raakt"> & { raakt: string })[]).map((r) => ({ ...r, raakt: JSON.parse(r.raakt) as string[] }));
export const openLekken = (nu = Date.now()) => lekken().filter((l) => !l.besluit && l.at > nu - VERS);

/** "NCSC-2026-0599 [1.0.0] Kwetsbaarheden verholpen in Apple iOS": wie dit leest wil alleen het laatste stuk. */
export const korter = (titel: string) => { const s = titel.replace(/^NCSC-\d{4}-\d+\s*(?:\[[^\]]*\]\s*)*[:-]?\s*/i, "").replace(/\s*\[[^\]]*\]\s*$/, "").replace(/^(?:meerdere )?kwetsbaarhe(?:id|den) (?:verholpen|gevonden|ontdekt) in\s+/i, "").trim() || titel; return s[0].toUpperCase() + s.slice(1); };
/** Een nieuwe versie van hetzelfde advies is hetzelfde bericht. */
const nummer = (s: string) => /NCSC-\d{4}-\d+/i.exec(s)?.[0].toUpperCase();

interface Stand { gelukt: number; fout: string }
export const leesStand = (): Stand => { try { return { gelukt: 0, fout: "", ...JSON.parse(getSetting("compliance_lekken") ?? "{}") as Partial<Stand> }; } catch { return { gelukt: 0, fout: "" }; } };
/** Pas als de eigenaar met Compliance begon: tot die tijd bezoekt je cloud niets. */
export const volgt = () => niveau("nieuws") === "zelf" && begonnen();

/** Haalt de lijst op en bewaart wat over iets van jullie gaat. Geeft terug hoeveel er nieuw is. */
export async function haalLekken(bezittingen: Rij[], nu = Date.now()): Promise<number> {
  if (!volgt()) return 0;
  const was = leesStand();
  try {
    const r = await haalOp(BRON.adres, { max: 5 * 1024 ** 2, accept: ["application/rss+xml", "application/xml"].join(", ") }), feed = r.status === 200 ? leesFeed(r.tekst) : null;
    if (!feed) throw new Error(`Het NCSC gaf geen lijst (${r.status})`);
    const op = inGebruik(bezittingen), zet = db.prepare("INSERT INTO compliance_lekken (id, at, titel, link, tekst, raakt) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING"); let n = 0;
    db.transaction(() => {
      for (const l of feed.links) {
        const raakt = op.filter((x) => x.past.test(l.titel)).map((x) => x.naam), at = l.op ?? nu; if (!raakt.length || at < nu - VERS) continue;
        n += zet.run(nummer(l.titel) ?? nummer(l.adres) ?? l.adres, Math.min(at, nu), korter(l.titel), l.adres, (l.tekst ?? "").slice(0, 1500), JSON.stringify(raakt)).changes;
      }
      setSetting("compliance_lekken", JSON.stringify({ gelukt: nu, fout: "" }));
      db.prepare("DELETE FROM compliance_lekken WHERE at < ?").run(houdTot(nu));
    })();
    return n;
  } catch (e) { setSetting("compliance_lekken", JSON.stringify({ ...was, fout: (e as Error).message.slice(0, 200) })); return 0; }
}

/** Voor het onderwerp Risico's (5.7). `lijst`: de takenlijst zegt zelf wat er moet. */
export function lekFeiten(nu = Date.now()): Feit[] {
  if (!volgt()) return niveau("nieuws") === "zelf" ? [] : [{ stand: "info", tekst: "Je volgt nieuws over lekken zelf." }];
  const s = leesStand(), open = openLekken(nu).length;
  if (s.gelukt && s.gelukt < nu - 7 * DAG) return [{ stand: "let", tekst: "Je cloud kan het nieuws over lekken al een week niet lezen.", lijst: true }];
  if (!s.gelukt && s.fout) return [{ stand: "info", tekst: "Je cloud kon het nieuws over lekken nog niet lezen. Hij probeert het elke dag opnieuw." }];
  return [...(s.gelukt ? [{ stand: "goed", tekst: "Je cloud leest elke dag het nieuws over lekken in wat jullie gebruiken." } as Feit] : []), ...(open ? [{ stand: "let", tekst: open === 1 ? "Er is een lek gemeld in iets wat jullie gebruiken." : `Er zijn ${open} berichten over lekken in wat jullie gebruiken.`, lijst: true } as Feit] : [])];
}

export function lekkenRoutes(app: FastifyInstance, bezittingen: () => Promise<Rij[]>) {
  const stand = async (beheer: boolean) => ({ beheer, volgt: volgt(), uit: niveau("nieuws") === "uit", ...leesStand(), op: inGebruik(await bezittingen()).map((x) => x.naam), woorden: eigenWoorden(), regels: lekken(60) });
  app.get("/api/compliance/lekken", async (req) => stand(uid(req) === OWNER_ID));
  app.post<{ Body: { ids: string[]; besluit: "gedaan" | "niet" } }>("/api/compliance/lekken", { preHandler: requireOwner, schema: { body: object({ ids: list(string(300), 200), besluit: { type: "string", enum: ["gedaan", "niet"] } }, ["ids", "besluit"]) } }, async (req) => {
    eis(); const nu = Date.now(), t = (s: string) => vertaalBericht(taalVan(req), s, { los: true }), zet = db.prepare("UPDATE compliance_lekken SET besluit = ?, naam = ?, besloten = ? WHERE id = ? AND besluit = '' RETURNING titel"), l = req.body.ids.map((id) => zet.pluck().get(req.body.besluit, getUser(uid(req))?.name ?? "", nu, id) as string | undefined).filter(Boolean);
    if (!l.length) throw fout(404, "Dit bericht is er niet meer");
    schrijfOp("jij", "Een bericht over een lek nagekeken", `${l.join(", ")}. ${t(req.body.besluit === "gedaan" ? "Bijgewerkt" : "Raakt ons niet")}`, uid(req), nu); return stand(true);
  });
  app.put<{ Body: { woorden: string[] } }>("/api/compliance/lekken/woorden", { preHandler: requireOwner, schema: { body: object({ woorden: list(string(60), 50) }, ["woorden"]) } }, async (req) => {
    eis(); setSetting("compliance_lekken_woorden", JSON.stringify([...new Set(req.body.woorden.map((w) => w.trim()).filter((w) => w.length >= 3))])); await haalLekken(await bezittingen()); return stand(true);
  });
}
