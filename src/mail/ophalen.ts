import { ImapFlow, type FetchMessageObject, type ListResponse } from "imapflow";
import { db } from "../db.js";
import { adem } from "../druk.js";
import { nieuweMail } from "../meldingen/mail.js";
import { eigenId, storeRawMessage, type StoreOptions } from "./store.js";
import { applyRules } from "./regels.js";
import { bewaarOordeel, naarSpam } from "./spam/nieuw.js";
import { dicht } from "./spam/stand.js";
import { noteReply } from "../calendar/gasten.js";
import { isNotLeader } from "../cluster/fence.js";
import { eisServersStraks, ServerVol } from "../krapste.js";
import { storageFull } from "../work.js";
import { OWNER_ID } from "../users.js";

/**
 * Mail uit een ander postvak kopiëren (eenrichtings, via IMAP). Gedeeld door de Gmail-koppeling (src/gmail/sync.ts) en
 * de andere postvakken (src/mail/kopie.ts). De map gaat alleen-lezen open: in het andere postvak verandert er niets.
 *
 * Nieuwe mail gaat altijd voor; daarna het archief, van nieuw naar oud. Zo zie je meteen iets, ook als het hele archief
 * dagen duurt. Wat hier al staat wordt herkend aan de Message-ID en niet nog eens binnengehaald.
 */

const BATCH = 100;
/** Zoveel mail tegelijk in het geheugen: honderd berichten met grote bijlagen passen niet op een kleine server. */
const BATCH_BYTES = 24 * 1024 * 1024;

/** Voortgang van één map. Alles van `lowUid` tot en met `lastUid` is gedaan; `lowUid` 1 = het archief is klaar. */
export interface BoxState {
  uidValidity: string;
  lastUid: number;
  /** Ontbreekt bij de stand van vóór versie 1.75: toen ging het van oud naar nieuw, dus alles t/m lastUid was gedaan. */
  lowUid?: number;
  /** Vanaf welke dag (ms) er gekopieerd is; leeg = alles. */
  since?: number | null;
  /** Na een langere periode: alles vanaf dit moment was al langs, dus het archief hoeft alleen nog van daarvoor. */
  tot?: number;
  /** In welk postvak de mail kwam (ontbreekt = 1). Na een andere keuze gaat alles nog eens langs, zodat het mee verhuist. */
  into?: number;
  total?: number;
  modseq?: string;
}

export interface PullOptions {
  path: string;
  state: BoxState | null;
  save: (s: BoxState) => void;
  since: number | null;
  counts: { imported: number; failed: number };
  options: (labels: string[]) => StoreOptions;
  /** Stoppen na deze portie? */
  stop: () => boolean;
  progress?: (done: number, total: number) => void;
  /** Oude mail wacht omdat een andere server bijna vol is. Nieuwe mail komt gewoon binnen. */
  wacht?: (zin: string) => void;
  /** Gmail: labels meelezen, en wat daar gearchiveerd is ook hier uit de inbox halen. */
  gmailLabels?: boolean;
  /** Gmail noemt het label van de map die je open hebt niet; dat zetten we er zelf bij. */
  ownLabel?: string;
  /** Een bericht dat hier al staat, dook als nieuw op in deze map (bijvoorbeeld verplaatst). */
  known?: (id: number) => void;
  /** In welk postvak de mail komt; standaard bij de gewone mail van de eigenaar. */
  into?: number;
  /** Stond de kopie eerst in een ander postvak, dan verhuist wat daar al staat mee. */
  from?: number;
}

export const bracket = (id: string | undefined | null) => (id ? (id.startsWith("<") ? id : `<${id}>`) : null);
export { storageFull };
const labelsOf = (o: PullOptions, m: FetchMessageObject) => [...new Set([...(m.labels ?? []), ...(o.ownLabel ? [o.ownLabel] : [])])];
/** Het begin van de dag, zoveel dagen terug. */
export const sinceDays = (days: number) => { const d = new Date(Date.now() - days * 864e5); d.setUTCHours(0, 0, 0, 0); return d.getTime(); };
/**
 * Een andere periode gekozen. Korter: er hoeft niets, en wat er al is blijft. Langer: alleen de oudere mail nog, zodat wat je hier
 * intussen definitief weggooide niet terugkomt. Twee dagen overlap, omdat een aanbieder een dag anders kan laten beginnen.
 */
