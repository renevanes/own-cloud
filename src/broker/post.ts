/**
 * Mail die de Dienst uit zichzelf stuurt, in een rij die in de database staat: een herstart of een mailserver die even niet werkt, kost
 * dan geen berichten. Voor de beheerder gaan berichten van dezelfde soort samen in één mail: valt er een aanbieder uit, dan komt er niet
 * voor elke klant een mail. Inlogcodes gaan hier niet langs: die zijn een kwartier later niets meer waard.
 */
import type { Ctx } from "./context.js";
import { event, getSetting, setSetting } from "./db.js";
import { type Mailer, type Tekst, inTaal } from "./mail.js";

const MIN = 60_000, DAG = 86400_000;
/** Zo lang proberen we een mail te versturen. */
const HOUDBAAR = 3 * DAG;
interface Inhoud { onderwerp: string; tekst: string; regel?: string }
interface PostRij { id: number; aan: string | null; soort: string | null; inhoud: Buffer; kenmerk: string | null; pogingen: number; at: number }

/** Soorten berichten voor de beheerder: het eerste gaat meteen, wat daarna komt hooguit zo vaak samen. */
const SOORTEN = {
  dienst: { om: DAG, kop: (n: number) => `${n} meldingen over je Dienst`, uitleg: "" },
  storing: { om: 15 * MIN, kop: (n: number) => `${n} clouds hebben een probleem`, uitleg: "De klanten zien een automatisch bericht." },
  klaarzetten: { om: 15 * MIN, kop: (n: number) => `${n} bestellingen lopen vast`, uitleg: "Kijk in het beheer bij de klant wat er is." },
  opruimen: { om: DAG, kop: (n: number) => `${n} clouds om op te ruimen`, uitleg: "De bewaartijd is voorbij. Ruim ze op in het beheer. Zolang de servers draaien, betaal jij ervoor." },
} as const;
export type Soort = keyof typeof SOORTEN;

function erbij(ctx: Pick<Ctx, "db" | "secrets">, aan: string | null, soort: Soort | null, i: Inhoud, kenmerk?: string, volgende = 0) {
  ctx.db.prepare("INSERT INTO post (aan, soort, inhoud, kenmerk, volgende_at, at) VALUES (?, ?, ?, ?, ?, ?)").run(aan, soort, ctx.secrets.seal(i, "post"), kenmerk ?? null, volgende, Date.now());
}
/** Een bericht voor de beheerder. `regel`: zo staat het in de lijst als er meer tegelijk zijn. Gaat mee met de volgende `stuurPost`. */
export function voorBeheer(ctx: Ctx, soort: Soort, onderwerp: string, tekst: string, regel: string) { if (ctx.cfg.adminEmail) erbij(ctx, null, soort, { onderwerp, tekst, regel }); }
/** Een mail voor een klant, in zijn eigen taal. `kenmerk`: "soort:…"; na het versturen hoort `naVerzenden[soort]` het. Gaat mee met de volgende `stuurPost`. */
export function voorKlant(ctx: Ctx, klant: { email: string; taal?: string | null }, onderwerp: Tekst, tekst: Tekst, kenmerk?: string) {
  erbij(ctx, klant.email, null, { onderwerp: inTaal(klant.taal, onderwerp), tekst: inTaal(klant.taal, tekst) }, kenmerk);
}
/** Haalt een mail die nog niet weg is uit de rij; zegt of dat gelukt is. */
export const uitDeRij = (ctx: Ctx, kenmerk: string) => ctx.db.prepare("DELETE FROM post WHERE kenmerk = ?").run(kenmerk).changes > 0;
export const naVerzenden: Record<string, (ctx: Ctx, kenmerk: string[]) => void> = {};

/** De mailserver weigert dit adres of deze mail voorgoed: nog eens proberen helpt niet. */
const voorgoed = (e: unknown) => { const c = (e as { responseCode?: number }).responseCode; return typeof c === "number" && c >= 500; };
/** Een mailer die bewaart wat nu niet lukt, zodat het later alsnog aankomt (`trySend`). */
export function metRij(m: Mailer, ctx: () => Pick<Ctx, "db" | "secrets">): Mailer {
  return { send: (to, subject, text) => m.send(to, subject, text), later: (e, to, onderwerp, tekst) => { if (voorgoed(e)) return false; erbij(ctx(), to, null, { onderwerp, tekst }, undefined, Date.now() + MIN); return true; } };
}

