/** Wat de console nu weet (de kluis en de instellingen) en de volgorde van het opzetten. Andere bestanden lezen dit gewoon; veranderen gaat met zet…. */
import { go } from "./stappen.js";
import { goHash } from "./terug.js";

export let state = null, config = null, timer = null, dienstTimer = null, aanbiederTimer = null, overstapTimer = null;

const BASE_STEPS = [
  { id: "jij", label: "Jij en je adres" },
  { id: "sleutel", label: "Herstelsleutel" },
  { id: "regelen", label: "Waar je cloud draait" },
  { id: "opslag", label: "Opslag voor back-ups" },
  { id: "servers", label: "Servers" },
  { id: "domein", label: "Domein koppelen" },
  { id: "mail", label: "Mail versturen" },
  { id: "starten", label: "Starten" },
];
/**
 * De volgorde van het opzetten. Domein koppelen en mail versturen horen er niet meer in: die regel je na het starten
 * (ze staan dan bij "Nog af te maken" op het overzicht). Met één sleutel of via de dienst regelt de console opslag
 * en servers zelf: die stappen vallen dan ook weg.
 */
export let STEPS = BASE_STEPS;
export const LATER_STEPS = ["domein", "mail"];
export function stepsFor(c) {
  const auto = c?.quick || c?.dienst?.applied;
  return BASE_STEPS.filter((x) => !LATER_STEPS.includes(x.id) && !(auto && ["opslag", "servers"].includes(x.id)));
}
/** Wat je ziet bovenin: vier stappen. Opslag en servers horen bij "Waar je cloud draait". */
export const MAIN_STEPS = [["jij", "Je adres"], ["sleutel", "Herstelsleutel"], ["regelen", "Waar je cloud draait"], ["starten", "Starten"]];
export const mainOf = (id) => (["opslag", "servers"].includes(id) ? "regelen" : id);
/** Na een stap die ook later kan (domein, mail): tijdens het opzetten naar Starten, anders terug naar het overzicht. */
export const afterLaterStep = () => (state.done ? goHash("") : go("starten"));
export const nextOf = (id) => STEPS[STEPS.findIndex((s) => s.id === id) + 1]?.id ?? "starten";
export const prevOf = (id) => STEPS[STEPS.findIndex((s) => s.id === id) - 1]?.id ?? null;
export const zetState = (v) => (state = v);
export const zetConfig = (v) => (config = v);
export const zetSTEPS = (v) => (STEPS = v);
export const zetDienstTimer = (v) => (dienstTimer = v);
export const zetOverstapTimer = (v) => (overstapTimer = v);
export const zetAanbiederTimer = (v) => (aanbiederTimer = v);
export const zetTimer = (v) => (timer = v);
