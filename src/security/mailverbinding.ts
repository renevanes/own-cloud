import { db } from "../db.js";
import { regels } from "../inlogregels.js";
import { isLid } from "../postvakken/toegang.js";
import { getUser } from "../users.js";

const sleutels = (person: number, gen: number) => db.prepare("SELECT id FROM app_credentials WHERE user_id = ? AND generation = ? AND expires > ? AND scopes LIKE '%\"mail\"%'").pluck().all(person, gen, Date.now()) as string[];

/**
 * Een mailprogramma blijft uren verbonden. Dit onthoudt hoe het er bij het inloggen voorstond en zegt later of dat nog zo is: account actief, niet
 * overal uitgelogd, nog lid van het postvak, geen app-wachtwoord ingetrokken en Mail in een eigen programma mag nog (src/rechten). Welk app-wachtwoord het was onthouden we bewust niet, want dan
 * zou het wachtwoord in het geheugen moeten blijven. Wie een ander app-wachtwoord introk, logt dus één keer vanzelf opnieuw in.
 */
export function volgInlog(id: number, person: number): () => boolean {
  const gen = getUser(person)?.sessionGen ?? -1, toen = sleutels(person, gen);
  return () => {
    const u = getUser(person);
    if (!u || u.status !== "active" || u.sessionGen !== gen || (id !== person && !isLid(id, person)) || !regels.rechten.programma(person, ["mail"]).length) return false;
    const nu = new Set(sleutels(person, gen));
    return toen.every((s) => nu.has(s));
  };
}
