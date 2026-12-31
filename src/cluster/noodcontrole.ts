/** Wat Gezondheid zegt over een schijf waar niets meer af kan, en over bestanden die na het terughalen van één plek afhangen (noodstand.ts). */
import type { Check } from "../health.js";
import type { Nood, Werkkeer } from "./noodstand.js";

const WAAROM: Record<NonNullable<Werkkeer["waarom"]>, string> = {
  plek: "Al je opslag staat op één plek, en er gaat pas iets af als er goede kopieën op twee plekken staan.",
  stil: "Een van je opslagplaatsen gaf geen antwoord, dus je cloud kan de kopieën niet nakijken. Hij probeert het vanzelf opnieuw.",
  betaald: "Er staan kopieën in een goedkope klasse waar lezen geld kost, en die zijn nog niet nagekeken. Je cloud maakt die kosten niet vanzelf.",
  later: "De kopieën die vandaag zijn nagekeken klopten niet allemaal. Lezen kan geld kosten, dus je cloud gaat morgen verder met de rest.",
  kopie: "Van wat er nog op staat vond je cloud geen goede kopie op twee plekken.",
  vers: "Wat er nog op staat was vandaag nog open, of is te klein om in de opslag te zetten.",
};
export const noodVast = (w: Werkkeer) => `Er kan nu niets meer veilig van deze server af. ${WAAROM[w.waarom ?? "kopie"]} Er wordt niets gewist, maar volledige back-ups en zwaar werk kunnen stilvallen. Blijft dit zo, neem dan een grotere server.`;

export function noodChecks(hier: Nood | undefined, anderen: { id: string; naam: string; nood?: Nood }[]): Check[] {
  return [{ id: "", naam: "deze server", nood: hier }, ...anderen].filter((s) => s.nood?.een).map(({ id, naam, nood }) => ({
    id: id ? `noodkopie.${id}` : "noodkopie", group: "Back-up", title: "Grote bestanden met kopieën op maar één plek", status: "warn",
    detail: `Grote bestanden die van ${naam} af gingen en nu alleen nog in je opslag op één plek staan: ${nood!.een}. Dat was nodig, want anders pasten je gegevens niet terug op de schijf. Valt die plek weg, dan ben je ze kwijt.` }));
}
