import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { blocked } from "./basis.js";

/**
 * Podcasts, Radio en Nieuws zijn uit Eigen Cloud gehaald. Dit wist wat ervan bewaard was. De lege tabellen blijven: een server met een
 * oudere versie, of een oude back-up, stuurt er nog regels voor. Daarom ook pas wissen als elke dataserver deze versie heeft.
 */
export const OPRUIM_FEATURE = "luisteren-opgeruimd-v1";
const TABELLEN = ["podcast_gemist", "podcast_hierna", "podcast_stand", "podcast_afleveringen", "podcasts", "radio_zenders", "nieuws_berichten", "nieuws_bronnen"], KEER = 500;
let bezig = false;

export async function opruimRonde() {
  if (bezig || !runtime.isLeader() || blocked(OPRUIM_FEATURE)) return;
  bezig = true;
  try {
    // In kleine stukken, zodat de cloud ondertussen gewoon antwoordt.
    for (const t of TABELLEN) while (db.prepare(`DELETE FROM ${t} WHERE rowid IN (SELECT rowid FROM ${t} LIMIT ${KEER})`).run().changes) await new Promise((r) => setImmediate(r));
    db.prepare("DELETE FROM settings WHERE key GLOB 'podcasts:[0-9]*'").run();
    db.prepare("DELETE FROM meldingen WHERE soort = 'podcasts.nieuw'").run();
  } finally { bezig = false; }
}
