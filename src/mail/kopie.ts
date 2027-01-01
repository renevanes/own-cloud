import crypto from "node:crypto";
import dns from "node:dns/promises";
import type { ImapFlow, ListResponse } from "imapflow";
import { db, getSetting, setSetting } from "../db.js";
import { privateIp } from "../net.js";
import { pauze, zwaar } from "../druk.js";
import { isNotLeader } from "../cluster/fence.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import type { Folder } from "./store.js";
import { aanbieder } from "./aanbieders.js";
import { PROEF_UITLEG, proefHoudtMailTegen } from "./bereik.js";
import { MicrosoftError, microsoftAppId, refreshLogin, type Tokens } from "./microsoft.js";
import { gmailLabelListToOptions } from "../import/gmail.js";
import { boxDone, connectImap, pullBox, selectable, sinceDays, storageFull, type BoxState } from "./ophalen.js";
import type { Periode } from "./periode.js";
import { OWNER_ID } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";

/** Een lid haalt zelf oude mail op, in het eigen postvak. Een oudere server zou die mail bij de eigenaar zetten. */
export const MAILKOPIE_LID_FEATURE = "mailkopie-lid-v1";
FEATURES.push(MAILKOPIE_LID_FEATURE);
export const lidKopieDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(MAILKOPIE_LID_FEATURE) ? "Je servers worden nog bijgewerkt. Je oude mail zelf ophalen kan zodra ze allemaal de nieuwste versie draaien." : null);

/**
 * Andere postvakken naar je eigen mail kopiëren: eenrichtings, doorlopend, en in het andere postvak verandert er niets.
 * Alles staat in de gerepliceerde settings-tabel, zodat een nieuwe clusterleider verder gaat waar de vorige stopte:
 *   mailkopie_bronnen      de postvakken en wat je koos
 *   mailkopie_token_<id>   de toestemming van Microsoft (wordt bij elk gebruik vernieuwd)
 *   mailkopie_stand_<id>   voortgang per map en de laatste uitkomst
 */

export interface Bron {
  id: string; provider: string; address: string; host: string;
  user: string; password?: string;
  on: boolean; days: number; since: number | null; gekozen?: Periode["gekozen"];
  /** Leeg = alle mappen. */
  folder: string;
  folders: string[];
  /** In een eigen postvak (src/postvakken) in plaats van bij de gewone mail; `was` = waar het eerst heen ging. */
  postvak?: number;
  was?: number;
  /** Wie dit oude postvak koppelde. Ontbreekt bij bronnen van vóór deze versie: dan de eigenaar. */
  wie?: number;
  /** Eén keer ophalen: zodra alles binnen is stopt het, en wordt het wachtwoord gewist. */
  once?: boolean;
}
export interface Stand {
  boxes: Record<string, BoxState>;
  counts: { imported: number; failed: number };
  lastRun: number | null; lastOk: number | null; error: string | null; pauseUntil: number | null; loginAgain?: boolean;
  /** Eén keer ophalen: wanneer het klaar was. */
  finished?: number | null;
  /** Hoeveel mappen klaar zijn met het archief. */
  progress: { done: number; total: number } | null;
}

const NO_ALL_MAIL = "De map 'Alle e-mail' is niet zichtbaar. Zet in Gmail bij Instellingen → Labels 'Alle e-mail' op 'Weergeven in IMAP'.";
export const MAX_BRONNEN = 10;
const ROUND_BUDGET_MS = 40_000, REST_MS = 5 * 60_000;

