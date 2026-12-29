/**
 * Wie de afspraken las en welke lessen iemand deed. Alleen lezen en schrijven; de schermen staan in samen.ts. Dit bestand kent alleen de database, zodat ook
 * de meting (meten.ts) en Wat moet er nog (src/doen.ts) het kunnen gebruiken.
 */
import crypto from "node:crypto";
import { db, getSetting, setSetting } from "../db.js";
import { listUsers } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { JAAR } from "./basis.js";
import { LESSEN } from "./lessen.js";

registreerVertrek({ id: "compliance-akkoord", naam: "Akkoord op afspraken en lessen", eigen: true, tabellen: ["compliance_akkoord"] });

export const AFSPRAKEN = "doc:afspraken";
/** `aan`: iedereen ziet het scherm Veilig werken. `lessen`: ook de korte lessen horen erbij. */
export interface Keuze { aan: boolean; lessen: boolean }
export const samenKeuze = (): Keuze => { try { return { aan: false, lessen: true, ...JSON.parse(getSetting("compliance_samen") ?? "{}") as Partial<Keuze> }; } catch { return { aan: false, lessen: true }; } };
export const zetSamen = (k: Keuze) => setSetting("compliance_samen", JSON.stringify(k));

export const somVan = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export interface Afspraken { tekst: string; at: number; som: string }
/** De afspraken die nu gelden, of null als er nog geen zijn vastgelegd. Een nieuwe tekst heeft een ander controlegetal: dan vragen we iedereen opnieuw. */
export function afspraken(): Afspraken | null {
  const r = db.prepare("SELECT stand, tekst, at FROM compliance_verklaringen WHERE onderwerp = ? ORDER BY at DESC, id DESC LIMIT 1").get(AFSPRAKEN) as { stand: string; tekst: string; at: number } | undefined;
  return r?.stand === "gedaan" ? { tekst: r.tekst, at: r.at, som: somVan(r.tekst) } : null;
}
export const samenAan = () => samenKeuze().aan && !!afspraken();

export const zeg = (wie: number, soort: "afspraken" | "les" | "melding", ref: string, som: string, nu = Date.now()) =>
  void db.prepare("INSERT INTO compliance_akkoord (user_id, soort, ref, som, at) VALUES (?,?,?,?,?) ON CONFLICT(user_id, soort, ref, som) DO UPDATE SET at = excluded.at").run(wie, soort, ref, som, nu);
export const meldingenVan = (wie: number) => db.prepare("SELECT ref FROM compliance_akkoord WHERE user_id = ? AND soort = 'melding' ORDER BY at DESC").pluck().all(wie) as string[];

export interface Lid { id: number; naam: string; /** Wanneer diegene ja zei op de tekst van nu. */ afspraken: number | null; /** Welke lessen het afgelopen jaar gedaan zijn. */ lessen: string[] }
/** Een les telt een jaar. Zo vaak wil een auditor dat je het herhaalt. */
export function leden(nu = Date.now()): Lid[] {
  const nuGeldt = afspraken()?.som, rijen = db.prepare("SELECT user_id, soort, ref, som, at FROM compliance_akkoord WHERE soort != 'melding'").all() as { user_id: number; soort: string; ref: string; som: string; at: number }[];
  return listUsers().filter((u) => u.status === "active").map((u) => {
    const mijn = rijen.filter((r) => r.user_id === u.id);
    return { id: u.id, naam: u.name, afspraken: mijn.find((r) => r.soort === "afspraken" && r.som === nuGeldt)?.at ?? null, lessen: LESSEN.filter((l) => mijn.some((r) => r.soort === "les" && r.ref === l.id && r.som === String(l.versie) && r.at > nu - JAAR)).map((l) => l.id) };
  });
}
/** Wat iemand zelf nog moet doen; null als dit niet aan staat of alles klaar is. */
export function nogVoor(wie: number, nu = Date.now()): { afspraken: boolean; lessen: number } | null {
  if (!samenAan()) return null;
  const l = leden(nu).find((x) => x.id === wie); if (!l) return null;
  const n = { afspraken: !l.afspraken, lessen: samenKeuze().lessen ? LESSEN.length - l.lessen.length : 0 };
  return n.afspraken || n.lessen ? n : null;
}
