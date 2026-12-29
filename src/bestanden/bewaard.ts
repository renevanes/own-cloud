/**
 * De bewaarmap: facturen in Bestanden die je wettelijk moet bewaren. Zolang de termijn loopt, kan zo'n bestand niet weg en kan er geen
 * andere inhoud in komen, ook niet vanaf je computer, door iemand met wie je de map deelt of bij het opruimen van dubbele bestanden.
 * Hernoemen en verplaatsen mag wel. Weghalen kan alleen op de factuur zelf (src/inkoop), waar staat wat je dan weggooit.
 *
 * Een stuk dat je laat ondertekenen (src/tekenen) ligt op dezelfde manier vast, met "teken:" ervoor en zonder einddatum.
 */
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { runtime } from "../cluster/runtime.js";
import { magBestand } from "../bewaartermijn/vast.js";

export const INKOOP_FEATURE = "inkoop-v1";
/** Facturen bewaar je zeven jaar, na het jaar waar ze bij horen; die van een pand tien jaar (Belastingdienst). */
export const JAREN = 7, JAREN_PAND = 10;
export const bewaarTot = (dag: string, jaren = JAREN) => `${Number(dag.slice(0, 4)) + jaren}-12-31`;

const kan = () => !runtime.featureMissing(INKOOP_FEATURE), vandaag = () => dagHier();
/** Tot wanneer dit bestand, of iets in deze map, vastligt; null als het vrij is. */
export function vastTot(id: number): string | null {
  return kan() ? db.prepare("WITH RECURSIVE t(id) AS (SELECT ? UNION SELECT f.id FROM files f JOIN t ON f.parent_id = t.id) SELECT MAX(b.tot) FROM bewaard b JOIN t ON t.id = b.file_id WHERE b.tot >= ?").pluck().get(id, vandaag()) as string | null : null;
}
/** Een bonnetje bij onkosten die iemand heeft ingediend (src/onkosten): vast tot er over beslist is. */
const ingediend = (id: number) => db.prepare("SELECT 1 FROM bewaard WHERE file_id = ? AND wat LIKE 'onkosten:%'").get(id);
/** Gooit een fout als dit niet weg mag: om de administratie, of om een bewaartermijn of slot dat iemand zelf koos (src/bewaartermijn). */
export function magWeg(f: { id: number; user_id: number; is_folder: number }) { administratie(f); magBestand(f); }
/** Mag er andere inhoud in? Een bewaartermijn houdt dat alleen tegen als iemand dat zo koos. */
export function magAnders(f: { id: number; user_id: number; is_folder: number }) { administratie(f); magBestand(f, true); }
function administratie(f: { id: number; is_folder: number }) {
  const tot = vastTot(f.id); if (!tot) return;
  if (ingediend(f.id)) throw Object.assign(new Error("Dit bonnetje hoort bij onkosten die je hebt ingediend. Trek ze eerst terug bij Onkosten, of wacht tot erover beslist is."), { statusCode: 423 });
  if (tot.startsWith("9999")) throw Object.assign(new Error(f.is_folder ? "In deze map staat een stuk dat je liet ondertekenen. Daarom kan hij niet weg." : "Dit bestand hoort bij een stuk dat je liet ondertekenen. Daarom kan het niet weg of anders worden. Wil je het toch, haal het stuk dan weg bij Ondertekenen."), { statusCode: 423 });
  throw Object.assign(new Error(f.is_folder ? `In deze map staan facturen of bonnetjes die je tot en met ${tot.slice(0, 4)} moet bewaren. Daarom kan hij niet weg.` : `Deze factuur moet je tot en met ${tot.slice(0, 4)} bewaren. Daarom kan het bestand niet weg of anders worden. Wil je het toch, haal de factuur dan weg bij Werk.`), { statusCode: 423 });
}
export const bewaar = (file: number, user: number, wat: string, tot: string) => db.prepare("INSERT INTO bewaard (file_id, user_id, wat, tot) VALUES (?,?,?,?) ON CONFLICT(file_id) DO UPDATE SET wat = excluded.wat, tot = excluded.tot").run(file, user, wat, tot);
export const laatVrij = (wat: string) => db.prepare("DELETE FROM bewaard WHERE wat = ?").run(wat);
