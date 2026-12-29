export default { name: "Label Vertrouwelijk op bestanden en mappen", sql: `
  CREATE TABLE IF NOT EXISTS file_labels (
    file_id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL,
    label TEXT NOT NULL,                     -- nu alleen 'vertrouwelijk'
    created INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS file_labels_user ON file_labels(user_id);
` };
