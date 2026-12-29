/**
 * Zet in het centrale logboek wat er op de achtergrond verandert: een taak lukt niet meer of juist weer, wacht al een tijd en waarop, of is
 * stilgezet. Alleen het verschil met de vorige ronde; hoe het nu is, staat op het scherm Op de achtergrond.
 */
import { FOUT } from "../achtergrond.js";
import { centraallogDagen } from "../bewaren.js";
import { SOORTEN } from "../cluster/backupdoelen.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { TAKEN, taakStand, type Taak } from "../druk.js";
import type { Niveau } from "./opslag.js";
import { noteer } from "./vang.js";

const MIN = 60_000;
const NAAM: Record<Taak, string> = {
  import: "Gegevens importeren", mailkopie: "Andere mail kopiëren", gmail: "Gmail ophalen", bedrijfover: "Een bedrijf overzetten", bijhouden: "Agenda en contacten bijhouden",
  gdrive: "Google Drive, OneDrive en andere opslag bijhouden", fototekst: "Tekst zoeken in foto's", scans: "Scans lezen", documenten: "Documenten doorzoekbaar maken", gezichten: "Gezichten herkennen",
  fotoinhoud: "Foto's bekijken", kleinefotos: "Kleine foto's maken", fototijd: "Tijd van foto's nakijken", notities: "Notities doorzoekbaar maken", uitschrijven: "Opnames uitschrijven", virusscan: "Nakijken op virussen", webtaken: "Webtaken", inpakken: "Opslag opruimen",
  backup: "Volledige back-up", backuptest: "Back-uptest", programma: "Het programma bewaren",
};
/** Zo lang moet iets wachten voordat het een regel waard is. Om de beurt gaan is gewoon; een half uur in de rij niet. */
export const WACHT_MS = { vol: 0, tweede: 10 * MIN, beurt: 30 * MIN };
type Wacht = keyof typeof WACHT_MS;
const REDEN: Record<Wacht, string> = {
  vol: "wacht tot er weer ruimte op de schijf is", tweede: "wacht tot nieuwe bestanden ook op een tweede plek staan", beurt: "wacht al een half uur op zijn beurt, want andere taken zijn nog bezig",
};

export interface Beeld { fout: string | null; stil: boolean; wacht: Wacht | null }
interface Was extends Beeld { sinds: number; gemeld: boolean }
export type Melding = [niveau: Niveau, tekst: string];

/** Wat er sinds de vorige ronde veranderde aan één taak. `was` wordt bijgewerkt. */
export function verschil(naam: string, was: Was | undefined, is: Beeld, nu: number): { was: Was; meldingen: Melding[] } {
  const uit: Melding[] = [], v = was ?? { fout: null, stil: is.stil, wacht: null, sinds: nu, gemeld: false };
  if (is.fout && is.fout !== v.fout) uit.push(["warn", `${naam}: lukt nu niet. ${is.fout}`]);
  else if (!is.fout && v.fout) uit.push(["info", `${naam}: lukt weer`]);
  if (is.stil !== v.stil) uit.push(["info", is.stil ? `${naam}: stilgezet door de eigenaar` : `${naam}: mag weer verder van de eigenaar`]);
  let { sinds, gemeld } = v;
  if (is.wacht !== v.wacht) { if (gemeld && !is.wacht) uit.push(["info", `${naam}: gaat weer verder`]); sinds = nu; gemeld = false; }
  if (is.wacht && !gemeld && nu - sinds >= WACHT_MS[is.wacht]) { uit.push(["warn", `${naam}: ${REDEN[is.wacht]}`]); gemeld = true; }
  return { was: { ...is, sinds, gemeld }, meldingen: uit };
}

const vorige = new Map<Taak, Was>();
let vol = false;
export function werkRonde(nu = Date.now()) {
  if (!runtime.isLeader()) { vorige.clear(); return; }
  let schijf = false;
  for (const taak of Object.keys(TAKEN) as Taak[]) {
    const s = taakStand(taak); schijf ||= s.vol;
    // Een volle schijf geldt voor alles tegelijk: dat is één regel, niet zestien.
    const { was, meldingen } = verschil(NAAM[taak], vorige.get(taak), { fout: FOUT[taak]?.() ?? null, stil: !!s.pauze, wacht: s.pauze ? null : s.houdtIn ? "tweede" : s.inRij ? "beurt" : null }, nu);
    vorige.set(taak, was);
    for (const [niveau, tekst] of meldingen) noteer(niveau, "taak", tekst);
  }
  if (schijf !== vol) { vol = schijf; noteer(schijf ? "warn" : "info", "taak", schijf ? "Zwaar werk op de achtergrond wacht tot er weer ruimte op de schijf is" : "Er is weer ruimte op de schijf. Het werk op de achtergrond gaat verder"); }
}

/** Gebeurtenissen in de database van je cloud, na de gekozen tijd. In kleine stukjes, want elke regel gaat ook naar de andere servers. Uitslagen van back-uptests blijven. */
export function ruimGebeurtenissen(nu = Date.now()) {
  if (!runtime.isLeader()) return 0;
  return db.prepare(`DELETE FROM cluster_events WHERE id IN (SELECT id FROM cluster_events WHERE ts < ? AND kind NOT IN (${SOORTEN.map((s) => `'${s}'`).join()}) ORDER BY id LIMIT 200)`).run(nu - centraallogDagen() * 864e5).changes;
}
