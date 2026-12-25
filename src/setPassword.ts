import readline from "node:readline/promises";
import { setPassword } from "./auth.js";
import { config } from "./config.js";
import { db } from "./db.js";
import { wachtOpBevestiging } from "./cluster/bevestigen.js";

const fromArg = process.argv[2];
let pw = fromArg;
if (!pw) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  pw = await rl.question("Nieuw wachtwoord (min. 10 tekens): ");
  rl.close();
}
setPassword(pw!.trim());
if (await wachtOpBevestiging(db, config.dataDir)) console.log("✅ Wachtwoord ingesteld.");
else {
  // Vaste code voor scripts en tests, daarna gewone taal.
  console.error("NIET_BEVESTIGD: je wachtwoord staat nog niet op een tweede plek en kan nog verloren gaan. Geef deze opdracht zo nog een keer.");
  process.exitCode = 1;
}
