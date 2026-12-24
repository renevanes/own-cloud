/**
 * Hoort de eigenaar het als er iets misgaat met de cloud? Dat kan op zijn telefoon (de app), op zijn computer of per mail.
 * Eén daarvan is genoeg. Een mailadres is dus alleen nodig voor wie geen van beide andere gebruikt.
 */
import { db, getSetting, setSetting } from "../db.js";
import type { Check } from "../health.js";
import { mailOutOpen } from "../mail/slot.js";
import { OWNER_ID } from "../users.js";
import { keuze, lees } from "./instellingen.js";
import { soort } from "./soorten.js";

const GEZIEN = "meldingen_telefoon_gezien", DAG = 864e5, VERS = 7 * DAG;

/** De app van de eigenaar haalde net meldingen op, en ze staan op die telefoon aan. Hooguit een paar keer per dag bewaren. */
export function telefoonGezien(userId: number, now = Date.now()) {
  if (userId === OWNER_ID && now - Number(getSetting(GEZIEN) ?? 0) > DAG / 4) setSetting(GEZIEN, String(now));
}

export function bereikCheck(now = Date.now()): Check {
  const i = lees(OWNER_ID), k = keuze(i, soort("cloud.gezondheid")!), adres = getSetting("alert_email"), mail = !!adres && mailOutOpen();
  const telefoon = i.aan && k.telefoon && now - Number(getSetting(GEZIEN) ?? 0) < VERS;
  const computer = i.aan && k.computer && !!db.prepare("SELECT 1 FROM melding_apparaten WHERE user_id = ? LIMIT 1").get(OWNER_ID);
  const zinnen = [telefoon && "Je krijgt een melding op je telefoon.", computer && "Je krijgt een melding op je computer.", mail && `Je krijgt een mail op ${adres}.`].filter((z) => typeof z === "string");
  const base = { id: "alerts", group: "Meldingen" as const, title: "Bericht als er iets misgaat" };
  if (zinnen.length) return { ...base, status: "ok", detail: zinnen.join(" ") };
  return { ...base, status: "warn", detail: adres
    ? `Je mailadres ${adres} is ingevuld, maar mail naar buiten staat uit. Je krijgt dus geen bericht.`
    : "Je krijgt nu nergens een bericht als er iets misgaat, bijvoorbeeld als een back-up niet lukt." };
}
