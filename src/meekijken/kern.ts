/**
 * Meekijken met toestemming: je laat iemand (je aanbieder, of een handige neef) een poosje in je cloud kijken om je te helpen.
 *
 * Jij zet het aan, kiest wat er te zien is en hoe lang, en geeft een code door die één keer werkt. Het stopt vanzelf, en eerder als
 * jij dat wilt. Meekijken is echt alleen kijken, op eigen pagina's (paginas.ts) die nooit inhoud laten zien. Alles wat de ander
 * opent, staat in een logboek dat jij kunt lezen. Van de code bewaren we alleen de hash.
 */
import crypto from "node:crypto";
import { geldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { sha } from "../bestanden/linkslot.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { schrijf } from "../rollen/logboek.js";
import { getUser } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";

export const MEEKIJKEN_FEATURE = "meekijken-v1";
export const DELEN = ["techniek", "instellingen", "mail", "agenda", "bestanden", "fotos"] as const;
export type Deel = (typeof DELEN)[number];
export const DUUR = [60, 240, 1440] as const;
export const BEWAAR_MS = 365 * 864e5, MAX_TIPS = 20;

registreerSoort({ id: "cloud.meekijken", onderdeel: "cloud", naam: "Iemand kijkt mee in je cloud", uitleg: "Na jouw toestemming. Je ziet wie het is en kunt meteen stoppen.", standaard: { belang: "dringend", altijd: true },
  doen: ["Vertrouw je wie er meekijkt? Dan hoef je niets te doen.", "Vertrouw je het niet? Tik bij Laten meekijken op Nu stoppen.", "Een tip voer je alleen zelf uit. Doe dat niet als je hem niet begrijpt."], knop: "Naar Laten meekijken" });
registreerInstelling({ id: "meekijken", naam: "Laten meekijken", icoon: "oog", uitleg: "Mag iemand een helper tijdelijk laten meekijken in de eigen gegevens?", soort: "aan", vak: "toegang", standaard: true, strengst: (a, b) => a && b, alleenBeheer: true, recht: true });
registreerVertrek({ id: "meekijken", naam: "Meekijken", tabellen: ["meekijk_toestemming", "meekijk_log"], eigen: true });

export const fout = (code: number, tekst: string) => Object.assign(new Error(tekst), { statusCode: code });
export function eis() {
  const why = runtime.featuresBlocked() ?? (runtime.featureMissing(MEEKIJKEN_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
  if (why) throw fout(503, why);
}
export const mag = (userId: number) => getUser(userId)?.status === "active" && geldt("meekijken", userId).waarde === true;

export interface Toestemming {
  id: string; user_id: number; delen: string; gemaakt: number; tot: number; begonnen: number | null; gestopt: number | null; gestopt_door: string | null;
  wie: string; bedrijf: string; bevestigd: number; token_hash: string | null;
}
export const delenVan = (t: Toestemming): Deel[] => { const d = JSON.parse(t.delen) as string[]; return DELEN.filter((x) => d.includes(x)); };
export const loopt = (t: Toestemming | undefined, nu = Date.now()): t is Toestemming => !!t && t.gestopt === null && t.tot > nu && mag(t.user_id);
/** Hoe de helper heet in meldingen en logboek. Een naam die niemand bevestigde, is te herkennen. */
export const helper = (t: Pick<Toestemming, "wie" | "bedrijf">) => (t.bedrijf ? `${t.wie} (${t.bedrijf})` : t.wie);

// ───────── De code ─────────

/** Zonder letters die op een cijfer lijken: hij wordt ook aan de telefoon voorgelezen. Tien tekens is 50 bits. */
const TEKENS = "023456789ABCDEFGHJKMNPQRSTUVWXYZ";
const maakCode = () => { const c = Array.from(crypto.randomBytes(10), (b) => TEKENS[b & 31]).join(""); return `${c.slice(0, 5)}-${c.slice(5)}`; };
export const codeHash = (code: string) => sha(`meekijken:${code.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/O/g, "0")}`);

// ───────── Toestaan en stoppen ─────────

export const nuVan = (userId: number, nu = Date.now()) => db.prepare("SELECT * FROM meekijk_toestemming WHERE user_id=? AND gestopt IS NULL AND tot>? ORDER BY gemaakt DESC LIMIT 1").get(userId, nu) as Toestemming | undefined;

/** Er loopt er hooguit één tegelijk: een nieuwe toestemming stopt de vorige. */
export function toestaan(userId: number, delen: Deel[], minuten: number, nu = Date.now()) {
  if (!mag(userId)) throw fout(403, "Meekijken staat uit in deze cloud.");
  if (!delen.length) throw fout(400, "Kies minstens één onderdeel");
  const code = maakCode(), id = crypto.randomUUID();
  db.transaction(() => {
    for (const oud of db.prepare("SELECT * FROM meekijk_toestemming WHERE user_id=? AND gestopt IS NULL AND tot>?").all(userId, nu) as Toestemming[]) stop(oud, "jij", nu);
    db.prepare("DELETE FROM meekijk_log WHERE at<?").run(nu - BEWAAR_MS); db.prepare("DELETE FROM meekijk_toestemming WHERE tot<?").run(nu - BEWAAR_MS);
    db.prepare("INSERT INTO meekijk_toestemming (id,user_id,code_hash,delen,gemaakt,tot) VALUES (?,?,?,?,?,?)").run(id, userId, codeHash(code), JSON.stringify(DELEN.filter((d) => delen.includes(d))), nu, nu + minuten * 60_000);
    schrijf(userId, { soort: "meekijk-open", over: userId }, nu);
  })();
  return { id, code };
}

export function stop(t: Toestemming, door: "jij" | "helper" | "eigenaar", nu = Date.now()): boolean {
  if (!db.prepare("UPDATE meekijk_toestemming SET gestopt=?, gestopt_door=? WHERE id=? AND gestopt IS NULL AND tot>?").run(nu, door, t.id, nu).changes) return false;
  if (door === "helper") schrijf(helper(t), { soort: "meekijk-stop", over: t.user_id }, nu);
  else if (door === "jij") schrijf(t.user_id, { soort: "meekijk-stop", over: t.user_id }, nu);
  return true;
}

// ───────── De helper ─────────

export const opCode = (code: string, nu = Date.now()) => {
  const t = db.prepare("SELECT * FROM meekijk_toestemming WHERE code_hash=? AND token_hash IS NULL").get(codeHash(code)) as Toestemming | undefined;
  return loopt(t, nu) ? t : undefined;
};
export const opToken = (token: string, nu = Date.now()) => {
  const t = /^[\w-]{43}$/.test(token) ? db.prepare("SELECT * FROM meekijk_toestemming WHERE token_hash=?").get(sha(token)) as Toestemming | undefined : undefined;
  return loopt(t, nu) ? t : undefined;
};
/** De code werkt één keer: wie als tweede komt, krijgt niets. */
export function begin(t: Toestemming, wie: { naam: string; bedrijf: string; bevestigd: boolean }, nu = Date.now()): string | null {
  const token = crypto.randomBytes(32).toString("base64url");
  if (!db.prepare("UPDATE meekijk_toestemming SET token_hash=?, begonnen=?, wie=?, bedrijf=?, bevestigd=? WHERE id=? AND token_hash IS NULL AND gestopt IS NULL").run(sha(token), nu, wie.naam, wie.bedrijf, wie.bevestigd ? 1 : 0, t.id).changes) return null;
  const naam = helper({ wie: wie.naam, bedrijf: wie.bedrijf });
  schrijf(naam, { soort: "meekijk-begin", over: t.user_id }, nu);
  noteer(t, "begin", "", nu);
  meld(t.user_id, "cloud.meekijken", {
    titel: `${naam} kijkt nu mee in je cloud`, sleutel: `meekijken:${t.id}`, link: "instellingen/meekijken", altijd: true,
    tekst: wie.bevestigd ? "Je aanbieder bevestigt wie dit is. Je kunt altijd meteen stoppen." : "Deze naam is niet bevestigd. Vertrouw je het niet? Stop dan meteen.",
  });
  return token;
}

/** Hetzelfde nog eens binnen een minuut (de pagina verversen) komt er niet dubbel in. */
export function noteer(t: Toestemming, soort: string, detail = "", nu = Date.now()) {
  const vorige = db.prepare("SELECT soort, detail, at FROM meekijk_log WHERE toestemming_id=? ORDER BY at DESC, rowid DESC LIMIT 1").get(t.id) as { soort: string; detail: string; at: number } | undefined;
  if (vorige && vorige.soort === soort && vorige.detail === detail && nu - vorige.at < 60_000) return;
  db.prepare("INSERT INTO meekijk_log (id,toestemming_id,user_id,at,soort,detail) VALUES (?,?,?,?,?,?)").run(crypto.randomUUID(), t.id, t.user_id, nu, soort, detail.slice(0, 500));
}

/** Een tip is tekst: hij doet zelf niets en links erin zijn niet aan te tikken. */
export function tip(t: Toestemming, tekst: string, nu = Date.now()) {
  if (!tekst) throw fout(400, "Schrijf eerst een tip.");
  if ((db.prepare("SELECT COUNT(*) FROM meekijk_log WHERE toestemming_id=? AND soort='tip'").pluck().get(t.id) as number) >= MAX_TIPS) throw fout(429, "Je hebt al veel tips gestuurd. Bel of mail liever even.");
  noteer(t, "tip", tekst, nu);
  meld(t.user_id, "cloud.meekijken", { titel: `${helper(t)} geeft je een tip`, tekst, link: "instellingen/meekijken", altijd: true });
}

// ───────── Lezen ─────────

export function overzicht(userId: number, aantal = 10, nu = Date.now()) {
  const rijen = db.prepare("SELECT * FROM meekijk_toestemming WHERE user_id=? ORDER BY gemaakt DESC LIMIT ?").all(userId, aantal) as Toestemming[];
  return rijen.map((t) => ({
    id: t.id, delen: delenVan(t), gemaakt: t.gemaakt, tot: t.tot, begonnen: t.begonnen, gestopt: t.gestopt ?? (t.tot <= nu ? t.tot : null), door: t.gestopt_door ?? (t.tot <= nu ? "tijd" : null),
    loopt: loopt(t, nu), wie: helper(t), bevestigd: !!t.bevestigd,
    log: db.prepare("SELECT at, soort, detail FROM meekijk_log WHERE toestemming_id=? ORDER BY at DESC, rowid DESC LIMIT 200").all(t.id) as { at: number; soort: string; detail: string }[],
  }));
}
/** Voor "Wie heeft toegang": wie er nu bij iemand mag meekijken. */
export const lopend = (nu = Date.now()) => (db.prepare("SELECT * FROM meekijk_toestemming WHERE gestopt IS NULL AND tot>? ORDER BY tot").all(nu) as Toestemming[]).filter((t) => loopt(t, nu)).map((t) => ({ id: t.id, van: getUser(t.user_id)?.name ?? "", wie: t.begonnen ? helper(t) : "", tot: t.tot }));
export function stopId(id: string): number | undefined {
  const t = db.prepare("SELECT * FROM meekijk_toestemming WHERE id=?").get(id) as Toestemming | undefined;
  return t && stop(t, "eigenaar") ? t.user_id : undefined;
}
