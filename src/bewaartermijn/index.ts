/**
 * Bewaartermijnen (scherm: web/features/bewaartermijnen.js): hoe lang een map, een label of een map van je mail blijft, wat tot die tijd niet weg mag, en
 * wat er daarna mee gebeurt.
 *
 * - Er gaat nooit iets meteen voorgoed weg: alles gaat naar de prullenbak, met de tijd die daar geldt (src/prullenbak.ts).
 * - Standaard zet je cloud het op een lijst en zegt iemand ja. Kies je "vanzelf", dan staat het eerst `RUIM` dagen op die lijst.
 * - Van wat weg ging blijft een regel staan: hoeveel, van wanneer en wie ja zei. Zo kun je laten zien dat je opruimt. In het logboek van de cloud staan geen namen.
 * - Wat vastligt houdt `vast.ts` tegen, overal waar iets weg kan. Een slot eraf halen kan altijd, en staat in het logboek.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { getFile } from "../bestanden/basis.js";
import { pathOf } from "../bestanden/store.js";
import { mailWegDagen } from "../bewaren.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { dagHier } from "../dag.js";
import { db, getSetting, setSetting } from "../db.js";
import { adem } from "../druk.js";
import { ernaast } from "../leesdraad.js";
import { labelsOf } from "../mail/labels.js";
import { wisBerichten } from "../mail/store.js";
import { dagenErbij } from "../papieren/termijn.js";
import { bewaarDagen } from "../prullenbak.js";
import { logSoorten, schrijf } from "../rollen/logboek.js";
import { getUser, OWNER_ID } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { DAARNA, TERMIJNEN, VANAF } from "./kern.js";
import { blad, gooiWeg, houd, houdAlles, soortVan, telling } from "./lijst.js";
import { eigenaren, regelVan, type Eigenaar } from "./stand.js";
import { FEATURE, fout, regelsVan, slotOp, type Regel } from "./vast.js";
import { voorbeeldVoor, VOORBEELDEN } from "./voorstel.js";

FEATURES.push(FEATURE);
registreerVertrek({ id: "bewaartermijnen", naam: "Bewaartermijnen", eigen: true, tabellen: ["bewaarregels", "vastgezet", "bewaar_houd", "mail_weg", "bewaar_verslag"] });
logSoorten("weg", { "termijn-bij": "Bewaartermijn gekozen", "termijn-losser": "Bewaartermijn korter of weg", "vast-bij": "Vastgezet tot een datum", "vast-weg": "Slot eerder eraf", "termijn-op": "Opgeruimd na de bewaartermijn" });

const DAG = 864e5, MAX_REGELS = 200;
/** Zo lang staat iets op de lijst voordat het vanzelf weggaat, en zo lang wacht je cloud ook na een nieuwe of gewijzigde keuze. */
export const RUIM = 14;
const MAILMAPPEN: Record<string, string> = { inbox: "Postvak IN", archive: "Archief", sent: "Verzonden" };
const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(FEATURE) ? "Je servers worden nog bijgewerkt. Bewaartermijnen kan zodra alle dataservers de nieuwste versie draaien." : null);

const mapNaam = (r: Regel) => { const p = pathOf(db, Number(r.ding)); return p.length ? p : null; };
const naamVan = (r: Regel) => (r.soort === "map" ? mapNaam(r)?.at(-1)?.name ?? "" : r.soort === "label" ? r.ding : MAILMAPPEN[r.ding] ?? r.ding);
const tel = async (r: Regel, baan: "mensen" | "achtergrond" = "mensen") => {
  const n = r.daarna === "niets" ? 0 : (await telling(r, dagHier(), Date.now(), baan)).aantal;
  if (n !== r.open) db.prepare("UPDATE bewaarregels SET open = ? WHERE id = ?").run(n, r.id);
  return n;
};
/** Laat deze keuze iets eerder los dan de vorige? Dat hoort in het logboek. */
const losser = (oud: Regel, nieuw: Pick<Regel, "termijn" | "vast" | "vanaf">) => oud.vast > nieuw.vast || (!!oud.vast && (weken(nieuw.termijn) < weken(oud.termijn) || (oud.vanaf === "jaar" && nieuw.vanaf !== "jaar")));
const weken = (t: string) => Number(t.slice(0, -1)) * (t.endsWith("m") ? 4.35 : 1);

