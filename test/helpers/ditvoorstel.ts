import { execFileSync } from "node:child_process";

/** De regels die dit voorstel toevoegt of weghaalt. GitHub test het samen met de nieuwste main: die staat er één stap voor (fetch-depth: 2 in checks.yml en webapp.yml). */
function gewijzigd(): string {
  return execFileSync("git", ["diff", "--unified=0", "HEAD^1", "HEAD", "--", "web", "src", "taal"], { encoding: "utf8", maxBuffer: 256e6 }).split("\n").filter((r) => /^[+-]/.test(r)).join("\n");
}
const bij = process.env.GITHUB_EVENT_NAME;
/** Op je eigen computer telt alles mee (null), bij een voorstel wat het wijzigt en bij een uitgave niets. */
export const geraakt: string | null = !bij ? null : bij === "pull_request" ? gewijzigd() : "";

/**
 * Raakt dit voorstel deze tekst aan? Twee voorstellen die elk goed waren, missen er samen soms een icoon (web/shared/keuzeiconen.js). Dan hoeft niet elk ander
 * voorstel dat op te lossen, en een uitgave wacht er niet op. Op je eigen computer zie je wel wat er nog mist. Draait ook in de pagina (kaders.ts).
 */
export function vanDitVoorstel(tekst: string, regels = geraakt): boolean {
  return regels === null || regels.includes(tekst.split(" ").slice(0, 2).join(" ")); // daarachter staat soms een naam of getal ("Budget voor Jan")
}