export const bronnen = (): Bron[] => { try { return JSON.parse(getSetting("mailkopie_bronnen") ?? "[]") as Bron[]; } catch { return []; } };
export const saveBronnen = (list: Bron[]) => setSetting("mailkopie_bronnen", JSON.stringify(list));
export const bron = (id: string) => bronnen().find((b) => b.id === id);
/** Wie dit oude postvak koppelde. Oude bronnen zonder `wie` horen bij de eigenaar. */
export const wieVan = (b: Bron) => b.wie ?? OWNER_ID;
/** Waar de gekopieerde mail terechtkomt: een extra postvak, of de gewone mail van wie het koppelde. */
export const naarVan = (b: Bron) => b.postvak ?? wieVan(b);
export const bronnenVan = (wie: number) => bronnen().filter((b) => wieVan(b) === wie);
export function stand(id: string): Stand {
  let s: Partial<Stand> = {};
  try { s = JSON.parse(getSetting(`mailkopie_stand_${id}`) ?? "{}"); } catch { /* leeg */ }
  return { boxes: {}, counts: { imported: 0, failed: 0 }, lastRun: null, lastOk: null, error: null, pauseUntil: null, progress: null, ...s };
}
/** Is het postvak intussen weggehaald, dan niets meer opschrijven. */
const saveStand = (id: string, s: Stand) => { if (bron(id)) setSetting(`mailkopie_stand_${id}`, JSON.stringify(s)); };
export function saveToken(id: string, t: Tokens) { setSetting(`mailkopie_token_${id}`, t.refresh); access.set(id, t); }
export function forget(id: string) {
  db.transaction(() => {
    saveBronnen(bronnen().filter((b) => b.id !== id));
    db.prepare("DELETE FROM settings WHERE key IN (?, ?)").run(`mailkopie_stand_${id}`, `mailkopie_token_${id}`);
  })();
  access.delete(id);
}
/** Iemand gaat weg: de oude postvakken die hij zelf koppelde, gaan mee. */
export function vergeetVan(wie: number) {
  for (const b of bronnenVan(wie)) forget(b.id);
}
registreerVertrek({ id: "mailkopie", naam: "Oude mail ophalen", eigen: true, wissen: vergeetVan });
/** Pauze en fout wissen, bijvoorbeeld na een nieuw wachtwoord. */
export function clearError(id: string) { saveStand(id, { ...stand(id), error: null, pauseUntil: null, loginAgain: false, finished: null }); }
/** Kan dit postvak nu verbinden? Na één keer ophalen zijn wachtwoord en toestemming gewist. */
export const hasLogin = (b: Bron) => (aanbieder(b.provider)?.login === "microsoft" ? !!getSetting(`mailkopie_token_${b.id}`) : !!b.password);

// ───────── Verbinden ─────────

/** Toegang tot Microsoft (een uur geldig) alleen in het geheugen. */
const access = new Map<string, Tokens>();
async function accessToken(id: string): Promise<string> {
  const have = access.get(id);
  if (have && have.expires > Date.now() + 5 * 60_000) return have.access;
  const refresh = getSetting(`mailkopie_token_${id}`);
  if (!refresh) throw new MicrosoftError("Log eerst in bij Microsoft.", true);
  const t = await refreshLogin(microsoftAppId(), refresh);
  if (bron(id)) saveToken(id, t);
  return t.access;
}

/** Een zelf ingevulde server moet op het openbare internet staan, niet in het eigen netwerk van de cloud. */
async function target(host: string): Promise<{ host: string; port: number; secure: boolean; servername?: string }> {
  const test = process.env.MAILKOPIE_TEST_IMAP;
  if (test) { const [h, p] = test.split(":"); return { host: h, port: Number(p), secure: false }; }
  const found = await dns.lookup(host, { all: true }).catch(() => []);
  if (!found.length) throw new Error(`De server '${host}' bestaat niet. Controleer de naam.`);
  const open = found.filter((a) => !privateIp(a.address));
  if (!open.length) throw new Error("Deze server staat in een eigen netwerk; daar kan je cloud niet bij.");
  // Verbinden met precies het adres dat we net nakeken.
  return { host: (open.find((a) => a.family === 4) ?? open[0]).address, port: 993, secure: true, servername: host };
}

export async function connect(b: Bron, token?: string): Promise<ImapFlow> {
  const microsoft = aanbieder(b.provider)?.login === "microsoft";
  return connectImap({ ...(await target(b.host)), user: b.user, ...(microsoft ? { accessToken: token ?? (await accessToken(b.id)) } : { password: b.password }) });
}

const dailyLimit = (e: unknown) => /bandwidth|OVERQUOTA|command limits/i.test(`${(e as { responseText?: string }).responseText ?? ""} ${(e as Error).message ?? ""}`);
const refused = (e: unknown) => !!(e as { authenticationFailed?: boolean }).authenticationFailed;

/** Verbinding proberen en de mappen ophalen. Apple wil soms alleen het deel vóór de @ als naam. */
export async function probe(b: Bron, token?: string): Promise<Bron> {
  const names = b.provider === "icloud" ? [b.address, b.address.split("@")[0]] : [b.address];
  for (const [i, user] of names.entries()) {
    try {
      const client = await connect({ ...b, user }, token);
      try { return { ...b, user, folders: choices(b, await client.list()).map((f) => f.path) }; }
      finally { await client.logout().catch(() => client.close()); }
    } catch (e) { if (!refused(e) || i === names.length - 1) throw e; }
  }
  throw new Error("Verbinden lukt niet");
}

export function newBron(provider: string, address: string, host: string, password?: string): Bron {
  return { id: crypto.randomBytes(6).toString("hex"), provider, address, host, user: address, password, on: false, days: 30, since: sinceDays(30), folder: "", folders: [] };
}