interface Invoer { termijn: string; vanaf: Regel["vanaf"]; vast: Regel["vast"]; daarna: Regel["daarna"] }
const INVOER = { termijn: { enum: TERMIJNEN.map(([t]) => t) }, vanaf: { enum: VANAF }, vast: integer(0, 2), daarna: { enum: DAARNA } };
function klopt(soort: Regel["soort"], ding: string, i: Invoer) {
  if (soort !== "map" && i.vanaf === "komst") throw fout(400, "Bij mail telt de datum van het bericht.");
  if (soort !== "map" && i.vast === 2) i.vast = 1; // een bericht verandert nooit
  if (ding === "inbox" && soort === "mailmap" && i.vast) throw fout(400, "Uit Postvak IN verplaats je mail vaak. Zet mail liever vast in Archief of Verzonden, of met een label.");
  if (!i.vast && i.daarna === "niets") throw fout(400, "Kies wat er na die tijd gebeurt, of dat het tot die tijd niet weg mag.");
}
const DING = object({ id: string(60) }, ["id"]);

// ───────── De vaste ronde ─────────

const alleen = () => !(runtime.enabled && !runtime.isLeader()) && !dicht();
const bezig = new Set<string>();
/** Elk uur: de prullenbak van de mail. Eén keer per dag, of met `nuDoen`: tellen wat er over zijn termijn is, en wat vanzelf mag gaan weggooien. */
export async function bewaarRonde(nu = Date.now(), nuDoen = false) {
  if (!alleen()) return;
  await mailPrullenbak(nu);
  const vandaag = dagHier(nu); if (!nuDoen && getSetting("bewaartermijn_dag") === vandaag) return;
  db.prepare("DELETE FROM bewaarregels WHERE soort = 'map' AND NOT EXISTS (SELECT 1 FROM files WHERE id = CAST(ding AS INTEGER))").run();
  db.prepare("DELETE FROM vastgezet WHERE tot < ? OR file_id NOT IN (SELECT id FROM files)").run(vandaag);
  db.prepare("DELETE FROM bewaar_houd WHERE tot < ? OR (soort = 'bestand' AND ding NOT IN (SELECT id FROM files)) OR (soort = 'mail' AND ding NOT IN (SELECT id FROM messages))").run(nu);
  for (const { id } of db.prepare("SELECT id FROM bewaarregels WHERE daarna <> 'niets' ORDER BY gemaakt").all() as { id: string }[]) {
    await adem(); if (!alleen()) return;
    const r = db.prepare("SELECT * FROM bewaarregels WHERE id = ?").get(id) as Regel | undefined; if (!r || bezig.has(id)) continue;
    if (r.daarna === "vanzelf" && r.gewijzigd < nu - RUIM * DAG) {
      bezig.add(id);
      try { const n = await gooiWeg(r, dagenErbij(vandaag, -RUIM), nu, { door: null, naam: naamVan(r) }); if (n) schrijf(0, { soort: "termijn-op", detail: String(n) }, nu); } finally { bezig.delete(id); }
    }
    await tel(r, "achtergrond");
  }
  setSetting("bewaartermijn_dag", vandaag);
}

/**
 * Mail in de prullenbak en bij spam. Een bericht heeft geen tijdstip van weggooien; `mail_weg` onthoudt sinds wanneer je cloud het daar zag. Zet iemand deze
 * keuze aan, dan begint de tijd dus pas dan te lopen. Wat een bewaartermijn weggooide, gaat na de gewone tijd van de prullenbak weg, ook als dit uit staat.
 */
