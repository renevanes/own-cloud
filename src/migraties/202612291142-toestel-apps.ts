/** Welke versie van de app op een telefoon staat (src/toestellen). Een eigen tabel, zodat een server van voor deze versie de toestellen zelf gewoon blijft bijhouden. */
export default { name: "Versie van de app per toestel", sql: `
  CREATE TABLE IF NOT EXISTS toestel_apps (toestel TEXT PRIMARY KEY, versie TEXT NOT NULL);
` };
