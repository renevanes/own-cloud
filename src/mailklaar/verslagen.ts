/**
 * Verslagen van andere mailservers (TLS-RPT, RFC 8460): hoe vaak mail naar jou over een veilige verbinding ging, en wat er misging. Grote
 * aanbieders zoals Google en Microsoft sturen er elke dag een, naar het adres uit je DNS (beleid.ts). Zo'n verslag is geen mail voor iemand: we
 * lezen het, bewaren de getallen en gooien het bericht weg.
 *
 * Iedereen kan iets naar dat adres sturen. Een verslag telt dus alleen als de afzender bewezen echt is, het over een domein van deze cloud gaat
 * en er niet te veel zijn. Al het andere volgt de gewone weg van mail. Er staat nooit in wie wie mailde.
 */
import crypto from "node:crypto";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { simpleParser } from "mailparser";
import { verslagDagen } from "../bewaren.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { checkSender, type SenderCheck } from "../mail/afzender.js";
import { keuze, STS_FEATURE, stsDomeinen, VERSLAG_NAAM } from "./beleid.js";

const uitpakken = promisify(zlib.gunzip) as (b: Buffer, o: zlib.ZlibOptions) => Promise<Buffer>;
const DAG = 864e5, MAX_MAIL = 4e6, MAX_JSON = 4e6, PER_DAG = 300;

export interface Fout { soort: string; server: string; keer: number }
export interface Verslag { id: string; domein: string; begin: number; eind: number; goed: number; mis: number; fouten: Fout[] }

const lijst = (v: unknown, max: number): Record<string, any>[] => (Array.isArray(v) ? v.slice(0, max).filter((x) => x && typeof x === "object") : []);
const tel = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(Math.floor(v), 1e9) : 0);
const naam = (v: unknown) => { const s = String(v ?? "").toLowerCase().replace(/\.$/, ""); return /^[a-z0-9.-]{1,253}$/.test(s) ? s : ""; };

/** Leest één verslag. Alleen wat over onze domeinen gaat; wat niet klopt laten we weg. */
export function leesVerslag(json: string, van: string, nu = Date.now()): Verslag[] {
  const v = JSON.parse(json) as Record<string, any>, ons = stsDomeinen(), begin = Date.parse(v?.["date-range"]?.["start-datetime"]), eind = Date.parse(v?.["date-range"]?.["end-datetime"]);
  if (!(begin > nu - 60 * DAG && eind >= begin && eind < nu + 2 * DAG)) return [];
  return lijst(v.policies, 50).flatMap((p) => {
    const domein = naam(p.policy?.["policy-domain"]);
    if (!ons.includes(domein)) return [];
    const fouten = new Map<string, Fout>();
    for (const f of lijst(p["failure-details"], 200)) {
      const soort = /^[a-z-]{1,40}$/.test(String(f["result-type"])) ? String(f["result-type"]) : "anders", server = naam(f["receiving-mx-hostname"]), k = `${soort} ${server}`;
      const al = fouten.get(k); if (al) al.keer += tel(f["failed-session-count"]); else if (fouten.size < 20) fouten.set(k, { soort, server, keer: tel(f["failed-session-count"]) });
    }
    const id = crypto.createHash("sha256").update(JSON.stringify([van, String(v["report-id"]).slice(0, 500), domein, String(p.policy?.["policy-type"]).slice(0, 40), begin])).digest("hex").slice(0, 32);
    return [{ id, domein, begin, eind, goed: tel(p.summary?.["total-successful-session-count"]), mis: tel(p.summary?.["total-failure-session-count"]), fouten: [...fouten.values()] }];
  });
}

