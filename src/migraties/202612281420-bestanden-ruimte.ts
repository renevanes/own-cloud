/** Hoeveel ruimte bestanden innemen, uit de index alleen: optellen las eerst de hele tabel. `size` vooraan, dan kiest SQLite hem niet voor gewone lijsten. */
export default { name: "Ruimte van bestanden", sql: `
  CREATE INDEX IF NOT EXISTS files_ruimte ON files(user_id, size, deleted_at, is_folder);
` };
