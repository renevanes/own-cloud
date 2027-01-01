import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

let dag: string | null | undefined;
/** De dag waarop deze versie uitkwam ("2026-12-30"); alleen een echte uitgave weet dat. Daar hangt aan tot wanneer er updates komen (web/shared/cra.js). */
export function uitgaveDag(): string | null {
  if (dag === undefined) {
    const map = process.env.APP_DIST_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../app-dist");
    // De dag uit het wijzigingslog, net als in het dossier en op de site; de app zelf kan na middernacht gebouwd zijn.
    try { const u = JSON.parse(fs.readFileSync(path.join(map, "update.json"), "utf8")); dag = /^\d{4}-\d\d-\d\d/.exec(u.changelog?.[0]?.date ?? u.date)?.[0] ?? null; } catch { dag = null; }
  }
  return dag;
}
