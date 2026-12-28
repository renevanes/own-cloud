import type { Check, Status } from "../health.js";
import { noteer } from "./vang.js";

/** Van Gezondheid naar het centrale logboek: alleen wat er sinds de vorige controle bij kwam of over is. */
export function logGezondheid(eerder: Record<string, Status>, checks: Check[]) {
  for (const c of checks) {
    const was = eerder[c.id], mis = c.status === "fail" || c.status === "warn";
    if (c.status === was) continue;
    if (mis) noteer(c.status === "fail" ? "error" : "warn", "cloud", `Gezondheid, ${c.title}: ${c.detail}`);
    else if (was === "fail" || was === "warn") noteer("info", "cloud", `Gezondheid, weer in orde: ${c.title}`);
  }
}
