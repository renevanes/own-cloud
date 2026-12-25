export default { name: "Taken samen doen", sql: `
  CREATE TABLE IF NOT EXISTS taak_team (
    task_id INTEGER PRIMARY KEY,
    wie INTEGER,                          -- wie het doet; NULL = niemand in het bijzonder
    door INTEGER,                         -- wie dat zo koos: die hoort het als het klaar is
    stand TEXT NOT NULL DEFAULT '',       -- '' = te doen, 'bezig', 'wacht'
    updated INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS taak_team_wie ON taak_team(wie);
  CREATE TABLE IF NOT EXISTS taak_reacties (
    id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, user_id INTEGER NOT NULL, tekst TEXT NOT NULL, created INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS taak_reacties_taak ON taak_reacties(task_id, id);
` };
