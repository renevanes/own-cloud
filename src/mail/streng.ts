/**
 * De strenge stand voor mail naar buiten: alleen over een versleutelde verbinding, met een certificaat dat klopt. Lukt dat niet, dan gaat het
 * bericht niet weg en hoor je dat meteen. Standaard uit: dan geldt wat bij mail gewoon is, versleutelen als de ander het kan.
 *
 * We proberen eerst alleen de verbinding. Gaat het daar mis, dan is er zeker nog niets verstuurd.
 * Grens: naar welke mailserver een bericht moet, staat in de DNS van de ander. Wie die vervalst, houden we alleen tegen bij een domein dat zelf
 * zegt welke servers goed zijn (mtasts.ts). Zo'n domein krijgt zijn mail altijd over een veilige verbinding, ook als de strenge stand uit is.
 */
import nodemailer from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport/index.js";
import { getSetting, setSetting } from "../db.js";

export const mailStreng = () => getSetting("mail_streng") === "1";
export const zetMailStreng = (aan: boolean) => { setSetting("mail_streng", aan ? "1" : "0"); setSetting("mail_streng_op", String(Date.now())); };
/** Wanneer de eigenaar dit koos; null = nooit, dus de standaard. */
export const mailStrengOp = () => Number(getSetting("mail_streng_op")) || null;

export const slotFout = (e: Error & { code?: string }) => e.code === "ETLS" || /certificate|altname|self[- ]signed|unable to verify|SSL|TLS/i.test(e.message);

/** Alleen over een versleutelde verbinding, met een certificaat dat klopt. */
export function opSlot(naar: string | SMTPTransport.Options) {
  const basis: SMTPTransport.Options = typeof naar === "string" ? { url: naar } : naar;
  return nodemailer.createTransport({ ...basis, requireTLS: true, tls: { ...basis.tls, rejectUnauthorized: true, minVersion: "TLSv1.2" } });
}

/**
 * Versturen naar een server: `naar` is het adres van een vaste mailserver, of de instellingen voor een server van de ontvanger. `eis`: de fout als de
 * ontvanger zelf om een veilige verbinding vraagt en die niet lukt.
 */
export async function verstuur(naar: string | SMTPTransport.Options, bericht: { envelope: { from: string; to: string[] }; raw: Buffer }, eis?: () => Error) {
  if (!mailStreng() && !eis) return nodemailer.createTransport(naar as SMTPTransport.Options).sendMail(bericht);
  const t = opSlot(naar);
  try { await t.verify(); }
  catch (e) {
    if (!slotFout(e as Error)) throw Object.assign(e as Error, { notSent: true });
    if (!mailStreng()) throw eis!();
    throw Object.assign(new Error("Niet verstuurd: de mailserver van de ander heeft geen veilige verbinding. Je cloud staat zo ingesteld dat mail alleen versleuteld weggaat (Versleuteling, Zelf kiezen)."), { responseCode: 550 });
  }
  return t.sendMail(bericht);
}
