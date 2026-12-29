/**
 * Een bestand of map nakijken voor er een link zonder wachtwoord naartoe gaat: staat er iets gevoeligs in? Dezelfde regel als bij mail ("lek-gevoelig").
 * In een map kijken we alleen naar de namen: alles lezen duurt te lang.
 */
import { geldt } from "../beleid/index.js";
import type { FileRow } from "../bestanden/basis.js";
import { ensureLocal } from "../blobs.js";
import { db } from "../db.js";
import { bekijkBestand, merk } from "./inhoud.js";
import { tel } from "./tellen.js";
import { naamVerraadt, type Vondst } from "./zoek.js";

export interface Deelpunt { id: string; soort: "gevoelig"; doe: "vragen" | "tegenhouden"; wat: Vondst[]; bestand: string }
/** `nagekeken` ontbreekt bij een oude app of een koppeling: dan geldt alleen wat de regel echt tegenhoudt. Geeft het antwoord voor de app, of null als het mag. */
export async function kijkDelingNa(wie: number, f: FileRow, nagekeken: string[] | undefined): Promise<{ error: string; nakijken: Deelpunt[] } | null> {
  const regel = geldt("lek-gevoelig", wie).waarde as string; if (regel === "niet") return null;
  const uit: Deelpunt[] = [], bij = (bestand: string, wat: Vondst[]) => uit.push({ id: merk({ bestand, wat }), soort: "gevoelig", doe: regel === "tegenhouden" && wat.some((v) => v.zeker) ? "tegenhouden" : "vragen", wat, bestand });
  if (f.is_folder) {
    const namen = db.prepare(`WITH RECURSIVE t(id) AS (SELECT id FROM files WHERE parent_id = ? AND deleted_at IS NULL UNION SELECT f.id FROM files f JOIN t ON f.parent_id = t.id WHERE f.deleted_at IS NULL)
      SELECT f.name FROM t JOIN files f ON f.id = t.id WHERE f.is_folder = 0 LIMIT 5000`).pluck().all(f.id) as string[];
    for (const n of namen) { const v = naamVerraadt(n); if (v && uit.length < 5) bij(n, [v]); }
  } else {
    const tekst = db.prepare("SELECT text FROM file_text WHERE file_id = ? AND sha256 = ? AND status = 'done'").pluck().get(f.id, f.sha256) as string | undefined;
    const { gevoelig } = await bekijkBestand(f.path ? await ensureLocal(f.path, { stil: true }) : null, f, tekst); if (gevoelig.length) bij(f.name, gevoelig);
  }
  const tegen = uit.some((p) => p.doe === "tegenhouden"), open = nagekeken ? uit.filter((p) => !nagekeken.includes(p.id)) : [];
  if (tegen) { tel("tegen"); return { error: "Hier staan gevoelige gegevens in. Kies een wachtwoord voor de link.", nakijken: uit }; }
  if (open.length) { tel("gevraagd"); return { error: "Hier staan gevoelige gegevens in. Kies een wachtwoord voor de link, of deel het toch zonder.", nakijken: open }; }
  if (nagekeken && uit.length) tel("toch");
  return null;
}
