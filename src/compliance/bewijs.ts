/**
 * Bewijs per maand: wat je cloud op dat moment zag, per onderwerp. Een auditor wil niet alleen weten hoe het nu is, maar ook hoe het het hele jaar was.
 *
 * Elke maand heeft een controlegetal dat het vorige meetelt. Verandert er later iets in een oude maand, dan klopt vanaf daar geen enkel getal meer.
 */
import crypto from "node:crypto";
import { db, getSetting, setSetting } from "../db.js";
import { VERSION } from "../version.js";
import type { Feit } from "./basis.js";
import { houdTot } from "./gedaan.js";
import type { Alles, Stand } from "./stand.js";

export interface Inhoud { versie: string; normen: string[]; onderwerpen: { id: string; stand: Stand; feiten: Pick<Feit, "stand" | "tekst">[] }[]; lijsten: Record<string, { aantal: number; open: number }> }
export interface Maand { maand: string; at: number; som: string; klopt: boolean; inhoud: Inhoud }
interface Rij { maand: string; at: number; inhoud: string; som: string }
const som = (vorige: string, r: Pick<Rij, "maand" | "at" | "inhoud">) => crypto.createHash("sha256").update(`${vorige}\n${r.maand}\n${r.at}\n${r.inhoud}`).digest("hex");
const rijen = () => db.prepare("SELECT maand, at, inhoud, som FROM compliance_bewijs ORDER BY maand").all() as Rij[];
export const isErAl = (nu: number) => !!db.prepare("SELECT 1 FROM compliance_bewijs WHERE maand = ?").get(new Date(nu).toISOString().slice(0, 7));

/** Geeft terug of er een maand bij kwam. */
export function bewaarMaand(a: Alles, normen: string[], nu: number): boolean {
  if (isErAl(nu)) return false;
  const inhoud: Inhoud = { versie: VERSION(), normen, onderwerpen: a.onderwerpen.map((o) => ({ id: o.id, stand: o.stand, feiten: o.feiten.map(({ stand, tekst }) => ({ stand, tekst })) })),
    lijsten: Object.fromEntries(Object.entries(a.lijsten).map(([id, l]) => [id, { aantal: l.length, open: l.filter((r) => r.open).length }])) };
  const r = { maand: new Date(nu).toISOString().slice(0, 7), at: nu, inhoud: JSON.stringify(inhoud) };
  db.prepare("INSERT INTO compliance_bewijs (maand, at, inhoud, som) VALUES (?,?,?,?)").run(r.maand, r.at, r.inhoud, som(rijen().at(-1)?.som ?? "", r));
  // Van wat we opruimen houden we het laatste getal: daar rekent de oudste maand die blijft mee verder.
  const oud = rijen().filter((x) => x.at < houdTot(nu)).at(-1); if (oud) { setSetting("compliance_bewijs_begin", oud.som); db.prepare("DELETE FROM compliance_bewijs WHERE maand <= ?").run(oud.maand); }
  return true;
}
/** Oud naar nieuw. */
export function maanden(): Maand[] {
  let vorige = getSetting("compliance_bewijs_begin") ?? "", goed = true;
  return rijen().map((r) => {
    goed &&= som(vorige, r) === r.som;
    vorige = r.som; return { maand: r.maand, at: r.at, som: r.som, klopt: goed, inhoud: JSON.parse(r.inhoud) as Inhoud };
  });
}
