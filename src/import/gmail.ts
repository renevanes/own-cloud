import fs from "node:fs";
import { storeRawMessage, type Folder, type StoreOptions } from "../mail/store.js";
import { config } from "../config.js";
import { adem } from "../druk.js";
import { stoptImport } from "./photos.js";
import { OWNER_ID } from "../users.js";

const SYSTEM_LABELS = new Set(["inbox", "opened", "unread", "sent", "starred", "important", "archived", "spam", "trash", "drafts", "draft", "chat", "postvak in", "verzonden", "gelezen", "ongelezen", "met ster", "belangrijk", "gearchiveerd", "prullenbak", "concepten"]);

function decodeWords(s: string) {
  return s.replace(/=\?([^?]+)\?([BQbq])\?([^?]*)\?=/g, (_m, cs: string, enc: string, txt: string) => {
    const buf = enc.toUpperCase() === "B" ? Buffer.from(txt, "base64")
      : Buffer.from(txt.replace(/_/g, " ").replace(/=([0-9A-F]{2})/gi, (_x, h: string) => String.fromCharCode(parseInt(h, 16))), "latin1");
    try { return new TextDecoder(cs.toLowerCase()).decode(buf); } catch { return buf.toString("utf8"); }
  });
}

/** Andere programma's bewaren per map een bestand: de naam zegt waar de mail hoort. Zonder herkenbare naam: de inbox. */
const MAPPEN: [Folder, RegExp][] = [["inbox", /^(inbox|postvak in|inkomend)$/i], ["sent", /^(sent|sent (mail|items|messages)|verzonden( items| berichten)?|outbox)$/i], ["archive", /^(archives?|archief|all mail|alle e-mail)$/i],
  ["trash", /^(trash|bin|deleted( items| messages)?|prullenbak|verwijderde items)$/i], ["spam", /^(spam|junk( e-?mail)?|ongewenste (e-?mail|reclame))$/i], ["drafts", /^(drafts?|concepten)$/i]];
export function plaatsVoorMap(naam?: string): { folder: Folder; labels?: string[] } {
  const n = (naam ?? "").trim();
  if (!n) return { folder: "inbox" };
  if (/^mail_\d{6,}/.test(n)) return { folder: "archive" }; // de export van Proton: alles in één map met de datum als naam
  const vast = MAPPEN.find(([, re]) => re.test(n));
  return vast ? { folder: vast[0] } : { folder: "archive", labels: [n.slice(0, 60)] };
}

/** Leest de X-Gmail-Labels-header en vertaalt die naar map + vlaggen. */
export function gmailLabelsToOptions(raw: Buffer, mapnaam?: string): StoreOptions {
  const headEnd = raw.indexOf("\r\n\r\n") >= 0 ? raw.indexOf("\r\n\r\n") : raw.indexOf("\n\n");
  const head = raw.subarray(0, headEnd >= 0 ? headEnd : Math.min(raw.length, 64 * 1024)).toString("latin1").replace(/\r?\n[ \t]+/g, " ");
  const m = /^X-Gmail-Labels:\s*(.*)$/im.exec(head);
  if (!m) return { ...plaatsVoorMap(mapnaam), isRead: true };
  const labels = decodeWords(Buffer.from(m[1], "latin1").toString("utf8")).split(",").map((l) => l.trim().replace(/^"|"$/g, "")).filter(Boolean);
  return gmailLabelListToOptions(labels);
}

/**
 * Vertaalt Gmail-labels naar map + vlaggen. Werkt met Takeout-namen ("Inbox", "Unread", "Postvak IN")
 * én met IMAP-systeemlabels ("\Inbox", "\Sent", "\Starred"); bij IMAP komen gelezen/ster uit de vlaggen.
 */
export function gmailLabelListToOptions(input: string[]): StoreOptions {
  const labels = input.map((l) => l.trim()).filter(Boolean);
  const norm = (l: string) => l.replace(/^\\/, "").toLowerCase();
  const has = (...names: string[]) => labels.some((l) => names.includes(norm(l)));

  let folder: Folder = "archive";
  if (has("trash", "prullenbak")) folder = "trash";
  else if (has("spam", "junk")) folder = "spam";
  else if (has("inbox", "postvak in")) folder = "inbox";
  else if (has("drafts", "draft", "concepten")) folder = "drafts";
  else if (has("sent", "verzonden")) folder = "sent";

  return {
    folder,
    isRead: !has("unread", "ongelezen"),
    isStarred: has("starred", "met ster", "flagged"),
    labels: labels.filter((l) => !l.startsWith("\\") && !SYSTEM_LABELS.has(l.toLowerCase()) && !/^(category|categorie) /i.test(l)),
  };
}

