/**
 * De apps die je bij Meer kunt toevoegen, met hun uitleg in elke taal, als JSON op de uitvoer. Voor de hulp op de openbare site (scripts/hulp.ts).
 * Elke app meldt zich aan in zijn eigen bestand op de server (registreerOnderdeel), dus daarvoor laadt dit alles één keer, met een lege map. Er gaat niets
 * luisteren. Loopt in een eigen proces, omdat de timers van de server anders blijven lopen.
 */
import { alleOnderdelen } from "../src/gebruik/index.js";
import { vertaalBericht } from "../src/taal/berichten.js";
import { TALEN } from "../src/taal/index.js";

console.log = console.info = () => undefined;
await import("../src/server.js");
const per = (taal: string) => {
  const t = (s?: string) => vertaalBericht(taal, s ?? "", { los: true });
  return alleOnderdelen().map((o) => ({ id: o.id, naam: t(o.naam), uitleg: t(o.uitleg), kan: (o.kan ?? []).map(t), gegevens: t(o.gegevens), prive: o.label === "prive" }));
};
process.stdout.write(JSON.stringify(Object.fromEntries(TALEN.map((t) => [t, per(t)]))), () => process.exit(0));
