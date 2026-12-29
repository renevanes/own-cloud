/**
 * Een webtaak die iets niet meer vond (src/webtaken/herstel.ts): wat er toen wel op de pagina stond, zodat iemand kan aanwijzen wat het nu is. `vorige` is hoe de
 * taak was voor de laatste keuze. Lukt de taak weer, dan gaat de rij weg.
 */
export default { name: "Webtaken herstellen", sql: `
  CREATE TABLE IF NOT EXISTS webtaak_herstel (taak_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, stap INTEGER NOT NULL, gemaakt INTEGER NOT NULL, lijst TEXT NOT NULL DEFAULT '[]', vorige TEXT);
` };
