import type { ImapFlow } from "imapflow";
import { getSetting, setSetting } from "../db.js";
import { connectGmail, friendlyError, gmailConfig, readStatus } from "../gmail/sync.js";
import { isNotLeader } from "../cluster/fence.js";
import { boundedWork } from "../work.js";
import { bron, bronnen, connect, friendly, hasLogin, heleMappen, stand } from "./kopie.js";
import { boxDone, type BoxState } from "./ophalen.js";

/**
 * Wat mist er nog? Telt in een ander postvak per jaar hoeveel mail er staat, en hoeveel daarvan al langs is geweest bij het
 * ophalen. Alleen datum en grootte worden gevraagd, nooit de mail zelf. Alles staat onder één sleutel in settings.
 */
export interface Jaar { jaar: number; totaal: number; hier: number }
export interface Telling { at: number; address: string; totaal: number; hier: number; /** Wat er nog bij zou komen. */ bytes: number; jaren: Jaar[]; /** Was het ophalen klaar toen we telden? */ klaar: boolean; /** De periode en map van toen. */ keus: string; /** Hoeveel er toen al was opgehaald; wat er daarna bij komt telt het scherm erbij op. */ opgehaald?: number }
type Bak = { totaal: number; hier: number; bytes: number };

const KEY = "overzetten_telling", VERS_MS = 10 * 60_000, FOUT_MS = 60_000;
const alle = (): Record<string, Telling> => { try { return JSON.parse(getSetting(KEY) ?? "{}"); } catch { return {}; } };
export const telling = (id: string, address: string): Telling | null => { const t = alle()[id]; return t?.address === address ? t : null; };

const bezig = new Set<string>(), fouten = new Map<string, { at: number; tekst: string }>();
export const wordtGeteld = (id: string) => bezig.has(id);
export const telFout = (id: string) => fouten.get(id)?.tekst ?? null;

const gmailStand = (): (BoxState & { label?: string }) | null => { try { return JSON.parse(getSetting("gmail_imap_state") ?? "null"); } catch { return null; } };
/** Is het ophalen klaar voor wat er nú gekozen is? De voortgang zelf loopt na een andere keuze nog even achter. */
export function opgehaald(id: string): boolean {
  if (id === "gmail") { const s = gmailStand(), { scope } = gmailConfig(); return boxDone(s) && (s!.since ?? null) === scope.since && (s!.label ?? "") === scope.label; }
  const b = bron(id); if (!b) return false;
  const s = stand(id), boxes = b.folder ? [s.boxes[b.folder]] : Object.values(s.boxes);
  return !!s.progress && s.progress.done >= s.progress.total && boxes.every((x) => boxDone(x) && (x.since ?? null) === b.since);
}

/** Is dit bericht bij het ophalen langs geweest? Het archief gaat van nieuw naar oud, vanaf de gekozen dag. */
const langs = (s: BoxState | undefined, geldig: boolean, uid: number, datum: number) =>
  !!s && geldig && uid <= s.lastUid && (uid >= (s.lowUid ?? 1) && datum >= (s.since ?? -Infinity) || s.tot !== undefined && datum >= s.tot);

async function loop(client: ImapFlow, path: string, elk: (uidGeldigheid: string, uid: number, datum: number, bytes: number) => void) {
  const lock = await client.getMailboxLock(path, { readOnly: true });
  try {
    const box = client.mailbox;
    if (!box || !box.exists) return;
    for await (const m of client.fetch("1:*", { uid: true, size: true, internalDate: true })) elk(String(box.uidValidity), m.uid, new Date(m.internalDate ?? 0).getTime(), m.size ?? 0);
  } finally { lock.release(); }
}

/** `heel` = de mappen waar alles in staat; `standen` = hoe ver het ophalen per map is (bij één label is dat een andere map). */
async function tel(client: ImapFlow, heel: string[], standen: Record<string, BoxState>): Promise<Map<number, Bak>> {
  const jaren = new Map<number, Bak>();
  const bak = (datum: number) => { const j = new Date(datum).getUTCFullYear(); let b = jaren.get(j); if (!b) jaren.set(j, (b = { totaal: 0, hier: 0, bytes: 0 })); return b; };
  for (const path of new Set([...heel, ...Object.keys(standen)])) {
    const s = standen[path], telt = heel.includes(path);
    await loop(client, path, (geldig, uid, datum, bytes) => {
      const b = bak(datum);
      if (telt) { b.totaal++; b.bytes += bytes; }
      if (langs(s, s?.uidValidity === geldig, uid, datum)) { b.hier++; b.bytes -= bytes; }
    });
  }
  return jaren;
}

