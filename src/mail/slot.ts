import { db, getSetting, setSetting } from "../db.js";
import { mailGrens } from "../bewaren.js";
import { mailSettings } from "./instellingen.js";

/**
 * Slot en limiet op mail naar buiten, zodat een cloud niet gebruikt kan worden om te spammen (ook niet met een gestolen sessie).
 *
 * Dicht: geen enkel bericht verlaat de cloud; mail tussen gebruikers van dezelfde cloud werkt gewoon. Zonder keuze van de
 * eigenaar is het slot open als er een mailserver (relay) is ingesteld, en anders dicht. Openen kan alleen de eigenaar, met
 * zijn wachtwoord. Oudere servers kennen deze instellingen niet en negeren ze.
 */
const HOUR = 3600_000;
/** Het hoogste wat kan. De eigenaar kan het bij Regels lager zetten (src/bewaren.ts), nooit hoger. */
export const OUT_PER_HOUR = 100;
export const OUT_PER_DAY = 300;

export function mailOutOpen(): boolean {
  const choice = getSetting("mail_out");
  return choice === undefined ? !!mailSettings().relay : choice === "on";
}

export function setMailOut(open: boolean) { setSetting("mail_out", open ? "on" : "off"); }

/** Vóór het wijzigen van de mailserver: de huidige stand vastleggen, zodat een andere mailserver het slot niet stil opent. */
export function keepMailOut() { if (getSetting("mail_out") === undefined) setMailOut(mailOutOpen()); }

export function assertMailOut() {
  if (!mailOutOpen()) throw Object.assign(new Error("Mail naar buiten staat uit. De eigenaar zet dit aan bij Mijn cloud → Domein en mail, Mailadres en verzenden."), { statusCode: 403, responseCode: 550 });
}

/** Hoeveel ontvangers buiten de cloud iemand nu nog mag. */
export function mailRuimte(userId: number, now = Date.now()): { uur: number; dag: number } {
  const hour = Math.floor(now / HOUR), saved = JSON.parse(getSetting(`mail_out_count_${userId}`) ?? "{}") as Record<string, number>, { uur, dag } = mailGrens();
  return { uur: Math.max(0, uur - (saved[hour] ?? 0)), dag: Math.max(0, dag - Object.entries(saved).filter(([h]) => Number(h) > hour - 24).reduce((a, [, n]) => a + n, 0)) };
}

/** Telt ontvangers buiten de cloud per gebruiker. Staat los van het postvak uit, want daar kun je berichten weghalen. */
export function countMailOut(userId: number, recipients: number, now = Date.now()) {
  if (!recipients) return;
  db.transaction(() => {
    const hour = Math.floor(now / HOUR), key = `mail_out_count_${userId}`;
    const saved = JSON.parse(getSetting(key) ?? "{}") as Record<string, number>;
    const recent = Object.fromEntries(Object.entries(saved).filter(([h]) => Number(h) > hour - 24));
    const day = Object.values(recent).reduce((a, n) => a + n, 0);
    const refuse = (when: string) => { throw Object.assign(new Error(`Je hebt het maximale aantal ontvangers buiten je cloud bereikt. Probeer het ${when} opnieuw.`), { statusCode: 429, responseCode: 451 }); };
    const { uur, dag } = mailGrens();
    if (day + recipients > dag) refuse("morgen");
    if ((recent[hour] ?? 0) + recipients > uur) refuse("over een uur");
    recent[hour] = (recent[hour] ?? 0) + recipients;
    setSetting(key, JSON.stringify(recent));
  })();
}