function bewaar(van: string, verslagen: Verslag[], nu = Date.now()) {
  if (runtime.featuresBlocked() || runtime.featureMissing(STS_FEATURE)) return;
  const vandaag = db.prepare("SELECT COUNT(*) FROM mail_verslagen WHERE op>?").pluck().get(nu - DAG) as number;
  const zet = db.prepare("INSERT OR IGNORE INTO mail_verslagen (id, domein, van, begin, eind, goed, mis, fouten, op) VALUES (?,?,?,?,?,?,?,?,?)");
  for (const v of verslagen.slice(0, Math.max(0, PER_DAG - vandaag))) zet.run(v.id, v.domein, van, v.begin, v.eind, v.goed, v.mis, JSON.stringify(v.fouten), nu);
}

const isVerslagAdres = (adres: string) => { const [local, domein] = adres.split("@"); return local === VERSLAG_NAAM && domein === stsDomeinen()[0]; };

/** De ontvangers voor wie dit gewoon mail is. Een verslag is verwerkt en valt weg; bij twijfel blijft alles zoals het was. */
export async function zonderVerslagen(raw: Buffer, ontvangers: string[] | null, verbinding: { ip?: string; helo?: string; sender?: string; local?: boolean }, afzender: SenderCheck): Promise<string[] | null> {
  if (!ontvangers?.some(isVerslagAdres) || verbinding.local || !keuze() || raw.length > MAX_MAIL) return ontvangers;
  try {
    const echt = afzender.status === "off" ? await checkSender(raw, verbinding, true) : afzender;
    if (echt.dmarc !== "pass" || echt.dkim !== "pass") return ontvangers; // een verslag hoort ondertekend te zijn
    const m = await simpleParser(raw, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true });
    const van = m.from?.value.length === 1 ? naam(m.from.value[0].address?.split("@")[1]) : "";
    const deel = m.attachments.find((a) => /^application\/tlsrpt\+(gzip|json)$/i.test(a.contentType) || /\.json(\.gz)?$/i.test(a.filename ?? ""));
    if (!van || !deel) return ontvangers;
    const gz = deel.content[0] === 0x1f && deel.content[1] === 0x8b, json = gz ? await uitpakken(deel.content, { maxOutputLength: MAX_JSON }) : deel.content;
    bewaar(van, leesVerslag(json.toString("utf8"), van));
    return ontvangers.filter((o) => !isVerslagAdres(o));
  } catch (e) { console.warn("verslag van een andere mailserver was niet te lezen:", (e as Error).name); return ontvangers; }
}

export interface Samen { goed: number; mis: number; van: string[]; laatste: number | null; fouten: Fout[] }
/** Alles van de afgelopen dagen bij elkaar. */
export function samenvatting(dagen: number, nu = Date.now(), domein?: string): Samen {
  const rijen = db.prepare("SELECT van, eind, goed, mis, fouten FROM mail_verslagen WHERE eind>? AND (? IS NULL OR domein=?) ORDER BY eind DESC LIMIT 5000").all(nu - dagen * DAG, domein ?? null, domein ?? null) as { van: string; eind: number; goed: number; mis: number; fouten: string }[];
  const fouten = new Map<string, Fout>();
  for (const r of rijen) for (const f of JSON.parse(r.fouten) as Fout[]) { const k = `${f.soort} ${f.server}`, al = fouten.get(k); if (al) al.keer += f.keer; else fouten.set(k, { ...f }); }
  return { goed: rijen.reduce((n, r) => n + r.goed, 0), mis: rijen.reduce((n, r) => n + r.mis, 0), van: [...new Set(rijen.map((r) => r.van))].slice(0, 20), laatste: rijen[0]?.eind ?? null, fouten: [...fouten.values()].sort((a, b) => b.keer - a.keer).slice(0, 10) };
}

/** Elke dag: wat ouder is dan de bewaartijd gaat weg. */
export function ruimVerslagen(nu = Date.now()) {
  if (runtime.isLeader() && !runtime.featuresBlocked()) db.prepare("DELETE FROM mail_verslagen WHERE op<?").run(nu - verslagDagen() * DAG);
}
