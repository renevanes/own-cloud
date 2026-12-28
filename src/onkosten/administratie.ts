/**
 * Goedgekeurde onkosten horen bij de administratie van de zaak. Er komt een kopie van het bonnetje in Administratie/<jaar>/<kwartaal>/Inkoop
 * bij de eigenaar, die ligt vast zolang de wet dat vraagt (src/bestanden/bewaard.ts), en een regel bij de facturen van leveranciers. Zo
 * tellen de kosten en de btw vanzelf mee. Bij een rit of zonder bon maken we een kleine pdf met wat er is ingevuld.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { bewaar, bewaarTot, laatVrij } from "../bestanden/bewaard.js";
import { getFile } from "../bestanden/basis.js";
import { freeName, trash } from "../bestanden/store.js";
import { ensureLocal } from "../blobs.js";
import { db } from "../db.js";
import { bedrijfVan } from "../facturen/index.js";
import { bestandsnaam, kwartaalMap, legNeer } from "../inkoop/index.js";
import { zaken, zetZaak } from "../omgevingen/zaken.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { fout, naam } from "../team/mensen.js";
import { OWNER_ID } from "../users.js";
import { bonVan, opslaan, type Rij } from "./opslag.js";
import { declaratiePdf } from "./pdf.js";
import { regels } from "./regels.js";

/** Bij welk bedrijf van de eigenaar het hoort. */
export const zaakVoor = () => { const l = zaken(OWNER_ID); return l.find((z) => z.id === regels().zaak) ?? l[0]; };
const los = { los: true }, bezig = new Set<string>();

/** Boeken en de nieuwe stand bewaren, in één keer. `door` is leeg als de cloud het volgens de regels zelf goedkeurt. */
export async function keurGoed(r: Rij, door: number | null): Promise<void> {
  if (bezig.has(r.id)) throw fout(409, "Hier is al iemand mee bezig"); bezig.add(r.id);
  try {
    const zaak = zaakVoor(), taal = taalVoor(OWNER_ID), wie = naam(r.user_id), wat = r.soort === "km" ? vertaalBericht(taal, "Kilometers", los) : r.winkel, bron = r.soort === "bon" ? bonVan(r) : undefined;
    let inhoud: Buffer, ext = ".pdf";
    if (r.soort === "bon") {
      const pad = bron?.path ? await ensureLocal(bron.path, { stil: true }) : null; if (!pad) throw fout(404, "Het bonnetje is er niet meer. Vraag om het opnieuw in te dienen.");
      inhoud = fs.readFileSync(pad); ext = (/\.[a-z0-9]{1,5}$/i.exec(bron!.name)?.[0] ?? "").toLowerCase();
    } else inhoud = declaratiePdf(r, { wie, door: door ? naam(door) : "", taal, bedrijf: bedrijfVan(OWNER_ID, zaak?.maker ?? OWNER_ID).naam });
    const map = kwartaalMap(OWNER_ID, r.datum!, "Inkoop", zaak), f = await legNeer(OWNER_ID, inhoud, map, freeName(OWNER_ID, map, bestandsnaam([r.datum!, wat, wie], ext))), id = crypto.randomUUID(), nu = Date.now();
    db.transaction(() => {
      const gelezen = JSON.stringify({ sleutels: [], velden: {}, onderwerp: "", score: 9, hoe: {} }), notitie = [vertaalBericht(taal, `Onkosten van ${wie}`, los), r.omschrijving, r.project].filter(Boolean).join(". ");
      db.prepare("INSERT OR IGNORE INTO inkoop_gezien (soort, ding, user_id) VALUES ('bestand', ?, ?)").run(f.id, OWNER_ID);
      db.prepare("INSERT INTO inkoop (id,user_id,soort,ding,file_id,naam,status,leverancier,datum,incl,btw,valuta,categorie,notitie,betalen,gelezen,gemaakt,gewijzigd) VALUES (?,?,'bestand',?,?,?,'goed',?,?,?,?,'EUR',?,?,'vanzelf',?,?,?)")
        .run(id, OWNER_ID, f.id, f.id, f.name, r.soort === "km" ? `${wat} ${wie}` : wat, r.datum, r.bedrag, r.btw, r.categorie, notitie, gelezen, nu, nu);
      if (zaken(OWNER_ID).length > 1 && zaak) zetZaak(OWNER_ID, "inkoop", id, zaak.id);
      bewaar(f.id, OWNER_ID, `inkoop:${id}`, bewaarTot(r.datum!)); laatVrij(`onkosten:${r.id}`);
      opslaan({ ...r, stand: "goed", door, besluit: nu, reden: "", bon_id: f.id, inkoop_id: id });
    })();
  } finally { bezig.delete(r.id); }
}
/** Een besluit terugnemen: ook de regel en het bestand in de administratie gaan weer weg. */
export function haalUit(r: Rij) {
  if (r.inkoop_id && db.prepare("SELECT 1 FROM boekhoud_over WHERE soort = 'inkoop' AND ding = ? AND COALESCE(extern, '') <> ''").get(r.inkoop_id)) throw fout(409, "Deze onkosten staan al in je boekhoudpakket. Haal ze daar weg, en doe het daarna opnieuw.");
  if (r.inkoop_id) { laatVrij(`inkoop:${r.inkoop_id}`); db.prepare("DELETE FROM inkoop WHERE id = ? AND user_id = ?").run(r.inkoop_id, OWNER_ID); }
  const f = r.bon_id ? getFile(r.bon_id) : undefined; if (f && f.user_id === OWNER_ID && !f.deleted_at) trash(f);
}
