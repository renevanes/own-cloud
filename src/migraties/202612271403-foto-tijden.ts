/** Foto's die een verkeerde tijd hadden en zijn rechtgezet (src/photos/fototijd.ts). `was` blijft staan, zodat het terug kan. */
export default { name: "Tijd van foto's rechtzetten", sql: `
  CREATE TABLE IF NOT EXISTS foto_tijden (
    photo_id INTEGER PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,
    was INTEGER NOT NULL,
    werd INTEGER NOT NULL
  );
` };
