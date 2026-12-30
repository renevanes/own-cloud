/**
 * De voorkant: wat je ziet voordat je binnen bent. Het inlogscherm in de webapp (features/voorkant.js), en in de Android-app het slot en het openen (Voorkant.java): een
 * landschap met een groet, in de kleuren en de vorm van je eigen stijl. Hier staat welke foto het wordt; thema.js geeft dat door aan allebei.
 */
import { FOTOS } from "./achterfotos.js";
import { naarOklch, oklch } from "./stijl.js";

/** Welk deel van de dag het is. Dezelfde uren als in VoorkantRegel.java. */
export const deelVan = (uur) => (uur < 5 || uur >= 21 ? "nacht" : uur < 9 ? "ochtend" : uur < 17 ? "dag" : "avond");
/** De groet bij dit uur, ook boven je dag (web/stukken/groet.js). */
export const groet = (uur) => (uur < 6 ? "Goedenacht" : uur < 12 ? "Goedemorgen" : uur < 18 ? "Goedemiddag" : "Goedenavond");
const DELEN = ["ochtend", "dag", "avond", "nacht"];
/** Zonder een stijl of keuze met een foto: deze zijn van iedereen, dus er hoeft op het inlogscherm geen maker en licentie bij. */
const VRIJ = { ochtend: "pastelzee", dag: "sherburne", avond: "duin", nacht: "zonnester" };
const UIT_STIJL = { foto: "foto", "foto-vak": "foto", "foto-donker": "donker", "foto-tint": "kleur" };
export const KEUZES = ["kleur", "foto", "geen"];

/**
 * `achter` en `foto`: wat de stijl met een foto doet en welke je koos; `keuze`: wat je zelf voor de voorkant koos (Thema en stijl).
 * Terug komt `hoe` ("kleur": in één kleur, die van je thema; "foto": zoals hij is; "donker": gedimd; "geen") en per deel van de dag de naam van de foto.
 * Een foto van jezelf staat er nooit: die is alleen voor wie al binnen is. Dan komt er een van ons.
 */
export function voorkant({ achter, foto, keuze } = {}) {
  const stijl = UIT_STIJL[achter], gekozen = FOTOS.find((f) => f.id === foto && (stijl || keuze === "foto"));
  return { hoe: KEUZES.includes(keuze) ? keuze : stijl ?? "kleur", fotos: Object.fromEntries(DELEN.map((d) => [d, (gekozen ?? (stijl ? FOTOS.find((f) => f.deel === d) : { id: VRIJ[d] })).id])) };
}

/** De lichtste en de donkerste kleur van een foto in één kleur (`inKleur` in fotokleur.js). `kleur` is de volle kleur van het thema, die van het beeldmerk. VoorkantRegel.java heeft die van groen ook. */
export function tinten(kleur) { const { c, h } = naarOklch(kleur); return [oklch(0.84, Math.min(c, 0.085), h), oklch(0.21, Math.min(c, 0.06), h)]; }