async function mailPrullenbak(nu: number) {
  const DAAR = "folder IN ('trash','spam')", dagen = new Map<number, number>(), voor = (u: number) => { let n = dagen.get(u); if (n === undefined) dagen.set(u, (n = mailWegDagen(u))); return n; };
  const terug = await ernaast(`SELECT message_id FROM mail_weg WHERE message_id NOT IN (SELECT id FROM messages WHERE ${DAAR})`, "achtergrond").pluck<number>().all();
  const uit = db.prepare("DELETE FROM mail_weg WHERE message_id = ?"); if (terug.length) db.transaction(() => { for (const id of terug) uit.run(id); })();
  const mensen = [...new Set([OWNER_ID, ...db.prepare("SELECT id FROM users WHERE status != 'removed'").pluck().all() as number[]])].filter((u) => voor(u) > 0);
  if (mensen.length) {
    const nieuw = await ernaast<{ id: number; user_id: number }>(`SELECT id, user_id FROM messages WHERE user_id IN (${mensen.join(",")}) AND ${DAAR} AND id NOT IN (SELECT message_id FROM mail_weg)`, "achtergrond").all();
    const zet = db.prepare("INSERT OR IGNORE INTO mail_weg (message_id, user_id, sinds, regel) SELECT id, user_id, ?, 0 FROM messages WHERE id = ?");
    for (let i = 0; i < nieuw.length; i += 1000) { db.transaction(() => { for (const m of nieuw.slice(i, i + 1000)) zet.run(nu, m.id); })(); await adem(); }
  }
  const weg = db.prepare("SELECT DISTINCT user_id FROM mail_weg").pluck().all() as number[], nog = db.prepare(`SELECT 1 FROM messages WHERE id = ? AND ${DAAR}`);
  for (const u of weg) {
    const n = voor(u), ids = db.prepare("SELECT message_id FROM mail_weg WHERE user_id = ? AND ((regel = 1 AND sinds < ?) OR (? > 0 AND regel = 0 AND sinds < ?))").pluck().all(u, nu - bewaarDagen(u) * DAG, n, nu - n * DAG) as number[];
    for (let i = 0; i < ids.length; i += 100) { const l = ids.slice(i, i + 100).filter((id) => nog.get(id)); wisBerichten(l); db.transaction(() => { for (const id of ids.slice(i, i + 100)) uit.run(id); })(); await adem(); }
  }
}

// ───────── Het scherm ─────────

const weggezet = (user: number): string[] => { try { return JSON.parse(getSetting(`bewaar_voorstel_weg:${user}`) ?? "[]"); } catch { return []; } };
/** Mappen en labels waarvan de naam bij een bekende termijn past, en die nog geen termijn hebben. */
async function voorstellen(e: Eigenaar) {
  const niet = new Set(weggezet(e.id)), uit: { van: number; soort: "map" | "label"; ding: string; naam: string; voorbeeld: string; waarom: string }[] = [];
  const erbij = (soort: "map" | "label", ding: string, naam: string) => { const v = voorbeeldVoor(naam); if (v && !niet.has(`${soort}:${ding}`)) uit.push({ van: e.id, soort, ding, naam, voorbeeld: v.id, waarom: v.waarom }); };
  if (e.bestanden) {
    const al = new Set(regelsVan(e.id, "map").map((r) => Number(r.ding))), mappen = await ernaast<{ id: number; name: string; parent_id: number | null }>("SELECT id, name, parent_id FROM files WHERE user_id = ? AND is_folder = 1 AND deleted_at IS NULL ORDER BY id").all(e.id);
    const per = new Map(mappen.map((m) => [m.id, m])), onder = (m: { parent_id: number | null }) => { for (let op = m.parent_id, n = 0; op !== null && n < 100; n++) { const o = per.get(op); if (!o) return false; if (al.has(op) || voorbeeldVoor(o.name)) return true; op = o.parent_id; } return false; };
    for (const m of mappen) if (!al.has(m.id) && !onder(m)) erbij("map", String(m.id), m.name);
  }
  if (e.mail) { const al = new Set(regelsVan(e.id, "label").map((r) => r.ding)); for (const l of labelsOf(e.id)) if (!al.has(l)) erbij("label", l, l); }
  return uit;
}
const toon = (r: Regel, e: Eigenaar) => {
  const pad = r.soort === "map" ? mapNaam(r) : null;
  return { id: r.id, van: e.id, vanNaam: e.naam, soort: r.soort, ding: r.ding, naam: naamVan(r), pad: pad?.slice(0, -1).map((p) => p.name).join(" / ") ?? "", termijn: r.termijn, vanaf: r.vanaf, vast: r.vast, daarna: r.daarna, open: r.open,
    vanzelfOp: r.daarna === "vanzelf" ? Math.max(Date.now(), r.gewijzigd + RUIM * DAG) : null, weg: r.soort === "map" && !!getFile(Number(r.ding))?.deleted_at };
};

