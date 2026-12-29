/** Er komt een bestand bij: meteen de lichte controle, en in de rij voor ClamAV als die hier draait. Loopt binnen de transactie van wie het bewaart, dus het gooit nooit iets. */
import { absData } from "../blobs.js";
import { kanNiet } from "./clamav.js";
import { licht, proef, stukkenUit, stukkenVan, type Soort } from "./licht.js";
import { dicht, inRij, keuze, noteerVondst, shaVan } from "./stand.js";

/** Kijkt ClamAV mee? */
export const metClamav = () => keuze().hoe === "vanzelf" && !kanNiet();
/** Hier hoeft ClamAV niet in te kijken: beeld en geluid voeren niets uit, en het zijn verreweg de meeste gigabytes. */
const RUSTIG = /\.(jpe?g|png|webp|avif|gif|heic|heif|bmp|dng|mp4|mov|m4v|mkv|webm|avi|3gp|mp3|m4a|flac|ogg|opus|wav|aac)$/i;

/**
 * `pad` zoals het in de database staat. `buiten`: het komt van iemand anders (mail, een link om bestanden te sturen). Wat iemand zelf in zijn cloud zet, zoals
 * een eigen programma of een zipbestand met wachtwoord, is gewoon goed; daar telt alleen een echt virus.
 */
export function bestandBinnen(pad: string, naam: string, buiten: boolean, inhoud?: Buffer): Soort | null {
  try {
    const sha = shaVan(pad); if (!sha || keuze().hoe === "uit" || dicht()) return null;
    const s = inhoud ? stukkenVan(inhoud) : stukkenUit(absData(pad)), soort = buiten ? licht(s, naam) : proef(s);
    if (soort) noteerVondst(sha, soort);
    if (soort !== "virus" && s.size && metClamav() && !(RUSTIG.test(naam) && soort !== "nep")) inRij(pad);
    return soort;
  } catch (e) { console.error("virusscanner:", (e as Error).message); return null; }
}