async function gmail(): Promise<Map<number, Bak>> {
  const c = gmailConfig(), client = await connectGmail(c.address, c.password);
  try {
    const all = (await client.list()).find((b) => b.specialUse === "\\All");
    if (!all) throw new Error("De map 'Alle e-mail' is niet zichtbaar via IMAP.");
    const s = gmailStand();
    return await tel(client, [all.path], s ? { [s.label || all.path]: s } : {});
  } finally { await client.logout().catch(() => client.close()); }
}
async function ander(id: string): Promise<Map<number, Bak>> {
  const b = bron(id)!, client = await connect(b);
  try {
    const heel = heleMappen(b, await client.list()).map((f) => f.path), boxes = stand(id).boxes;
    // Alleen mappen die er nog zijn; bij Gmail kan dat ook één label zijn.
    const paden = b.folder ? [b.folder] : heel;
    return await tel(client, heel, Object.fromEntries(paden.filter((p) => boxes[p]).map((p) => [p, boxes[p]])));
  } finally { await client.logout().catch(() => client.close()); }
}

const keusVan = (id: string) => { const g = gmailConfig().scope, b = bron(id); return id === "gmail" ? `${g.since}:${g.label}` : `${b?.since}:${b?.folder}`; };
const kan = (id: string) => (id === "gmail" ? gmailConfig().mode === "naast" && !!gmailConfig().password : !!bron(id) && hasLogin(bron(id)!));

/** Telt opnieuw als de vorige keer te lang geleden is, of als het ophalen intussen klaar is. Loopt op de achtergrond door. */
export function telZoNodig(id: string, address: string): Promise<void> | null {
  if (bezig.has(id) || !kan(id)) return null;
  const t = telling(id, address), f = fouten.get(id), nu = Date.now(), klaar = opgehaald(id), keus = keusVan(id);
  if (f && nu - f.at < FOUT_MS) return null;
  if (t && t.klaar === klaar && t.keus === keus && nu - t.at < VERS_MS) return null;
  // Gmail wil ons even niet: niet nog eens aankloppen.
  if (((id === "gmail" ? readStatus() : stand(id)).pauseUntil ?? 0) > nu) return null;
  bezig.add(id);
  const opgehaaldBij = (id === "gmail" ? readStatus() : stand(id)).counts.imported;
  return boundedWork("telling", 1, async () => {
    const geteld = id === "gmail" ? await gmail() : await ander(id);
    // Weggehaald of een ander adres terwijl we telden: dan klopt dit niet meer.
    if ((id === "gmail" ? gmailConfig().address : bron(id)?.address) !== address) return;
    // Wat er al was, blijft er: na een andere periode gaat het ophalen opnieuw langs alles, en dan zou dit eerst op nul staan.
    const was = new Map((telling(id, address)?.jaren ?? []).map((j) => [j.jaar, j.hier]));
    let bytes = 0;
    const jaren = [...geteld].map(([jaar, b]): Jaar => {
      const hier = Math.min(b.totaal, Math.max(b.hier, was.get(jaar) ?? 0));
      if (b.totaal > b.hier) bytes += b.bytes * (b.totaal - hier) / (b.totaal - b.hier);
      return { jaar, totaal: b.totaal, hier };
    }).filter((j) => j.totaal).sort((a, b) => b.jaar - a.jaar);
    const som = (k: "totaal" | "hier") => jaren.reduce((n, j) => n + j[k], 0);
    const rest = Object.fromEntries(Object.entries(alle()).filter(([k]) => k === "gmail" || bron(k)));
    setSetting(KEY, JSON.stringify({ ...rest, [id]: { at: Date.now(), address, totaal: som("totaal"), hier: som("hier"), bytes: Math.max(0, Math.round(bytes)), jaren, klaar, keus, opgehaald: opgehaaldBij } satisfies Telling }));
    fouten.delete(id);
  }).catch((e) => {
    if (isNotLeader(e)) return;
    fouten.set(id, { at: Date.now(), tekst: id === "gmail" ? friendlyError(e) : bron(id) ? friendly(e, bron(id)!) : "" });
  }).finally(() => { bezig.delete(id); });
}

/** De postvakken waar nog oude mail van binnenkomt. Lukt het al dagen niet, dan komt er ook niets. */
const nogBezig = (now: number) => ["gmail", ...bronnen().map((b) => b.id)].filter((id) => kan(id) && now - ((id === "gmail" ? readStatus() : stand(id)).lastOk ?? 0) < 2 * 864e5 && !opgehaald(id));
export const ophalenLoopt = (now = Date.now()) => nogBezig(now).length > 0;
/** Zoveel bytes mail komen er nog, volgens de laatste telling. Wat daarna binnenkwam is eraf. Nooit geteld, of intussen een andere keuze: dan weten we het niet en telt het niet mee. */
export const teHalen = (now = Date.now()) => nogBezig(now).reduce((n, id) => {
  const t = alle()[id], rest = t ? t.totaal - t.hier : 0; if (!t || t.keus !== keusVan(id) || rest <= 0) return n;
  return n + t.bytes * Math.max(0, 1 - ((id === "gmail" ? readStatus() : stand(id)).counts.imported - (t.opgehaald ?? 0)) / rest);
}, 0);
