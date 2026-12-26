import { config } from "../config.js";
import { getSetting } from "../db.js";

/** Instellingen uit de app gaan voor omgevingsvariabelen. */
export function mailSettings() {
  return {
    from: getSetting("mail_from") || config.mailFrom,
    relay: getSetting("mail_relay") ?? config.smtpRelay,
  };
}

/**
 * Je eigen adres (met je eigen domein). Verstuur je tijdelijk via Gmail, dan is mail_from het
 * Gmail-adres; het eigen adres staat dan apart bewaard, zodat DNS en controles bij je domein blijven.
 */
export function ownAddress(): string {
  return getSetting("gmail_own_from") || mailSettings().from;
}
