/** Bestanden uit de repository die de console meeneemt. In de app zitten ze in de bundel (scripts/telefoonkern.mjs). */
import { readFileSync } from "node:fs";

const lees = (naam: string) => { try { return readFileSync(new URL(`../../${naam}`, import.meta.url), "utf8"); } catch { return ""; } };
export const dienstUrl = () => lees("DIENST_URL");
export const aanbieders = () => lees("aanbieders.json");
