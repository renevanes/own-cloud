import { db } from "../db.js";
import { verifyAdminProof } from "../cluster/admin.js";
import { ONDERHOUD } from "./logboek.js";

/**
 * Onderhoud van buitenaf ("Mijn cloud" op GitHub, src/console/mijncloud.ts) logt in met het wachtwoord van de eigenaar, elke keer vanaf een
 * andere computer. Dat is geen nieuw apparaat van een mens. De naam die een bezoeker opgeeft bewijst niets; daarom ondertekent het onderhoud
 * zijn aanvraag met de hoofdsleutel van de cloud. Zonder dat bewijs is het een gewone, dus mogelijk vreemde aanmelding.
 */
let hoofdsleutel: () => string | undefined = () => undefined;
export const onderhoudMet = (sleutel: () => string | undefined) => { hoofdsleutel = sleutel; };
/** Wat er ondertekend wordt; staat ook in src/console/mijncloud.ts (`inlogbewijs`). */
export const INLOGGEN = { inloggen: "onderhoud" };
/** Langer duurt een taak niet (mijn-cloud.yml stopt na 75 minuten). */
const DUUR_MS = 2 * 3600e3;

/** `bewijs`: de kop x-eigen-onderhoud, "tijd.handtekening". Een kop en geen veld in de vraag: een oudere versie weigert een veld dat hij niet kent. */
export function isOnderhoud(bewijs: unknown): boolean {
  const sleutel = hoofdsleutel(), m = /^(\d{13})\.([0-9a-f]{64})$/.exec(typeof bewijs === "string" ? bewijs : "");
  return !!sleutel && !!m && verifyAdminProof(sleutel, INLOGGEN, { ts: Number(m[1]), mac: m[2] });
}

/** Doet onderhoud van buitenaf deze aanvraag, of de eigenaar zelf? Voor wie een keuze maakte (onderhoud/herkomst.ts). */
export const wieVraagt = (sessie: string | undefined): "claude" | "jij" =>
  sessie && db.prepare("SELECT label FROM auth_sessions WHERE id = ?").pluck().get(sessie) === ONDERHOUD ? "claude" : "jij";

/** Zo'n sessie hoeft niet lang te leven, en wat eerder niet kon uitloggen (de cloud antwoordde niet) gaat alsnog weg. */
export function onderhoudSessie(userId: number, sessie: string | undefined, now = Date.now()) {
  db.prepare("UPDATE auth_sessions SET expires = ? WHERE id = ? AND user_id = ?").run(now + DUUR_MS, sessie ?? "", userId);
  db.prepare("UPDATE auth_sessions SET revoked = 1 WHERE user_id = ? AND label = ? AND revoked = 0 AND created < ?").run(userId, ONDERHOUD, now - DUUR_MS);
}
