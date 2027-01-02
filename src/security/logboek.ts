import crypto from "node:crypto";
import net from "node:net";
import { config } from "../config.js";
import { db } from "../db.js";
import { runtime } from "../cluster/runtime.js";
import { visitorKey } from "../net.js";
import { vertaalBericht } from "../taal/berichten.js";
import { appNaam } from "../inlogregels.js";
import { taalVoor } from "../taal/gebruiker.js";
import { streek } from "../taal/index.js";

/**
 * Beveiligingslogboek: wie er inlogde, wat er aan de beveiliging veranderde en welke pogingen mislukten. Iedereen ziet zijn
 * eigen regels. Een nieuw apparaat of een nieuw netwerk geeft ook een bericht in je eigen postvak en een melding ("veilig.nieuw",
 * src/meldingen). Dit logboek mag inloggen nooit tegenhouden: gaat het schrijven mis, dan gaat de rest gewoon door.
 */
export const VEILIG_FEATURE = "veilig-v1";
export const KEEP_MS = 180 * 864e5;
/** Mislukte pogingen hebben hun eigen maximum: wie blijft proberen, duwt de belangrijke regels er niet uit. */
export const MAX_ROWS = 300, MAX_FAILED = 100;

/** Zo noemt het onderhoud van buitenaf zich (src/console/mijncloud.ts). De naam alleen bewijst niets, zie onderhoud.ts. */
export const ONDERHOUD = "Mijn cloud (GitHub)";

export type Soort = "login" | "nieuw" | "onderhoud" | "mislukt" | "geblokkeerd" | "wachtwoord" | "tweestap-aan" | "tweestap-uit" | "herstelcodes" | "passkey-bij" | "passkey-weg" | "telefoon-bij" | "telefoon-weg" | "telefoon-nee"
  | "app-bij" | "app-weg" | "sleutel-bij" | "sleutel-weg" | "uitgelogd" | "toestel-dicht" | "mail-open" | "mail-dicht" | "links-open" | "links-dicht" | "cloud-bij" | "cloud-weg" | "beheer-code" | "beheer-bij" | "server-bij" | "kastje-bij" | "kastje-rol" | "kastje-weg" | "scheids-bij" | "scheids-weg" | "opslagstem-aan" | "opslagstem-uit" | "server-herstart" | "server-groter" | "server-kleiner" | "resten-weg" | "sleutel-bekeken" | "bedrijf-bij" | "bedrijf-weg";
export interface Regel { id: string; at: number; soort: Soort; ip: string; apparaat: string; detail: string; aantal: number }

/** "Chrome op Windows" in plaats van de lange naam die een browser over zichzelf opgeeft. */
export function apparaat(ua: string | undefined): string {
  const s = String(ua ?? "").replace(/^Passkey · /, "").trim(), eigen = appNaam(s);
  if (eigen) return eigen.slice(0, 60);
  const os = /iPhone/.test(s) ? "iPhone" : /iPad/.test(s) ? "iPad" : /Android/.test(s) ? "Android" : /Windows/.test(s) ? "Windows" : /Mac OS X|Macintosh/.test(s) ? "Mac" : /CrOS/.test(s) ? "Chromebook" : /Linux/.test(s) ? "Linux" : "";
  const app = /Edg(e|A|iOS)?\//.test(s) ? "Edge" : /OPR\//.test(s) ? "Opera" : /SamsungBrowser/.test(s) ? "Samsung Internet" : /Firefox|FxiOS/.test(s) ? "Firefox" : /Chrome|CriOS/.test(s) ? "Chrome" : /Safari/.test(s) && os ? "Safari" : "";
  if (app) return os ? `${app} op ${os}` : app;
  // Geen browser: de naam zelf, bijvoorbeeld van onze eigen app.
  return s.replace(/[^\p{L}\p{N} .,()_/+-]/gu, "").slice(0, 60) || "Onbekend apparaat";
}

/** Het netwerk waar een adres bij hoort; een telefoon krijgt binnen hetzelfde netwerk vaak een ander adres. */
export function netwerk(ip: string): string {
  const v4 = ip.replace(/^::ffff:(?=\d+\.)/i, "");
  return net.isIPv4(v4) ? v4.split(".").slice(0, 2).join(".") : visitorKey(ip).split(":").slice(0, 3).join(":");
}

const uit = () => runtime.enabled && (!runtime.isLeader() || !!runtime.featuresBlocked() || runtime.featureMissing(VEILIG_FEATURE));

export function noteer(userId: number, soort: Soort, o: { ip?: string; ua?: string; detail?: string } = {}, now = Date.now()) {
  if (uit()) return;
  try {
    const ip = o.ip ?? "", naam = o.ua === undefined ? "" : apparaat(o.ua);
    // Mislukte pogingen vanaf één adres zijn per uur één regel, onderhoud is dat per dag.
    const samen = soort === "mislukt" ? `${userId}|${visitorKey(ip)}|${Math.floor(now / 3600e3)}` : soort === "onderhoud" ? `${userId}|onderhoud|${Math.floor(now / 864e5)}` : "";
    const id = samen ? crypto.createHash("sha256").update(samen).digest("hex").slice(0, 32) : crypto.randomBytes(16).toString("hex");
    db.transaction(() => {
      db.prepare(`INSERT INTO security_events (id,user_id,at,soort,ip,apparaat,detail,aantal) VALUES (?,?,?,?,?,?,?,1)
        ON CONFLICT(id) DO UPDATE SET at=excluded.at, aantal=aantal+1`).run(id, userId, now, soort, ip.slice(0, 64), naam, (o.detail ?? "").slice(0, 200));
      const mislukt = soort === "mislukt" ? "=" : "!=";
      db.prepare(`DELETE FROM security_events WHERE user_id=? AND soort${mislukt}'mislukt' AND (at<? OR id IN (SELECT id FROM security_events WHERE user_id=? AND soort${mislukt}'mislukt' ORDER BY at DESC, id LIMIT -1 OFFSET ?))`)
        .run(userId, now - KEEP_MS, userId, soort === "mislukt" ? MAX_FAILED : MAX_ROWS);
    })();
  } catch (e) { console.error("beveiligingslogboek:", (e as Error).message); }
}

