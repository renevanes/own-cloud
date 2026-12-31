/**
 * Elke dataserver let op zijn eigen schijf, ook de reserve. Wordt het krap, dan maakt hij zelf plaats met wat veilig weg kan (plaats.ts, noodruimte.ts).
 * Waarschuwen doet Gezondheid: de leider kent de ruimte op elke server (nodeInfo) en meldt het als er iets mis is.
 */
import fs from "node:fs";
import path from "node:path";
import { SchijfVol, houdVrij, schijfmeter } from "../schijfruimte.js";
import { bekijkOude } from "./oudedatabase.js";
import { noodNakijken, noodRuimte } from "./noodruimte.js";
import { maakPlaats, ruimOpzijGezet } from "./plaats.js";
import type { ClusterService } from "./service.js";

/** Onder dit deel gaan we opruimen, en onder het tweede ook grote bestanden die in de opslag staan. */
const KRAP = 0.1, NOOD = 0.05, UUR = 3600e3, DAG = 24 * UUR;
const stand = new WeakMap<ClusterService, { bezig: boolean; laatst: number; opzij: number }>();

const plaats = (svc: ClusterService, doel: number) => maakPlaats({ map: svc.dataDir, stores: svc.stores, dbKey: svc.keys.db!, doel, draait: true });

export async function schijfRonde(svc: ClusterService, nu = Date.now()) {
  const r = schijfmeter.ruimte(svc.dataDir), s = stand.get(svc) ?? { bezig: false, laatst: 0, opzij: nu - DAG + 10 * 60_000 };
  stand.set(svc, s);
  if (svc.due("noodNa", 6 * UUR)) await noodNakijken(svc);
  // Een opzij gezette database die helemaal in de opslag staat is nergens goed voor, ook als er ruimte is. Elke dag, voor het eerst na tien minuten.
  if (!s.bezig && nu - s.opzij >= DAG) {
    s.bezig = true; s.opzij = nu;
    try { await ruimOpzijGezet(svc.dataDir, svc.stores, svc.keys.db!); await bekijkOude(svc); } finally { s.bezig = false; }
    return;
  }
  if (!r || r.vrij >= r.totaal * KRAP || s.bezig || nu - s.laatst < (r.vrij < r.totaal * NOOD ? UUR / 6 : 6 * UUR)) return;
  s.bezig = true; s.laatst = nu;
  try {
    const doel = r.totaal * KRAP;
    if (!await plaats(svc, doel)) await (await import("../opslag/schijf.js")).wisResten();
    if ((schijfmeter.ruimte(svc.dataDir)?.vrij ?? Infinity) < r.totaal * NOOD) await noodRuimte(svc, doel);
    const na = schijfmeter.ruimte(svc.dataDir);
    if (na && na.vrij > r.vrij) console.log(`💽 ${((na.vrij - r.vrij) / 1e6).toFixed(0)} MB ruimte gemaakt op de schijf`);
  } finally { s.bezig = false; }
}

/** Een volledige back-up staat eerst even als kopie op de schijf, en daarna ook nog ingepakt. */
export async function eisPlaatsVoorBackup(svc: ClusterService) {
  const r = schijfmeter.ruimte(svc.dataDir);
  let db = 0; for (const e of ["", "-wal"]) db += fs.statSync(path.join(svc.dataDir, `eigen-cloud.sqlite${e}`), { throwIfNoEntry: false })?.size ?? 0;
  const doel = r ? db * 1.5 + houdVrij(r.totaal) : 0;
  if (r && r.vrij < doel && !await plaats(svc, doel) && !await noodRuimte(svc, doel)) throw new SchijfVol();
}
