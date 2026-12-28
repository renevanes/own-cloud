/**
 * Doet een teruggehaalde cloud het echt? Als eigenaar elk onderdeel opvragen, en de oudste en nieuwste mail en de nieuwste foto openen.
 * Gebruikt door de herstelproef (herstelproef.ts) en de oefening (oefening/server.ts). Laadt pas bij gebruik wat de database opent.
 */
import fs from "node:fs";
import path from "node:path";

export type Vraag = (pad: string, headers: Record<string, string>) => Promise<{ status: number; json: () => unknown }>;

/** Gooit een fout bij het eerste wat niet opent. Geeft terug hoeveel er per onderdeel is. */
export async function openAlles(vraag: Vraag, dataDir: string, naam: string): Promise<{ id: string; aantal: number }[]> {
  const { createToken } = await import("../auth.js"), { db } = await import("../db.js"), { OWNER_ID: eigenaar } = await import("../users.js");
  const headers = { authorization: `Bearer ${createToken(undefined, naam)}` }, nieuwste = (sql: string) => (db.prepare(sql).get() as { id: number } | undefined)?.id;
  const mails = ["DESC", "ASC"].map((volgorde) => nieuwste(`SELECT id FROM messages WHERE user_id = ${eigenaar} ORDER BY id ${volgorde} LIMIT 1`)).filter((id) => id !== undefined);
  // De nieuwste foto die terug is: in een back-up in het archief staan de grote bestanden er wel, maar zijn ze nu niet te lezen.
  const foto = (db.prepare("SELECT id, path FROM photos WHERE user_id = ? AND deleted_at IS NULL ORDER BY id DESC").all(eigenaar) as { id: number; path: string }[]).find((f) => fs.existsSync(path.join(dataDir, f.path)))?.id;
  const halfJaar = 180 * 864e5;
  for (const pad of ["/healthz", "/", "/api/me", "/api/mail/messages?folder=inbox", "/api/calendars", `/api/events?from=${Date.now() - halfJaar}&to=${Date.now() + halfJaar}`, "/api/photos", "/api/contacts", "/api/bestanden", "/api/taken", "/api/notities", "/api/kluis",
    ...mails.map((id) => `/api/mail/messages/${id}`), ...(foto ? [`/api/photos/${foto}/original`] : [])]) {
    const a = await vraag(pad, headers);
    if (a.status !== 200) throw new Error(`${pad.split("?")[0]} geeft ${a.status}`);
  }
  const opslag = (await vraag("/api/opslag?vers=1", headers)).json() as { schijf?: { delen: { id: string; aantal: number }[] } };
  return (opslag.schijf?.delen ?? []).map(({ id, aantal }) => ({ id, aantal }));
}
