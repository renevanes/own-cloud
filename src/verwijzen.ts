/**
 * Verwijzen naar iets van een ander onderdeel, zonder dat de twee elkaars code kennen: een ticket naar een wikipagina, een wikipagina naar een ticket, een ticket
 * naar een server. Wie verwijst bewaart alleen de soort en het nummer. De naam komt telkens van het onderdeel zelf, dat ook kijkt of deze persoon het mag zien.
 *
 *   kanVerwijzen("wiki", (ik, id) => pagina && magLezen(ik, pagina) ? { titel, naar: `#deel/wiki/${id}`, icoon: "boek" } : null)
 *   wijstNaar("tickets", (ik, soort, id) => tickets die naar dat ding verwijzen en die deze persoon mag zien)
 *
 * Zoeken om er een te kiezen gaat via de zoekbron van dat onderdeel (src/zoeken.ts), met dezelfde soort en hetzelfde nummer.
 */
export interface Ding { soort: string; id: string; titel: string; naar: string; icoon: string; sub?: string }
type Kaal = Omit<Ding, "soort" | "id">;

const lezers = new Map<string, (ik: number, id: string) => Kaal | null>(), wijzers = new Map<string, (ik: number, soort: string, id: string) => (Kaal & { id: string })[]>();
export const kanVerwijzen = (soort: string, lees: (ik: number, id: string) => Kaal | null) => void lezers.set(soort, lees);
export const wijstNaar = (soort: string, zoek: (ik: number, soort: string, id: string) => (Kaal & { id: string })[]) => void wijzers.set(soort, zoek);

export const kent = (soort: string) => lezers.has(soort);
/** Hoe iets nu heet en waar het staat. Null: het is er niet meer, of deze persoon mag het niet zien. */
export function ding(ik: number, soort: string, id: string): Ding | null { const d = lezers.get(soort)?.(ik, id); return d ? { soort, id, ...d } : null; }
/** Alles wat naar dit ding verwijst, uit elk onderdeel dat het bijhoudt. */
export const verwijzingenNaar = (ik: number, soort: string, id: string): Ding[] => [...wijzers].flatMap(([van, zoek]) => zoek(ik, soort, id).map((d) => ({ soort: van, ...d })));
