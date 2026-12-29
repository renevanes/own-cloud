/** Wat er met een link mag als iets het label Vertrouwelijk heeft (label.ts), volgens de keuze bij Regels. Voor deellinks en klantpagina's. */
import { geldt } from "../beleid/index.js";
import { labelsVan } from "./label.js";
import "./regels.js";

/** Wat er met een link mag voor deze persoon: alleen met een wachtwoord en hooguit zoveel dagen, of helemaal niet. */
export const linkRegel = (wie: number) => ({ mag: geldt("label-link", wie).waarde === "slot", dagen: geldt("label-dagen", wie).waarde as number });
/** Een deellink, of een klantpagina: die heeft geen `created` en loopt gewoon door, zolang er een wachtwoord op zit. */
export interface Sleutel { user_id: number; password_hash: string | null; created?: number; expires?: number }
/** Tot wanneer opent deze link ook wat vertrouwelijk is? 0 = nooit. */
export function labelTot(l: Sleutel): number {
  const r = linkRegel(l.user_id), eind = l.expires ?? Infinity;
  return !l.password_hash || !r.mag ? 0 : l.created === undefined ? eind : Math.min(eind, l.created + r.dagen * 864e5);
}
/** Wat er achter deze link niet te zien is. Leeg = alles mag. */
export const dichtVoor = (l: Sleutel, nu = Date.now()): Set<number> => { const s = labelsVan(l.user_id); return s.size && labelTot(l) > nu ? new Set() : s; };

const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });
/** Voor het maken van een link naar iets vertrouwelijks. Geeft hoeveel dagen hij werkt. `hooguit`: wat voor elke link van deze persoon geldt. */
export function magLabelLink(wie: number, vraag: { dagen?: number; wachtwoord?: string }, hooguit: number): number {
  const r = linkRegel(wie);
  if (!r.mag) throw fout(403, "Dit is vertrouwelijk. Volgens de regels van je cloud mag dat niet met een link naar buiten.");
  if (!vraag.wachtwoord) throw fout(400, "Dit is vertrouwelijk. Kies een wachtwoord voor de link.");
  if ((vraag.dagen ?? 0) > r.dagen) throw fout(400, r.dagen === 1 ? "Een link naar iets vertrouwelijks mag hier hooguit 1 dag werken" : `Een link naar iets vertrouwelijks mag hier hooguit ${r.dagen} dagen werken`);
  return vraag.dagen ?? Math.min(r.dagen, hooguit);
}
