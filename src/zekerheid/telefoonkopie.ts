/**
 * Kopie op je telefoon: de Android-app haalt zelf een versleutelde kopie op van alles in de cloud, zodat je er ook bij kunt als er even geen cloud is.
 *
 * Dezelfde bestanden als de kopie thuis (thuiskopie.ts), met dezelfde indeling, alleen zonder het programma. De eigenaar kiest welke delen meegaan en hoeveel
 * ruimte de kopie mag nemen. Past niet alles, dan kiest de cloud: de database altijd (alle mail als tekst, agenda, contacten, notities), daarna wat het
 * nieuwst is. Zo is er op een kleine telefoon altijd iets waar je iets aan hebt.
 * Ook hier: halen, niet brengen. De telefoon krijgt hooguit twee leessleutels (een voor de database, een voor de bestanden), nooit de herstelsleutel zelf:
 * daarmee lees je alleen wat er op de telefoon staat. Je kunt er geen server en geen opslag mee openen.
 */
import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { passwordHashOf, requireOwner, uid, verifyPassword } from "../auth.js";
import { clusterService } from "../cluster/routes.js";
import { getSetting, setSetting } from "../db.js";
import type { Check } from "../health.js";
import { secondFactor } from "../security/account.js";
import { ernaast } from "../leesdraad.js";
import { noteer } from "../security/logboek.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { OWNER_ID } from "../users.js";
import { bestandUit, bestandenIn, type Item } from "./thuiskopie.js";

const STAND = "telefoonkopie", DAG = 864e5, ID = /^[0-9a-f]{16,64}$/;
/** Zo oud mag de kopie op een telefoon worden voordat we waarschuwen: een telefoon ligt ook weleens een week niet aan de lader op wifi. */
export const VERS_TELEFOON_MS = 14 * DAG;

/** Wat iemand kan kiezen, in de volgorde waarin het voorgaat als niet alles past; bijlagen en bestanden gaan samen. De database zit er altijd bij. */
export const DELEN = ["bijlagen", "bestanden", "klein", "mail", "fotos"] as const;
export type Deel = (typeof DELEN)[number];
const VOOR: Record<Deel, number> = { bijlagen: 0, bestanden: 0, klein: 1, mail: 2, fotos: 3 };
/** Bij welk deel een bestand hoort. `mail`: de mails zoals ze binnenkwamen; hun tekst staat al in de database. */
export const deelVan = (sleutel: string): Deel => (sleutel.startsWith("blobs/mail/attachments/") ? "bijlagen" : sleutel.startsWith("blobs/mail/") ? "mail" : sleutel.startsWith("blobs/photos/thumbs/") ? "klein" : sleutel.startsWith("blobs/photos/") ? "fotos" : "bestanden");
/** Uit "bijlagen,klein"; wat we niet kennen telt niet. Wie de grote foto's wil, krijgt ook de kleine: zonder die is een overzicht niet te laden. */
export const kiesDelen = (s: string): Deel[] => { const l = new Set(s.split(",")); if (l.has("fotos")) l.add("klein"); return DELEN.filter((d) => l.has(d)); };

export interface TelefoonKopie { id: string; naam: string; sinds: number; /** Wanneer de telefoon voor het laatst iets ophaalde. */ gezien?: number;
  /** Tijdstip van de nieuwste volledige back-up waarvan alles op de telefoon staat: zo oud is de kopie echt. */ heel?: number;
  bytes?: number; bestanden?: number; totaal?: number; delen?: Deel[]; /** Hoeveel bytes hij mag nemen; 0 = zoveel als er past. */ max?: number;
  /** Wat er niet bij paste: aantal bestanden en bytes. */ rest?: number; restBytes?: number; /** Waarom het niet verder gaat, bijvoorbeeld te weinig ruimte. */ reden?: string }
export function telefoonKopieen(): TelefoonKopie[] { try { return (JSON.parse(getSetting(STAND) || "[]") as TelefoonKopie[]).filter((t) => t && typeof t.id === "string"); } catch { return []; } }
const bewaar = (l: TelefoonKopie[]) => setSetting(STAND, l.length ? JSON.stringify(l) : "");
/** De telefoon met de nieuwste kopie waar alles in zit. */
export const besteTelefoon = (l = telefoonKopieen()) => [...l].sort((a, b) => (b.heel ?? 0) - (a.heel ?? 0))[0];
export const telefoonKopieVers = (now = Date.now()) => { const t = besteTelefoon(); return !!t?.heel && now - t.heel < VERS_TELEFOON_MS; };

