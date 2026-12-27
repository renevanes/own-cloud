import { kopVan } from "../shared/dagkop.js";

/** De weergaven waaruit je kiest boven je mail; hoe het verder werkt kies je in mailgedrag.js. */
export const WEERGAVEN = {
  ruim: { naam: "Ruim", uitleg: "Afzender, onderwerp en het begin", icoon: "opsomming" }, compact: { naam: "Compact", uitleg: "Hetzelfde, dichter op elkaar", icoon: "compact" },
  regel: { naam: "Eén regel", uitleg: "Zo veel mogelijk berichten onder elkaar", icoon: "tabel" },
};

/**
 * Per bericht het kopje dat erboven komt, of niets. `vorige` = het bericht dat er al boven staat. Het kopje staat in de regel van het bericht zelf
 * (shared/mail.css tekent het erboven), zodat kiezen, vegen en tellen gewoon over berichten blijft gaan.
 */
export function kopjes(berichten, start, vorige = null) {
  const kop = (m) => (m.returned ? "Weer terug" : kopVan(m.date, start)); let last = vorige && kop(vorige);
  return berichten.map((m) => { const k = kop(m), uit = k === last ? "" : k; last = k; return uit; });
}