export const regels = (userId: number, limit = 100) =>
  db.prepare("SELECT id,at,soort,ip,apparaat,detail,aantal FROM security_events WHERE user_id=? ORDER BY at DESC, id LIMIT ?").all(userId, limit) as Regel[];

/**
 * Er is ingelogd. Nieuw = dit soort apparaat of dit netwerk is nog nooit gezien bij deze gebruiker. Is er nog niets om mee
 * te vergelijken (het eerste apparaat), dan is er ook niets om voor te waarschuwen. `sessie` is de sessie die net gemaakt is.
 * Plekken en namen van onderhoud tellen niet als bekend: een datacentrum is geen plek waar jij inlogt.
 */
export function ingelogd(userId: number, o: { ip: string; ua?: string; sessie?: string; hoe?: string }, now = Date.now()) {
  if (uit()) return;
  for (const doe of bijElkeLogin) try { doe(userId, now); } catch (e) { console.error("na het inloggen:", (e as Error).message); }
  try {
    const naam = apparaat(o.ua), hier = netwerk(o.ip);
    const alle = db.prepare("SELECT ip,apparaat FROM security_events WHERE user_id=? AND soort IN ('login','nieuw')").all(userId) as { ip: string; apparaat: string }[], eerder = alle.filter((r) => r.apparaat !== ONDERHOUD);
    const sessies = db.prepare("SELECT label FROM auth_sessions WHERE user_id=? AND id!=? AND label!=?").pluck().all(userId, o.sessie ?? "", ONDERHOUD) as string[];
    const bekend = eerder.some((r) => r.apparaat === naam) || sessies.some((l) => apparaat(l) === naam);
    const anders = alle.length > 0 && !eerder.some((r) => netwerk(r.ip) === hier);
    const nieuw = (eerder.length > 0 || sessies.length > 0) && (!bekend || anders);
    noteer(userId, nieuw ? "nieuw" : "login", { ip: o.ip, ua: o.ua, detail: o.hoe }, now);
    if (nieuw) waarschuw(userId, bekend ? `Ingelogd vanaf een nieuwe plek: ${naam}` : `Nieuw apparaat ingelogd: ${naam}`, `Er is ingelogd op je cloud met ${naam}, vanaf het adres ${o.ip}.`, now);
  } catch (e) { console.error("beveiligingslogboek:", (e as Error).message); }
}

/** Wat er nog meer moet gebeuren als iemand inlogt (src/nabestaanden). */
const bijElkeLogin: ((userId: number, now: number) => void)[] = [];
export const bijInloggen = (doe: (userId: number, now: number) => void) => { bijElkeLogin.push(doe); };

/** Bericht in je eigen postvak, in je eigen taal. Gaat nooit naar buiten, ook niet als mail naar buiten open staat. True als het er staat. */
export async function inPostvak(userId: number, onderwerp: string, tekst: string): Promise<boolean> {
  try {
    const { getUser } = await import("../users.js"), { compose } = await import("../mail/send.js"), { storeRawMessage } = await import("../mail/store.js"), { mailEvents } = await import("../mail/events.js");
    const user = getUser(userId);
    if (uit() || !user?.address) return false;
    const taal = taalVoor(userId), zeg = (s: string) => vertaalBericht(taal, s);
    const raw = await compose({ to: [user.address], subject: zeg(onderwerp), text: `${zeg(tekst)}\n` } as never, `"Eigen Cloud" <beveiliging@${user.address.split("@")[1] ?? config.hostname}>`);
    if (!await storeRawMessage(raw, { folder: "inbox", userId, inbound: true })) return false;
    mailEvents.emit("new", [userId]); return true;
  } catch (e) { console.error("beveiligingsbericht:", (e as Error).message); return false; }
}

/** Er gebeurde iets met je beveiliging: in je postvak, en een melding. */
export function waarschuw(userId: number, onderwerp: string, wat: string, now = Date.now()) {
  if (uit()) return;
  const tijd = new Date(now).toLocaleString(streek(taalVoor(userId)), { timeZone: "Europe/Amsterdam", dateStyle: "full", timeStyle: "short" });
  void (async () => {
    const { meld } = await import("../meldingen/index.js");
    if (await inPostvak(userId, onderwerp, `${wat}\nTijd: ${tijd}\n\nWas jij dit? Dan hoef je niets te doen.\n\nWas jij dit niet? Open dan Instellingen, tik op je naam en open Beveiliging. Kies bij Toestellen "Overal uitloggen". Wijzig daarna je wachtwoord bij Account.`)) meld(userId, "veilig.nieuw", { titel: onderwerp, tekst: wat, link: "instellingen/veiligheid" }, now);
  })().catch((e) => console.error("beveiligingsbericht:", (e as Error).message));
}
