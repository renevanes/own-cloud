/**
 * De wachtlijst: inschrijven, toelaten en bericht geven. Wie is toegelaten, mag bestellen (gereed.ts): dat gaat op e-mailadres, en
 * inloggen kan alleen met een code die naar dat adres gaat. Iemand anders inschrijven levert dus niets op.
 *
 * Tegen misbruik: van buiten zie je nooit of een adres al op de lijst staat, in de vraag "klopt dit?" staat niets wat de bezoeker
 * zelf opschreef, en een adres krijgt die vraag hooguit drie keer. Mail gaat alleen als de aanbieder dat heeft aangezet.
 */
import crypto from "node:crypto";
import type { Ctx } from "../context.js";
import { addMonths, withLock } from "../context.js";
import { type Db, event, getSetting, setSetting } from "../db.js";
import { getBrand } from "../brand.js";
import { mailKlant } from "../mail.js";
import { EMAIL } from "../codes.js";
import { UserError } from "../fout.js";
import { todayNl } from "../dag.js";
import { schoneNaam } from "../herroepen.js";
import { createInvite, getInvite, inviteState } from "../support.js";
import type { StaffRow } from "../verslag.js";
import { vertaalOm } from "../../taal/berichten.js";
import { type Stand, getInstelling, magMailen, wieMagBestellen } from "./stand.js";

export type Hoe = "beheerd" | "zelf";
export interface Rij {
  id: string; email: string; naam: string; voor: string | null; bundel: string | null; tekst: string | null; taal: string; via: "web" | "app" | "beheer";
  /** beheerd: de aanbieder houdt de cloud in de gaten en draaiende. zelf: de klant doet dat. Klaarzetten doet de klant altijd zelf in de app: alleen hij heeft de herstelsleutel. */
  hoe: Hoe; stand: Stand; created_at: number; bevestigd_at: number | null; besluit_at: number | null; staff_id: string | null;
  mail_at: number | null; mails: number; bericht_at: number | null; pogingen: number; next_at: number;
}
export const VOOR: Record<string, string> = { mezelf: "Voor mezelf", gezin: "Voor mijn gezin", zelfstandig: "Voor mijn werk als zelfstandige", bedrijf: "Voor een bedrijf of vereniging" };
const DAG = 86400_000;

// ───────── Inschrijven ─────────

export interface Gegevens { email: string; naam: string; hoe: Hoe | null; voor: string | null; bundel: string | null; tekst: string | null; taal: string }

