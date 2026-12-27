/**
 * Mail waarvan het origineel of een bijlage op geen enkele server en in geen enkele opslag meer staat (cluster/kwijt.ts), opnieuw ophalen uit
 * het postvak waar hij vandaan kwam. Dat gebeurt als een server uitvalt tijdens het kopiëren van een postvak: de lijst met mail is dan al
 * bij de andere server, het bestand zelf nog niet. In het andere postvak verandert er niets.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { absData, blobWritten, relData } from "../blobs.js";
import { config, paths } from "../config.js";
import { db } from "../db.js";
import { zwaarRonde } from "../druk.js";
import { staatHier } from "../ingepakt.js";
import { fsyncFile } from "../work.js";
import { connectGmail, gmailConfig } from "../gmail/sync.js";
import { bronnen, connect, hasLogin, heleMappen } from "./kopie.js";
import { bracket } from "./ophalen.js";

const OPNIEUW = 6 * 3600e3, PER_KEER = 200, MAX_BYTES = 60 * 1024 * 1024;
const geprobeerd = new Map<string, number>();
interface Rij { id: number; message_id: string; size: number; date: number; raw_path: string | null }

const sha256 = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
function zet(abs: string, inhoud: Buffer) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.${crypto.randomBytes(4).toString("hex")}.part`;
  try { fs.writeFileSync(tmp, inhoud); fsyncFile(tmp); fs.renameSync(tmp, abs); } finally { fs.rmSync(tmp, { force: true }); }
  blobWritten(relData(abs));
}

/** Zet terug wat er van dit bericht ontbreekt en kwijt is. Geeft terug hoeveel bestanden er weer zijn. */
async function zetTerug(r: Rij, raw: Buffer, kwijt: Set<string>): Promise<number> {
  let n = 0;
  const m = await simpleParser(raw, { skipImageLinks: true, skipHtmlToText: true, skipTextToHtml: true });
  // Een bijlage telt alleen als hij precies hetzelfde is: zijn naam op de schijf is zijn inhoud.
  for (const att of m.attachments) {
    const hash = sha256(att.content), abs = path.join(paths.mailAttachments, hash.slice(0, 2), hash);
    if (kwijt.has(relData(abs)) && !staatHier(abs)) { zet(abs, att.content); n++; }
  }
  if (r.raw_path && kwijt.has(r.raw_path) && !staatHier(absData(r.raw_path))) {
    const hash = sha256(raw), abs = path.join(paths.mailRaw, hash.slice(0, 2), hash + ".eml"), rel = relData(abs);
    if (!staatHier(abs)) zet(abs, raw);
    // Hetzelfde bericht, maar het andere postvak geeft de tekens net anders door: dan is dit voortaan het origineel.
    if (rel !== r.raw_path) db.prepare("UPDATE messages SET raw_path = ?, size = ? WHERE id = ? AND raw_path = ?").run(rel, raw.length, r.id, r.raw_path);
    n++;
  }
  return n;
}

async function uit(client: ImapFlow, mappen: string[], over: Map<number, Rij>, kwijt: Set<string>): Promise<number> {
  let n = 0;
  for (const map of mappen) {
    if (!over.size) break;
    const lock = await client.getMailboxLock(map, { readOnly: true });
    try {
      for (const r of [...over.values()]) {
        const eigen = /^<incoming-.*@eigen-cloud>$/.test(r.message_id);
        // Zonder eigen nummer is een bericht alleen te vinden op zijn dag en zijn grootte.
        const vraag = eigen ? { since: new Date(r.date - 864e5), before: new Date(r.date + 2 * 864e5) }
          : client.capabilities.has("X-GM-EXT-1") ? { gmraw: `rfc822msgid:${r.message_id.replace(/^<|>$/g, "")}` } : { header: { "message-id": r.message_id } };
        const uids = (await client.search(vraag, { uid: true })) || [];
        if (!uids.length) continue;
        const goed: number[] = [];
        for await (const m of client.fetch(uids.join(","), { uid: true, size: true, envelope: true }, { uid: true }))
          if ((m.size ?? 0) <= MAX_BYTES && (eigen ? m.size === r.size && !m.envelope?.messageId : bracket(m.envelope?.messageId) === r.message_id)) goed.push(m.uid);
        for (const uid of goed) {
          const m = await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
          if (!m || !m.source || (eigen && r.message_id !== `<incoming-${sha256(m.source)}@eigen-cloud>`)) continue;
          const terug = await zetTerug(r, m.source, kwijt);
          if (terug) { n += terug; over.delete(r.id); break; }
        }
      }
    } finally { lock.release(); }
  }
  return n;
}

/** Zoekt deze bestanden in de postvakken die gekoppeld zijn. Wat er niet staat, wordt na een paar uur nog eens geprobeerd. */
export async function haalMailTerug(rels: string[], nu = Date.now()): Promise<number> {
  const zoek = db.prepare(`SELECT id, message_id, size, date, raw_path FROM messages WHERE raw_path = @rel
    UNION SELECT m.id, m.message_id, m.size, m.date, m.raw_path FROM attachments a JOIN messages m ON m.id = a.message_id WHERE a.path = @rel`);
  const aan = rels.filter((rel) => rel.startsWith("mail/") && !staatHier(path.join(config.dataDir, rel)) && nu - (geprobeerd.get(rel) ?? -Infinity) > OPNIEUW).slice(0, PER_KEER);
  if (!aan.length) return 0;
  const over = new Map<number, Rij>();
  for (const rel of aan) for (const r of zoek.all({ rel }) as Rij[]) if (r.message_id) over.set(r.id, r);
  if (!over.size) return 0;
  return (await zwaarRonde("gmail", async () => {
    for (const rel of aan) geprobeerd.set(rel, nu);
    const g = gmailConfig(), kwijt = new Set(aan);
    const deuren: { naam: string; open: () => Promise<ImapFlow>; provider: string }[] = [
      ...(g.mode !== "uit" && g.address && g.password ? [{ naam: g.address, open: () => connectGmail(g.address, g.password), provider: "gmail" }] : []),
      ...bronnen().filter(hasLogin).map((b) => ({ naam: b.id, open: () => connect(b), provider: b.provider })),
    ];
    let n = 0;
    for (const d of deuren) {
      if (!over.size) break;
      let client: ImapFlow | null = null;
      try {
        client = await d.open();
        n += await uit(client, heleMappen(d, await client.list()).map((f) => f.path), over, kwijt);
      } catch (e) {
        console.error("mail terughalen:", (e as Error).message); // het volgende postvak kan het nog hebben
      } finally { if (client) await client.logout().catch(() => client!.close()); }
    }
    return n;
  })) ?? 0;
}