/** Voor wie zelf bijhoudt of een mail echt weg is, en hem anders opnieuw stuurt. */
export const zonderRij = (m: Mailer): Mailer => ({ send: (to, subject, text) => m.send(to, subject, text) });

const lees = (ctx: Ctx, r: PostRij) => ctx.secrets.open<Inhoud>(r.inhoud, "post")!;
const weg = (ctx: Ctx, rijen: PostRij[]) => { const q = ctx.db.prepare("DELETE FROM post WHERE id = ?"); ctx.db.transaction(() => { for (const r of rijen) q.run(r.id); })(); };
/** Verstuurt één mail voor deze rijen. Lukt het niet, dan blijven ze staan voor later. */
async function stuur(ctx: Ctx, aan: string, i: Inhoud, rijen: PostRij[]) {
  try { await ctx.mail.send(aan, i.onderwerp, i.tekst); }
  catch (e) {
    const op = voorgoed(e) || Date.now() - rijen[0].at > HOUDBAAR;
    console.error(`[dienst] ${op ? "mail vervalt" : "mail versturen mislukt, straks nog eens"}: ${(e as Error).message}`);
    if (op) { weg(ctx, rijen); event(ctx.db, null, "mail-niet-bezorgd", { fout: (e as Error).message }); }
    else for (const r of rijen) ctx.db.prepare("UPDATE post SET pogingen = pogingen + 1, volgende_at = ? WHERE id = ?").run(Date.now() + Math.min(MIN * 2 ** r.pogingen, 6 * 60 * MIN), r.id);
    return voorgoed(e);
  }
  weg(ctx, rijen);
  for (const r of rijen) if (r.kenmerk) { const [soort, ...rest] = r.kenmerk.split(":"); naVerzenden[soort]?.(ctx, rest); }
  return true;
}

async function ronde(ctx: Ctx) {
  for (const [soort, s] of Object.entries(SOORTEN)) {
    const laatst = getSetting<Record<string, number>>(ctx.db, "post_beheer") ?? {}, nu = Date.now();
    if (nu - (laatst[soort] ?? 0) < s.om) continue;
    const rijen = ctx.db.prepare("SELECT * FROM post WHERE soort = ? ORDER BY id").all(soort) as PostRij[];
    if (!rijen.length || ctx.db.prepare("SELECT 1 FROM post WHERE soort = ? AND volgende_at > ?").get(soort, nu)) continue;
    const l = rijen.map((r) => lees(ctx, r)), meer = l.length - 100;
    const mail = l.length === 1 ? l[0] : { onderwerp: s.kop(l.length), tekst: `${s.uitleg ? `${s.uitleg}\n\n` : ""}${l.slice(0, 100).map((i) => `- ${i.regel ?? i.onderwerp}`).join("\n")}${meer > 0 ? `\n\nEn nog ${meer}. Je ziet ze allemaal in het beheer: ${ctx.cfg.publicUrl}/beheer/` : ""}` };
    if (await stuur(ctx, ctx.cfg.adminEmail ?? "", mail, rijen)) setSetting(ctx.db, "post_beheer", { ...laatst, [soort]: nu });
  }
  // Een paar tegelijk; gaan er een paar achter elkaar mis, dan ligt het aan de mailserver en wacht de rest tot de volgende ronde.
  for (let mis = 0; mis < 5;) {
    const rijen = ctx.db.prepare("SELECT * FROM post WHERE soort IS NULL AND volgende_at <= ? ORDER BY id LIMIT 5").all(Date.now()) as PostRij[];
    if (!rijen.length) break;
    for (const goed of await Promise.all(rijen.map((r) => stuur(ctx, r.aan!, lees(ctx, r), [r])))) mis = goed ? 0 : mis + 1;
  }
}

const bezig = new WeakMap<object, { nu: Promise<void>; straks: Promise<void> | null }>();
/** Verstuurt wat klaarstaat. Loopt er al een ronde, dan komt er daarna nog een, met wat er net bij kwam. */
export function stuurPost(ctx: Ctx): Promise<void> {
  const b = bezig.get(ctx.db);
  if (b) return (b.straks ??= b.nu.then(() => stuurPost(ctx)));
  const nu = ronde(ctx).catch((e) => console.error(`[dienst] post: ${(e as Error).message}`)).finally(() => bezig.delete(ctx.db));
  bezig.set(ctx.db, { nu, straks: null });
  return nu;
}
