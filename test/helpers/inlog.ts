/** Vraagt net als het scherm steeds of iemand bij de dienst is ingelogd (src/koppelingen/inloggen.ts). */
export async function wachtOpInlog<T extends object>(kijk: () => Promise<T | { wacht: true }>, tot = 15_000): Promise<T> {
  for (const eind = Date.now() + tot; Date.now() < eind; await new Promise((r) => setTimeout(r, 200))) { const r = await kijk(); if (!("wacht" in r)) return r; }
  throw new Error("Het inloggen kwam niet door");
}
