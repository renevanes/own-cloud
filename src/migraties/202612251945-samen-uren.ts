export default { name: "Samen uren schrijven op een project", sql: `
  CREATE TABLE IF NOT EXISTS project_team (
    project_id TEXT NOT NULL, user_id INTEGER NOT NULL,      -- wie er meeschrijft; het project zelf is van een ander
    tarief INTEGER,                                          -- in centen, voor de factuur van de eigenaar; leeg = het tarief van het project
    erbij INTEGER NOT NULL,
    PRIMARY KEY (project_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS project_team_user ON project_team(user_id);
  CREATE TABLE IF NOT EXISTS uren_samen (
    uren_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,      -- de uren van wie ze schreef
    project_id TEXT NOT NULL,                                -- het project van de ander
    stand TEXT NOT NULL DEFAULT 'open',                      -- open | goed | terug
    reden TEXT NOT NULL DEFAULT '',
    kopie_id TEXT,                                           -- na akkoord: dezelfde uren bij de eigenaar van het project, voor zijn factuur
    gewijzigd INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS uren_samen_project ON uren_samen(project_id, stand);
  CREATE INDEX IF NOT EXISTS uren_samen_user ON uren_samen(user_id);
  CREATE UNIQUE INDEX IF NOT EXISTS uren_samen_kopie ON uren_samen(kopie_id) WHERE kopie_id IS NOT NULL;
` };
