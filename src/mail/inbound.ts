import { storeRawMessage } from "./store.js";
import { OWNER_ID, recipientUser, wegwerpadres } from "../users.js";
import { telWegwerp } from "./wegwerp.js";
import { db } from "../db.js";
import { scanMail, placeMail } from "./filter.js";
import { checkSender, senderDetails } from "./afzender.js";
import { nieuweMail } from "../meldingen/mail.js";
import { replyAway, genuine } from "./away.js";
import { noteReply } from "../calendar/gasten.js";
import { mailEvents } from "./events.js";
import { bewaarOordeel } from "./spam/nieuw.js";
import { dicht } from "./spam/stand.js";
import { houdTegen } from "../gezin/kinderen.js";
import { bijWie } from "../groepen/post.js";
import { zonderVerslagen } from "../mailklaar/verslagen.js";
import crypto from "node:crypto";
import { runtime } from "../cluster/runtime.js";

/**
 * Inkomende mail per ontvanger in de juiste mailbox. De ontvangers uit de SMTP-envelop reizen mee als eerste regel
 * ("X-Eigen-Envelope-To: a@x, b@x") zodat ook mail die een volger tijdelijk bewaart (secundaire MX) bij de juiste
 * gebruiker aankomt. Die regel wordt er vóór het opslaan weer afgehaald. Zonder die regel (oudere server): eigenaar.
 */
export const ENVELOPE_HEADER = "X-Eigen-Envelope-To";

/** Van wie de verbinding kwam. Reist mee als tweede regel, zodat ook mail via een andere server op een echte afzender is na te kijken. */
export interface Verbinding { ip?: string; helo?: string; sender?: string }
const VAN_HEADER = "X-Eigen-Envelope-Via";

export function withEnvelope(raw: Buffer, recipients: string[], van?: Verbinding): Buffer {
  const clean = recipients.map((r) => r.replace(/[\r\n,]/g, "").trim()).filter(Boolean);
  return Buffer.concat([Buffer.from(`${ENVELOPE_HEADER}: ${clean.join(", ")}\r\n${van?.ip ? `${VAN_HEADER}: ${Buffer.from(JSON.stringify(van)).toString("base64url")}\r\n` : ""}`), raw]);
}

export function splitEnvelope(raw: Buffer): { raw: Buffer; recipients: string[] | null; van?: Verbinding } {
  const prefix = `${ENVELOPE_HEADER}: `;
  if (raw.subarray(0, prefix.length).toString("latin1") !== prefix) return { raw, recipients: null };
  const nl = raw.indexOf("\n");
  if (nl < 0) return { raw, recipients: null };
  const line = raw.subarray(prefix.length, nl).toString("utf8").replace(/\r$/, "");
  const recipients = line.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean), rest = raw.subarray(nl + 1), via = `${VAN_HEADER}: `, eind = rest.indexOf("\n");
  if (eind < 0 || rest.subarray(0, via.length).toString("latin1") !== via) return { raw: rest, recipients };
  let van: Verbinding | undefined;
  try { van = JSON.parse(Buffer.from(rest.subarray(via.length, eind).toString("latin1").trim(), "base64url").toString("utf8")) as Verbinding; } catch { /* dan zonder */ }
  return { raw: rest.subarray(eind + 1), recipients, van };
}

/** Bij wie komt mail voor deze ontvangers terecht (al aangenomen mail: nooit weggooien, desnoods bij de eigenaar). `door`: wie hem hier verstuurt. */
export function mailboxesFor(recipients: string[] | null, door?: number): number[] {
  if (!recipients?.length) return [OWNER_ID];
  const ids = new Set<number>();
  for (const r of recipients) {
    const id = recipientUser(r);
    if (id !== null) { for (const wie of bijWie(id, door)) ids.add(wie); continue; }
    // Tussen aannemen en opslaan uitgeschakeld: toch bewaren bij die gebruiker.
    const los = wegwerpadres(r.split("@")[0] ?? "");
    if (los) { ids.add(los.user_id); continue; }
    const local = r.split("@")[0]?.replace(/\+.*$/, "");
    const row = local ? (db.prepare("SELECT id FROM users WHERE localpart = ? AND status != 'removed'").get(local) as { id: number } | undefined) : undefined;
    ids.add(row?.id ?? OWNER_ID);
  }
  return [...ids];
}