export function anderePeriode(s: BoxState, since: number | null): BoxState {
  const was = s.since ?? null;
  if (was === null || (since !== null && since >= was)) return { ...s, since };
  return { ...s, since, lowUid: s.lastUid + 1, ...(boxDone(s) ? { tot: was + 2 * 864e5 } : {}) };
}
export const boxDone = (s: BoxState | null | undefined) => !!s && (s.lowUid ?? 1) <= 1;

export interface ImapLogin { host: string; port: number; secure: boolean; servername?: string; user: string; password?: string; accessToken?: string }

export async function connectImap(l: ImapLogin): Promise<ImapFlow> {
  const client = new ImapFlow({
    host: l.host, port: l.port, secure: l.secure, doSTARTTLS: l.secure ? undefined : false, servername: l.servername,
    auth: l.accessToken ? { user: l.user, accessToken: l.accessToken } : { user: l.user, pass: l.password ?? "" },
    logger: false, disableAutoIdle: true, connectionTimeout: 20_000, greetingTimeout: 15_000, socketTimeout: 120_000,
    clientInfo: { name: "Eigen Cloud" },
  } as ConstructorParameters<typeof ImapFlow>[0]);
  client.on("error", () => { /* wordt via de lopende opdracht gemeld */ });
  await client.connect();
  return client;
}

export const selectable = (b: ListResponse) => ![...(b.flags ?? [])].some((f) => /^\\(noselect|nonexistent)$/i.test(f));

/** Hoeveel berichten er in een map staan, desgewenst vanaf een dag. */
export async function countMessages(client: ImapFlow, path: string, since: number | null): Promise<number> {
  if (since === null) { const st = await client.status(path, { messages: true }); return st ? st.messages ?? 0 : 0; }
  const lock = await client.getMailboxLock(path, { readOnly: true });
  try { return ((await client.search({ since: new Date(since) }, { uid: true })) || []).length; } finally { lock.release(); }
}

/** Haalt één map op zolang `stop` dat toelaat. Bij de volgende ronde gaat het verder waar het bleef. */
export async function pullBox(client: ImapFlow, o: PullOptions): Promise<void> {
  const lock = await client.getMailboxLock(o.path, { readOnly: true });
  try {
    const box = client.mailbox;
    if (!box) throw new Error(`Kon '${o.path}' niet openen`);
    const uidValidity = String(box.uidValidity);
    let state: BoxState;
    if (o.state && o.state.uidValidity === uidValidity && (o.state.into ?? OWNER_ID) === (o.into ?? OWNER_ID)) {
      state = { ...o.state, lowUid: o.state.lowUid ?? 1 };
      if ((state.since ?? null) !== o.since) state = anderePeriode(state, o.since);
    } else {
      // Nieuw, of door de andere kant opnieuw genummerd: vanaf het begin (dubbele berichten worden overgeslagen).
      const last = box.uidNext ? Number(box.uidNext) - 1 : Math.max(0, ...((await client.search({ all: true }, { uid: true })) || []));
      state = { uidValidity, lastUid: last, lowUid: last + 1, since: o.since, into: o.into };
    }
    o.save(state);

    await copyFlags(client, o, state, box.highestModseq ? String(box.highestModseq) : null, box.exists ?? 0);
    const nowModseq = box.highestModseq ? String(box.highestModseq) : undefined;

    const period = o.since === null ? {} : { since: new Date(o.since) };
    const find = async (uid: string, voor: { before?: Date } = {}) => ((await client.search({ uid, ...period, ...voor }, { uid: true })) || []);
    const newer = (await find(`${state.lastUid + 1}:*`)).filter((u) => u > state.lastUid).sort((a, b) => a - b);
    let older = boxDone(state) ? [] : (await find(`1:${state.lowUid! - 1}`, state.tot === undefined ? {} : { before: new Date(state.tot) })).filter((u) => u < state.lowUid!).sort((a, b) => b - a);
    if (!boxDone(state)) state.total = o.since === null ? box.exists ?? 0 : (await find("1:*")).length;
    const report = () => { const total = Math.max(state.total ?? 0, older.length); o.progress?.(total - older.length, total); };
    report();

    let stopped = false;
    const settled = boxDone(state);
    for (let rest = newer; rest.length && !stopped; stopped = o.stop()) {
      const n = await batch(client, o, rest, (uid) => { state.lastUid = uid; }, () => o.save(state), settled);
      rest = rest.slice(n);
      report();
    }
    while (older.length && !stopped) {
      try { await eisServersStraks(OWNER_ID, BATCH_BYTES); } catch (e) { if (!(e instanceof ServerVol)) throw e; o.wacht?.(e.message); break; }
      const n = await batch(client, o, older, (uid) => { state.lowUid = uid; }, () => o.save(state), false, true);
      older = older.slice(n);
      report();
      stopped = o.stop();
    }
    if (!older.length) { state.lowUid = 1; delete state.tot; }
    if (nowModseq) state.modseq = nowModseq;
    o.save(state);
  } finally {
    lock.release();
  }
}

