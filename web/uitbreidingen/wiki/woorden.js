import { tijd } from "/shared/weergave.js";

/** Hoe pagina's, dagen en mensen in de wiki heten. */
export const titelVan = (p) => p.titel || "Zonder titel";
const dag = (ms, jaar) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "short", ...(jaar ? { year: "numeric" } : {}) });
/** In een lijst: van vandaag de tijd, anders de dag. */
export const wanneer = (ms) => { const d = new Date(ms), nu = new Date(); return d.toDateString() === nu.toDateString() ? tijd(ms) : dag(ms, d.getFullYear() !== nu.getFullYear()); };
export const moment = (ms) => `${dag(ms, true)}, ${tijd(ms)}`;
/** "jou", "Sanne", "jou en Sanne" of "3 mensen". */
export function noem(l) { const n = l.map((m) => (m.ik ? "jou" : m.naam)); return n.length > 2 ? `${n.length} mensen` : n.length === 2 ? `${n[0]} en ${n[1]}` : n[0] ?? ""; }
export const doorWie = (m, ms) => (m.ik ? `Gewijzigd door jou, ${wanneer(ms)}` : `Gewijzigd door ${m.naam}, ${wanneer(ms)}`);
export const zin = (err) => (err.status ? err.message : "Geen verbinding met je cloud. Probeer het zo opnieuw.");
