/** Voor een opdracht die alleen de leider kan uitvoeren: de vrager krijgt een 503 en probeert het zo opnieuw (src/server.ts). */
export const geenLeider = () => new Error("NOT_LEADER: het cluster wisselt van leider");

/** Herkent de fout die SQLite geeft als deze node (nu) niet mag schrijven. */
export function isNotLeader(e: unknown): boolean {
  return e instanceof Error && /NOT_LEADER/.test(e.message);
}