/** Eén portie; geeft terug hoeveel van `uids` er gedaan zijn. Mailregels gelden alleen voor nieuwe mail, niet voor het archief. */
async function batch(client: ImapFlow, o: PullOptions, uids: number[], advance: (uid: number) => void, save: () => void, fresh: boolean, archive = false): Promise<number> {
  const head = uids.slice(0, BATCH);
  const info = new Map<number, { size: number; here?: number; zonderId?: boolean }>();
  const find = db.prepare("SELECT id FROM messages WHERE message_id = ? AND user_id = ?").pluck();
  const into = o.into ?? OWNER_ID;
  const staatEr = (id: string) => {
    const known = find.get(id, into) as number | undefined;
    // Alleen bij het archief: nieuwe mail die je ook op je eigen adres kreeg, blijft daar gewoon staan.
    if (known !== undefined || !archive || o.from === undefined || o.from === into) return known;
    const old = find.get(id, o.from) as number | undefined;
    // Rechtstreeks op je eigen adres binnengekomen (alleen dan is hij hier gecontroleerd): die is geen kopie en blijft daar.
    if (old === undefined || db.prepare("SELECT 1 FROM mail_security WHERE message_id = ?").get(old)) return undefined;
    db.transaction(() => {
      db.prepare("UPDATE messages SET user_id = ? WHERE id = ?").run(into, old);
      for (const tabel of ["mail_snooze", "bijlage_tekst"]) db.prepare(`UPDATE ${tabel} SET user_id = ? WHERE message_id = ?`).run(into, old);
    })();
    return old;
  };
  for await (const m of client.fetch(head.join(","), { uid: true, size: true, envelope: true }, { uid: true })) {
    const id = bracket(m.envelope?.messageId);
    let here = id ? staatEr(id) : undefined;
    // Zelfde nummer maar een ander moment: misschien een ander bericht. Dat ziet storeRawMessage aan de inhoud.
    const at = m.envelope?.date ? new Date(m.envelope.date).getTime() : 0;
    if (here !== undefined && at && Math.abs((db.prepare("SELECT date FROM messages WHERE id = ?").pluck().get(here) as number) - at) > 1000) here = undefined;
    info.set(m.uid, { size: m.size ?? 0, here, zonderId: !id });
  }
  let bytes = 0, n = 0;
  const wanted: number[] = [];
  for (; n < head.length; n++) {
    const i = info.get(head[n]);
    if (!i || i.here !== undefined) continue;
    if (wanted.length && bytes + i.size > BATCH_BYTES) break;
    bytes += i.size;
    wanted.push(head[n]);
  }
  const msgs = new Map<number, FetchMessageObject>();
  if (wanted.length) for await (const m of client.fetch(wanted.join(","), { uid: true, source: true, flags: true, internalDate: true, labels: !!o.gmailLabels }, { uid: true })) msgs.set(m.uid, m);
  try {
    for (const uid of head.slice(0, n)) {
      await adem();
      const here = info.get(uid)?.here;
      let m = msgs.get(uid);
      // Wel in de lijst, maar de inhoud kwam niet mee: nog één keer apart vragen, en anders melden in plaats van stil overslaan.
      if (!m?.source && here === undefined && info.has(uid)) {
        m = (await client.fetchOne(String(uid), { uid: true, source: true, flags: true, internalDate: true, labels: !!o.gmailLabels }, { uid: true })) || undefined;
        if (!m?.source && (await client.search({ uid: String(uid) }, { uid: true }) || []).length) { o.counts.failed++; console.error(`mail kopiëren: bericht uid ${uid} heeft geen inhoud`); }
      }
      if (here !== undefined) { if (fresh) o.known?.(here); }
      // Zonder Message-ID is een bericht pas aan de inhoud te herkennen.
      else if (m?.source && info.get(uid)?.zonderId && staatEr(eigenId(m.source)) !== undefined) { /* staat er al, of is nu verhuisd */ }
      else if (m?.source) {
        try {
          const place = o.options(labelsOf(o, m));
          // Wat aan de andere kant al uit de inbox is (gearchiveerd, spam), blijft daar buiten de regels.
          const rule = !archive && (place.folder ?? "inbox") === "inbox" ? await applyRules(m.source, into) : null;
          const oordeel = rule && !rule.folder ? await naarSpam(m.source, into, { echt: () => null, opgehaald: true }) : null;
          const folder = oordeel ? "spam" : rule?.folder ?? place.folder ?? "inbox";
          const id = await storeRawMessage(m.source, { ...place, datum: m.internalDate ? new Date(m.internalDate).getTime() : undefined, oud: archive, userId: into, folder, labels: [...new Set([...(place.labels ?? []), ...(rule?.labels ?? [])])],
            isRead: !!m.flags?.has("\\Seen") || !!rule?.isRead, isStarred: !!m.flags?.has("\\Flagged") || !!m.labels?.has("\\Starred") || !!rule?.isStarred });
          if (id) o.counts.imported++;
          if (id && oordeel && !dicht()) bewaarOordeel(id, into, oordeel);
          msgs.delete(uid); // al bewaard: niet twee keer in het geheugen tot de portie klaar is
          // Het andere postvak heeft de afzender al gecontroleerd voordat dit in de inbox kwam.
          if (id && rule && folder !== "spam") await noteReply(m.source, 1, () => true);
          // Alleen wat er na de eerste keer bij komt: het ophalen van je bestaande mail is geen nieuws.
          if (id && fresh && folder === "inbox") nieuweMail([{ userId: into, id }]);
        } catch (e) {
          // Schijf vol of je limiet bereikt: stoppen en later hier verder, anders zouden berichten stil ontbreken.
          if (isNotLeader(e) || storageFull(e)) throw e;
          o.counts.failed++;
          console.error(`mail kopiëren: bericht uid ${uid} overgeslagen:`, (e as Error).message);
        }
      }
      advance(uid);
    }
  } finally {
    save();
  }
  return n;
}