/** Maakt van wat iemand invult nette gegevens; `fout` is de melding als er iets mist. */
export function lees(ctx: Ctx, raw: unknown, taal: string): Gegevens & { fout: string | null } {
  const f = (raw ?? {}) as Record<string, unknown>, email = String(f.email ?? "").trim().toLowerCase().slice(0, 254), naam = schoneNaam(f.naam);
  const voor = String(f.voor ?? ""), bundel = String(f.bundel ?? "");
  return {
    email, naam, taal, hoe: f.hoe === "beheerd" || f.hoe === "zelf" ? f.hoe : null, voor: Object.hasOwn(VOOR, voor) ? voor : null, bundel: ctx.cfg.bundles.some((b) => b.id === bundel) ? bundel : null,
    tekst: String(f.tekst ?? "").replace(/\r\n/g, "\n").replace(/[^\P{C}\n]/gu, "").trim().slice(0, 500) || null,
    fout: naam.length < 2 ? "Vul je naam in." : !EMAIL.test(email) || /[<>",;]/.test(email) ? "Vul een geldig e-mailadres in." : null,
  };
}

const opAdres = (db: Db, email: string) => db.prepare("SELECT * FROM wachtlijst WHERE email = ?").get(email.toLowerCase()) as Rij | undefined;
export const getRij = (db: Db, id: string) => db.prepare("SELECT * FROM wachtlijst WHERE id = ?").get(id) as Rij | undefined;
export const needRij = (db: Db, id: string) => { const r = getRij(db, id); if (!r) throw new UserError(404, "Deze inschrijving bestaat niet meer"); return r; };

/** Zet iemand op de lijst. Staat het adres er al, dan verandert een vreemde daar niets aan zodra het is bevestigd of beslist. */
export function schrijfIn(ctx: Ctx, g: Gegevens, via: Rij["via"]): { rij: Rij; nieuw: boolean } {
  return ctx.db.transaction(() => {
    const al = opAdres(ctx.db, g.email), nu = Date.now(), zeker = via === "app" ? nu : null;
    if (!al) {
      const id = crypto.randomBytes(12).toString("hex");
      ctx.db.prepare("INSERT INTO wachtlijst (id, email, naam, hoe, voor, bundel, tekst, taal, via, created_at, bevestigd_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, g.email, g.naam, g.hoe ?? "zelf", g.voor, g.bundel, g.tekst, g.taal, via, nu, zeker);
      event(ctx.db, null, "wachtlijst-in", { id, via });
      return { rij: getRij(ctx.db, id)!, nieuw: true };
    }
    if (al.stand === "wacht" && (via !== "web" || !al.bevestigd_at))
      ctx.db.prepare("UPDATE wachtlijst SET naam = ?, hoe = COALESCE(?, hoe), voor = COALESCE(?, voor), bundel = COALESCE(?, bundel), tekst = COALESCE(?, tekst), taal = ?, bevestigd_at = COALESCE(bevestigd_at, ?) WHERE id = ?")
        .run(g.naam, g.hoe, g.voor, g.bundel, g.tekst, g.taal, zeker, al.id);
    return { rij: getRij(ctx.db, al.id)!, nieuw: false };
  }).immediate();
}

/** Zoveel mensen kunnen zich per dag via de openbare pagina inschrijven; daarboven is het geen mens meer. */
export const PER_DAG = 300;
export const vol = (db: Db) => (db.prepare("SELECT COUNT(*) AS n FROM wachtlijst WHERE via = 'web' AND created_at > ?").get(Date.now() - DAG) as { n: number }).n >= PER_DAG;

// ───────── Persoonlijke link ─────────

const teken = (ctx: Ctx, id: string) => ctx.secrets.hmac(`wachtlijst:${id}`);
export const mijnLink = (ctx: Ctx, r: Rij) => `${ctx.cfg.publicUrl}/wachtlijst/mijn?i=${r.id}&s=${teken(ctx, r.id)}`;
/** De inschrijving bij een persoonlijke link, of null als de link niet klopt. */
export function vanLink(ctx: Ctx, i: unknown, s: unknown): Rij | null {
  const id = String(i ?? ""), got = Buffer.from(String(s ?? "")), want = Buffer.from(teken(ctx, id));
  return /^[0-9a-f]{24}$/.test(id) && got.length === want.length && crypto.timingSafeEqual(got, want) ? getRij(ctx.db, id) ?? null : null;
}
export function bevestig(ctx: Ctx, r: Rij) {
  ctx.db.prepare("UPDATE wachtlijst SET bevestigd_at = COALESCE(bevestigd_at, ?) WHERE id = ?").run(Date.now(), r.id);
  if (!r.bevestigd_at) event(ctx.db, null, "wachtlijst-bevestigd", { id: r.id });
}
export function haalWeg(ctx: Ctx, r: Rij, door: string) {
  ctx.db.prepare("DELETE FROM wachtlijst WHERE id = ?").run(r.id);
  event(ctx.db, null, "wachtlijst-weg", { id: r.id, door });
}

// ───────── Mail ─────────

/** "Klopt dit?" naar het opgegeven adres: hooguit drie keer, en niet vaker dan eens per dag. */
export async function vraagBevestiging(ctx: Ctx, id: string) {
  const r = getRij(ctx.db, id), nu = Date.now();
  if (!r || r.stand !== "wacht" || r.bevestigd_at || r.mails >= 3 || !magMailen(ctx) || (r.mail_at && nu - r.mail_at < DAG)) return;
  // Eerst vastleggen: wordt de Dienst net nu herstart, dan krijgt iemand liever geen mail dan twee.
  ctx.db.prepare("UPDATE wachtlijst SET mail_at = ?, mails = mails + 1 WHERE id = ?").run(nu, id);
  const b = getBrand(ctx);
  const ok = await mailKlant(ctx.mail, r, "Klopt het dat je op de wachtlijst wilt?",
    (vast) => `Hallo,\n\nDit adres is opgegeven voor de wachtlijst van ${vast(b.name)}. Klopt dat? Bevestig het dan hier:\n\n${vast(mijnLink(ctx, r))}\n\nJe zit nergens aan vast. Met dezelfde link haal je jezelf van de lijst.\n\nWas jij dit niet? Dan hoef je niets te doen. Zonder bevestiging wissen we dit adres vanzelf.\n\nGroet,\n${vast(b.name)}`);
  if (!ok) ctx.db.prepare("UPDATE wachtlijst SET mail_at = ?, mails = mails - 1, next_at = ? WHERE id = ?").run(r.mail_at, nu + 5 * 60_000, id);
}

/** De code waarmee de app deze Dienst kent en meteen klaarzet. Eén voor de hele wachtlijst; wie mag bestellen, hangt af van het adres. */
export function uitnodiging(ctx: Ctx) {
  const code = getSetting<{ code: string }>(ctx.db, "wachtlijst-code")?.code, al = code ? getInvite(ctx, code) : undefined;
  if (al && inviteState(al).valid) return `${ctx.cfg.publicUrl}/uitnodiging/${al.code}`;
  const eigenaar = ctx.db.prepare("SELECT * FROM staff WHERE role = 'eigenaar' ORDER BY created_at LIMIT 1").get() as StaffRow;
  const i = createInvite(ctx, eigenaar, { label: "Wachtlijst" });
  setSetting(ctx.db, "wachtlijst-code", { code: i.code });
  return `${ctx.cfg.publicUrl}/uitnodiging/${i.code}`;
}

/** Het bericht dat iemand is toegelaten, in zijn eigen taal. Voor de mail van de Dienst, en om zelf te versturen. */
export function bericht(ctx: Ctx, r: Rij) {
  const b = getBrand(ctx), link = uitnodiging(ctx);
  if (r.hoe === "beheerd") return {
    onderwerp: (vast: (s: string) => string) => `Je bent aan de beurt bij ${vast(b.name)}`,
    tekst: (vast: (s: string) => string) => `Hallo ${vast(r.naam)},\n\nJe stond op de wachtlijst van ${vast(b.name)}. Je bent aan de beurt: je kunt nu je eigen cloud bestellen. Wij beheren hem daarna voor je.\n\n1. Open deze pagina op je telefoon en zet de app erop:\n${vast(link)}\n\n2. Schrijf je herstelsleutel op als de app erom vraagt. Alleen jij hebt hem. Ben je hem kwijt, dan kunnen ook wij je gegevens niet terughalen.\n\n3. Kies je pakket en log in met dit e-mailadres:\n${vast(r.email)}\n\n4. Betaal en start je cloud. Daarna houden wij hem in de gaten en helpen we je als er iets is.\n\nKies je liever niet, dan hoef je niets te doen. Je betaalt pas als je zelf bestelt.\n\nGroet,\n${vast(b.name)}`,
  };
  return {
    onderwerp: (vast: (s: string) => string) => `Je bent aan de beurt bij ${vast(b.name)}`,
    tekst: (vast: (s: string) => string) => `Hallo ${vast(r.naam)},\n\nJe stond op de wachtlijst van ${vast(b.name)}. Je bent aan de beurt: je kunt nu je eigen cloud bestellen.\n\n1. Open deze pagina op je telefoon en zet de app erop:\n${vast(link)}\n\n2. Kies je pakket en log in met dit e-mailadres:\n${vast(r.email)}\n\n3. Betaal, en je cloud wordt klaargezet.\n\nKies je liever niet, dan hoef je niets te doen. Je betaalt pas als je zelf bestelt.\n\nGroet,\n${vast(b.name)}`,
  };
}
export function berichtTekst(ctx: Ctx, r: Rij) {
  const b = bericht(ctx, r);
  return { onderwerp: vertaalOm(r.taal, b.onderwerp), tekst: vertaalOm(r.taal, b.tekst) };
}

/** Kan een toegelaten adres nu echt bestellen? Pas dan heeft een bericht zin. */
export const kanBestellen = (ctx: Ctx) => wieMagBestellen(ctx) !== "niemand";

// ───────── Beslissen ─────────

export function zetStand(ctx: Ctx, s: StaffRow, ids: string[], stand: Stand) {
  const zet = ctx.db.prepare("UPDATE wachtlijst SET stand = ?, besluit_at = ?, staff_id = ?, bericht_at = NULL, pogingen = 0, next_at = 0 WHERE id = ? AND stand <> ?");
  return ctx.db.transaction(() => ids.filter((id) => zet.run(stand, stand === "wacht" ? null : Date.now(), s.id, id, stand).changes)).immediate();
}
/** Wie het langst wacht, is het eerst aan de beurt. */
export const eersten = (db: Db, n: number) => (db.prepare("SELECT id FROM wachtlijst WHERE stand = 'wacht' ORDER BY created_at, id LIMIT ?").all(n) as { id: string }[]).map((r) => r.id);
export const wachtenden = (db: Db) => (db.prepare("SELECT COUNT(*) AS n FROM wachtlijst WHERE stand = 'wacht'").get() as { n: number }).n;

// ───────── Elke ronde ─────────

/** Hooguit zoveel berichten per ronde: een grote groep in één keer toelaten geeft zo geen golf mail. */
const PER_RONDE = 20;
/** Zoveel dagen na een afwijzing, of zonder bevestiging, gaan de gegevens weg. */
const BEWAAR = 30;

export const wachtlijstBij = (ctx: Ctx, nu = Date.now()) => withLock("wachtlijst", async () => {
  const db = ctx.db, oud = Date.parse(`${addMonths(todayNl(new Date(nu)), -getInstelling(ctx).maanden)}T00:00:00Z`);
  // Te lang op de lijst, niet doorgegaan of nooit bevestigd: weg met de gegevens.
  const weg = db.prepare(`DELETE FROM wachtlijst WHERE (stand = 'wacht' AND created_at < ?) OR (stand = 'toegelaten' AND besluit_at < ?) OR (stand = 'afgewezen' AND besluit_at < ?)
    OR (stand = 'wacht' AND via = 'web' AND bevestigd_at IS NULL AND mails > 0 AND mail_at < ?)`).run(oud, oud, nu - BEWAAR * DAG, nu - BEWAAR * DAG).changes;
  if (weg) event(db, null, "wachtlijst-opgeruimd", { aantal: weg });
  if (!magMailen(ctx)) return;
  // Alleen wie net is ingeschreven: wie zich inschreef toen de mail nog uit stond, hoeft niets te bevestigen.
  const vragen = db.prepare("SELECT id FROM wachtlijst WHERE stand = 'wacht' AND via = 'web' AND bevestigd_at IS NULL AND mails = 0 AND next_at <= ? AND created_at > ? ORDER BY created_at LIMIT ?").all(nu, nu - DAG, PER_RONDE) as { id: string }[];
  for (const { id } of vragen) await vraagBevestiging(ctx, id);
  if (!kanBestellen(ctx)) return;
  const berichten = db.prepare("SELECT * FROM wachtlijst WHERE stand = 'toegelaten' AND bericht_at IS NULL AND pogingen < 6 AND next_at <= ? ORDER BY besluit_at, created_at LIMIT ?").all(nu, PER_RONDE) as Rij[];
  for (const r of berichten) {
    const b = bericht(ctx, r);
    if (await mailKlant(ctx.mail, r, b.onderwerp, b.tekst)) db.prepare("UPDATE wachtlijst SET bericht_at = ? WHERE id = ?").run(nu, r.id);
    else db.prepare("UPDATE wachtlijst SET pogingen = pogingen + 1, next_at = ? WHERE id = ?").run(nu + 5 * 60_000 * 2 ** r.pogingen, r.id);
  }
});
