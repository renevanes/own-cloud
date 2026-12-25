export default { name: "Radio", sql: `
  CREATE TABLE IF NOT EXISTS radio_zenders (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, bron TEXT NOT NULL DEFAULT '', naam TEXT NOT NULL, url TEXT NOT NULL,
    beeld TEXT NOT NULL DEFAULT '', site TEXT NOT NULL DEFAULT '', soort TEXT NOT NULL DEFAULT '', land TEXT NOT NULL DEFAULT '',
    volgorde INTEGER,                         -- leeg = alleen geluisterd, geen favoriet
    laatst INTEGER,                           -- wanneer je er het laatst naar luisterde (ms)
    UNIQUE (user_id, url)
  );
` };