/** Gelezen en ster overnemen voor berichten die hier al staan. Alleen in het postvak waar deze kopie in komt. */
async function copyFlags(client: ImapFlow, o: PullOptions, state: BoxState, modseq: string | null, exists: number) {
  const box = Number(o.into ?? OWNER_ID);
  if (modseq) {
    if (!state.modseq || state.modseq === modseq || state.lastUid <= 0) return;
    const upd = db.prepare(`UPDATE messages SET is_read = ?, is_starred = ? WHERE message_id = ? AND user_id = ${box} AND (is_read != ? OR is_starred != ?)`);
    for await (const m of client.fetch(`1:${state.lastUid}`, { uid: true, flags: true, envelope: true, labels: !!o.gmailLabels }, { uid: true, changedSince: BigInt(state.modseq) })) {
      const id = bracket(m.envelope?.messageId);
      if (!id || !m.flags) continue;
      // In Gmail gearchiveerd: dan ook hier uit de inbox. Andersom niet, want hier opruimen mag los van Gmail.
      if (o.gmailLabels && m.labels && !labelsOf(o, m).some((l) => /^\\?inbox$/i.test(l))) db.prepare(`UPDATE messages SET folder = 'archive' WHERE message_id = ? AND user_id = ${box} AND folder = 'inbox'`).run(id);
      const read = m.flags.has("\\Seen") ? 1 : 0;
      const star = m.flags.has("\\Flagged") ? 1 : 0;
      upd.run(read, star, id, read, star);
    }
  } else if (exists) {
    // De server vertelt niet wat er gewijzigd is (geen CONDSTORE). Dan nemen we van de nieuwste berichten alleen over dat ze
    // gelezen zijn: ongelezen terugzetten zou ongedaan maken wat je hier al gelezen hebt.
    const upd = db.prepare(`UPDATE messages SET is_read = 1 WHERE message_id = ? AND user_id = ${box} AND is_read = 0`);
    for await (const m of client.fetch(`${Math.max(1, exists - 199)}:*`, { uid: true, flags: true, envelope: true })) {
      const id = bracket(m.envelope?.messageId);
      if (id && m.flags?.has("\\Seen")) upd.run(id);
    }
  }
}
