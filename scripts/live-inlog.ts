/**
 * De inloggegevens van een aanbieder uit de omgeving, voor live-check.ts en live-server.ts. De naam volgt uit de adapter: aanbieder `ionos` met veld
 * `token` is IONOS_TOKEN, en `cyso` met `appSecret` is CYSO_APP_SECRET. Een aanbieder met een eigen, oudere naam staat in die twee bestanden zelf.
 */
import { getAdapter } from "../src/cluster/adapters.js";

export const naamInOmgeving = (id: string, veld: string) => `${id}_${veld.replace(/[A-Z]/g, "_$&")}`.toUpperCase();

/** null als er een verplicht veld ontbreekt. */
export function uitOmgeving(id: string): Record<string, string> | null {
  const a = getAdapter(id); if (!a?.servers) return null;
  const uit: Record<string, string> = {};
  for (const f of a.fields) { const w = process.env[naamInOmgeving(id, f.key)]?.trim(); if (w) uit[f.key] = w; else if (!f.optional) return null; }
  return uit;
}
