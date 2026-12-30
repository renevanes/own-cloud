/** Wat er bij Gezondheid anders is op een kastje thuis: geen eigen domein, geen mail naar buiten, en een schijf als back-up in plaats van twee landen. */
import type { Check } from "../health.js";

const THUIS = "Je kastje werkt bij jou thuis, zonder eigen domein. Dit is pas nodig als je er ook onderweg bij wilt.";

/** `ongetest`: er viel nog niets terug te halen, of dat is nog niet geprobeerd. */
export function kastjeControles(checks: Check[], opslag: number, ongetest = false) {
  const zet = (id: string, over: Partial<Check>) => { const c = checks.find((x) => x.id === id); if (c) { Object.assign(c, over); delete c.fix; delete c.manual; } };
  zet("domain", { status: "skip", detail: THUIS });
  zet("mail.relay", { status: "skip", detail: "Mail van en naar buiten werkt niet op een kastje thuis. Mail uit je andere postvakken kun je wel laten ophalen." });
  for (const c of checks) if (c.id.startsWith("backup.store.schijf-")) { c.title = "Schijf voor je back-up"; if (c.status === "fail") c.detail = "De schijf zit er niet aan, of je kastje kan er niet bij. Steek hem er weer in."; }
  if (opslag && ongetest) zet("backup.drill", { status: "skip", detail: "Zodra er iets in je cloud staat, probeert je kastje vanzelf of alles van de schijf terug te halen is." });
  if (opslag) return zet("backup.spread", { title: "Back-up op een eigen plek", status: "ok", detail: "Je back-up staat op de schijf aan je kastje. Brand of diefstal kan allebei tegelijk treffen: zet daarom ook een kopie op je telefoon, bij Kopie thuis." });
  // Zonder schijf kan er geen enkele back-up zijn: één regel die zegt wat je doet, in plaats van drie die hetzelfde melden.
  const weg = new Set(["backup.snapshot", "backup.spread", "backup.drill", "backup.files"]), waar = checks.findIndex((c) => weg.has(c.id));
  for (let i = checks.length - 1; i >= 0; i--) if (weg.has(checks[i].id)) checks.splice(i, 1);
  checks.splice(waar < 0 ? checks.length : waar, 0, { id: "backup.schijf", group: "Back-up", title: "Back-up op een schijf", status: "warn", detail: "Alles staat nu alleen op je kastje. Steek een USB-schijf in je kastje en kies hem bij Je kastje." });
}
