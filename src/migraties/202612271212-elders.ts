/** Bestanden die bij de dienst blijven staan en hier alleen te zien zijn (src/gdrive/elders.ts). */
export default { name: "Bestanden elders laten staan", sql: `
  CREATE TABLE IF NOT EXISTS gdrive_elders (      -- staat een bron hierin, dan halen we niets op
    koppeling_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
    sinds INTEGER NOT NULL,
    stand INTEGER NOT NULL DEFAULT 0               -- telt op als er daar iets veranderde, zodat een open scherm ververst
  );
  CREATE INDEX IF NOT EXISTS gdrive_elders_user ON gdrive_elders(user_id);
  CREATE INDEX IF NOT EXISTS gdrive_ding_ouder ON gdrive_ding(koppeling_id, ouder); -- één map openen
` };
