/** Een echte cloud voor de proef met het programma op je computer (proef.ts). Los proces, zodat de proef hem kan stoppen en weer starten. */
import fs from "node:fs";
import path from "node:path";

const dir = process.env.PROEF_DIR!;
process.env.DATA_DIR = path.join(dir, "data"); process.env.NODE_ENV = "test"; process.env.MAIL_FROM = "rene@map.test"; process.env.MAIL_DOMAINS = "map.test";
// De cloud zelf draait altijd op Linux. Alleen in deze proef staat hij op Windows, en daar bestaat dit bewaarbevel niet voor een leesbestand of map.
if (process.platform === "win32") fs.fsyncSync = () => {};
const { buildApp } = await import("../../src/server.js");
const { setPassword, createToken } = await import("../../src/auth.js");
const { db } = await import("../../src/db.js");
const app = await buildApp();
/** Wat er echt in de cloud staat, buiten de programma's om. */
app.get("/__test/bestanden", async () => db.prepare("SELECT id, parent_id AS parent, name, is_folder AS map, size, sha256, deleted_at AS weg FROM files ORDER BY id").all());
if (!fs.existsSync(path.join(dir, "al"))) { setPassword("lang-proefwachtwoord"); fs.writeFileSync(path.join(dir, "al"), ""); }
const token = createToken(), adres = await app.listen({ port: Number(process.env.PROEF_POORT ?? 0), host: "127.0.0.1" });
process.send!({ adres, token });
