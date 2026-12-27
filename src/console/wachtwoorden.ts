import crypto from "node:crypto";
import type { AdminConfig } from "./vault.js";

/**
 * Wachtwoorden die de console voor je maakt (bij het opzetten, of voor een account bij een aanbieder) en in de kluis
 * bewaart. Op de telefoon gaat de kluis open met je vingerafdruk; daar vraag je ze later weer op. Het wachtwoord van
 * je gratis deSEC-account (dat de console zelf aanmaakt) staat er ook bij. Het maken zelf gebeurt in het scherm
 * (web-console/wachtwoorden.js, crypto.getRandomValues); hier alleen bewaren, tonen en wissen.
 */

export interface Wachtwoord { id: string; naam: string; gebruiker: string; wachtwoord: string; at: number }

export const LOGIN_NAAM = "Inloggen in je cloud";
const DESEC = { id: "desec", naam: "deSEC (je gratis adres)" };

function alle(c: AdminConfig): Wachtwoord[] {
  const eigen = c.console.wachtwoorden ?? [];
  const d = c.console.desec;
  return d ? [...eigen, { id: DESEC.id, naam: DESEC.naam, gebruiker: d.email, wachtwoord: d.password, at: d.at }] : eigen;
}

/** GET /api/wachtwoorden: de lijst, zonder de wachtwoorden zelf. */
export function lijst(c: AdminConfig) {
  return { items: alle(c).map((w) => ({ id: w.id, naam: w.naam, gebruiker: w.gebruiker, at: w.at, vast: w.id === DESEC.id })) };
}

/** POST /api/wachtwoorden/toon. */
export function toon(c: AdminConfig, id: unknown) {
  const w = alle(c).find((x) => x.id === id);
  if (!w) throw new Error("Dat wachtwoord is er niet (meer)");
  return { naam: w.naam, gebruiker: w.gebruiker, wachtwoord: w.wachtwoord };
}

/** Bewaart een wachtwoord in de kluis (nog niet opgeslagen: dat doet de aanroeper). */
export function bewaar(c: AdminConfig, naam: unknown, gebruiker: unknown, wachtwoord: unknown) {
  const n = String(naam ?? "").trim(), g = String(gebruiker ?? "").trim(), w = String(wachtwoord ?? "");
  if (!n) throw new Error("Geef het wachtwoord een naam, bijvoorbeeld UpCloud");
  if (n.length > 60) throw new Error("Kies een kortere naam (hooguit 60 tekens)");
  if (g.length > 200) throw new Error("De gebruikersnaam is te lang");
  if (w.length < 8 || w.length > 200) throw new Error("Een wachtwoord heeft 8 tot 200 tekens");
  const item: Wachtwoord = { id: crypto.randomBytes(6).toString("hex"), naam: n, gebruiker: g, wachtwoord: w, at: Date.now() };
  c.console.wachtwoorden = [...(c.console.wachtwoorden ?? []), item];
  return { id: item.id };
}

/** POST /api/wachtwoorden/wissen. */
export function wis(c: AdminConfig, id: unknown) {
  if (id === DESEC.id) throw new Error("Dit wachtwoord hoort bij je gratis adres en blijft bewaard");
  const eigen = c.console.wachtwoorden ?? [];
  if (!eigen.some((x) => x.id === id)) throw new Error("Dat wachtwoord is er niet (meer)");
  c.console.wachtwoorden = eigen.filter((x) => x.id !== id);
  return { ok: true };
}

/** Het inlogwachtwoord bijwerken na een wijziging in je cloud, of bewaren als het er nog niet was. Geeft true als er iets veranderde. */
export function zetInlog(c: AdminConfig, wachtwoord: unknown) {
  const w = String(wachtwoord ?? "");
  if (w.length < 8 || w.length > 200) return false;
  const laatste = c.console.wachtwoorden?.filter((x) => x.naam === LOGIN_NAAM).at(-1);
  if (!laatste) { bewaar(c, LOGIN_NAAM, c.appEnv?.MAIL_FROM, w); return true; }
  if (laatste.wachtwoord === w) return false;
  Object.assign(laatste, { wachtwoord: w, at: Date.now() });
  return true;
}
