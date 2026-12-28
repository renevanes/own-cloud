/**
 * Mailregels in gewone woorden, en voorstellen voor regels.
 *
 * Een zin als "mail van KPN met een bijlage naar archief met label Telefoon" wordt met vaste woorden gelezen, niet door een taalmodel: het werkt dus
 * altijd, raadt nooit iets erbij en bewaart niets. Jij ziet de regel eerst ingevuld en slaat hem zelf op.
 * Een voorstel komt uit wat je zelf steeds doet: alle recente mail van iemand staat in dezelfde map of heeft hetzelfde label.
 */
import type { FastifyInstance } from "fastify";
import { list, object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { db, getSetting, setSetting } from "../db.js";
import { ernaast } from "../leesdraad.js";
import { rulesOf, type Condition, type Rule } from "./regels.js";

type Zin = Pick<Rule, "conditions" | "folder" | "label" | "read" | "star">;
const MAPPEN: [NonNullable<Rule["folder"]>, string][] = [["archive", "archief|archiveer|archiveren|gearchiveerd|archive|archived"], ["trash", "prullenbak|weg|weggooien|gooi|verwijder|verwijderen|trash|bin|delete|deleted"], ["spam", "spam|ongewenst|ongewenste|junk"], ["inbox", "inbox|postvak in"]];
const MAP = MAPPEN.map(([, w]) => w).join("|"), DOE = `(?:label|labels|ster|star|gelezen|read|naar|to|markeer|mark|geef|give|zet|put|move|verplaats|met|with|als|as|een|a|${MAP})`;
/** Waar een naam of woord ophoudt: bij het volgende stuk van de zin. "Jansen en Zonen" blijft heel. */
const EIND = `(?=\\s*[,;.](?:\\s|$)|\\s+(?:met|with|naar|to|die|dat|that|waarvan|waarin|where|moet|moeten|mag|mogen|gaat|gaan|krijgt|krijgen|gets?|goes?|should|must|als|as|dan|then|in|over|about|aan|direct|meteen|altijd|always|label|van|from|onderwerp|subject|${MAP})(?:\\s|$)|\\s+(?:en|and)\\s+(?:de\\s+|het\\s+|the\\s+)?(?:${DOE}|onderwerp|subject|krijgt|gets?)(?:\\s|$)|\\s*$)`;
const WAARDE = `(?:"([^"]+)"|(\\S.*?)${EIND})`;
const los = (t: string, w: string) => new RegExp(`(?:^|[\\s,;])(?:${w})(?=[\\s,;.]|$)`, "i").test(t);

export function leesZin(zin: string): Zin {
  let t = zin.replace(/[“”„]/g, '"').replace(/\s+/g, " ").trim();
  const conditions: Condition[] = [], erbij = (field: Condition["field"], ruw: string) => { const pattern = ruw.replace(/^(?:de|het|een|the|an?|mijn|my)\s+(?=\S)/i, ""); if (pattern && !conditions.some((c) => c.field === field)) conditions.push({ field, pattern }); };
  /** Een gelezen stuk gaat eruit, zodat een naam als "Archief Utrecht" niet ook nog als opdracht telt. */
  const neem = (voor: string) => { const m = new RegExp(`(?:^|\\s)(?:${voor})\\s+${WAARDE}`, "i").exec(t); if (m) t = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`; return (m?.[1] ?? m?.[2] ?? "").trim(); };
  const tussen = (na: string) => { const m = new RegExp(`(?:^|\\s)(?:met|with|waar|waarin|where)\\s+(?:(?:het|the)\\s+)?(?:(?:woord|word)\\s+)?(?:"([^"]+)"|((?:(?!\\s(?:met|with|waar|van|from)\\s).){1,100}?))\\s+(?:${na})(?=[\\s,;.]|$)`, "i").exec(t); if (m) t = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`; return (m?.[1] ?? m?.[2] ?? "").trim(); };
  erbij("subject", tussen("in (?:het |de |the )?(?:onderwerp|subject)(?: staat| is)?")); erbij("body", tussen("in (?:de |the )?(?:tekst|mail|text|body)(?: staat| is)?|in staat"));
  const label = neem("(?:het |de |een |the |a )?labels?(?: met)?(?: de naam)?") || null;
  erbij("subject", neem("(?:over|about|(?:het |the )?(?:onderwerp|subject)(?: (?:is|bevat|met|contains|with))?)"));
  erbij("body", neem("(?:de |the )?(?:tekst|text)(?: (?:bevat|met|contains|with))|(?:met|with) (?:het |the )?(?:woord|word)"));
  erbij("from", neem("van|from|afzender|sender")); erbij("to", neem("aan|gericht aan|sent to|addressed to"));
  if (los(t, "bijlagen?|attachments?")) erbij("attachment", "1");
  return { conditions, folder: MAPPEN.find(([, w]) => los(t, w))?.[0] ?? null, label, read: los(t, "gelezen|read"), star: los(t, "ster|sterretje|star|starred|belangrijk|important") };
}

// ───────── Voorstellen ─────────

const DAGEN = 60, GENOEG = 5, sleutel = (me: number) => `regelvoorstel:${me}`;
const geweigerd = (me: number) => { try { return JSON.parse(getSetting(sleutel(me)) ?? "[]") as string[]; } catch { return []; } };
export interface Voorstel { adres: string; naam: string; aantal: number; folder: "archive" | "trash" | null; label: string | null }
/** Hooguit drie. Wie je zelf wel eens mailt telt niet mee voor de prullenbak, en wat een regel al regelt ook niet. */
export async function voorstellen(me: number, nu = Date.now()): Promise<Voorstel[]> {
  const nee = new Set(geweigerd(me)), regels = rulesOf(me).flatMap((r) => r.conditions.filter((c) => c.field === "from").map((c) => c.pattern.toLowerCase())), uit: Voorstel[] = [];
  const per = new Map<string, { naam: string; rijen: { folder: string; labels: string[] }[] }>();
  for (const m of await ernaast<{ adres: string; naam: string | null; folder: string; labels: string }>("SELECT LOWER(from_addr) AS adres, from_name AS naam, folder, labels FROM messages WHERE user_id = ? AND date > ? AND folder IN ('inbox','archive','trash') AND from_addr IS NOT NULL ORDER BY date DESC LIMIT 5000").all(me, nu - DAGEN * 864e5)) {
    const p = per.get(m.adres) ?? { naam: m.naam || m.adres, rijen: [] }; p.rijen.push({ folder: m.folder, labels: JSON.parse(m.labels || "[]") as string[] }); per.set(m.adres, p);
  }
  for (const [adres, { naam, rijen }] of [...per].sort((a, b) => b[1].rijen.length - a[1].rijen.length)) {
    if (uit.length === 3) break;
    if (rijen.length < GENOEG || nee.has(adres) || regels.some((r) => `${naam} <${adres}>`.toLowerCase().includes(r))) continue;
    const bijna = rijen.length * 0.9, map = (["archive", "trash"] as const).find((f) => rijen.filter((r) => r.folder === f).length >= bijna) ?? null, label = rijen[0].labels.find((l) => rijen.filter((r) => r.labels.includes(l)).length >= bijna) ?? null;
    if (!map && !label) continue;
    if (map === "trash" && db.prepare("SELECT 1 FROM messages WHERE user_id = ? AND folder = 'sent' AND INSTR(LOWER(to_addrs), ?) > 0 LIMIT 1").get(me, `"${adres}"`)) continue;
    uit.push({ adres, naam, aantal: rijen.length, folder: map, label });
  }
  return uit;
}

export function gewoonRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.post<{ Body: { tekst: string } }>("/api/mail/rules/lezen", { schema: { body: object({ tekst: string(300) }, ["tekst"]) } }, async (req, reply) => {
    const r = leesZin(req.body.tekst); if (!r.conditions.length) return reply.code(400).send({ error: "Zeg erbij van wie de mail is of waar hij over gaat, bijvoorbeeld: mail van KPN naar archief" });
    return r;
  });
  app.get("/api/mail/rules/voorstellen", async (req) => voorstellen(uid(req)));
  app.post<{ Body: { adressen: string[] } }>("/api/mail/rules/voorstellen/nee", { schema: { body: object({ adressen: list(string(320), 3) }, ["adressen"]) } }, async (req) => { const me = uid(req); setSetting(sleutel(me), JSON.stringify([...new Set([...geweigerd(me), ...req.body.adressen.map((a) => a.toLowerCase())])].slice(-300))); return { ok: true }; });
}