/** Voor Gezondheid: alleen als er een kopie op een telefoon aan staat. */
export function telefoonKopieCheck(now = Date.now()): Check | null {
  const t = besteTelefoon();
  if (!t) return null;
  const basis = { id: "backup.telefoon", group: "Back-up" as const, title: "Kopie op je telefoon" };
  if (t.reden === "vol") return { ...basis, status: "warn", detail: `Er is te weinig ruimte voor de kopie op ${t.naam}. Maak ruimte vrij, of geef de kopie meer ruimte.` };
  if (!t.heel) return now - Math.max(t.sinds, t.gezien ?? 0) < 3 * DAG ? { ...basis, status: "ok", detail: "Staat aan. De eerste keer ophalen is nog niet klaar." }
    : { ...basis, status: "warn", detail: `De eerste keer ophalen is niet klaar gekomen. Leg ${t.naam} een nacht aan de lader, op wifi.` };
  const dagen = Math.floor((now - t.heel) / DAG), oud = dagen < 1 ? "Minder dan een dag oud" : dagen === 1 ? "Eén dag oud" : `${dagen} dagen oud`;
  return now - t.heel >= VERS_TELEFOON_MS ? { ...basis, status: "warn", detail: `De kopie op ${t.naam} is ${dagen} dagen oud. Leg je telefoon een nacht aan de lader, op wifi.` }
    : { ...basis, status: "ok", detail: t.rest ? `${oud}, en niet alles past. Het nieuwste staat erop.` : oud };
}

/** Wat er op de telefoon hoort te staan, en wat er niet bij paste. */
export interface Keuze { lijst: Item[]; rest: number; restBytes: number }
/**
 * De nieuwste volledige back-up en de bestanden van de gekozen delen. Losse wijzigingen van na die back-up gaan niet mee: dat zijn er duizenden, en de
 * telefoon opent toch de volledige.
 *
 * `max` in bytes (0 = geen grens). Daarvan houden we de grootte van de database nog een keer over: de vorige blijft staan tot de nieuwe binnen is.
 */
export function voorTelefoon(alles: Iterable<Item>, delen: readonly Deel[], max = 0, sinds: (rel: string) => number = () => 0): Keuze {
  let snap: Item | null = null; const los: Item[] = [], uit: { i: Item; voor: number; op: number }[] = [], wil = new Set(delen);
  for (const i of alles) {
    const k = i.sleutel!;
    if (k.startsWith("db/snapshots/")) { if (!snap || k > snap.sleutel!) snap = i; }
    else if (k === "LEESMIJ.txt" || k === "manifest.enc") los.push(i);
    else if (k.startsWith("blobs/")) { const d = deelVan(k); if (wil.has(d)) uit.push({ i, voor: VOOR[d], op: sinds(k.slice(6)) || i.at }); }
  }
  let ruimte = max ? max - [...los, ...(snap ? [snap, snap] : [])].reduce((n, i) => n + i.size, 0) : Infinity, rest = 0, restBytes = 0;
  // Het nieuwste gaat voor. Wat niet meer past slaan we over; iets kleiners daarna kan nog wel.
  uit.sort((a, b) => a.voor - b.voor || b.op - a.op || (a.i.sleutel! < b.i.sleutel! ? -1 : 1));
  const mee = uit.filter(({ i }) => { if (i.size > ruimte) { rest++; restBytes += i.size; return false; } ruimte -= i.size; return true; }).map((x) => x.i);
  return { lijst: [...(snap ? [snap] : []), ...los, ...mee], rest, restBytes };
}

