/**
 * Doelen die iedereen met een eigen cloud kan hebben, en die je cloud zelf kan meten (ISO 27001, 6.2 en 9.1). Ze staan klaar in de lijst Doelen; hoe het ervoor
 * staat rekenen we elke keer opnieuw uit, dus dat wordt nergens bewaard. Het bewijs per maand houdt het wel bij (bewijs.ts).
 */
import type { Meting } from "./meten.js";
import type { Rij } from "./registers.js";

export interface Doel { id: string; naam: string; meten: string }
export const DOELEN: Doel[] = [
  { id: "stap", naam: "Iedereen logt in met een tweede inlogstap", meten: "Je cloud telt wie er een heeft." },
  { id: "terug", naam: "Terughalen uit de back-up lukt", meten: "Je cloud haalt regelmatig zelf een back-up terug en kijkt of alles klopt." },
  { id: "bij", naam: "Alles draait op de nieuwste versie", meten: "Je cloud vergelijkt zijn versie met de laatste die uit is." },
  { id: "samen", naam: "Iedereen kent de afspraken en deed de lessen", meten: "Je cloud telt wie akkoord ging en wie de lessen van dit jaar deed." },
  { id: "lek", naam: "Een datalek melden we binnen 72 uur", meten: "Bij Voorvallen staat wanneer je het ontdekte en wanneer je het meldde." },
  { id: "vragen", naam: "Wie naar eigen gegevens vraagt, krijgt op tijd antwoord", meten: "Bij Vragen van mensen staat wanneer de vraag kwam en wanneer je antwoordde." },
];

/** `goed` null = nog niet te zeggen. */
export interface Gemeten { goed: boolean | null; tekst: string }
const JAAR = 365 * 864e5, UUR = 36e5;
export function gemeten(id: string, m: Meting, voorvallen: Rij[], verzoeken: Rij[], tijdig: (r: Rij) => boolean, nu: number): Gemeten | null {
  if (id === "stap") return { goed: !m.zonderStap, tekst: `${m.mensen - m.zonderStap} van de ${m.mensen} mensen heeft er een.` };
  if (id === "terug") { const s = m.cluster?.doelen.terug; return s === "goed" ? { goed: true, tekst: "De laatste test is gelukt." } : s === "mis" ? { goed: false, tekst: "De laatste test mislukte." } : { goed: null, tekst: "Er is nog geen test gelukt." }; }
  if (id === "bij") { const s = m.gezond.software; return s === "ok" ? { goed: true, tekst: `Je cloud draait versie ${m.versie}.` } : s && s !== "skip" ? { goed: false, tekst: "Je cloud loopt achter met bijwerken." } : { goed: null, tekst: "Dat is nog niet nagekeken." }; }
  if (id === "samen") { const s = m.samen; return !s.aan ? { goed: null, tekst: "Veilig werken staat nog niet aan." } : { goed: s.klaar === s.mensen, tekst: `${s.klaar} van de ${s.mensen} mensen is klaar.` }; }
  if (id === "lek") {
    const l = voorvallen.filter((r) => r.waarden.soort === "datalek" && Number(r.waarden.ontdekt) > nu - JAAR && r.waarden.risico !== "nee" && r.waarden.risico !== "zoek"), laat = l.filter((r) => (Number(r.waarden.gemeld) || nu) > Number(r.waarden.ontdekt) + 72 * UUR).length;
    return !l.length ? { goed: true, tekst: "Er was het afgelopen jaar geen datalek dat je moest melden." } : { goed: !laat, tekst: laat ? `${laat} van de ${l.length} datalekken is te laat gemeld.` : "Alle datalekken zijn op tijd gemeld." };
  }
  if (id === "vragen") {
    const l = verzoeken.filter((r) => Date.parse(String(r.waarden.ontvangen)) > nu - JAAR), laat = l.filter((r) => !tijdig(r)).length;
    return !l.length ? { goed: true, tekst: "Er kwam het afgelopen jaar geen vraag binnen." } : { goed: !laat, tekst: laat ? `${laat} van de ${l.length} vragen is te laat beantwoord.` : "Alle vragen kregen op tijd antwoord." };
  }
  return null;
}
