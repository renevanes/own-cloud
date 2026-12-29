import { vertaalBericht } from "../../taal/berichten.js";
import { taalVoor } from "../../taal/gebruiker.js";
import { mailOpSlot } from "../../virus/stand.js";
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { db } from "../../db.js";
import { plat } from "../../plat.js";
import { config } from "../../config.js";
import { runtime } from "../../cluster/runtime.js";
import { isNotLeader } from "../../cluster/fence.js";
import { leesLokaal } from "../../blobs.js";
import { geblokkeerd, strafpunt } from "../../security/blokkade.js";
import { perBezoeker } from "../../security/verbindingen.js";
import { checkRateLimit } from "../../security/rateLimit.js";
import { visitorKey } from "../../net.js";
import { mailLogin } from "../../security/appCredentials.js";
import { volgInlog } from "../../security/mailverbinding.js";
import { storeRawMessage } from "../store.js";
import { mailEvents } from "../events.js";
import { openVoordeur } from "../voordeur.js";
import { MAILBOXES, mailboxByName, syncMailbox, flagsOf, setFlags, moveMessages, expungeMessages, mailboxStatus, type Row } from "./mailbox.js";
import { parseMime, parseHeaders, findPart, lineCount, type Part } from "./mime.js";

/**
 * IMAP-server (IMAP4rev1, RFC 3501, met IDLE, MOVE, UIDPLUS, SPECIAL-USE, LITERAL+) zodat Thunderbird,
 * Apple Mail, Outlook en K-9/FairEmail je mail kunnen lezen. Inloggen kan alleen met een app-wachtwoord
 * met het recht "mail". Alleen versleuteld (poort 993), behalve in tests.
 */

export const IMAP_FEATURE = "imap-v1";
const CAPS = "IMAP4rev1 SASL-IR AUTH=PLAIN AUTH=LOGIN ID IDLE MOVE UIDPLUS UNSELECT NAMESPACE SPECIAL-USE LITERAL+ CHILDREN ENABLE";
const MAX_LINE = 64 * 1024;
const PERMANENT = ["\\Answered", "\\Flagged", "\\Deleted", "\\Seen", "\\Draft"];

type Token = string | Buffer | Token[] | null;
class ImapError extends Error { constructor(public kind: "NO" | "BAD", message: string, public code?: string) { super(message); } }
const no = (msg: string, code?: string) => new ImapError("NO", msg, code);
const bad = (msg: string) => new ImapError("BAD", msg);

// ── Lezen van opdrachten ──────────────────────────────────────────────────────

/** Splitst een opdracht in tokens. Letterlijke blokken ({n}) zijn al vervangen door \0index\0. */
export function tokenize(text: string, literals: Buffer[]): Token[] {
  let i = 0;
  const list = (close: string | null): Token[] => {
    const out: Token[] = [];
    while (i < text.length) {
      const c = text[i];
      if (c === " ") { i++; continue; }
      if (close && c === close) { i++; return out; }
      if (c === "(") { i++; out.push(list(")")); continue; }
      if (c === '"') {
        let s = ""; i++;
        while (i < text.length && text[i] !== '"') { if (text[i] === "\\") i++; s += text[i++] ?? ""; }
        if (text[i] !== '"') throw bad("Aanhalingsteken niet gesloten");
        i++; out.push(s); continue;
      }
      if (c === "\0") { const end = text.indexOf("\0", i + 1); out.push(literals[Number(text.slice(i + 1, end))]); i = end + 1; continue; }
      if (c === ")") throw bad("Haakje niet geopend");
      let s = "", depth = 0;
      while (i < text.length) {
        const d = text[i];
        if (d === "[") depth++;
        if (d === "]") depth--;
        if (depth <= 0 && (d === " " || d === "(" || d === ")")) {
          // BODY[...] mag gevolgd worden door (…) binnen de haken, daarbuiten eindigt het woord.
          break;
        }
        s += d; i++;
      }
      out.push(s.toUpperCase() === "NIL" ? null : s);
    }
    if (close) throw bad("Haakje niet gesloten");
    return out;
  };
  return list(null);
}

const str = (t: Token | undefined, what = "waarde"): string => {
  if (typeof t === "string") return t;
  if (Buffer.isBuffer(t)) return t.toString("utf8");
  throw bad(`Verwacht: ${what}`);
};

// ── Schrijven van antwoorden ─────────────────────────────────────────────────

/** Een string zoals IMAP hem wil: NIL, "tekst" of een letterlijk blok bij regelovergangen/8 bits. */
function q(s: string | null | undefined): string {
  if (s === null || s === undefined) return "NIL";
  s = s.replaceAll("\0", ""); // mag niet in een antwoord, en hieronder is het onze eigen markering
  if (/[\r\n]/.test(s) || /[^\x20-\x7e]/.test(s)) { const b = Buffer.from(s, "utf8"); return `{${b.length}}\r\n${b.toString("latin1")}`; }
  return `"${s.replace(/[\\"]/g, (m) => "\\" + m)}"`;
}

/** Niet-ASCII namen en onderwerpen in ENVELOPE als MIME-woord, zodat elk mailprogramma ze kan lezen. */
function word(s: string | null | undefined): string {
  if (!s) return "NIL";
  return /[^\x20-\x7e]/.test(s) ? q(`=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`) : q(s);
}

function imapDate(ms: number) {
  const d = new Date(ms), m = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[d.getUTCMonth()];
  const p = (n: number) => String(n).padStart(2, "0");
  return `"${p(d.getUTCDate())}-${m}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000"`;
}