/** De datum in de scheidingsregel van een mbox: "From 123@xxx Mon Jan 01 00:00:00 +0000 2024". */
function datumVanRegel(line: string): number | undefined {
  const m = /(\w{3}) +(\d{1,2}) +(\d{1,2}:\d{2}(?::\d{2})?)(?: +([+-]\d{4}|[A-Z]{2,4}))? +(\d{4})(?: +([+-]\d{4}))?\s*$/.exec(line), at = m ? Date.parse(`${m[2]} ${m[1]} ${m[5]} ${m[3]} ${m[4] ?? m[6] ?? "+0000"}`) : NaN;
  return isNaN(at) ? undefined : at;
}
export interface MboxBericht { raw: Buffer; datum?: number }

/** Splitst een (Google Takeout) mbox-bestand stream-gewijs in losse berichten. */
export async function* readMbox(bron: string | AsyncIterable<Buffer>, tooLarge: (kop: string) => void = () => {}): AsyncGenerator<MboxBericht> {
  const fromLine = /^From \S+ .*\d{4}\s*$/;
  let current: Buffer[] = [];
  let leftover: Buffer = Buffer.alloc(0);
  let started = false;
  let bytes = 0;
  let datum: number | undefined;
  let skipping = false; // dit bericht is te groot: overslaan tot het volgende, de rest van je archief gaat gewoon mee
  const drop = () => { if (!skipping) { const kop = Buffer.concat(current.slice(0, 200)).toString("utf8"); skipping = true; current = []; bytes = 0; tooLarge(kop); } };

  const flush = function* () {
    if (current.length) {
      let msg = Buffer.concat(current);
      // mboxrd: ">From " aan het begin van een regel was geëscaped.
      if (msg.includes("\n>From ") || msg.includes("\n>>")) msg = Buffer.from(msg.toString("latin1").replace(/^>(>*From )/gm, "$1"), "latin1");
      yield { raw: msg, datum };
    }
    current = [];
    bytes = 0;
  };

  for await (const chunk of typeof bron === "string" ? fs.createReadStream(bron, { highWaterMark: 1 << 20 }) : bron) {
    let buf: Buffer = leftover.length ? Buffer.concat([leftover, chunk as Buffer]) : (chunk as Buffer);
    let pos = 0;
    let nl: number;
    while ((nl = buf.indexOf(10, pos)) !== -1) {
      const line = buf.subarray(pos, nl + 1);
      if (line[0] === 0x46 /* F */ && fromLine.test(line.toString("latin1").trimEnd())) {
        yield* flush();
        started = true; skipping = false; datum = datumVanRegel(line.toString("latin1"));
      } else if (started && !skipping) {
        bytes += line.length;
        if (bytes > config.maxMessageBytes) drop();
        else current.push(line);
      }
      pos = nl + 1;
    }
    leftover = buf.subarray(pos);
    if (started && bytes + leftover.length > config.maxMessageBytes) drop();
    if (leftover.length > config.maxMessageBytes) throw new Error("Dit is geen mbox-bestand");
  }
  if (leftover.length && started && !skipping) current.push(leftover);
  yield* flush();
}

/** Hoe je een bericht herkent dat niet mee kon. */
export function noemBericht(kop: string): string {
  const veld = (naam: string) => decodeWords(new RegExp(`^${naam}:[ \\t]*(.*(?:\\r?\\n[ \\t]+.*)*)`, "im").exec(kop)?.[1].replace(/\r?\n[ \t]+/g, " ") ?? "").trim().slice(0, 80);
  return `Mail "${veld("Subject")}" van ${veld("From") || "onbekend"}${veld("Date") ? `, ${veld("Date")}` : ""}`;
}

export async function importGmailMbox(bron: string | AsyncIterable<Buffer>, onProgress?: (n: { done: number; added: number; skipped: number; failed: number }) => void, userId = OWNER_ID, cancelled = () => false, mapnaam?: string, mislukt: (wat: string) => void = () => {}) {
  const stats = { done: 0, added: 0, skipped: 0, failed: 0 };
  for await (const { raw, datum } of readMbox(bron, (kop) => { stats.failed++; stats.done++; mislukt(`${noemBericht(kop)}: te groot`); })) {
    if (cancelled()) throw new Error("IMPORT_CANCELLED");
    await adem(cancelled); if (cancelled()) throw new Error("IMPORT_CANCELLED");
    try {
      const id = await storeRawMessage(raw, { ...gmailLabelsToOptions(raw, mapnaam), userId, datum, oud: true });
      id ? stats.added++ : stats.skipped++;
    } catch (e) {
      // Schijf vol, limiet bereikt of een andere server aan het werk: stoppen en later verder, anders ontbreekt de rest stil.
      if (stoptImport(e)) throw e;
      stats.failed++; mislukt(`${noemBericht(raw.subarray(0, 64 * 1024).toString("utf8"))}: ${(e as Error).message.slice(0, 120)}`);
    }
    stats.done++;
    if (onProgress && stats.done % 50 === 0) onProgress(stats);
  }
  return stats;
}