const PER = 5000;
/** Van wanneer elk bestand is, om het nieuwste voor te laten gaan. Naast de cloud (leesdraad.ts), en van mail alleen uit indexen: de tabel zelf heeft alle teksten. */
async function datums(): Promise<Map<string, number>> {
  const uit = new Map<string, number>(), mail = new Map<number, number>(), bij = (p: string | null, op: number | null) => { if (p && op && op > (uit.get(p) ?? 0)) uit.set(p, op); };
  const langs = async <T extends unknown[]>(sql: string, zie: (r: T) => void) => { for (let na = 0; ; na += PER) { const l: T[] = await ernaast(sql).raw<T>().all(na); l.forEach(zie); if (l.length < PER) return; } };
  await langs<[number, number]>("SELECT id, date FROM messages INDEXED BY messages_tellen ORDER BY user_id, folder, date DESC LIMIT 5000 OFFSET ?", ([id, op]) => mail.set(id, op));
  await langs<[string, number]>("SELECT raw_path, id FROM messages INDEXED BY messages_raw_path WHERE raw_path IS NOT NULL ORDER BY raw_path LIMIT 5000 OFFSET ?", ([p, id]) => bij(p, mail.get(id) ?? 0));
  await langs<[string, number]>("SELECT path, message_id FROM attachments ORDER BY id LIMIT 5000 OFFSET ?", ([p, id]) => bij(p, mail.get(id) ?? 0));
  await langs<[string, number]>("SELECT path, updated FROM files WHERE path IS NOT NULL ORDER BY id LIMIT 5000 OFFSET ?", ([p, op]) => bij(p, op));
  await langs<[string, string, number]>("SELECT path, thumb_path, taken_at FROM photos ORDER BY id LIMIT 5000 OFFSET ?", ([p, klein, op]) => { bij(p, op); bij(klein, op); });
  return uit;
}

