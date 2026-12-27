/** Bij opslag met WebDAV lezen we map voor map (src/gdrive/webdav.ts). */
export default { name: "Andere opslag bijhouden", sql: `
  CREATE INDEX IF NOT EXISTS gdrive_ding_ouder ON gdrive_ding(koppeling_id, ouder);
` };