function parseImapDate(s: string): number {
  const m = /^"?(\d{1,2})-([A-Za-z]{3})-(\d{4})(?: (\d\d):(\d\d):(\d\d) ([+-])(\d\d)(\d\d))?"?$/.exec(s.trim());
  if (!m) throw bad("Ongeldige datum");
  const mon = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf(m[2].toLowerCase());
  if (mon < 0) throw bad("Ongeldige datum");
  const base = Date.UTC(Number(m[3]), mon, Number(m[1]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
  const off = m[7] ? (Number(m[8]) * 60 + Number(m[9])) * (m[7] === "+" ? 1 : -1) : 0;
  return base - off * 60_000;
}

// ── Reeksen (1:5,7,9:*) ──────────────────────────────────────────────────────

function inSet(set: string, n: number, max: number): boolean {
  for (const part of set.split(",")) {
    const [a, b] = part.split(":");
    const lo = a === "*" ? max : Number(a), hi = b === undefined ? lo : b === "*" ? max : Number(b);
    if (!Number.isInteger(lo) || !Number.isInteger(hi)) throw bad("Ongeldige reeks");
    if (n >= Math.min(lo, hi) && n <= Math.max(lo, hi)) return true;
  }
  return false;
}
const isSet = (s: string) => /^(\d+|\*)(:(\d+|\*))?(,(\d+|\*)(:(\d+|\*))?)*$/.test(s);

/** Compacte reeks voor COPYUID/APPENDUID. */
function compact(nums: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < nums.length; i++) {
    let j = i; while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    out.push(j > i ? `${nums[i]}:${nums[j]}` : String(nums[i])); i = j;
  }
  return out.join(",");
}

// ── Berichten lezen ──────────────────────────────────────────────────────────

interface Loaded { raw: Buffer; root: Part }

async function loadRaw(userId: number, r: Row): Promise<Loaded> {
  let raw: Buffer | null = null; const slot = mailOpSlot(r.id);
  if (r.raw_path && !slot) raw = await leesLokaal(r.raw_path, { stil: true });
  if (!raw) {
    // Geen origineel meer (oude import), of een bijlage die op slot staat: maak een eenvoudig tekstbericht uit wat we wel weten.
    const m = db.prepare("SELECT message_id, from_addr, from_name, subject, body_text, date FROM messages WHERE id=? AND user_id=?").get(r.id, userId) as any;
    const enc = (s: string) => /[^\x20-\x7e]/.test(s) ? `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=` : s;
    raw = Buffer.from([
      `From: ${m?.from_name ? enc(m.from_name) + " " : ""}<${m?.from_addr ?? "onbekend@invalid"}>`,
      `Subject: ${enc(m?.subject ?? "")}`, `Date: ${new Date(m?.date ?? Date.now()).toUTCString()}`,
      `Message-ID: ${m?.message_id ?? `<${r.id}@eigen-cloud>`}`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: base64", "", Buffer.from((slot ? `${vertaalBericht(taalVoor(userId), slot)} ${vertaalBericht(taalVoor(userId), "Je vindt het in Eigen Cloud bij de virusscanner.")}\r\n\r\n` : "") + (m?.body_text ?? "")).toString("base64").replace(/.{76}/g, "$&\r\n"), "",
    ].join("\r\n"));
  }
  return { raw, root: parseMime(raw) };
}

function headerValue(p: Part, name: string) { return p.headers.find((h) => h.name === name)?.value ?? null; }

function addressList(json: string | null): string {
  let list: { name: string; address: string }[] = [];
  try { list = JSON.parse(json ?? "[]"); } catch { /* leeg */ }
  if (!list.length) return "NIL";
  return "(" + list.map((a) => { const [local, domain] = (a.address ?? "").split("@"); return `(${word(a.name || null)} NIL ${q(local || null)} ${q(domain || null)})`; }).join("") + ")";
}

function envelope(userId: number, r: Row, root: Part): string {
  const m = db.prepare("SELECT message_id, from_addr, from_name, to_addrs, cc_addrs, subject FROM messages WHERE id=? AND user_id=?").get(r.id, userId) as any;
  const from = m?.from_addr ? addressList(JSON.stringify([{ name: m.from_name, address: m.from_addr }])) : "NIL";
  const subject = headerValue(root, "subject");
  return `(${q(headerValue(root, "date"))} ${subject !== null ? q(subject) : word(m?.subject)} ${from} ${from} ${from} ${addressList(m?.to_addrs)} ${addressList(m?.cc_addrs)} NIL ${q(headerValue(root, "in-reply-to"))} ${q(m?.message_id ?? headerValue(root, "message-id"))})`;
}

function paramList(p: Record<string, string>): string {
  const e = Object.entries(p);
  return e.length ? "(" + e.map(([k, v]) => `${q(k.toUpperCase())} ${q(v)}`).join(" ") + ")" : "NIL";
}

function structure(raw: Buffer, p: Part, extended: boolean): string {
  if (p.children.length) {
    const kids = p.children.map((c) => structure(raw, c, extended)).join("");
    if (!extended) return `(${kids} ${q(p.subtype.toUpperCase())})`;
    const { boundary: _b, ...rest } = p.params;
    return `(${kids} ${q(p.subtype.toUpperCase())} ${paramList({ boundary: p.params.boundary ?? "", ...rest })} ${disposition(p)} NIL NIL)`;
  }
  const enc = (headerValue(p, "content-transfer-encoding") ?? "7BIT").toUpperCase();
  const size = p.end - p.bodyStart;
  let s = `(${q(p.type.toUpperCase())} ${q(p.subtype.toUpperCase())} ${paramList(p.params)} ${q(headerValue(p, "content-id"))} ${q(headerValue(p, "content-description"))} ${q(enc)} ${size}`;
  if (p.type === "text") s += ` ${lineCount(raw, p.bodyStart, p.end)}`;
  if (p.message) s += ` ${messageEnvelope(p.message)} ${structure(raw, p.message, extended)} ${lineCount(raw, p.bodyStart, p.end)}`;
  if (extended) s += ` ${q(headerValue(p, "content-md5"))} ${disposition(p)} NIL NIL`;
  return s + ")";
}

/** De adressen in een kopregel, geknipt op de komma's buiten aanhalingstekens. In één keer van voor naar achter: een vreemde regel houdt niets op. */
function losseAdressen(v: string): string[] {
  const uit: string[] = []; let van = 0, dicht = false;
  for (let i = 0; i <= v.length && uit.length < 1000; i++) {
    if (v[i] === '"') dicht = !dicht;
    if (i === v.length || (v[i] === "," && !dicht)) { const x = v.slice(van, i).trim(); if (x) uit.push(x); van = i + 1; }
  }
  return uit;
}

/** ENVELOPE van een ingesloten bericht (uit de kopregels, zonder database). */
function messageEnvelope(p: Part): string {
  const addr = (name: string) => {
    const v = headerValue(p, name); if (!v) return "NIL";
    const list = losseAdressen(v).map((x) => {
      const p = x.endsWith(">") ? x.lastIndexOf("<") : -1, address = (p < 0 ? x : x.slice(p + 1, -1)).trim(), name = p < 0 ? "" : x.slice(0, p).trim().replace(/^"|"$/g, "");
      const [local, domain] = address.split("@"); return `(${q(name || null)} NIL ${q(local || null)} ${q(domain || null)})`;
    });
    return list.length ? `(${list.join("")})` : "NIL";
  };
  const from = addr("from");
  return `(${q(headerValue(p, "date"))} ${q(headerValue(p, "subject"))} ${from} ${headerValue(p, "sender") ? addr("sender") : from} ${headerValue(p, "reply-to") ? addr("reply-to") : from} ${addr("to")} ${addr("cc")} ${addr("bcc")} ${q(headerValue(p, "in-reply-to"))} ${q(headerValue(p, "message-id"))})`;
}

function disposition(p: Part): string {
  const v = headerValue(p, "content-disposition"); if (!v) return "NIL";
  const [kind, ...rest] = v.split(";");
  const params: Record<string, string> = {};
  for (const x of rest) { const eq = x.indexOf("="); if (eq > 0) params[x.slice(0, eq).trim().toLowerCase()] = x.slice(eq + 1).trim().replace(/^"|"$/g, ""); }
  return `(${q(kind.trim().toUpperCase())} ${paramList(params)})`;
}

/** Knipt BODY[section] uit het bericht. */
function section(l: Loaded, spec: string): Buffer {
  const m = /^((?:\d+\.)*\d+)?\.?(HEADER\.FIELDS\.NOT|HEADER\.FIELDS|HEADER|TEXT|MIME)?(?: ?\((.*)\))?$/i.exec(spec.trim());
  if (!m) throw bad("Onbekend deel");
  const path = m[1] ? m[1].split(".").map(Number) : [];
  const kind = (m[2] ?? "").toUpperCase();
  let p: Part | null = path.length ? findPart(l.root, path) : l.root;
  if (!p) return Buffer.alloc(0);
  if (!kind) return path.length ? l.raw.subarray(p.bodyStart, p.end) : l.raw;
  if (kind === "MIME") return l.raw.subarray(p.start, p.bodyStart);
  if (path.length && p.message) p = p.message;
  if (kind === "TEXT") return l.raw.subarray(p.bodyStart, p.end);
  const head = l.raw.subarray(p.start, p.bodyStart);
  if (kind === "HEADER") return head;
  const names = new Set((m[3] ?? "").split(/\s+/).filter(Boolean).map((n) => n.replace(/^"|"$/g, "").toLowerCase()));
  const keep = kind === "HEADER.FIELDS";
  const lines = parseHeaders(head.toString("latin1")).filter((h) => names.has(h.name) === keep).map((h) => h.raw.endsWith("\n") ? h.raw : h.raw + "\r\n");
  return Buffer.from(lines.join("") + "\r\n", "latin1");
}

// ── De verbinding ────────────────────────────────────────────────────────────

interface Selected { name: string; folder: string; readOnly: boolean; uidvalidity: number; rows: Row[] }

class Session {
  user: number | null = null;
  /** De mens die inlogde; bij een gedeeld postvak een ander nummer dan `user`. */
  person: number | null = null;
  magNog: () => boolean = () => false;
  sel: Selected | null = null;
  buf: Buffer = Buffer.alloc(0);
  parts: string[] = []; literals: Buffer[] = []; need = 0; total = 0;
  busy = false; queue: { text: string; literals: Buffer[] }[] = [];
  idle: { tag: string; timer: NodeJS.Timeout; off: () => void } | null = null;
  saslTag: { tag: string; mech: string; step?: string; login?: string } | null = null;
  timer: NodeJS.Timeout | null = null;
  closed = false;

  constructor(private sock: net.Socket, private ip: string) {
    sock.on("data", (d: Buffer) => this.onData(d));
    sock.on("error", () => this.close());
    sock.on("close", () => this.close());
    this.send(`* OK [CAPABILITY ${CAPS}] Eigen Cloud IMAP klaar`);
    this.touch();
  }

  touch() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.send("* BYE Te lang niets gedaan"); this.sock.end(); }, this.user ? 31 * 60_000 : 60_000);
    this.timer.unref();
  }

  send(line: string) { if (!this.closed) this.sock.write(line + "\r\n", "latin1"); }
  write(b: Buffer) { if (!this.closed) this.sock.write(b); }

  close() {
    if (this.closed) return; this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.idle) { clearInterval(this.idle.timer); this.idle.off(); }
    this.sock.destroy();
  }

  onData(d: Buffer) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    while (!this.closed) {
      if (this.need) {
        if (this.buf.length < this.need) return;
        this.literals.push(this.buf.subarray(0, this.need));
        this.parts.push(`\0${this.literals.length - 1}\0`);
        this.buf = this.buf.subarray(this.need); this.need = 0;
        continue;
      }
      const nl = this.buf.indexOf(10);
      if (nl < 0) { if (this.buf.length > MAX_LINE) { this.send("* BYE Regel te lang"); this.close(); } return; }
      const line = this.buf.subarray(0, nl).toString("utf8").replace(/\r$/, "");
      this.buf = this.buf.subarray(nl + 1);
      if (line.includes("\0")) { this.send("* BAD Ongeldig teken"); this.parts = []; this.literals = []; continue; }
      const lit = /\{(\d+)(\+)?\}$/.exec(line);
      if (lit) {
        const n = Number(lit[1]);
        this.total += n;
        const limit = this.user ? config.maxMessageBytes : 8192;
        if (n > limit || this.total > limit + MAX_LINE) {
          this.send(`${line.split(" ")[0]} NO [TOOBIG] Te groot`);
          if (lit[2]) { this.send("* BYE Te groot"); this.close(); return; }
          this.parts = []; this.literals = []; this.total = 0; continue;
        }
        this.parts.push(line.slice(0, lit.index));
        this.need = n;
        if (!lit[2]) this.send("+ Ga door");
        if (n === 0) { this.literals.push(Buffer.alloc(0)); this.parts.push(`\0${this.literals.length - 1}\0`); }
        continue;
      }
      this.parts.push(line);
      const text = this.parts.join(""), literals = this.literals;
      this.parts = []; this.literals = []; this.total = 0;
      // Een mailprogramma stuurt er soms een paar vooruit; wie er veel meer stuurt, vult alleen het geheugen.
      if (this.queue.length >= (this.user === null ? 20 : 5000)) { this.send("* BYE Te veel opdrachten tegelijk"); this.close(); return; }
      this.queue.push({ text, literals });
      void this.pump();
    }
  }

  async pump() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length && !this.closed) {
        const { text, literals } = this.queue.shift()!;
        this.touch();
        await this.line(text, literals);
      }
    } finally { this.busy = false; }
  }

  async line(text: string, literals: Buffer[]) {
    if (this.idle) {
      if (text.trim().toUpperCase() === "DONE") { const t = this.idle.tag; clearInterval(this.idle.timer); this.idle.off(); this.idle = null; this.send(`${t} OK IDLE klaar`); }
      else this.send("* BAD Verwacht DONE");
      return;
    }
    if (this.saslTag) { await this.saslStep(text.trim()); return; }
    const sp = text.indexOf(" ");
    const tag = sp > 0 ? text.slice(0, sp) : text;
    if (!tag || /[\s(){%*"\\]/.test(tag) || sp < 0) { this.send("* BAD Ongeldige opdracht"); return; }
    let rest = text.slice(sp + 1);
    const sp2 = rest.indexOf(" ");
    let cmd = (sp2 < 0 ? rest : rest.slice(0, sp2)).toUpperCase();
    rest = sp2 < 0 ? "" : rest.slice(sp2 + 1);
    let uid = false;
    if (cmd === "UID") {
      uid = true; const sp3 = rest.indexOf(" ");
      cmd = (sp3 < 0 ? rest : rest.slice(0, sp3)).toUpperCase(); rest = sp3 < 0 ? "" : rest.slice(sp3 + 1);
    }
    try {
      const args = tokenize(rest, literals);
      const done = await this.run(tag, cmd, args, uid);
      if (done !== null) this.send(`${tag} OK ${done}`);
    } catch (e) {
      if (e instanceof ImapError) this.send(`${tag} ${e.kind} ${e.code ? `[${e.code}] ` : ""}${e.message}`);
      else if (isNotLeader(e)) { this.send(`${tag} NO [UNAVAILABLE] Even niet beschikbaar, probeer het zo opnieuw`); }
      else if ((e as { statusCode?: number }).statusCode === 423) this.send(`${tag} NO [CANNOT] ${(e as Error).message}`); // ligt vast (src/bewaartermijn)
      else { console.error("IMAP:", (e as Error).message); this.send(`${tag} NO [SERVERBUG] Er ging iets mis`); }
    }
  }

  /** Uit een gedeeld postvak gehaald, app-wachtwoord ingetrokken of overal uitgelogd: dan ook een openstaande verbinding meteen niet meer. */
  get allowed() { return this.user === null || this.magNog(); }
  needAuth() {
    if (this.user === null) throw bad("Log eerst in");
    if (!this.allowed) { this.closed = true; this.send("* BYE Je hebt geen toegang meer tot dit postvak"); this.sock.end(); throw no("Geen toegang meer"); }
  }
  needSel() { this.needAuth(); if (!this.sel) throw bad("Kies eerst een map"); return this.sel; }

  async run(tag: string, cmd: string, a: Token[], uid: boolean): Promise<string | null> {
    if (uid && !["FETCH", "SEARCH", "STORE", "COPY", "MOVE", "EXPUNGE"].includes(cmd)) throw bad("Onbekende UID-opdracht");
    switch (cmd) {
      case "CAPABILITY": this.send(`* CAPABILITY ${CAPS}`); return "CAPABILITY klaar";
      case "NOOP": case "CHECK": if (this.user !== null) this.needAuth(); if (this.sel) this.refresh(true); return `${cmd} klaar`;
      case "LOGOUT": this.send("* BYE Tot ziens"); this.send(`${tag} OK LOGOUT klaar`); this.sock.end(); this.closed = true; return null;
      case "ID": this.send(`* ID ("name" "Eigen Cloud")`); return "ID klaar";
      case "ENABLE": this.needAuth(); this.send("* ENABLED"); return "ENABLE klaar";
      case "STARTTLS": throw bad("Deze verbinding is al versleuteld");
      case "LOGIN": {
        if (this.user !== null) throw bad("Al ingelogd");
        await this.login(str(a[0], "gebruikersnaam"), str(a[1], "wachtwoord"));
        return `[CAPABILITY ${CAPS}] Ingelogd`;
      }
      case "AUTHENTICATE": {
        if (this.user !== null) throw bad("Al ingelogd");
        const mech = str(a[0], "methode").toUpperCase();
        if (mech !== "PLAIN" && mech !== "LOGIN") throw no("Alleen PLAIN en LOGIN");
        if (mech === "PLAIN" && typeof a[1] === "string") { await this.plain(a[1]); return `[CAPABILITY ${CAPS}] Ingelogd`; }
        this.saslTag = { tag, mech };
        this.send(mech === "LOGIN" ? `+ ${Buffer.from("Username:").toString("base64")}` : "+ ");
        return null;
      }
      case "NAMESPACE": this.needAuth(); this.send(`* NAMESPACE (("" "/")) NIL NIL`); return "NAMESPACE klaar";
      case "LIST": case "LSUB": return this.list(cmd, a);
      case "STATUS": {
        this.needAuth();
        const name = str(a[0], "map"), box = mailboxByName(name); if (!box) throw no("Deze map bestaat niet", "NONEXISTENT");
        const items = (Array.isArray(a[1]) ? a[1] : []).map((x) => str(x).toUpperCase());
        const s = mailboxStatus(this.user!, box.folder), out: string[] = [];
        for (const it of items) {
          if (it === "MESSAGES") out.push(`MESSAGES ${s.messages}`);
          else if (it === "RECENT") out.push("RECENT 0");
          else if (it === "UIDNEXT") out.push(`UIDNEXT ${s.uidnext}`);
          else if (it === "UIDVALIDITY") out.push(`UIDVALIDITY ${s.uidvalidity}`);
          else if (it === "UNSEEN") out.push(`UNSEEN ${s.unseen}`);
        }
        this.send(`* STATUS ${q(box.name)} (${out.join(" ")})`);
        return "STATUS klaar";
      }
      case "SELECT": case "EXAMINE": {
        this.needAuth(); this.sel = null;
        const box = mailboxByName(str(a[0], "map")); if (!box) throw no("Deze map bestaat niet", "NONEXISTENT");
        const { uidvalidity, uidnext, rows } = syncMailbox(this.user!, box.folder);
        this.sel = { name: box.name, folder: box.folder, readOnly: cmd === "EXAMINE", uidvalidity, rows };
        this.send(`* FLAGS (${PERMANENT.join(" ")})`);
        this.send(`* OK [PERMANENTFLAGS (${cmd === "EXAMINE" ? "" : PERMANENT.join(" ")})] Vlaggen`);
        this.send(`* ${rows.length} EXISTS`); this.send("* 0 RECENT");
        const unseen = rows.findIndex((r) => !r.is_read); if (unseen >= 0) this.send(`* OK [UNSEEN ${unseen + 1}] Eerste ongelezen`);
        this.send(`* OK [UIDVALIDITY ${uidvalidity}] UIDs`); this.send(`* OK [UIDNEXT ${uidnext}] Volgende UID`);
        return `[${cmd === "EXAMINE" ? "READ-ONLY" : "READ-WRITE"}] ${cmd} klaar`;
      }
      case "CREATE": case "DELETE": case "RENAME": this.needAuth(); throw no("Eigen mappen maken kan nog niet; gebruik Archief", "CANNOT");
      case "SUBSCRIBE": case "UNSUBSCRIBE": this.needAuth(); return `${cmd} klaar`;
      case "UNSELECT": this.needSel(); this.sel = null; return "UNSELECT klaar";
      case "CLOSE": {
        const s = this.needSel();
        if (!s.readOnly) { this.refresh(false); expungeMessages(this.user!, s.folder, s.rows.filter((r) => r.deleted).map((r) => r.id)); }
        this.sel = null; return "CLOSE klaar";
      }
      case "EXPUNGE": {
        const s = this.writable();
        this.refresh(false);
        const set = uid ? str(a[0], "reeks") : null;
        const max = s.rows.length ? s.rows[s.rows.length - 1].uid : 0;
        expungeMessages(this.user!, s.folder, s.rows.filter((r) => r.deleted && (!set || inSet(set, r.uid, max))).map((r) => r.id));
        this.refresh(true);
        return "EXPUNGE klaar";
      }
      case "IDLE": {
        this.needAuth();
        this.send("+ Wachten op nieuwe mail");
        const tick = () => { try { this.needAuth(); if (this.sel) this.refresh(true); } catch { /* volgende keer */ } };
        const onNew = (ids: number[]) => { if (ids.includes(this.user!)) setTimeout(tick, 200); };
        mailEvents.on("new", onNew);
        this.idle = { tag, timer: setInterval(tick, 15_000), off: () => mailEvents.off("new", onNew) };
        return null;
      }
      case "APPEND": return this.append(a);
      case "FETCH": return this.fetch(a, uid);
      case "STORE": return this.store(a, uid);
      case "SEARCH": return this.search(a, uid);
      case "COPY": case "MOVE": return this.move(cmd, a, uid);
      default: throw bad("Onbekende opdracht");
    }
  }

  writable() { const s = this.needSel(); if (s.readOnly) throw no("Map is alleen-lezen"); return s; }

  async login(user: string, pass: string) {
    try { checkRateLimit(`imap:${visitorKey(this.ip)}`, 20); }
    catch { await new Promise((r) => setTimeout(r, 1000)); throw no("Te veel pogingen, probeer het later", "AUTHENTICATIONFAILED"); }
    if (runtime.featureMissing(IMAP_FEATURE)) throw no("Mailprogramma's werken na de update van alle servers", "UNAVAILABLE");
    if (runtime.enabled && !runtime.isLeader()) throw no("Even niet beschikbaar, probeer het zo opnieuw", "UNAVAILABLE");
    const found = mailLogin(user, pass);
    if (!found) { strafpunt(this.ip, 1, `mail|${user}|${pass}`); await new Promise((r) => setTimeout(r, 500)); throw no("Gebruik je mailadres en een app-wachtwoord met recht op mail (Account → Beveiliging)", "AUTHENTICATIONFAILED"); }
    this.user = found.id; this.person = found.person; this.magNog = volgInlog(found.id, found.person); this.touch();
  }

  async plain(b64: string) {
    const parts = Buffer.from(b64, "base64").toString("utf8").split("\0");
    if (parts.length !== 3) throw bad("Ongeldige PLAIN-gegevens");
    await this.login(parts[1], parts[2]);
  }

  async saslStep(line: string) {
    const s = this.saslTag!;
    if (line === "*") { this.saslTag = null; this.send(`${s.tag} BAD Afgebroken`); return; }
    try {
      if (s.mech === "PLAIN") { this.saslTag = null; await this.plain(line); this.send(`${s.tag} OK [CAPABILITY ${CAPS}] Ingelogd`); return; }
      if (s.login === undefined) { s.login = Buffer.from(line, "base64").toString("utf8"); this.send(`+ ${Buffer.from("Password:").toString("base64")}`); return; }
      this.saslTag = null;
      await this.login(s.login, Buffer.from(line, "base64").toString("utf8"));
      this.send(`${s.tag} OK [CAPABILITY ${CAPS}] Ingelogd`);
    } catch (e) {
      this.saslTag = null;
      const err = e instanceof ImapError ? e : no("Inloggen mislukt");
      this.send(`${s.tag} ${err.kind} ${err.code ? `[${err.code}] ` : ""}${err.message}`);
    }
  }

  list(cmd: string, a: Token[]) {
    this.needAuth();
    let i = 0, specialOnly = false;
    if (Array.isArray(a[0])) { specialOnly = a[0].some((x) => typeof x === "string" && x.toUpperCase() === "SPECIAL-USE"); i = 1; }
    const ref = str(a[i] ?? "", "map"); const pattern = a[i + 1];
    const patterns = Array.isArray(pattern) ? pattern.map((p) => str(p)) : [str(pattern ?? "", "patroon")];
    if (patterns.length === 1 && patterns[0] === "") { this.send(`* ${cmd} (\\Noselect) "/" ""`); return `${cmd} klaar`; }
    for (const box of MAILBOXES) {
      if (specialOnly && !box.use) continue;
      const ok = patterns.some((p) => {
        const full = ref + p;
        const re = new RegExp("^" + full.split("").map((c) => c === "*" ? ".*" : c === "%" ? "[^/]*" : c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("") + "$", "i");
        return re.test(box.name);
      });
      if (ok) this.send(`* ${cmd} (\\HasNoChildren${box.use ? " " + box.use : ""}) "/" ${q(box.name)}`);
    }
    return `${cmd} klaar`;
  }

  /** Haalt wijzigingen op; met report=true meldt het ze ook (EXPUNGE/EXISTS/FETCH FLAGS). */
  refresh(report: boolean) {
    const s = this.sel!; const { rows } = syncMailbox(this.user!, s.folder);
    if (!report) { this.mergeWithoutReport(rows); return; }
    const fresh = new Map(rows.map((r) => [r.uid, r]));
    for (let i = s.rows.length - 1; i >= 0; i--) if (!fresh.has(s.rows[i].uid)) { this.send(`* ${i + 1} EXPUNGE`); s.rows.splice(i, 1); }
    s.rows.forEach((old, i) => {
      const now = fresh.get(old.uid)!;
      const before = flagsOf(old, s.folder).join(" "), after = flagsOf(now, s.folder).join(" ");
      s.rows[i] = now;
      if (before !== after) this.send(`* ${i + 1} FETCH (UID ${now.uid} FLAGS (${after}))`);
    });
    const last = s.rows.length ? s.rows[s.rows.length - 1].uid : 0;
    const added = rows.filter((r) => r.uid > last);
    if (added.length) { s.rows.push(...added); this.send(`* ${s.rows.length} EXISTS`); }
  }

  /** Zonder te melden: bestaande volgnummers blijven gelijk (verdwenen berichten blijven als lege plek staan). */
  mergeWithoutReport(rows: Row[]) {
    const s = this.sel!, fresh = new Map(rows.map((r) => [r.uid, r]));
    s.rows = s.rows.map((r) => fresh.get(r.uid) ?? r);
  }

  pick(set: string, uid: boolean): { seq: number; row: Row }[] {
    const s = this.needSel();
    if (!isSet(set)) throw bad("Ongeldige reeks");
    const max = uid ? (s.rows.length ? s.rows[s.rows.length - 1].uid : 0) : s.rows.length;
    const out: { seq: number; row: Row }[] = [];
    s.rows.forEach((row, i) => { if (inSet(set, uid ? row.uid : i + 1, max)) out.push({ seq: i + 1, row }); });
    return out;
  }

  exists(r: Row) { return !!db.prepare("SELECT 1 FROM messages WHERE id=? AND user_id=? AND folder=?").get(r.id, this.user!, this.sel!.folder); }

  async fetch(a: Token[], uid: boolean): Promise<string> {
    const s = this.needSel();
    if (uid) this.refresh(true); else this.refresh(false);
    const set = str(a[0], "reeks");
    let items: Token[] = Array.isArray(a[1]) ? a[1] : a.slice(1);
    const macro = typeof items[0] === "string" ? items[0].toUpperCase() : "";
    if (items.length === 1 && macro === "ALL") items = ["FLAGS", "INTERNALDATE", "RFC822.SIZE", "ENVELOPE"];
    else if (items.length === 1 && macro === "FAST") items = ["FLAGS", "INTERNALDATE", "RFC822.SIZE"];
    else if (items.length === 1 && macro === "FULL") items = ["FLAGS", "INTERNALDATE", "RFC822.SIZE", "ENVELOPE", "BODY"];
    const names = items.map((x) => str(x, "onderdeel"));
    const needsRaw = names.some((n) => /^(ENVELOPE|BODY|BODYSTRUCTURE|RFC822)/i.test(n) && !/^RFC822\.SIZE$/i.test(n));
    for (const { seq, row } of this.pick(set, uid)) {
      if (!this.exists(row)) continue;
      const out: (string | Buffer)[] = [];
      const loaded = needsRaw ? await loadRaw(this.user!, row) : null;
      let setSeen = false;
      const want = new Set(names.map((n) => n.toUpperCase()));
      if (uid) want.add("UID");
      const parts: string[] = [];
      const push = (s: string) => parts.push(s);
      if (want.has("UID")) push(`UID ${row.uid}`);
      for (const raw of names) {
        const n = raw.toUpperCase();
        if (n === "UID" || n === "FLAGS") continue;
        if (n === "INTERNALDATE") push(`INTERNALDATE ${imapDate(row.date)}`);
        else if (n === "RFC822.SIZE") push(`RFC822.SIZE ${loaded ? loaded.raw.length : row.size}`);
        else if (n === "ENVELOPE") push(`ENVELOPE ${envelope(this.user!, row, loaded!.root)}`);
        else if (n === "BODYSTRUCTURE") push(`BODYSTRUCTURE ${structure(loaded!.raw, loaded!.root, true)}`);
        else if (n === "BODY") push(`BODY ${structure(loaded!.raw, loaded!.root, false)}`);
        else if (n === "RFC822" || n === "RFC822.HEADER" || n === "RFC822.TEXT") {
          const data = n === "RFC822" ? loaded!.raw : section(loaded!, n === "RFC822.HEADER" ? "HEADER" : "TEXT");
          if (n !== "RFC822.HEADER") setSeen = true;
          push(`${n} {${data.length}}\r\n\0${out.length}\0`); out.push(data);
        } else {
          const m = /^BODY(\.PEEK)?\[(.*)\](?:<(\d+)(?:\.(\d+))?>)?$/i.exec(raw);
          if (!m) throw bad(`Onbekend onderdeel ${raw}`);
          let data = section(loaded!, m[2]);
          let label = `BODY[${m[2].toUpperCase()}]`;
          if (m[3] !== undefined) { const start = Number(m[3]); data = data.subarray(start, m[4] !== undefined ? start + Number(m[4]) : undefined); label += `<${start}>`; }
          if (!m[1]) setSeen = true;
          push(`${label} {${data.length}}\r\n\0${out.length}\0`); out.push(data);
        }
      }
      if (setSeen && !s.readOnly && !row.is_read) { db.prepare("UPDATE messages SET is_read=1 WHERE id=? AND user_id=?").run(row.id, this.user!); row.is_read = 1; want.add("FLAGS"); }
      if (want.has("FLAGS")) parts.splice(want.has("UID") ? 1 : 0, 0, `FLAGS (${flagsOf(row, s.folder).join(" ")})`);
      const line = `* ${seq} FETCH (${parts.join(" ")})`;
      // Letterlijke blokken op hun plek zetten.
      const chunks = line.split(/\0(\d+)\0/);
      const bufs: Buffer[] = [];
      chunks.forEach((c, i) => bufs.push(i % 2 ? out[Number(c)] as Buffer : Buffer.from(c, "latin1")));
      bufs.push(Buffer.from("\r\n"));
      this.write(Buffer.concat(bufs));
    }
    return `${uid ? "UID " : ""}FETCH klaar`;
  }

  store(a: Token[], uid: boolean): string {
    const s = this.writable();
    if (uid) this.refresh(true); else this.refresh(false);
    const set = str(a[0], "reeks"), op = str(a[1], "actie").toUpperCase();
    const m = /^([+-])?FLAGS(\.SILENT)?$/.exec(op); if (!m) throw bad("Onbekende STORE-actie");
    const given = (Array.isArray(a[2]) ? a[2] : a.slice(2)).map((x) => str(x).toLowerCase());
    for (const { seq, row } of this.pick(set, uid)) {
      if (!this.exists(row)) continue;
      const cur = new Set(flagsOf(row, s.folder).map((f) => f.toLowerCase()));
      const next = m[1] === "+" ? new Set([...cur, ...given]) : m[1] === "-" ? new Set([...cur].filter((f) => !given.includes(f))) : new Set(given);
      setFlags(this.user!, s.folder, row, next);
      if (!m[2] || uid) this.send(`* ${seq} FETCH (${uid ? `UID ${row.uid} ` : ""}FLAGS (${flagsOf(row, s.folder).join(" ")}))`);
    }
    return `${uid ? "UID " : ""}STORE klaar`;
  }

  async move(cmd: string, a: Token[], uid: boolean): Promise<string> {
    const s = this.writable();
    this.refresh(false);
    const set = str(a[0], "reeks"), box = mailboxByName(str(a[1], "map"));
    if (!box) throw no("Deze map bestaat niet", "TRYCREATE");
    const picked = this.pick(set, uid).filter((p) => this.exists(p.row));
    if (box.folder === s.folder || !picked.length) return `${cmd} klaar`;
    // Een bericht staat in de cloud in één map: kopiëren is daarom verplaatsen.
    const uids = moveMessages(this.user!, picked.map((p) => p.row.id), box.folder);
    const { uidvalidity } = syncMailbox(this.user!, box.folder);
    const src = picked.filter((p) => uids.has(p.row.id));
    const code = src.length ? `[COPYUID ${uidvalidity} ${compact(src.map((p) => p.row.uid))} ${compact(src.map((p) => uids.get(p.row.id)!))}] ` : "";
    if (cmd === "MOVE" && code) this.send(`* OK ${code}Verplaatst`);
    this.refresh(true);
    return cmd === "MOVE" ? "MOVE klaar" : `${code}COPY klaar`;
  }

  search(a: Token[], uid: boolean): string {
    const s = this.needSel();
    if (uid) this.refresh(true); else this.refresh(false);
    let args = a;
    if (typeof args[0] === "string" && args[0].toUpperCase() === "CHARSET") args = args.slice(2);
    const rows = s.rows.filter((r) => this.exists(r));
    const ids = rows.map((r) => r.id);
    const meta = new Map<number, any>();
    if (ids.length) {
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        for (const m of db.prepare(`SELECT id, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, message_id FROM messages WHERE id IN (${chunk.map(() => "?").join(",")})`).all(...chunk) as any[]) meta.set(m.id, m);
      }
    }
    const maxSeq = s.rows.length, maxUid = s.rows.length ? s.rows[s.rows.length - 1].uid : 0;
    const has = (x: unknown, needle: string) => plat(x).includes(plat(needle));
    const day = (ms: number) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
    const parse = (list: Token[], pos: { i: number }): ((r: Row, seq: number) => boolean) => {
      const t = list[pos.i++];
      if (Array.isArray(t)) { const inner = all(t); return inner; }
      const key = str(t, "zoekterm").toUpperCase();
      const val = () => str(list[pos.i++], "zoekwaarde");
      const m = (r: Row) => meta.get(r.id) ?? {};
      switch (key) {
        case "ALL": return () => true;
        case "SEEN": return (r) => !!r.is_read; case "UNSEEN": case "NEW": return (r) => !r.is_read;
        case "FLAGGED": return (r) => !!r.is_starred; case "UNFLAGGED": return (r) => !r.is_starred;
        case "DELETED": return (r) => !!r.deleted; case "UNDELETED": return (r) => !r.deleted;
        case "ANSWERED": return (r) => !!r.answered; case "UNANSWERED": return (r) => !r.answered;
        case "DRAFT": return () => s.folder === "drafts"; case "UNDRAFT": return () => s.folder !== "drafts";
        case "RECENT": return () => false; case "OLD": return () => true;
        case "KEYWORD": val(); return () => false; case "UNKEYWORD": val(); return () => true;
        case "UID": { const set = val(); return (r) => inSet(set, r.uid, maxUid); }
        case "SINCE": case "SENTSINCE": { const d = parseImapDate(val()); return (r) => day(r.date) >= d; }
        case "BEFORE": case "SENTBEFORE": { const d = parseImapDate(val()); return (r) => day(r.date) < d; }
        case "ON": case "SENTON": { const d = parseImapDate(val()); return (r) => day(r.date) === d; }
        case "LARGER": { const n = Number(val()); return (r) => r.size > n; }
        case "SMALLER": { const n = Number(val()); return (r) => r.size < n; }
        case "FROM": { const v = val(); return (r) => has(m(r).from_addr, v) || has(m(r).from_name, v); }
        case "TO": { const v = val(); return (r) => has(m(r).to_addrs, v); }
        case "CC": { const v = val(); return (r) => has(m(r).cc_addrs, v); }
        case "BCC": val(); return () => false;
        case "SUBJECT": { const v = val(); return (r) => has(m(r).subject, v); }
        case "BODY": { const v = val(); return (r) => has(m(r).body_text, v); }
        case "TEXT": { const v = val(); return (r) => ["subject", "body_text", "from_addr", "from_name", "to_addrs", "cc_addrs"].some((k) => has(m(r)[k], v)); }
        case "HEADER": {
          const name = val().toLowerCase(), v = val();
          const col = name === "message-id" ? "message_id" : name === "subject" ? "subject" : name === "from" ? "from_addr" : name === "to" ? "to_addrs" : name === "cc" ? "cc_addrs" : null;
          return (r) => col ? has(m(r)[col], v) : v === "";
        }
        case "NOT": { const f = parse(list, pos); return (r, q2) => !f(r, q2); }
        case "OR": { const f = parse(list, pos), g = parse(list, pos); return (r, q2) => f(r, q2) || g(r, q2); }
        default:
          if (isSet(key)) return (_r, seq) => inSet(key, seq, maxSeq);
          throw bad(`Onbekende zoekterm ${key}`);
      }
    };
    const all = (list: Token[]) => { const pos = { i: 0 }, fs: ((r: Row, seq: number) => boolean)[] = []; while (pos.i < list.length) fs.push(parse(list, pos)); return (r: Row, seq: number) => fs.every((f) => f(r, seq)); };
    const match = all(args.length ? args : ["ALL"]);
    const hits: number[] = [];
    s.rows.forEach((r, i) => { if (meta.has(r.id) && match(r, i + 1)) hits.push(uid ? r.uid : i + 1); });
    this.send(`* SEARCH${hits.length ? " " + hits.join(" ") : ""}`);
    return `${uid ? "UID " : ""}SEARCH klaar`;
  }

  async append(a: Token[]): Promise<string> {
    this.needAuth();
    const box = mailboxByName(str(a[0], "map")); if (!box) throw no("Deze map bestaat niet", "TRYCREATE");
    let i = 1, flags: string[] = [];
    if (Array.isArray(a[i])) { flags = (a[i] as Token[]).map((x) => str(x).toLowerCase()); i++; }
    if (typeof a[i] === "string") { parseImapDate(a[i] as string); i++; }
    const raw = a[i]; if (!Buffer.isBuffer(raw)) throw bad("Verwacht: bericht");
    if (!raw.length) throw no("Leeg bericht");
    const head = parseMime(raw);
    const messageId = head.headers.find((h) => h.name === "message-id")?.value;
    if (messageId && box.folder === "drafts") {
      // Een nieuwe versie van hetzelfde concept vervangt de oude.
      db.prepare("DELETE FROM messages WHERE user_id=? AND message_id=? AND folder='drafts'").run(this.user!, messageId);
    }
    let id = await storeRawMessage(Buffer.from(raw), { folder: box.folder, userId: this.user!, isRead: flags.includes("\\seen") || box.folder === "sent" || box.folder === "drafts", isStarred: flags.includes("\\flagged") });
    if (id === null && messageId) {
      // Bestond al (bijvoorbeeld al in Verzonden gezet bij het versturen).
      const known = db.prepare("SELECT id, folder FROM messages WHERE user_id=? AND message_id=?").get(this.user!, messageId) as { id: number; folder: string } | undefined;
      if (known?.folder === box.folder) id = known.id;
    }
    const { uidvalidity, rows } = syncMailbox(this.user!, box.folder);
    if (this.sel?.folder === box.folder) this.refresh(true);
    const row = rows.find((r) => r.id === id);
    return `${row ? `[APPENDUID ${uidvalidity} ${row.uid}] ` : ""}APPEND klaar`;
  }
}

// ── Starten ──────────────────────────────────────────────────────────────────

let tlsTimer: NodeJS.Timeout | null = null;

/** Start de IMAP-server. Zonder certificaat alleen als dat uitdrukkelijk mag (tests). */
export function startImapServer(opts: { port?: number; host?: string; insecureForTests?: boolean } = {}): net.Server | null {
  const port = opts.port ?? config.imapPort;
  // Van een verbinding die een andere server doorgaf (voordeur.ts) is het eigen adres dat van die server; hier staat van wie hij echt is.
  const echt = new Map<string, string>(), sleutel = (s: net.Socket) => `${s.remoteAddress}|${s.remotePort}`, ipVan = (s: net.Socket) => echt.get(sleutel(s)) ?? s.remoteAddress ?? "?";
  const handler = (sock: net.Socket) => { sock.setNoDelay(true); new Session(sock, ipVan(sock)); };
  let server: net.Server, voor: net.Server | null = null;
  if (opts.insecureForTests) server = net.createServer(handler);
  else {
    const certFile = process.env.TLS_CERT_FILE, keyFile = process.env.TLS_KEY_FILE;
    if (!certFile || !keyFile || !fs.existsSync(certFile) || !fs.existsSync(keyFile)) return null;
    const read = () => ({ cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) });
    const s = tls.createServer({ ...read(), minVersion: "TLSv1.2" }, handler);
    // Caddy vernieuwt het certificaat; twee keer per dag opnieuw inlezen.
    tlsTimer = setInterval(() => { try { s.setSecureContext({ ...read(), minVersion: "TLSv1.2" }); } catch { /* volgende keer */ } }, 12 * 3600_000); tlsTimer.unref();
    server = s;
    voor = openVoordeur({ poort: port, host: opts.host, naam: "IMAP-fout", binnen: (sock, ip) => {
      const k = sleutel(sock); echt.set(k, ip); sock.on("close", () => echt.delete(k));
      s.emit("connection", sock);
    } }).server;
  }
  let open = 0;
  const past = perBezoeker(40);
  server.on("connection", (sock: net.Socket) => { open++; sock.on("close", () => { open--; past.dicht(sock); }); const ip = ipVan(sock); if (open > 200 || geblokkeerd(ip) || !past.erbij(sock, ip)) sock.destroy(); });
  server.on("error", (e) => console.error("IMAP-fout:", e.message));
  const luistert = voor ?? server, klaar = () => console.log(`📬 IMAP luistert op poort ${port}`);
  if (voor) voor.on("listening", klaar); else server.listen(port, opts.host ?? "0.0.0.0", klaar);
  return luistert;
}