export function bewaartermijnRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (_req, reply) => { const why = dicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });
  const van = (req: FastifyRequest, id: number | undefined, wat: "bestanden" | "mail") => { const ik = uid(req), e = eigenaren(ik).find((x) => x.id === (id ?? ik)); if (!e?.[wat]) throw fout(404, "Daar kun je geen bewaartermijn voor kiezen."); return e; };
  const mijne = (req: FastifyRequest<{ Params: { id: string } }>) => { const r = regelVan(uid(req), req.params.id); if (!r) throw fout(404, "Deze bewaartermijn bestaat niet meer."); return r; };
  const dagVan = (dag: string) => { const nu = dagHier(); if (dag > nu || dag < dagenErbij(nu, -2)) throw fout(409, "De lijst is intussen veranderd. Kijk hem nog eens na."); return dag; };

  app.get("/api/bewaartermijnen", async (req) => {
    const ik = uid(req), wie = eigenaren(ik), regels = [], vast = [], verslag = [], voorstel = [];
    for (const e of wie) {
      for (const r of db.prepare("SELECT * FROM bewaarregels WHERE user_id = ? ORDER BY gemaakt").all(e.id) as Regel[]) if (r.soort === "map" ? e.bestanden : e.mail) { r.open = await tel(r); regels.push(toon(r, e)); }
      if (e.bestanden) for (const v of db.prepare("SELECT v.*, f.name, f.is_folder FROM vastgezet v JOIN files f ON f.id = v.file_id WHERE v.user_id = ? AND v.tot >= ? AND f.deleted_at IS NULL ORDER BY v.tot, f.name LIMIT 500").all(e.id, dagHier()) as { file_id: number; name: string; is_folder: number; tot: string; reden: string; door: number }[])
        vast.push({ bestand: v.file_id, naam: v.name, isMap: !!v.is_folder, tot: v.tot, reden: v.reden, van: e.id, vanNaam: e.naam, door: v.door === ik ? "" : getUser(v.door)?.name ?? "" });
      for (const l of db.prepare("SELECT * FROM bewaar_verslag WHERE user_id = ? ORDER BY op DESC LIMIT 100").all(e.id) as { id: string; naam: string; soort: string; termijn: string; aantal: number; bytes: number; oudste: number; nieuwste: number; door: number | null; op: number }[])
        verslag.push({ ...l, user_id: undefined, vanNaam: e.naam, door: l.door === null ? null : getUser(l.door)?.name ?? "" });
      voorstel.push(...(await voorstellen(e)));
    }
    return { regels, vast, verslag: verslag.sort((a, b) => b.op - a.op).slice(0, 100), voorstellen: voorstel.slice(0, 20), voorbeelden: Object.fromEntries(VOORBEELDEN.map((v) => [v.id, v.keuze])), termijnen: TERMIJNEN, ruim: RUIM,
      wie: wie.map((e) => ({ ...e, labels: e.mail ? labelsOf(e.id) : [] })), prullenbak: bewaarDagen(ik), mailWeg: mailWegDagen(ik),
      administratie: db.prepare("SELECT COUNT(*) FROM bewaard WHERE user_id = ? AND tot >= ? AND tot < '9999'").pluck().get(ik, dagHier()) as number };
  });

  app.post<{ Body: Invoer & { van?: number; soort: Regel["soort"]; ding: string } }>("/api/bewaartermijnen", { schema: { body: object({ van: integer(1), soort: { enum: ["map", "label", "mailmap"] }, ding: { ...string(1000), minLength: 1 }, ...INVOER }, ["soort", "ding", "termijn", "vanaf", "vast", "daarna"]) } }, async (req) => {
    const b = req.body, e = van(req, b.van, b.soort === "map" ? "bestanden" : "mail"), ik = uid(req), nu = Date.now(); klopt(b.soort, b.ding, b);
    let ding = b.ding;
    if (b.soort === "map") { const f = getFile(Number(ding)); if (!f || f.user_id !== e.id || !f.is_folder || f.deleted_at) throw fout(404, "Deze map bestaat niet meer."); ding = String(f.id); }
    else if (b.soort === "label" ? !labelsOf(e.id).includes(ding) : !(ding in MAILMAPPEN)) throw fout(404, "Dit label bestaat niet meer.");
    if (regelsVan(e.id, b.soort).some((r) => r.ding === ding)) throw fout(409, "Hier staat al een bewaartermijn op.");
    if ((db.prepare("SELECT COUNT(*) FROM bewaarregels WHERE user_id = ?").pluck().get(e.id) as number) >= MAX_REGELS) throw fout(400, `Je kunt hooguit ${MAX_REGELS} bewaartermijnen hebben.`);
    const id = crypto.randomUUID();
    db.prepare("INSERT INTO bewaarregels (id, user_id, soort, ding, termijn, vanaf, vast, daarna, door, gemaakt, gewijzigd) VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(id, e.id, b.soort, ding, b.termijn, b.vanaf, b.vast, b.daarna, ik, nu, nu);
    schrijf(ik, { soort: "termijn-bij", over: e.id === ik ? null : e.id, detail: b.soort });
    const r = regelVan(ik, id)!; r.open = await tel(r); return toon(r, e);
  });
  app.patch<{ Params: { id: string }; Body: Invoer }>("/api/bewaartermijnen/:id", { schema: { params: DING, body: object(INVOER, ["termijn", "vanaf", "vast", "daarna"]) } }, async (req) => {
    const r = mijne(req), b = req.body, ik = uid(req); klopt(r.soort, r.ding, b);
    db.prepare("UPDATE bewaarregels SET termijn = ?, vanaf = ?, vast = ?, daarna = ?, gewijzigd = ? WHERE id = ?").run(b.termijn, b.vanaf, b.vast, b.daarna, Date.now(), r.id);
    if (losser(r, b)) schrijf(ik, { soort: "termijn-losser", over: r.user_id === ik ? null : r.user_id, detail: r.soort });
    const nu = mijne(req); nu.open = await tel(nu); return toon(nu, eigenaren(ik).find((e) => e.id === nu.user_id)!);
  });
  app.delete<{ Params: { id: string } }>("/api/bewaartermijnen/:id", { schema: { params: DING } }, async (req) => {
    const r = mijne(req), ik = uid(req); db.prepare("DELETE FROM bewaarregels WHERE id = ?").run(r.id);
    if (r.vast) schrijf(ik, { soort: "termijn-losser", over: r.user_id === ik ? null : r.user_id, detail: r.soort });
    return { ok: true };
  });
  app.put<{ Body: { van?: number; soort: string; ding: string } }>("/api/bewaartermijnen/voorstel/weg", { schema: { body: object({ van: integer(1), soort: { enum: ["map", "label"] }, ding: string(1000) }, ["soort", "ding"]) } }, async (req) => {
    const e = van(req, req.body.van, req.body.soort === "map" ? "bestanden" : "mail"); setSetting(`bewaar_voorstel_weg:${e.id}`, JSON.stringify([...new Set([...weggezet(e.id), `${req.body.soort}:${req.body.ding}`])].slice(-500))); return { ok: true };
  });

  // De lijst: bekijken, houden en weggooien.
  app.get<{ Params: { id: string }; Querystring: { dag?: string; vanaf?: number; aantal?: number } }>("/api/bewaartermijnen/:id/lijst", { schema: { params: DING, querystring: object({ dag: string(10), vanaf: integer(0), aantal: integer(1, 100) }) } }, async (req) => {
    const r = mijne(req), dag = req.query.dag ? dagVan(req.query.dag) : dagHier(), nu = Date.now(), [t, items] = [await telling(r, dag, nu), await blad(r, dag, nu, req.query.vanaf ?? 0, req.query.aantal ?? 50)];
    return { ...toon(r, eigenaren(uid(req)).find((e) => e.id === r.user_id)!), dag, ...t, wat: soortVan(r), items, prullenbak: bewaarDagen(r.user_id) };
  });
  app.post<{ Params: { id: string }; Body: { dag: string; kenmerk: string } }>("/api/bewaartermijnen/:id/weg", { schema: { params: DING, body: object({ dag: string(10), kenmerk: string(60) }, ["dag", "kenmerk"]) } }, async (req) => {
    const r = mijne(req), ik = uid(req); if (bezig.has(r.id)) throw fout(409, "Je cloud is deze lijst al aan het opruimen.");
    bezig.add(r.id);
    const werk = gooiWeg(r, dagVan(req.body.dag), Date.now(), { door: ik, naam: naamVan(r), kenmerk: req.body.kenmerk }).then(async (n) => { if (n) schrijf(ik, { soort: "termijn-op", over: r.user_id === ik ? null : r.user_id, detail: String(n) }); await tel(r); return n; }).finally(() => bezig.delete(r.id));
    // Duizenden berichten kosten even: dan loopt het door terwijl je iets anders doet.
    let klok: NodeJS.Timeout | undefined; const lang = new Promise<null>((ok) => { klok = setTimeout(() => ok(null), 20_000); });
    const n = await Promise.race([werk, lang]).finally(() => clearTimeout(klok));
    if (n === null) werk.catch((err) => console.error("bewaartermijnen:", (err as Error).message));
    return { ok: true, aantal: n, bezig: n === null };
  });
  app.post<{ Params: { id: string }; Body: { dingen?: number[]; dag?: string; kenmerk?: string } }>("/api/bewaartermijnen/:id/houd", { schema: { params: DING, body: object({ dingen: { ...list(integer(1), 200), minItems: 1 }, dag: string(10), kenmerk: string(60) }) } }, async (req) => {
    const r = mijne(req), b = req.body, nu = Date.now(), daar = db.prepare(`SELECT 1 FROM ${r.soort === "map" ? "files" : "messages"} WHERE id = ? AND user_id = ?`);
    let n = 0; if (b.dingen) { const ids = b.dingen.filter((id) => daar.get(id, r.user_id)); houd(r, ids, nu); n = ids.length; } else if (b.dag && b.kenmerk) n = await houdAlles(r, dagVan(b.dag), nu, b.kenmerk); else throw fout(400, "Kies wat je wilt houden.");
    await tel(r); return { ok: true, aantal: n };
  });

  // Eén bestand of map vastzetten tot een datum.
  const bestand = (req: FastifyRequest<{ Params: { bestand: number } }>) => { const f = getFile(req.params.bestand); if (!f || f.deleted_at || !eigenaren(uid(req)).some((e) => e.id === f.user_id && e.bestanden)) throw fout(404, "Dit bestand of deze map bestaat niet meer."); return f; };
  const BESTAND = object({ bestand: integer(1) }, ["bestand"]);
  app.get<{ Params: { bestand: number } }>("/api/bewaartermijnen/vast/:bestand", { schema: { params: BESTAND } }, async (req) => {
    const f = bestand(req), eigen = db.prepare("SELECT tot, reden FROM vastgezet WHERE file_id = ? AND tot >= ?").get(f.id, dagHier()) as { tot: string; reden: string } | undefined, s = slotOp(f), r = f.is_folder ? regelsVan(f.user_id, "map").find((x) => Number(x.ding) === f.id) : undefined;
    return { naam: f.name, isMap: !!f.is_folder, eigen: eigen ?? null, slot: s && { tot: s.tot, map: s.map ? getFile(s.map)?.name ?? "" : "" }, regel: r?.id ?? null };
  });
  app.put<{ Params: { bestand: number }; Body: { tot: string; reden?: string } }>("/api/bewaartermijnen/vast/:bestand", { schema: { params: BESTAND, body: object({ tot: { type: "string", pattern: "^20\\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$" }, reden: string(200) }, ["tot"]) } }, async (req) => {
    const f = bestand(req), ik = uid(req), { tot } = req.body, oud = db.prepare("SELECT tot FROM vastgezet WHERE file_id = ? AND tot >= ?").pluck().get(f.id, dagHier()) as string | undefined;
    if (Number.isNaN(Date.parse(tot)) || tot < dagHier()) throw fout(400, "Kies een dag die nog komt.");
    db.prepare("INSERT INTO vastgezet (file_id, user_id, tot, reden, door, gemaakt) VALUES (?,?,?,?,?,?) ON CONFLICT(file_id) DO UPDATE SET tot = excluded.tot, reden = excluded.reden, door = excluded.door, user_id = excluded.user_id").run(f.id, f.user_id, tot, (req.body.reden ?? "").trim(), ik, Date.now());
    schrijf(ik, { soort: oud && tot < oud ? "vast-weg" : "vast-bij", over: f.user_id === ik ? null : f.user_id, detail: tot });
    return { ok: true };
  });
  app.delete<{ Params: { bestand: number } }>("/api/bewaartermijnen/vast/:bestand", { schema: { params: BESTAND } }, async (req) => {
    const f = bestand(req), ik = uid(req), oud = db.prepare("SELECT tot FROM vastgezet WHERE file_id = ?").pluck().get(f.id) as string | undefined; if (!oud) throw fout(404, "Dit ligt niet vast.");
    db.prepare("DELETE FROM vastgezet WHERE file_id = ?").run(f.id);
    if (oud >= dagHier()) schrijf(ik, { soort: "vast-weg", over: f.user_id === ik ? null : f.user_id, detail: oud });
    return { ok: true };
  });
}
