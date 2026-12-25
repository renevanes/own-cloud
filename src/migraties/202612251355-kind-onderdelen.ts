/** Onderdelen die een ouder voor een kind uitzette (src/gezin/kinderen.ts). */
export default { name: "Onderdelen van een kind", sql: `
  CREATE TABLE IF NOT EXISTS kind_onderdelen (user_id INTEGER NOT NULL, deel TEXT NOT NULL, PRIMARY KEY (user_id, deel));
` };
