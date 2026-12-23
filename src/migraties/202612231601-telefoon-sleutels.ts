export default { name: "Inloggen goedkeuren op je telefoon", sql: `
  CREATE TABLE IF NOT EXISTS telefoon_sleutels (
    id TEXT PRIMARY KEY,                  -- SHA-256 van de publieke sleutel, eerste 32 tekens
    user_id INTEGER NOT NULL, public_key TEXT NOT NULL, label TEXT NOT NULL,
    created INTEGER NOT NULL, last_used INTEGER
  );
  CREATE INDEX IF NOT EXISTS telefoon_sleutels_user ON telefoon_sleutels(user_id);
` };
