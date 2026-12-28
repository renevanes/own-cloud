const DIENST = `rooster INTEGER NOT NULL DEFAULT 0, -- een groep, of 0 voor iedereen in de cloud
    user_id INTEGER,                    -- leeg: een open dienst
    dag TEXT NOT NULL, begin INTEGER NOT NULL, eind INTEGER NOT NULL, -- minuten vanaf middernacht; na middernacht loopt eind door boven 1440
    pauze INTEGER NOT NULL DEFAULT 0, taak TEXT NOT NULL DEFAULT '', notitie TEXT NOT NULL DEFAULT ''`;
export default { name: "Rooster voor het team", sql: `
  -- Waar de planner aan werkt. Het team ziet pas iets als het gedeeld is: dan staat dezelfde dienst, met hetzelfde nummer, ook in diensten.
  CREATE TABLE IF NOT EXISTS rooster_plan (id TEXT PRIMARY KEY, ${DIENST}, door INTEGER, gewijzigd INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS rooster_plan_dag ON rooster_plan(dag, rooster);
  CREATE INDEX IF NOT EXISTS rooster_plan_wie ON rooster_plan(user_id, dag);
  CREATE TABLE IF NOT EXISTS diensten (id TEXT PRIMARY KEY, ${DIENST}, naam TEXT NOT NULL DEFAULT '', -- van iemand die weg is, voor de uren van toen
    gedeeld INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS diensten_dag ON diensten(dag, rooster);
  CREATE INDEX IF NOT EXISTS diensten_wie ON diensten(user_id, dag);
  CREATE TABLE IF NOT EXISTS rooster_verzoek (id TEXT PRIMARY KEY, dienst_id TEXT NOT NULL,
    van INTEGER, naar INTEGER,          -- van wie de dienst is (leeg: open), en wie hem wil of moet overnemen (leeg: maakt niet uit)
    stand TEXT NOT NULL,                -- zoekt | wacht (op wie het rooster maakt)
    gemaakt INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS rooster_verzoek_dienst ON rooster_verzoek(dienst_id);
  CREATE TABLE IF NOT EXISTS rooster_niet (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, -- wanneer iemand niet kan
    weekdag INTEGER, dag TEXT,          -- elke week op deze dag (1 is maandag), of alleen op deze dag
    begin INTEGER NOT NULL DEFAULT 0, eind INTEGER NOT NULL DEFAULT 1440, gemaakt INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS rooster_niet_wie ON rooster_niet(user_id);
  CREATE TABLE IF NOT EXISTS rooster_mens (user_id INTEGER PRIMARY KEY, uren INTEGER, oproep INTEGER NOT NULL DEFAULT 0); -- afgesproken minuten per week
` };
