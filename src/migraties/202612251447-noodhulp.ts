/** Noodhulp (src/noodhulp): wie de eigenaar aanwees, en of er nu een vraag loopt. Er is er hooguit één. */
export default { name: "Noodhulp", sql: `
  CREATE TABLE IF NOT EXISTS noodhulp (user_id INTEGER PRIMARY KEY, gekozen INTEGER NOT NULL, gevraagd INTEGER, reden TEXT NOT NULL DEFAULT '', vanaf INTEGER, tot INTEGER, akkoord INTEGER NOT NULL DEFAULT 0, gemeld INTEGER NOT NULL DEFAULT 0, gestopt INTEGER);
` };