export function friendly(e: unknown, b: Bron): string {
  if (e instanceof MicrosoftError) return e.message;
  const err = e as { code?: string; responseText?: string; message?: string }, a = aanbieder(b.provider);
  if (dailyLimit(e)) return "Gmail geeft per dag een beperkte hoeveelheid mail door, en die is nu op. Het gaat vanzelf verder.";
  if (refused(e) || /not connected/i.test(err.responseText ?? "")) {
    return a?.login === "microsoft"
      ? "Microsoft laat je cloud niet bij dit postvak. Klopt het adres, en staat IMAP aan in Outlook op het web (Instellingen → E-mail → Doorsturen en IMAP)?"
      : `${a && a.id !== "anders" ? a.name : "De mailserver"} accepteert dit adres of wachtwoord niet. ${a && a.id !== "anders" ? a.help : ""}`.trim();
  }
  if (proefHoudtMailTegen(err.code)) return PROEF_UITLEG;
  if (["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ETIMEDOUT", "ECONNRESET", "CONNECT_TIMEOUT", "EHOSTUNREACH", "ENETUNREACH"].includes(err.code ?? ""))
    return `De mailserver is niet bereikbaar (${err.code}). Het wordt vanzelf opnieuw geprobeerd.`;
  return (err.responseText || err.message || String(e)).slice(0, 300);
}

// ───────── Mappen ─────────

/** Niet mee: prullenbak, ongewenste mail, concepten en mappen die alleen een andere blik op dezelfde mail zijn. */
const SKIP = new Set(["\\All", "\\Trash", "\\Junk", "\\Drafts", "\\Flagged", "\\Important"]);
const RANK: Record<string, number> = { "\\Inbox": 0, "\\Sent": 1, "\\Archive": 2 };
const kind = (f: ListResponse) => (f.path.toUpperCase() === "INBOX" ? "\\Inbox" : f.specialUse ?? "");
const usable = (list: ListResponse[]) => list.filter((f) => selectable(f) && !SKIP.has(kind(f))).sort((a, b) => (RANK[kind(a)] ?? 3) - (RANK[kind(b)] ?? 3));

/** Bij Gmail zijn mappen labels: alles staat in 'Alle e-mail', en je kiest eventueel één label. */
const allMail = (list: ListResponse[]) => { const all = list.find((f) => f.specialUse === "\\All"); if (!all) throw new Error(NO_ALL_MAIL); return all; };
function choices(b: Pick<Bron, "provider">, list: ListResponse[]): ListResponse[] {
  if (b.provider !== "gmail") return usable(list);
  allMail(list);
  return list.filter((f) => selectable(f) && (f.path.toUpperCase() === "INBOX" || !f.specialUse));
}

/** De mappen waar alle mail in staat, ook als je er maar één kopieert. */
export const heleMappen = (b: Pick<Bron, "provider">, list: ListResponse[]) => (b.provider === "gmail" ? [allMail(list)] : usable(list));

/** Waar een bericht uit deze map hier terechtkomt; een eigen map wordt een label. */
export function place(f: Pick<ListResponse, "path" | "delimiter" | "specialUse">): { folder: Folder; labels: string[] } {
  const k = kind(f as ListResponse);
  if (k === "\\Inbox") return { folder: "inbox", labels: [] };
  if (k === "\\Sent") return { folder: "sent", labels: [] };
  if (k === "\\Archive") return { folder: "archive", labels: [] };
  const parts = f.delimiter ? f.path.split(f.delimiter) : [f.path];
  if (parts.length > 1 && parts[0].toUpperCase() === "INBOX") parts.shift();
  return { folder: "archive", labels: [parts.join("/")] };
}

// ───────── Eén ronde ─────────

