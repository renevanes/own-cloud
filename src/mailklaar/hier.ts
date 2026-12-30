/**
 * Wat elke server over zichzelf moet nakijken voordat mail open kan: neemt hij mail aan over een veilige verbinding, en komt hij zelf bij een
 * andere mailserver? De hoofdcloud vraagt het ook aan de andere servers, want die nemen het over als hij uitvalt. Er wordt nooit iets verstuurd:
 * we maken verbinding, spreken versleuteling af en hangen weer op.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import type SMTPTransport from "nodemailer/lib/smtp-transport/index.js";
import { config } from "../config.js";
import { weg } from "../mail/bestemming.js";
import { mailSettings } from "../mail/instellingen.js";
import { opSlot } from "../mail/streng.js";

/** Bij wie we proberen of mail naar buiten kan. Een grote mailserver die altijd antwoordt en een certificaat heeft dat klopt. */
export const PROEF_BIJ = "gmail.com";
export type Waarom = "geen-slot" | "certificaat" | "dicht" | "inloggen" | "anders";
export interface Hier { /** Mail aannemen over een veilige verbinding, en hoelang het certificaat nog geldt (ms). */ slot: { goed: boolean; tot: number | null; waarom?: Waarom }; /** Verbinden met een andere mailserver, of met de vaste. */ weg: { goed: boolean; waarom?: Waarom } }
/** Te vervangen in tests: een eigen uitgever van certificaten, en de poort van deze server. */
export const proef: { ca?: string; poort: () => number } = { poort: () => config.smtpPort };

function reden(e: unknown): Waarom {
  const { code, responseCode, message = "" } = e as Error & { code?: string; responseCode?: number };
  if (code === "EAUTH" || responseCode === 535) return "inloggen";
  if (/STARTTLS/i.test(message)) return "geen-slot";
  if (/certificate|altname|self[- ]signed|unable to verify/i.test(message)) return "certificaat";
  return ["ETIMEDOUT", "ECONNREFUSED", "ENOTFOUND", "EDNS", "ECONNECTION", "ESOCKET", "EHOSTUNREACH", "ENETUNREACH"].includes(code ?? "") ? "dicht" : "anders";
}
const KORT = { name: config.hostname, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10_000 };
async function probeer(naar: string | SMTPTransport.Options): Promise<{ goed: boolean; waarom?: Waarom }> {
  const t = opSlot(naar);
  try { await t.verify(); return { goed: true }; } catch (e) { return { goed: false, waarom: reden(e) }; } finally { t.close(); }
}

async function slot(): Promise<Hier["slot"]> {
  const r = await probeer({ ...KORT, host: "127.0.0.1", port: proef.poort(), secure: false, tls: { servername: config.hostname, ca: proef.ca } });
  let tot: number | null = null;
  try { tot = Date.parse(new crypto.X509Certificate(fs.readFileSync(process.env.TLS_CERT_FILE!)).validTo) || null; } catch { /* nog geen certificaat */ }
  return { ...r, tot };
}
async function naarBuiten(): Promise<Hier["weg"]> {
  const { relay } = mailSettings();
  if (relay) { const u = new URL(relay); return probeer({ ...KORT, host: u.hostname, port: Number(u.port) || (u.protocol === "smtps:" ? 465 : 587), secure: u.protocol === "smtps:", ...(u.username ? { auth: { user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) } } : {}), tls: { ca: proef.ca } }); }
  try {
    const mx = (await weg.mx(PROEF_BIJ)).sort((a, b) => a.priority - b.priority)[0];
    let laatste: Hier["weg"] = { goed: false, waarom: "anders" };
    for (const adres of (await weg.bestemmingen(mx.exchange)).slice(0, 2)) {
      const naar = weg.naarAdres(mx.exchange, adres);
      laatste = await probeer({ ...KORT, ...naar, secure: false, tls: { ...naar.tls, ca: proef.ca } });
      if (laatste.goed) break;
    }
    return laatste;
  } catch (e) { return { goed: false, waarom: reden(e) }; }
}

export async function kijkHier(): Promise<Hier> { const [s, w] = await Promise.all([slot(), naarBuiten()]); return { slot: s, weg: w }; }
