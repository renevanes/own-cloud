/**
 * Papieren: een archief voor contracten, polissen, garantiebewijzen en brieven. Een scan of bijlage wordt gelezen (herkennen.ts), je krijgt een voorstel te zien
 * dat je verbetert, en pas daarna gaat het bestand naar zijn map (opbergen.ts). Loopt iets af, of moet je op tijd opzeggen, dan staat het op Vandaag of in Taken.
 *
 * - Alles gebeurt met vaste regels op je eigen server. Bij elke vondst staat de zin waar hij in stond.
 * - Het bestand blijft een gewoon bestand in Bestanden. Weg uit Papieren is niet weg uit Bestanden. Is het bestand weg, of ligt het nog alleen in de Kluis, dan
 *   verdwijnen ook de gegevens hier.
 * - Facturen horen bij Werk (src/inkoop). Die slaan we over, behalve als je er zelf een in Papieren zet.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { requireAuth, uid } from "../auth.js";
import { blocked as bestandenDicht, fail, getFile } from "../bestanden/basis.js";
import { naScan } from "../bestanden/scannen.js";
import { viewType } from "../bestanden/store.js";
import { view } from "../bestanden/stuur.js";
import { ensureLocal } from "../blobs.js";
import { STANDAARD } from "../calendar/tijdzone.js";
import { runtime } from "../cluster/runtime.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { LEEST } from "../documentlezer.js";
import { documentTekst } from "../documenttekst.js";
import { adem } from "../druk.js";
import { onderdeelAan, registreerOnderdeel, requireOnderdeel } from "../gebruik/index.js";
import { afzenderNaam, beoordeel, domeinVan, herken } from "../inkoop/herkennen.js";
import { eigenVan, postvakkenAlleen, sleutels, type Afzender } from "../inkoop/index.js";
import { bijlageNaam } from "../mail/bijlagen.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { openOmgeving } from "../omgevingen/index.js";
import { plat } from "../plat.js";
import { mijnPostvakken } from "../postvakken/toegang.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { streek } from "../taal/index.js";
import { listUsers, type User } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { boundedWork } from "../work.js";
import { zoekbron } from "../zoeken.js";
import { belangrijk, lees as leesPapier, woordVoor, type Leer } from "./herkennen.js";
import { DEEL, INDELINGEN, keuzesVan, PAPIEREN_FEATURE, WAAR, wisKeuzes, zetKeuzes, type Keuzes } from "./keuzes.js";
import { aandachtVan, dubbelVan, kort, lees, ligtVast, lijst, nuAan, rijen, rijVan, SORTEER, standVan, telNieuw, voorafVan, volgende, voorganger, type Gelezen, type Rij, type Vraag } from "./lijst.js";
import { berg, inAdministratie, inPapieren, nieuweMap, opZijnPlek, plan, soortNaam, takenlijst } from "./opbergen.js";
import { SOORT_IDS, SOORTEN, type Soort } from "./soorten.js";
import { TERMIJN } from "./termijn.js";

registreerOnderdeel({ id: DEEL, naam: "Papieren", uitleg: "Je contracten, polissen en garantiebewijzen bij elkaar, met een seintje als je moet opzeggen of als iets afloopt.", voor: ["alleen", "gezin", "zelfstandige", "bedrijf"], label: "proef", pakket: "documenten", icoon: "archief", scherm: true,
  kan: ["Scannen, of een bestand kiezen", "Je cloud stelt voor wat het is en waar het hoort", "Op tijd horen wanneer je kunt opzeggen"],
  gegevens: "Alles blijft in je eigen cloud.",
});
registreerSoort({ id: "taken.papier", onderdeel: "taken", deel: DEEL, naam: "Een papier vraagt aandacht", uitleg: "Een contract dat je op tijd moet opzeggen, of een garantie of rekening die afloopt.", standaard: { telefoon: false, computer: false, belang: "stil" }, direct: true });
registreerVertrek({ id: DEEL, naam: "Papieren", tabellen: ["papieren"] });
registreerVertrek({ id: "papieren-eigen", naam: "Wat Papieren van je leerde", eigen: true, tabellen: ["papier_gezien", "papier_leer"], wissen: wisKeuzes });
zoekbron({ soort: DEEL, titel: "Papieren", icoon: "archief", zoek(me, woorden, hoeveel, vanaf) {
  if (!onderdeelAan(DEEL, me) || runtime.featureMissing(PAPIEREN_FEATURE)) return { totaal: 0, items: [] };
  const r = lijst(me, { q: woorden.join(" "), sorteer: "nieuw", aantal: hoeveel, vanaf }, (s) => soortNaam(me, s));
  return { totaal: r.totaal, items: r.items.map((p) => ({ id: p.id, titel: p.titel || soortNaam(me, p.soort), sub: p.afzender, datum: p.datum ? Date.parse(`${p.datum}T12:00:00Z`) : undefined, naar: `#deel/${DEEL}/${p.id}` })) };
} });

const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(PAPIEREN_FEATURE) ? "Je servers worden nog bijgewerkt. Papieren kan zodra alle dataservers de nieuwste versie draaien." : bestandenDicht());
const zeg = (me: number, tekst: string) => vertaalBericht(taalVoor(me), tekst, { los: true });
const dagUit = (ms: number) => dagHier(ms), eindVan = (naam: string) => /\.([a-z0-9]+)$/i.exec(naam)?.[1].toLowerCase() ?? "", leesbaar = (naam: string) => ["pdf", ...LEEST].includes(eindVan(naam));

// ───────── Lezen ─────────

interface Bron { bron: "mail" | "bestand"; ding: number; naam: string; tekst: string; op: number; bericht?: { id: number; onderwerp: string; van: Afzender | null } }
const gezien = (me: number, soort: "mail" | "bestand" | "oud", ding: number) => db.prepare("INSERT OR IGNORE INTO papier_gezien (soort, ding, user_id) VALUES (?,?,?)").run(soort, ding, me);
function leerVan(me: number, s: string[]): Leer & { naam?: string } {
  for (const x of s) { const l = db.prepare("SELECT leer FROM papier_leer WHERE user_id = ? AND sleutel = ?").pluck().get(me, x) as string | undefined; if (l) return JSON.parse(l); }
  return {};
}
/** Instanties die hun naam nooit met "B.V." schrijven. */
const INSTANTIE = /(?<!\p{L})(Belastingdienst|Dienst Toeslagen|UWV|RDW|DUO|CJIB|CAK|SVB|Sociale Verzekeringsbank|Kadaster|Kamer van Koophandel|(?:Gemeente|Provincie|Waterschap|Hoogheemraadschap) (?:'s-)?\p{Lu}[\p{L}-]{2,30})(?!\p{L})/u;
const zonderVorm = (s: string) => s.replace(/[ ,]+(?:B\. ?V\.?|BV|N\. ?V\.?|NV|V\. ?O\. ?F\.?|VOF|Ltd\.?|GmbH|LLC|Inc\.?)$/u, "").trim();
/** Alles wat we over dit papier kunnen zeggen, ook van wie het komt. */
function voorstel(me: number, b: Bron, eigen: Set<string>, vandaag = dagHier()) {
  const van = b.bericht?.van ?? null, g = herken(b.tekst.slice(0, 60_000), {}, eigen), instantie = INSTANTIE.exec(b.tekst.slice(0, 3000))?.[1] ?? "";
  // Bij een papier zegt de naam erop meer dan wie het mailde: dat is vaak een medewerker.
  const mail = van ? afzenderNaam(van.naam) : "", bekend = instantie || zonderVorm(g.naam) || mail, s = [...sleutels(g, van, eigen), instantie ? `n:${plat(instantie)}` : ""].filter(Boolean), leer = leerVan(me, s), p = leesPapier(b.tekst, { naam: b.naam, onderwerp: b.bericht?.onderwerp, leer, vandaag });
  if (p.soort === "rekening") { p.eind ??= g.vervalt ?? null; p.bedrag ??= g.incl ?? null; p.kenmerk ||= g.nummer ?? ""; }
  const afzender = leer.naam || bekend || g.domein || (van ? domeinVan(van.adres.split("@")[1] ?? "") : ""), datum = p.datum ?? (b.bericht ? dagUit(b.op) : null);
  const gelezen: Gelezen = { sleutels: s, waar: p.waar, velden: { soort: p.soort, datum: p.datum, eind: p.eind, kenmerk: p.kenmerk, afzender } };
  return { p, g, rij: { afzender, soort: p.soort, titel: p.titel, datum, begin: p.begin, eind: p.eind, opzeg: p.opzeg, verlengt: p.verlengt, bedrag: p.bedrag, per: p.per, valuta: g.valuta, kenmerk: p.kenmerk, gelezen: JSON.stringify(gelezen) } };
}
const VELD = ["afzender", "soort", "titel", "datum", "begin", "eind", "opzeg", "verlengt", "bedrag", "per", "valuta", "kenmerk", "gelezen"] as const;
type Velden = ReturnType<typeof voorstel>["rij"];
function zet(me: number, b: Bron, v: Velden | null): string {
  const id = crypto.randomUUID(), nu = Date.now(); gezien(me, b.bron, b.ding);
  db.prepare("INSERT OR IGNORE INTO papieren (id,user_id,status,bron,ding,message_id,file_id,naam,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?,?,?,?)").run(id, me, v ? "nieuw" : "leest", b.bron, b.ding, b.bericht?.id ?? null, b.bron === "bestand" ? b.ding : null, b.naam, nu, nu);
  const er = db.prepare("SELECT id FROM papieren WHERE user_id = ? AND bron = ? AND ding = ?").pluck().get(me, b.bron, b.ding) as string;
  if (v && er === id) vul(id, v); return er;
}
const vul = (id: string, v: Velden) => db.prepare(`UPDATE papieren SET status='nieuw', gewijzigd=?, ${VELD.map((k) => `${k}=?`).join(", ")} WHERE id=?`).run(Date.now(), ...VELD.map((k) => v[k]), id);

/** Een papier waarvan je cloud alles al weet, zoals een contract dat je zelf maakte en liet ondertekenen (src/tekenen). Ook dit kijk je eerst na. */
export function zetBekend(me: number, file: number, v: { afzender: string; titel: string; soort: Soort; datum: string; begin: string | null; eind: string | null; opzeg: string }): string | null {
  const f = getFile(file); if (!f || f.user_id !== me || dicht() || !onderdeelAan(DEEL, me)) return null;
  const gelezen: Gelezen = { sleutels: [], waar: {}, velden: {} };
  return zet(me, { bron: "bestand", ding: f.id, naam: f.name, tekst: "", op: f.created }, { ...v, verlengt: "", bedrag: null, per: "", valuta: "EUR", kenmerk: "", gelezen: JSON.stringify(gelezen) } as Velden);
}

/** De tekst van een bestand, als die er al is. null = wordt nog gelezen. */
function tekstVan(file: number): string | null {
  const t = db.prepare("SELECT t.status, t.text FROM file_text t JOIN files f ON f.id = t.file_id AND f.sha256 = t.sha256 WHERE t.file_id = ?").get(file) as { status: string; text: string | null } | undefined;
  return t && ["done", "leeg", "failed"].includes(t.status) ? t.text ?? "" : null;
}
/** Een nieuwe scan. De tekst komt later; tot die tijd staat hij te wachten. */
naScan.push((me, file) => {
  const f = getFile(file); if (!f || f.user_id !== me || dicht() || !onderdeelAan(DEEL, me)) return;
  if (inPapieren(me, f.parent_id) || (keuzesVan(me).scans && !inAdministratie(f.parent_id))) zet(me, { bron: "bestand", ding: f.id, naam: f.name, tekst: "", op: f.created }, null);
});

// ───────── Op de achtergrond ─────────

const WACHT = 10 * 60_000, PER_KEER = 200;
/** Is een mail of bestand echt weg, dan bewaren we er ook niets meer over, ook niet wat we van die afzender leerden. */
function ruim() {
  const weg = db.prepare(`SELECT id, user_id, gelezen FROM papieren p WHERE CASE WHEN p.file_id IS NULL THEN NOT EXISTS (SELECT 1 FROM attachments a WHERE a.id = p.ding) ELSE NOT EXISTS (SELECT 1 FROM files f WHERE f.id = p.file_id AND f.user_id = p.user_id) END LIMIT 500`).all() as Rij[];
  if (weg.length) db.transaction(() => weg.forEach(wis))();
}
function wis(r: Pick<Rij, "id" | "user_id" | "gelezen">) {
  db.prepare("DELETE FROM papieren WHERE id = ?").run(r.id); db.prepare("UPDATE papieren SET vervangen = NULL WHERE user_id = ? AND vervangen = ?").run(r.user_id, r.id);
  for (const s of lees(r as Rij).sleutels) if (!db.prepare("SELECT 1 FROM papieren WHERE user_id = ? AND instr(gelezen, ?) LIMIT 1").get(r.user_id, JSON.stringify(s))) db.prepare("DELETE FROM papier_leer WHERE user_id = ? AND sleutel = ?").run(r.user_id, s);
}
async function uitMail(u: User, k: Keuzes, eigen: Set<string>, eind: number) {
  const me = u.id, vakken = postvakkenAlleen(me);
  // Alleen nummers, uit de index: de teksten zelf zijn te zwaar om elke ronde langs te lopen (zie documenttekst.ts).
  const ids = (db.prepare(`SELECT id FROM bijlage_tekst INDEXED BY bijlage_tekst_user WHERE user_id IN (${vakken.map(() => "?").join(",")}) EXCEPT SELECT ding FROM papier_gezien WHERE user_id = ? AND soort IN ('mail','oud') ORDER BY id DESC LIMIT 2000`).pluck().all(...vakken, me) as number[]);
  const zoek = db.prepare("SELECT t.naam, t.text, m.id AS bericht, m.subject, m.date, m.folder, m.from_addr, m.from_name FROM bijlage_tekst t JOIN messages m ON m.id = t.message_id JOIN attachments a ON a.id = t.id WHERE t.id = ?"), vanaf = Date.parse(`${k.vanaf}T00:00:00Z`), vandaag = dagHier();
  for (const [i, id] of ids.entries()) {
    if (Date.now() > eind || !runtime.isLeader()) return; if (i % 10 === 9) await adem();
    const r = zoek.get(id) as { naam: string; text: string; bericht: number; subject: string | null; date: number; folder: string; from_addr: string | null; from_name: string | null } | undefined;
    if (!r || r.date < vanaf) { gezien(me, "oud", id); continue; }
    if (!["inbox", "archive"].includes(r.folder) || !["pdf", "docx", "odt"].includes(eindVan(r.naam)) || r.text.length < 200) { gezien(me, "mail", id); continue; }
    const adres = r.from_addr ?? "", zelf = eigen.has(domeinVan(adres.split("@")[1] ?? "")) || adres.toLowerCase() === u.address.toLowerCase(), b: Bron = { bron: "mail", ding: id, naam: r.naam, tekst: r.text, op: r.date, bericht: { id: r.bericht, onderwerp: r.subject ?? "", van: zelf ? null : { adres, naam: r.from_name ?? "" } } };
    const v = voorstel(me, b, eigen, vandaag); if (goedGenoeg(me, b, v, vandaag)) zet(me, b, v.rij); else gezien(me, "mail", id);
  }
}
/** Alleen iets dat duidelijk een papier is, dat nog loopt en dat je nog niet hebt. */
function goedGenoeg(me: number, b: Bron, v: ReturnType<typeof voorstel>, vandaag: string): boolean {
  if (!belangrijk(v.p, b.naam, b.bericht?.onderwerp ?? "", b.tekst) || beoordeel(b.tekst.slice(0, 60_000), v.g, b.naam, b.bericht?.onderwerp ?? "").factuur) return false;
  return standVan({ ...v.rij, opgezegd: null } as Rij, vandaag).wat !== "voorbij" && !dubbelVan(me, { id: "", file_id: b.bron === "bestand" ? b.ding : null, afzender: v.rij.afzender, kenmerk: v.rij.kenmerk, eind: v.rij.eind, datum: v.rij.datum, soort: v.rij.soort });
}
async function uitBestanden(me: number, eigen: Set<string>, eind: number) {
  const ids = db.prepare("SELECT id FROM files WHERE user_id = ? AND is_folder = 0 AND deleted_at IS NULL AND (name LIKE '%.pdf' OR name LIKE '%.docx' OR name LIKE '%.odt') EXCEPT SELECT ding FROM papier_gezien WHERE user_id = ? AND soort = 'bestand' ORDER BY id DESC LIMIT 2000").pluck().all(me, me) as number[], vandaag = dagHier();
  for (const [i, id] of ids.entries()) {
    if (Date.now() > eind || !runtime.isLeader()) return; if (i % 10 === 9) await adem();
    const f = getFile(id), tekst = tekstVan(id); if (!f || tekst === null) continue;
    if (tekst.length < 200 || inAdministratie(f.parent_id)) { gezien(me, "bestand", id); continue; }
    const b: Bron = { bron: "bestand", ding: id, naam: f.name, tekst, op: f.created }, v = voorstel(me, b, eigen, vandaag); if (goedGenoeg(me, b, v, vandaag)) zet(me, b, v.rij); else gezien(me, "bestand", id);
  }
}
const dagTekst = (me: number, dag: string) => new Date(`${dag}T12:00:00Z`).toLocaleDateString(streek(taalVoor(me)), { day: "numeric", month: "long", timeZone: "UTC" });
/** Wat er te doen is, in één regel. Ook voor de taak en de melding. */
function watNu(r: Rij, dag: string): string {
  const s = standVan(r), op = dagTekst(r.user_id, dag), van = [r.titel || soortNaam(r.user_id, r.soort), r.afzender].filter(Boolean).join(", ");
  return `${zeg(r.user_id, r.soort === "rekening" ? `Betalen vóór ${op}` : s.wat === "opzeggen" ? `Opzeggen kan tot en met ${op}` : `Loopt af op ${op}`)}: ${van}`;
}
/** Zet een taak klaar als het zover is, en sluit hem als je het op het scherm van Papieren al regelde. Een taak die je afvinkt of weggooit telt als gedaan. */
function bijhouden(me: number, k: Keuzes) {
  const open = rijen(me, "p.status = 'goed' AND (p.eind IS NOT NULL OR p.taak_id IS NOT NULL)");
  for (const r of open) {
    const taak = r.taak_id ? db.prepare("SELECT done_at, deleted_at FROM tasks WHERE id = ? AND user_id = ?").get(r.taak_id, me) as { done_at: number | null; deleted_at: number | null } | undefined : undefined;
    let dag = nuAan(r, k);
    if (r.taak_id && r.taak_voor && (!taak || taak.done_at || taak.deleted_at)) { db.prepare("UPDATE papieren SET gehad = CASE WHEN gehad > taak_voor THEN gehad ELSE taak_voor END, taak_id = NULL WHERE id = ?").run(r.id); if (dag === r.taak_voor) dag = null; }
    else if (r.taak_id && dag !== r.taak_voor) sluitTaak(r);
    const taken = (k.waar === "taken" || k.waar === "beide") && !runtime.featureMissing("taken-v1");
    if (dag && taken && r.taak_voor !== dag) {
      const nu = Date.now(), id = Number(db.prepare("INSERT INTO tasks (user_id, list_id, title, note, due, repeat, tz, created, updated) VALUES (?,?,?,'',?,'',?,?,?)").run(me, takenlijst(r), watNu(r, dag).slice(0, 300), dagHier(), STANDAARD, nu, nu).lastInsertRowid);
      db.prepare("UPDATE papieren SET taak_id = ?, taak_voor = ? WHERE id = ?").run(id, dag, r.id);
    }
    if (dag && k.waar !== "nergens" && r.gemeld !== dag) { db.prepare("UPDATE papieren SET gemeld = ? WHERE id = ?").run(dag, r.id); meld(me, "taken.papier", { titel: watNu(r, dag), vertaald: true, link: `deel/${DEEL}/${r.id}`, sleutel: `papier:${r.id}:${dag}` }); }
  }
}
function sluitTaak(r: Rij) {
  const nu = Date.now(); if (r.taak_id) db.prepare("UPDATE tasks SET done_at = ?, updated = ? WHERE id = ? AND user_id = ? AND done_at IS NULL").run(nu, nu, r.taak_id, r.user_id);
  db.prepare("UPDATE papieren SET taak_id = NULL WHERE id = ?").run(r.id);
}
async function ronde(u: User, eind: number) {
  const me = u.id, k = keuzesVan(me); let eigen: Set<string> | null = null; const mijn = () => (eigen ??= eigenVan(me));
  for (const r of db.prepare("SELECT * FROM papieren WHERE user_id = ? AND status = 'leest' ORDER BY gemaakt LIMIT ?").all(me, PER_KEER) as Rij[]) {
    const f = r.file_id ? getFile(r.file_id) : undefined, tekst = f ? tekstVan(f.id) : null; if (tekst === null && Date.now() - r.gemaakt < WACHT) continue;
    vul(r.id, voorstel(me, { bron: "bestand", ding: r.ding, naam: f?.name ?? r.naam, tekst: tekst ?? "", op: r.gemaakt }, mijn()).rij);
  }
  if (k.mail) await uitMail(u, k, mijn(), eind);
  if (k.alles) await uitBestanden(me, mijn(), eind);
  bijhouden(me, k);
}
let bezig = false;
/** Leest nieuwe papieren en zet op tijd klaar wat aandacht vraagt. */
export async function drainPapieren(budget = 1500): Promise<void> {
  if (bezig || !runtime.isLeader() || dicht() || !onderdeelAan(DEEL)) return;
  bezig = true; const eind = Date.now() + budget;
  try {
    ruim();
    for (const u of listUsers().filter((x) => x.status === "active" && onderdeelAan(DEEL, x.id))) {
      try { await ronde(u, eind); } catch (e) { console.error("papieren:", (e as Error).message); } // bij een ander gaat het gewoon door
    }
  } finally { bezig = false; }
}

// ───────── De app ─────────

const DAG = { type: ["string", "null"], pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, TERM = { type: "string", pattern: "^$|^[1-9]\\d{0,2}[dwm]$" }, SOORT = { type: "string", enum: SOORT_IDS };
const INVOER = { afzender: string(100), soort: SOORT, titel: string(150), datum: DAG, eind: DAG, opzeg: TERM, verlengt: TERM, bedrag: { type: ["integer", "null"], minimum: 0, maximum: 1e11 }, per: { type: "string", enum: ["", "maand", "kwartaal", "jaar"] }, kenmerk: string(100), notitie: string(2000), vooraf: { type: ["integer", "null"], minimum: 0, maximum: 365 } };
type Invoer = Partial<Pick<Rij, "afzender" | "soort" | "titel" | "datum" | "eind" | "opzeg" | "verlengt" | "bedrag" | "per" | "kenmerk" | "notitie" | "vooraf">>;
const WEG = "Dit papier staat hier niet meer";
type Req = FastifyRequest<{ Params: { id: string } }>;
const geldig = (dag: string | null | undefined) => !dag || (Number.isFinite(Date.parse(`${dag}T00:00:00Z`)) && new Date(`${dag}T00:00:00Z`).toISOString().slice(0, 10) === dag);

export function papierRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", requireOnderdeel(DEEL));
  app.addHook("preHandler", async (_req, reply) => { const why = dicht(); if (why) return reply.code(503).header("Retry-After", "30").send({ error: why }); });
  const mijn = (req: Req) => { const r = rijVan(uid(req), req.params.id); if (!r) throw fail(404, WEG); return r; };
  const soorten = (me: number) => SOORT_IDS.map((id) => ({ id, naam: soortNaam(me, id) }));

  const lang = (req: FastifyRequest, id: string) => {
    const me = uid(req), r = rijVan(me, id); if (!r) throw fail(404, WEG);
    const k = keuzesVan(me), g = lees(r), f = r.file_id ? getFile(r.file_id) : undefined, open = r.status !== "goed", d = open ? dubbelVan(me, r) : undefined, oud = open && !d ? voorganger(me, r) : undefined;
    return { ...kort(r, k), begin: r.begin, opzeg: r.opzeg, verlengt: r.verlengt, bedrag: r.bedrag, per: r.per, valuta: r.valuta, kenmerk: r.kenmerk, notitie: r.notitie, vooraf: r.vooraf, standaardVooraf: voorafVan({ ...r, vooraf: null }, k), bron: r.bron, waar: g.waar, bestand: r.file_id, bijlage: r.bron === "mail" ? r.ding : null, document: f ? view(f) : { id: r.ding, naam: r.naam, isMap: false, soort: viewType(r.naam), adres: `/api/mail/attachments/${r.ding}/bekijk/${encodeURIComponent(r.naam)}` }, namen: afzenders(me),
      bericht: r.message_id && db.prepare("SELECT 1 FROM messages WHERE id = ? AND user_id = ?").get(r.message_id, me) ? r.message_id : null, plan: open ? plan(r, k) : null, vast: !!ligtVast(r), soorten: soorten(me), aandachtOp: k.waar,
      dubbel: d ? { id: d.id, titel: d.titel || soortNaam(me, d.soort), status: d.status } : null, voorganger: oud ? { id: oud.id, titel: oud.titel || soortNaam(me, oud.soort), datum: oud.datum } : null, volgende: open ? volgende(me, id, openOmgeving(req, me)) : null };
  };
  const afzenders = (me: number) => db.prepare("SELECT DISTINCT afzender FROM papieren WHERE user_id = ? AND status = 'goed' AND afzender <> '' ORDER BY afzender COLLATE NOCASE LIMIT 300").pluck().all(me) as string[];
  const zetInvoer = (r: Rij, b: Invoer): Rij => {
    if (!geldig(b.datum) || !geldig(b.eind)) throw fail(400, "Deze datum bestaat niet");
    const n = { ...r, ...b, afzender: (b.afzender ?? r.afzender).trim(), titel: (b.titel ?? r.titel).trim(), kenmerk: (b.kenmerk ?? r.kenmerk).trim() };
    if (n.datum && n.eind && n.eind < n.datum) throw fail(400, "De einddatum ligt vóór de datum van het papier");
    // Een andere einddatum of opzegtermijn is een nieuwe afspraak: dan geldt "gedaan" niet meer.
    if (n.eind !== r.eind || n.opzeg !== r.opzeg || n.verlengt !== r.verlengt) { n.gehad = null; if (n.eind !== r.eind) n.opgezegd = null; }
    db.prepare("UPDATE papieren SET afzender=?, soort=?, titel=?, datum=?, eind=?, opzeg=?, verlengt=?, bedrag=?, per=?, kenmerk=?, notitie=?, vooraf=?, gehad=?, opgezegd=?, gewijzigd=? WHERE id=?").run(n.afzender, n.soort, n.titel, n.datum, n.eind, n.opzeg, n.verlengt, n.bedrag, n.bedrag === null ? "" : n.per, n.kenmerk, n.notitie, n.vooraf, n.gehad, n.opgezegd, Date.now(), r.id);
    return rijVan(r.user_id, r.id)!;
  };

  app.get<{ Querystring: Vraag }>("/api/papieren", { schema: { querystring: object({ q: string(200), soort: SOORT, sorteer: { type: "string", enum: SORTEER }, vanaf: integer(0, 100_000), aantal: integer(1, 200), omgeving: integer(1) }) } }, async (req) => {
    const me = uid(req), om = req.query.omgeving ?? openOmgeving(req, me), k = keuzesVan(me);
    return { ...lijst(me, { ...req.query, omgeving: om }, (s) => soortNaam(me, s)), namen: soorten(me), nakijken: telNieuw(me, om), lezen: rijen(me, "p.status = 'leest'", [], om).length, straks: k.waar === "nergens" ? [] : aandachtVan(me, om) };
  });
  app.get("/api/papieren/vandaag", async (req) => {
    const me = uid(req), om = openOmgeving(req, me), { waar } = keuzesVan(me); if (waar === "nergens") return { nakijken: 0, items: [], totaal: 0 };
    const items = waar === "taken" ? [] : aandachtVan(me, om).map((p) => ({ ...p, soortNaam: soortNaam(me, p.soort) })); return { nakijken: telNieuw(me, om), totaal: items.length, items: items.slice(0, 5) };
  });
  app.get("/api/papieren/nakijken", async (req) => { const me = uid(req), om = openOmgeving(req, me); return { aantal: telNieuw(me, om), eerste: volgende(me, "", om) }; });
  /** Alles wat nog na te kijken is in één keer overslaan. De bestanden en de mail blijven zoals ze zijn. */
  app.delete("/api/papieren/nakijken", async (req) => {
    const me = uid(req), weg = rijen(me, "p.status = 'nieuw'", [], openOmgeving(req, me)); db.transaction(() => weg.forEach(wis))(); return { aantal: weg.length };
  });
  app.get("/api/papieren/keuzes", async (req) => keuzesVan(uid(req)));
  app.put<{ Body: Partial<Keuzes> }>("/api/papieren/keuzes", { schema: { body: object({ scans: { type: "boolean" }, mail: { type: "boolean" }, vanaf: { ...DAG, type: "string" }, alles: { type: "boolean" }, opbergen: { type: "boolean" }, indeling: { type: "string", enum: INDELINGEN }, hernoem: { type: "boolean" }, vooraf: integer(1, 365), waar: { type: "string", enum: WAAR } }) } }, async (req) => {
    const me = uid(req), was = keuzesVan(me); if (!geldig(req.body.vanaf)) throw fail(400, "Deze datum bestaat niet");
    const k = zetKeuzes(me, req.body); if (k.vanaf < was.vanaf) db.prepare("DELETE FROM papier_gezien WHERE user_id = ? AND soort = 'oud'").run(me);
    if (k.waar !== was.waar || k.vooraf !== was.vooraf) { if (k.waar === "vandaag" || k.waar === "nergens") for (const r of rijen(me, "p.taak_id IS NOT NULL")) { sluitTaak(r); db.prepare("UPDATE papieren SET taak_voor = NULL WHERE id = ?").run(r.id); } bijhouden(me, k); }
    void drainPapieren().catch(() => {}); return k;
  });
  app.post("/api/papieren/map", async (req) => { const me = uid(req); return { map: nieuweMap(me, openOmgeving(req, me)) }; });

  /** Zet een bestand of een bijlage in Papieren. De tekst lezen we meteen, zodat je het voorstel gelijk ziet. */
  app.post<{ Body: { bestand?: number; bijlage?: number } }>("/api/papieren", { schema: { body: object({ bestand: integer(1), bijlage: integer(1) }) } }, async (req) => {
    const me = uid(req), eigen = eigenVan(me), { bestand, bijlage } = req.body; if (!bestand === !bijlage) throw fail(400, "Kies een bestand of een bijlage");
    const lezen = async (pad: string | null, naam: string) => { const local = pad && leesbaar(naam) ? await ensureLocal(pad) : null; try { return local ? await boundedWork("documenten", 1, () => documentTekst(local, naam)) : ""; } catch { return ""; } };
    if (bestand) {
      const f = getFile(bestand); if (!f || f.is_folder || f.deleted_at) throw fail(404, "Dit bestand bestaat niet meer");
      if (f.user_id !== me) throw fail(403, "Dit bestand is van iemand anders. Zet eerst een kopie bij je eigen bestanden.");
      const er = db.prepare("SELECT id FROM papieren WHERE user_id = ? AND file_id = ?").pluck().get(me, f.id) as string | undefined; if (er) return { id: er };
      const wacht = db.prepare("SELECT 1 FROM file_text WHERE file_id = ? AND sha256 = ? AND status IN ('queued','running')").get(f.id, f.sha256), tekst = tekstVan(f.id) || (wacht ? null : await lezen(f.path, f.name)), b: Bron = { bron: "bestand", ding: f.id, naam: f.name, tekst: tekst ?? "", op: f.created };
      return { id: zet(me, b, tekst === null ? null : voorstel(me, b, eigen).rij) };
    }
    const vakken = mijnPostvakken(me), a = db.prepare(`SELECT a.id, a.filename, a.path, m.id AS bericht, m.subject, m.date, m.from_addr, m.from_name FROM attachments a JOIN messages m ON m.id = a.message_id WHERE a.id = ? AND m.user_id IN (${vakken.map(() => "?").join(",")})`).get(bijlage, ...vakken) as { id: number; filename: string | null; path: string; bericht: number; subject: string | null; date: number; from_addr: string | null; from_name: string | null } | undefined;
    if (!a) throw fail(404, "Deze bijlage bestaat niet meer");
    const naam = bijlageNaam(a.filename), b: Bron = { bron: "mail", ding: a.id, naam, tekst: (db.prepare("SELECT text FROM bijlage_tekst WHERE id = ?").pluck().get(a.id) as string | undefined) || await lezen(a.path, naam), op: a.date, bericht: { id: a.bericht, onderwerp: a.subject ?? "", van: { adres: a.from_addr ?? "", naam: a.from_name ?? "" } } };
    return { id: zet(me, b, voorstel(me, b, eigen).rij) };
  });

  app.get<{ Params: { id: string } }>("/api/papieren/:id", async (req) => lang(req, req.params.id));
  /** Waar het komt te staan als je dit zo laat: voor op het scherm terwijl je verbetert. */
  app.post<{ Params: { id: string }; Body: Invoer }>("/api/papieren/:id/plan", { schema: { body: object(INVOER) } }, async (req) => { const r = { ...mijn(req), ...req.body }; return { ...plan(r), stand: standVan(r), vooraf: voorafVan(r, keuzesVan(r.user_id)) }; });
  /** Klopt: bewaar wat er staat, leer ervan en zet het bestand op zijn plek. */
  app.post<{ Params: { id: string }; Body: Invoer & { map?: number | null; vervangt?: string } }>("/api/papieren/:id/goed", { schema: { body: object({ ...INVOER, map: { type: ["integer", "null"], minimum: 1 }, vervangt: string(40) }) } }, async (req) => {
    const { map, vervangt, ...b } = req.body, eerst = mijn(req), r = zetInvoer(eerst, b), file = await berg(r, map);
    // Is hij tijdens het neerzetten weggegooid, dan laten we dat zo.
    db.transaction(() => {
      db.prepare("UPDATE papieren SET status='goed', file_id=?, naam=?, gewijzigd=? WHERE id=?").run(file, getFile(file)?.name ?? r.naam, Date.now(), r.id); gezien(r.user_id, "bestand", file);
      if (vervangt && vervangt !== r.id) { const oud = rijVan(r.user_id, vervangt); if (oud) { db.prepare("UPDATE papieren SET vervangen = ? WHERE id = ?").run(r.id, oud.id); if (oud.taak_id) sluitTaak(oud); } }
      leer(r);
    })();
    bijhouden(r.user_id, keuzesVan(r.user_id)); return { ...lang(req, r.id), volgende: volgende(r.user_id, r.id, openOmgeving(req, r.user_id)) };
  });
  app.put<{ Params: { id: string }; Body: Invoer }>("/api/papieren/:id", { schema: { body: object(INVOER) } }, async (req) => {
    const eerst = mijn(req), mee = eerst.status === "goed" && opZijnPlek(eerst), r = zetInvoer(eerst, req.body);
    if (r.status === "goed") { if (mee) { const f = await berg(r); db.prepare("UPDATE papieren SET naam = ? WHERE id = ?").run(getFile(f)?.name ?? r.naam, r.id); } leer(r); bijhouden(r.user_id, keuzesVan(r.user_id)); }
    return lang(req, r.id);
  });
  /** opgezegd = het stopt aan het eind van deze periode, gehad = deze keer hoef ik niets te doen, terug = toch niet. */
  app.post<{ Params: { id: string }; Body: { wat: "opgezegd" | "gehad" | "terug" } }>("/api/papieren/:id/doe", { schema: { body: object({ wat: { type: "string", enum: ["opgezegd", "gehad", "terug"] } }, ["wat"]) } }, async (req) => {
    const r = mijn(req), { wat } = req.body, s = standVan(r), dag = s.wat === "opzeggen" || s.wat === "eind" ? s.uiterlijk : s.wat === "voorbij" ? s.eind : null;
    if (wat === "opgezegd" && !r.eind) throw fail(400, "Vul eerst in tot wanneer het loopt");
    db.prepare("UPDATE papieren SET opgezegd = ?, gehad = ?, vervangen = CASE WHEN ? THEN NULL ELSE vervangen END, gewijzigd = ? WHERE id = ?").run(wat === "opgezegd" ? dagHier() : wat === "terug" ? null : r.opgezegd, wat === "gehad" ? dag : wat === "terug" ? null : r.gehad, wat === "terug" ? 1 : 0, Date.now(), r.id);
    if (wat === "terug") db.prepare("UPDATE papieren SET taak_voor = NULL WHERE id = ? AND taak_id IS NULL").run(r.id);
    bijhouden(r.user_id, keuzesVan(r.user_id)); return lang(req, r.id);
  });
  /** Uit Papieren. Het bestand en de mail blijven staan; we beginnen er niet opnieuw over. */
  app.delete<{ Params: { id: string } }>("/api/papieren/:id", async (req) => { const r = mijn(req); db.transaction(() => { if (r.taak_id) sluitTaak(r); wis(r); })(); return { ok: true, bron: r.bron, ding: r.bron === "mail" && r.status !== "goed" ? r.ding : r.file_id ?? r.ding, mail: r.bron === "mail" && r.status !== "goed" }; });
}

/** Onthoudt per afzender hoe hij heet, welke soort het was en bij welk woord een verbeterde dag of nummer stond. */
function leer(r: Rij) {
  const g = lees(r), naam = r.afzender; let s = g.sleutels.filter((x) => !x.startsWith("i:")); if (!s.length && naam) { s = [`n:${plat(naam)}`]; db.prepare("UPDATE papieren SET gelezen = ? WHERE id = ?").run(JSON.stringify({ ...g, sleutels: s }), r.id); } if (!s.length) return;
  const l = leerVan(r.user_id, s), tekst = (r.file_id && tekstVan(r.file_id)) || (r.bron === "mail" ? (db.prepare("SELECT text FROM bijlage_tekst WHERE id = ?").pluck().get(r.ding) as string | undefined) : "") || "";
  for (const veld of ["datum", "eind", "kenmerk"] as const) if (r[veld] && r[veld] !== g.velden[veld] && tekst) { const w = woordVoor(tekst, veld, r[veld]); if (w) l.labels = { ...l.labels, [veld]: [w, ...(l.labels?.[veld] ?? []).filter((x) => x !== w)].slice(0, 4) }; }
  if (naam) l.naam = naam; if (r.soort !== "anders") l.soort = r.soort;
  for (const x of s) db.prepare("INSERT INTO papier_leer (user_id, sleutel, leer) VALUES (?,?,?) ON CONFLICT(user_id, sleutel) DO UPDATE SET leer = excluded.leer").run(r.user_id, x, JSON.stringify(l));
}
