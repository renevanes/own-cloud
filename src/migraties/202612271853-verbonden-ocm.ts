/** Delen met iemand die Nextcloud heeft, of een andere cloud die alleen Open Cloud Mesh kent (src/verbonden/nextcloud.ts). Hoort bij een rij in `verbonden_mensen`. */
export default { name: "Delen met Nextcloud", sql: `
  CREATE TABLE IF NOT EXISTS verbonden_ocm (
    mens_id TEXT PRIMARY KEY,
    adres TEXT NOT NULL UNIQUE,           -- zo heet iemand hier voor deze ene kennis: rene-k7f3m2q9x4wd5e6h, zonder het adres van de cloud erachter
    basis TEXT NOT NULL,                  -- https://cloud.voorbeeld.nl/nextcloud
    eind TEXT NOT NULL,                   -- waar verzoeken naartoe gaan
    dav TEXT NOT NULL,                    -- het pad op die server waar gedeelde bestanden staan
    tekent INTEGER NOT NULL DEFAULT 0     -- 1 = die cloud wil dat we ondertekenen
  );
` };
