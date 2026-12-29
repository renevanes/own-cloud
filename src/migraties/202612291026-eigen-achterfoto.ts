/** Je eigen foto achter de app, in drie maten (src/eigenfoto.ts). De plaatjes staan achteraan: zo leest wie alleen `over` nodig heeft ze niet mee. */
export default { name: "Eigen achterfoto", sql: `
  CREATE TABLE IF NOT EXISTS eigen_achterfoto (user_id INTEGER PRIMARY KEY, versie INTEGER NOT NULL, over TEXT NOT NULL, klein TEXT NOT NULL, tel TEXT NOT NULL, pc TEXT NOT NULL);
` };
