/** Snel zien wanneer iemand bezet is, ook als er tienduizenden afspraken staan (src/calendar/bezet.ts). */
export default { name: "Agenda: snel zien wie bezet is", sql: `
  CREATE INDEX IF NOT EXISTS idx_events_agenda_eind ON events(calendar_id, end) WHERE rrule IS NULL;
  CREATE INDEX IF NOT EXISTS idx_events_agenda_reeks ON events(calendar_id, start) WHERE rrule IS NOT NULL;
` };
