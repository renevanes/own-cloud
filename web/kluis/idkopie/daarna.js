/** Een ander onderdeel van de kluis laat een ID-kopie maken: voor wie hij is staat dan al ingevuld, en daarna ga je terug. */
let wens = null;
export const daarna = {
  /** { voor, doel, terug: adres in de kluis, klaar(item) } */
  zet: (w) => { wens = w; }, nu: () => wens,
  /** Eenmalig: geeft het adres om naar terug te gaan. */
  af(item) { const w = wens; wens = null; if (item) w?.klaar(item); return w?.terug ?? ""; },
};
