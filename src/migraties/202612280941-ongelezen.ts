/**
 * Hoeveel er ongelezen is, vraagt elk open scherm steeds opnieuw (src/postvakken/routes.ts). Alleen de ongelezen berichten, met het gesprek erbij: tellen
 * las eerst de hele map, en dat duurde tellen lang als de schijf het druk had.
 */
export default { name: "Ongelezen tellen", sql: `
  CREATE INDEX IF NOT EXISTS messages_ongelezen ON messages(user_id, folder, thread_key) WHERE is_read = 0;
` };