async function round(id: string): Promise<void> {
  const b = bron(id);
  if (!b?.on) return;
  const s = stand(id), started = Date.now(), deadline = started + ROUND_BUDGET_MS;
  // Uitgezet, weggehaald of iets anders gekozen: na de lopende portie stoppen.
  const stop = () => { const now = bron(id); return Date.now() > deadline || !!pauze("mailkopie") || !now?.on || now.folder !== b.folder || now.since !== b.since || now.postvak !== b.postvak; }, gmail = b.provider === "gmail";
  s.error = null; s.pauseUntil = null; s.loginAgain = false;
  let client: ImapFlow | null = null, finish = false;
  try {
    client = await connect(b);
    const found = await client.list(), all = choices(b, found);
    const list = b.folder ? all.filter((f) => f.path === b.folder) : gmail ? [allMail(found)] : all;
    if (!list.length) throw new Error(b.folder ? `De map '${b.folder}' bestaat niet (meer). Kies een andere map.` : "Dit postvak heeft geen mappen om te kopiëren.");
    const paths = all.map((f) => f.path), now = bron(id);
    if (now && JSON.stringify(now.folders) !== JSON.stringify(paths)) saveBronnen(bronnen().map((x) => (x.id === id ? { ...x, folders: paths } : x)));
    const naar = naarVan(b);
    const current = (x: BoxState | undefined) => boxDone(x) && (x!.since ?? null) === b.since && (x!.into ?? OWNER_ID) === naar;
    const ready = () => list.filter((f) => current(s.boxes[f.path])).length;
    // Eerst wat al bij is (nieuwe mail is snel klaar), daarna de mappen waarvan het archief nog loopt.
    const order = [...list].sort((x, y) => Number(boxDone(s.boxes[y.path])) - Number(boxDone(s.boxes[x.path])));
    for (const f of order) {
      if (stop()) break;
      const where = place(f), have = s.boxes[f.path];
      if (current(have) && (gmail || where.folder !== "inbox")) {
        const st = await client.status(f.path, { uidNext: true, uidValidity: true, highestModseq: true });
        if (st && String(st.uidValidity) === have.uidValidity && Number(st.uidNext) - 1 <= have.lastUid && (!st.highestModseq || String(st.highestModseq) === have.modseq)) continue;
      }
      await pullBox(client, {
        path: f.path, into: naar, from: b.was, state: have ?? null, since: b.since, counts: s.counts, stop, wacht: (zin) => { s.error = zin; },
        save: (x) => { s.boxes[f.path] = x; s.progress = { done: ready(), total: list.length }; saveStand(id, s); },
        ...(gmail ? { options: gmailLabelListToOptions, gmailLabels: true, ownLabel: !b.folder ? undefined : f.path.toUpperCase() === "INBOX" ? "\\Inbox" : f.path } : { options: () => where }),
        // Uit de inbox naar een andere map verplaatst: hier ook, met die map als label.
        known: (msg) => { if (!gmail && where.folder !== "inbox") db.prepare("UPDATE messages SET folder = ?, labels = ? WHERE id = ? AND user_id = ? AND folder = 'inbox'").run(where.folder, JSON.stringify(where.labels), msg, naar); },
      });
    }
    s.progress = { done: ready(), total: list.length };
    s.lastOk = Date.now();
    if (b.once && s.progress.done === s.progress.total && !stop()) finish = true;
  } catch (e) {
    if (isNotLeader(e)) return; // een andere node neemt het over
    s.error = friendly(e, b);
    s.loginAgain = e instanceof MicrosoftError && e.loginAgain;
    // Niet elke minuut opnieuw aankloppen: te vaak een fout wachtwoord zet bij veel aanbieders het postvak op slot.
    const wait = s.loginAgain ? 24 * 60 : refused(e) || dailyLimit(e) ? 60 : storageFull(e) ? 15 : 5;
    s.pauseUntil = Date.now() + wait * 60_000;
    if (refused(e)) access.delete(id);
  } finally {
    if (client) { const c = client; await c.logout().catch(() => c.close()); }
  }
  s.lastRun = started;
  try { db.transaction(() => { if (finish) finishOnce(id, s); saveStand(id, s); })(); } catch (e) { if (!isNotLeader(e)) console.error("mail kopiëren:", e); }
}

/** Alles is binnen: stoppen, en niets bewaren waarmee je nog bij het andere postvak kunt. */
function finishOnce(id: string, s: Stand) {
  if (!bron(id)?.once) return;
  s.finished = Date.now();
  saveBronnen(bronnen().map((x) => (x.id === id ? { ...x, on: false, password: undefined } : x)));
  db.prepare("DELETE FROM settings WHERE key = ?").run(`mailkopie_token_${id}`);
  access.delete(id);
}

const due = (b: Bron, now = Date.now()) => {
  if (!b.on) return false;
  const s = stand(b.id);
  if ((s.pauseUntil ?? 0) > now) return false;
  return !s.lastRun || !s.progress || s.progress.done < s.progress.total || now - s.lastRun >= REST_MS;
};

let running: Promise<void> | null = null, active: string | null = null;
const wanted = new Set<string>();
export const isBusy = (id: string) => active === id || wanted.has(id);

/** Zet postvakken in de rij en werk ze één voor één af (een kleine server kan er geen tien tegelijk aan). */
export function kickKopie(ids: string[]): Promise<void> {
  for (const id of ids) wanted.add(id);
  return (running ??= (async () => {
    try {
      while (wanted.size) {
        const id = wanted.values().next().value as string;
        wanted.delete(id); active = id;
        if (runtime.enabled && !runtime.isLeader()) continue;
        await zwaar("mailkopie", () => round(id)).catch((e) => console.error("mail kopiëren:", e));
      }
    } finally { active = null; running = null; }
  })());
}

/** Elke minuut: postvakken die aan de beurt zijn. */
export function tickKopie() {
  const ids = bronnen().filter((b) => due(b)).map((b) => b.id);
  if (ids.length) void kickKopie(ids);
}
