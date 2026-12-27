/** Computers waarop het programma van Eigen Cloud mappen gelijk houdt (src/computers). */
export default { name: "Computers met een eigen map", sql: `
  CREATE TABLE IF NOT EXISTS computers (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
    sleutel TEXT NOT NULL,                      -- het app-wachtwoord waarmee hij inlogt (app_credentials.id); is dat weg, dan is hij losgekoppeld
    naam TEXT NOT NULL, systeem TEXT NOT NULL, versie TEXT NOT NULL DEFAULT '',
    stand TEXT NOT NULL DEFAULT '{}',           -- wat hij het laatst over zichzelf vertelde: gelijk, bezig, wacht op een antwoord
    gezien INTEGER NOT NULL, created INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS computers_user ON computers(user_id);
` };