export function telefoonkopieRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);
  const cloud = () => { const svc = clusterService(); if (!svc?.db) throw Object.assign(new Error("Deze cloud heeft nog geen back-up buiten de server. Regel dat eerst."), { statusCode: 400 }); return svc; };

  app.get("/api/telefoonkopie", async () => ({ kan: !!clusterService()?.db, telefoons: telefoonKopieen() }));

  /** Aanzetten. Met je wachtwoord, want met deze sleutels is alles op de telefoon te lezen, van iedereen in je cloud. */
  app.post<{ Body: { password: string; code?: string; id: string; naam: string; delen?: string; max?: number } }>("/api/security/telefoonkopie", {
    schema: { body: object({ password: string(1024), code: string(100), id: string(64), naam: string(100), delen: string(100), max: integer() }, ["password", "id", "naam"]) },
  }, async (req, reply) => {
    checkRateLimit(`security:${uid(req)}`);
    const svc = cloud(), { id } = req.body, delen = kiesDelen(req.body.delen ?? "bijlagen,bestanden,mail"), max = Math.max(0, req.body.max ?? 0), naam = req.body.naam.replace(/\s+/g, " ").trim() || "Je telefoon";
    if (!ID.test(id)) return reply.code(400).send({ error: "Dit nummer van je telefoon klopt niet" });
    if (!svc.keys.db || !svc.keys.blobs) return reply.code(503).send({ error: "Deze server heeft de sleutels van de back-up niet. Probeer het zo nog eens." });
    const hash = passwordHashOf(OWNER_ID);
    if (!hash || !verifyPassword(req.body.password, hash) || !secondFactor(OWNER_ID, req.body.code ?? "")) return reply.code(400).send({ error: "Controleer je wachtwoord en tweede inlogcode" });
    const oud = telefoonKopieen(), was = oud.find((t) => t.id === id);
    if (!was && oud.length >= 10) return reply.code(400).send({ error: "Er staat al op tien telefoons een kopie. Zet er eerst een uit." });
    bewaar([...oud.filter((t) => t.id !== id), { ...was, id, naam, delen, max, sinds: was?.sinds ?? Date.now() }]);
    noteer(OWNER_ID, "app-bij", { ip: req.ip, ua: req.headers["user-agent"], detail: "Kopie op je telefoon" });
    return reply.header("Cache-Control", "no-store").send({ db: svc.keys.db.toString("hex"), bestanden: svc.keys.blobs.toString("hex") });
  });

  app.delete<{ Params: { id: string } }>("/api/telefoonkopie/:id", async (req) => {
    const oud = telefoonKopieen(), nieuw = oud.filter((t) => t.id !== req.params.id);
    if (nieuw.length !== oud.length) { bewaar(nieuw); noteer(OWNER_ID, "app-weg", { ip: req.ip, ua: req.headers["user-agent"], detail: "Kopie op je telefoon" }); }
    return { ok: true };
  });

  /** Hoe groot elk deel is, zodat je vooraf ziet wat er op je telefoon past. `basis` is de database, met die van de vorige keer erbij. */
  app.get("/api/telefoonkopie/ruimte", async () => {
    const uit: Record<Deel | "basis", number> = { basis: 0, bijlagen: 0, bestanden: 0, klein: 0, mail: 0, fotos: 0 }; let snap: Item | null = null;
    for (const i of await bestandenIn(cloud())) if (i.sleutel!.startsWith("db/snapshots/")) { if (!snap || i.sleutel! > snap.sleutel!) snap = i; } else if (i.sleutel!.startsWith("blobs/")) uit[deelVan(i.sleutel!)] += i.size;
    uit.basis = 2 * (snap?.size ?? 0);
    return uit;
  });

  /** De lijst: per regel de grootte en de naam. De laatste regel zegt hoeveel het er zijn, zodat een afgebroken lijst nooit voor een hele doorgaat, en wat er niet bij paste. */
  app.get<{ Querystring: { delen?: string; max?: string } }>("/api/telefoonkopie/lijst", { schema: { querystring: object({ delen: string(100), max: string(16) }) } }, async (req, reply) => {
    const alles = await bestandenIn(cloud()), delen = kiesDelen(req.query.delen ?? ""), max = /^\d+$/.test(req.query.max ?? "") ? Number(req.query.max) : 0;
    // Alleen als er gekozen moet worden, zoeken we op van wanneer alles is.
    const krap = max > 0 && alles.reduce((n, i) => n + i.size, 0) > max, d = krap ? await datums() : null, k = voorTelefoon(alles, delen, max, (rel) => d?.get(rel) ?? 0);
    function* regels() {
      let deel: string[] = [];
      for (const i of k.lijst) { deel.push(`${i.size} ${i.sleutel}\n`); if (deel.length === 500) { yield deel.join(""); deel = []; } }
      yield `${deel.join("")}einde ${k.lijst.length} ${k.rest} ${k.restBytes}\n`;
    }
    return reply.type("text/plain; charset=utf-8").header("Cache-Control", "no-store").send(Readable.from(regels()));
  });

  app.get<{ Querystring: { naam: string } }>("/api/telefoonkopie/bestand", { schema: { querystring: object({ naam: string(1000) }, ["naam"]) } }, async (req, reply) => {
    const r = await bestandUit(cloud(), req.query.naam);
    if (!r) return reply.code(404).send({ error: "Dit bestand staat niet meer in de back-up" });
    if (r === "later") return reply.code(503).header("Retry-After", "3600").send({ error: "Dit bestand is nu niet op te halen" });
    return reply.type("application/octet-stream").header("Cache-Control", "no-store").header("Content-Length", r.size).send(r.inhoud);
  });

  /** Hoe ver de telefoon is; dat vertelt hij na elke ronde. */
  app.post<{ Params: { id: string }; Body: { heel?: number; bytes: number; bestanden: number; totaal: number; delen: string; max: number; rest?: number; restBytes?: number; reden?: string } }>("/api/telefoonkopie/:id/stand", {
    schema: { body: object({ heel: integer(), bytes: integer(), bestanden: integer(), totaal: integer(), delen: string(100), max: integer(), rest: integer(), restBytes: integer(), reden: string(20) }, ["bytes", "bestanden", "totaal", "delen", "max"]) },
  }, async (req, reply) => {
    const l = telefoonKopieen(), t = l.find((x) => x.id === req.params.id);
    if (!t) return reply.code(404).send({ error: "Deze telefoon houdt geen kopie bij" });
    const { heel, bytes, bestanden, totaal, max, rest, restBytes, reden } = req.body, nu = Date.now();
    Object.assign(t, { gezien: nu, bytes, bestanden, totaal, max, rest: rest || undefined, restBytes: restBytes || undefined, delen: kiesDelen(req.body.delen), heel: heel && heel > 0 && heel <= nu + DAG ? heel : t.heel, reden: reden === "vol" ? "vol" : undefined });
    bewaar(l);
    return { ok: true };
  });
}
