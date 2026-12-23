import { db } from "../db.js";
import { meld } from "./index.js";
import { keuze, lees } from "./instellingen.js";
import { soort } from "./soorten.js";

const klopt = (lijst: string[], adres: string) => lijst.some((x) => (x.startsWith("@") ? adres.endsWith(x) : adres === x));

/**
 * Er staat nieuwe mail in de inbox. `terug` = uitgestelde mail die nu terugkomt. Oude mail die nu pas in je cloud komt
 * (Gmail meelezen, import) is geen nieuwe mail: daar geen melding voor.
 */
export function nieuweMail(berichten: { userId: number; id: number }[], terug = false, now = Date.now()) {
  for (const { userId, id } of berichten) {
    try {
      const m = db.prepare("SELECT from_addr, from_name, subject, date, is_read, folder FROM messages WHERE id = ? AND user_id = ?").get(id, userId) as { from_addr: string | null; from_name: string | null; subject: string | null; date: number; is_read: number; folder: string } | undefined;
      if (!m || m.is_read || m.folder !== "inbox" || (!terug && m.date < now - 864e5)) continue;
      const van = (m.from_addr ?? "").toLowerCase(), k = keuze(lees(userId), soort("mail.nieuw")!), belangrijk = klopt(k.belangrijk, van);
      if (!terug && !belangrijk) {
        if (klopt(k.nooit, van) || k.van === "gekozen") continue;
        if (k.van === "contacten" && !db.prepare("SELECT 1 FROM contacts WHERE user_id = ? AND lower(email) = ?").get(userId, van)) continue;
      }
      meld(userId, terug ? "mail.terug" : "mail.nieuw", { titel: m.from_name || m.from_addr || "Onbekend", tekst: m.subject || "(geen onderwerp)", link: `mail/${id}`, bericht: id, altijd: !terug && belangrijk, sleutel: `mail:${id}${terug ? `:${now}` : ""}` }, now);
    } catch (e) { console.error("melding van mail:", (e as Error).message); }
  }
}
