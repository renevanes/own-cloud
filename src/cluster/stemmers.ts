/**
 * Wie er meebeslist over de leiding, bij elke indeling (raft.ts). Zuivere functies.
 *
 * Een andere server kan het alleen vanzelf overnemen als er minstens drie servers zijn, waarvan twee met gegevens. Bij minder kan dat niet, en
 * dan mag een stem van de ander ook niets ophouden: met twee stemmers is de meerderheid twee, dus viel de reserve of de scheidsrechter weg, dan
 * stond de hele cloud stil. Dan stemt alleen de leider. Een cloud met een reserve en zonder scheidsrechter werkt dus door als de reserve wegvalt.
 *
 * In plaats van een scheidsrechter kan een telefoon meestemmen (telefoon/stem.ts). Die is er niet altijd, dus hij telt alleen zolang hij er is:
 * gaat hij weg, of valt de reserve weg, dan stemt alleen de leider weer. Voor je eigen opslag (opslagstem/) geldt precies hetzelfde.
 */
import type { Member } from "./config.js";

/** `doel`: de server die de leiding krijgt (een geplande overdracht); die stemt dan alvast mee. `telefoon`: de telefoon die nu mee kan stemmen. */
export function stemmers(alle: Member[], leider: string, doel: string | null = null, telefoon: string | null = null): Member[] {
  const leden = alle.filter((m) => !m.telefoon), t = alle.find((m) => m.telefoon && m.id === telefoon);
  if (t && metTelefoon(leden)) return [...leden, { ...t, voter: true }];
  const stem = leden.filter((m) => m.voter), data = stem.filter((m) => m.kind === "data").length;
  if (stem.length < 2 || (stem.length > 2 && data > 1)) return leden;
  return leden.map((m) => (m.voter && m.id !== leider && m.id !== doel ? { ...m, voter: false } : m));
}

/** Heeft een telefoon hier iets te beslissen? Alleen met precies een hoofdserver en een reserve; met een derde server erbij is hij niet nodig. */
export const metTelefoon = (leden: Member[]) => { const stem = leden.filter((m) => m.voter && !m.telefoon); return stem.length === 2 && stem.every((m) => m.kind === "data"); };

/** Een eerdere groep stemmers. Zolang die samen nog een ander kunnen kiezen, telt hun stem ook nog mee. */
export interface EerdereGroep { leden: Member[]; sinds: number }

/** Is meer dan de helft van deze groep het ermee eens? */
export const meerderheid = (groep: Member[], ja: (id: string) => boolean) => groep.filter((m) => ja(m.id)).length > groep.length / 2;

/** Sinds wanneer meer dan de helft van deze groep de leider kent: de zoveelste jongste bevestiging. */
export const bevestigdOp = (groep: Member[], laatst: (id: string) => number) => groep.map((m) => laatst(m.id)).sort((a, b) => b - a)[Math.floor(groep.length / 2)] ?? 0;

/**
 * Telt een eerdere groep niet meer? Als meer dan de helft de nieuwe kent. Stemt alleen de leider nog, dan is de helft genoeg: wie de nieuwe
 * groep kent stemt niet op een ander, en de rest haalt dan geen meerderheid meer.
 */
export const voorbij = (g: EerdereGroep, nu: Member[], laatst: (id: string) => number) => {
  const weten = g.leden.filter((m) => laatst(m.id) >= g.sinds).length;
  return nu.length === 1 ? weten >= g.leden.length / 2 : weten > g.leden.length / 2;
};

/** Kan een andere server het vanzelf overnemen als de leider wegvalt? */
export const neemtOver = (leden: { kind: string }[]) => leden.length > 2 && leden.filter((m) => m.kind === "data").length > 1;
