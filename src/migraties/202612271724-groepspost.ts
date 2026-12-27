/** Het adres van een groep (src/groepen/post.ts). Zonder regel hier werkt het zoals vroeger: één gedeeld postvak, open voor iedereen. */
export default { name: "Mail aan een groep", sql: `
  CREATE TABLE IF NOT EXISTS groep_post (
    user_id INTEGER PRIMARY KEY,         -- de groep
    hoe TEXT NOT NULL,                   -- 'samen' = één gedeeld postvak, 'ieder' = bij elk lid in het eigen postvak
    van TEXT NOT NULL                    -- wie erheen mag mailen: 'binnen', 'leden' of 'iedereen'
  );
` };