/** Slaat een inkomend bericht op bij elke ontvanger. Geeft de nieuwe bericht-id's terug. */
export async function deliverInbound(input: Buffer, direct: Verbinding & { recipients?: string[]; local?: boolean; door?: number } = {}): Promise<number[]> {
  const { raw, recipients: alle, van } = splitEnvelope(input), connection = direct.ip || direct.local ? direct : { ...direct, ...van, recipients: direct.recipients ?? alle ?? undefined };
  const out: number[] = [];
  const [scan, sender] = await Promise.all([scanMail(raw, connection), checkSender(raw, connection)]);
  const recipients = await zonderVerslagen(raw, alle, connection, sender);
  if (alle?.length && !recipients?.length) return out; // het was alleen een verslag van een andere mailserver
  const details = [...scan.details, ...senderDetails(sender)];
  // Our first Received header changes on an SMTP retry; the sender's bytes provide the stable fallback identity.
  const firstLine = raw.indexOf("\n");
  const canonical = raw.subarray(0, Math.max(0, firstLine)).toString("utf8").startsWith("Received: from ") ? raw.subarray(firstLine + 1) : raw;
  const dedupKey = crypto.createHash("sha256").update(canonical).digest("hex");
  const notify: { userId: number; id: number }[] = [];
  const echt = (van: string) => (sender.status !== "ok" ? null : genuine(van, { sender, envelopeSender: connection.sender }));
  // Eén postvak dat vol is of hapert houdt de mail van de anderen niet tegen. Daarna hoort de afzender het wel: die probeert het opnieuw, en wie hem al heeft krijgt hem niet dubbel.
  let fout: unknown;
  for (const userId of mailboxesFor(recipients, direct.door)) try { await bewaarBij(userId); } catch (e) { fout ??= e; }
  if (out.length) telWegwerp(recipients);
  if (notify.length) { nieuweMail(notify); mailEvents.emit("new", notify.map((n) => n.userId)); }
  if (fout) throw fout;
  return out;

  async function bewaarBij(userId: number) {
    // Van iemand in deze cloud: daar hoeft geen filter tussen.
    const { oordeel, ...place } = await placeMail(raw, userId, scan, sender, connection.local ? undefined : { echt }), { folder } = place;
    if (await houdTegen(raw, userId, place, dedupKey)) return; // een kind, en een ouder moet nog ja zeggen
    const id = await storeRawMessage(raw, { ...place, userId, dedupKey, inbound: true });
    if (!id) return;
    if (folder === "inbox" && !place.isRead) notify.push({ userId, id });
    if (!runtime.featuresBlocked()) db.prepare("INSERT OR REPLACE INTO mail_security VALUES (?,?,?,?,?)").run(id, scan.status, scan.score, scan.action, JSON.stringify(details));
    if (oordeel && !dicht()) bewaarOordeel(id, userId, oordeel);
    out.push(id); mailEvents.emit("binnen", id, connection.local ? () => true : echt);
    // Het antwoord van een gast telt alleen als de afzender bewezen echt is; anders zou een ander namens hem kunnen antwoorden.
    if (folder !== "spam") await noteReply(raw, userId, (from) => genuine(from, { sender, envelopeSender: connection.sender, local: connection.local })).catch((e) => console.error("antwoord van gast:", (e as Error).message));
    // Een antwoord dat niet lukt mag het aannemen van mail nooit tegenhouden.
    if (folder === "inbox") await replyAway(raw, userId, { sender, envelopeSender: connection.sender, local: connection.local }).catch((e) => console.error("afwezigheidsbericht:", (e as Error).message));
  }
}
