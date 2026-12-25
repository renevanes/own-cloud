import { contactAccessSql } from "../contacten/boeken.js";
import { db } from "../db.js";
import { postvak, wieMelden } from "../postvakken/toegang.js";
import { doetGesprek } from "../postvakken/team.js";
import { meld } from "./index.js";
import { keuze, lees } from "./instellingen.js";
import { soort } from "./soorten.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";

const klopt = (lijst: string[], adres: string) => lijst.some((x) => (x.startsWith("@") ? adres.endsWith(x) : adres === x));

/**
 * Er staat nieuwe mail in de inbox. `terug` = uitgestelde mail die nu terugkomt. Oude mail die nu pas in je cloud komt
 * (Gmail meelezen, import) is geen nieuwe mail: daar geen melding voor.
 */
export function nieuweMail(berichten: { userId: number; id: number }[], terug = false, now = Date.now()) {
  // Mail in een extra postvak: iedereen die erin mag krijgt een melding (of alleen wie dat gesprek doet), volgens de eigen instellingen.
  for (const { userId, id, box } of berichten.flatMap((b) => { const doet = doetGesprek(b.id), wie = wieMelden(b.userId); return (doet && doet !== b.userId ? wie.filter((w) => w === doet) : wie).map((userId) => ({ userId, id: b.id, box: b.userId })); })) {
    try {
      const m = db.prepare("SELECT from_addr, from_name, subject, date, is_read, folder FROM messages WHERE id = ? AND user_id = ?").get(id, box) as { from_addr: string | null; from_name: string | null; subject: string | null; date: number; is_read: number; folder: string } | undefined;
      if (!m || m.is_read || m.folder !== "inbox" || (!terug && m.date < now - 864e5)) continue;
      const zeg = (s: string) => vertaalBericht(taalVoor(userId), s, { los: true });
      const van = (m.from_addr ?? "").toLowerCase(), k = keuze(lees(userId), soort("mail.nieuw")!), belangrijk = klopt(k.belangrijk, van);
      if (!terug && !belangrijk) {
        if (klopt(k.nooit, van) || k.van === "gekozen") continue;
        if (k.van === "contacten" && !db.prepare(`SELECT 1 FROM contacts c WHERE ${contactAccessSql("c")} AND lower(email) = ?`).get(userId, userId, van)) continue;
      }
      meld(userId, terug ? "mail.terug" : "mail.nieuw", { vertaald: true, titel: m.from_name || m.from_addr || zeg("Onbekend"), tekst: `${m.subject || zeg("(geen onderwerp)")}${box === userId ? "" : ` (${postvak(box)?.name})`}`, link: `mail/${id}`, bericht: id, postvak: box, altijd: !terug && belangrijk, sleutel: `mail:${id}${terug ? `:${now}` : ""}` }, now);
    } catch (e) { console.error("melding van mail:", (e as Error).message); }
  }
}
