import crypto from "node:crypto";

/**
 * scrypt met N=16384, r=8. "scrypt$" heeft p=1 (tot en met december 2026), "scrypt5$" heeft p=5, zoals OWASP het nu als ondergrens noemt.
 * Allebei blijven te lezen; bij het inloggen gaat een oude over naar de nieuwe. Wanneer de nieuwe mag: src/sloten.ts.
 */
export const HERHAAL: Record<string, number> = { scrypt: 1, scrypt5: 5 };

/** Een inlogwachtwoord zoals de cloud het bewaart. */
export function maakSlot(password: string, soort: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: HERHAAL[soort] });
  return `${soort}$${salt.toString("hex")}$${hash.toString("hex")}`;
}
