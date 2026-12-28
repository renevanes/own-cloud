/** De draad achter src/leesdraad.ts: een eigen, alleen-lezen verbinding met de database. Haalt niets anders binnen, dan is hij licht en meteen klaar. */
import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";
import { plat } from "./plat.js";
import type { Antwoord, Vraag } from "./leesdraad.js";

const db = new Database(workerData as string, { readonly: true, fileMustExist: true });
db.function("plat", { deterministic: true }, plat);

parentPort!.on("message", ({ sql, params, hoe, vorm }: Vraag) => {
  let uit: Antwoord;
  try {
    const q = db.prepare(sql); if (vorm === "pluck") q.pluck(); else if (vorm === "raw") q.raw();
    uit = { goed: q[hoe](...params) };
  } catch (e) { uit = { fout: String((e as Error)?.message ?? e), code: (e as { code?: string })?.code }; }
  parentPort!.postMessage(uit);
});
