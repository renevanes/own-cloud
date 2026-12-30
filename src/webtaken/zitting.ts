/**
 * Eén browser tegelijk, en wie ervoor zit. Een zitting is een venster waarin iemand zelf inlogt en iets voordoet, of een taak die loopt. Het beeld van de browser
 * gaat naar de app, de tikken komen terug. Wat iemand typt gaat rechtstreeks naar de website; van een geheim veld blijft hier niets achter, ook niet in een stap.
 */
import crypto from "node:crypto";
import { bijStoppen } from "../afronden.js";
import { domain } from "../adres.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { adem, volg, zwaarRonde } from "../druk.js";
import { onderdeelAan } from "../gebruik/index.js";
import { schrijf } from "../rollen/logboek.js";
import { hoofddomein } from "../inkoop/websites.js";
import { listUsers } from "../users.js";
import { fail } from "../werk/basis.js";
import { storageFull } from "../work.js";
import { Browser, kanNiet, krap, Mis, ruimResten } from "./browser.js";
import { ANDERS, onthoud, vergeet } from "./herstel.js";
import { aanDeBeurt, bewaarSessie, DEEL, dicht, klaar, legNeer, REDENEN, rij, sessieVan, stappenVan, vandaag, vraagtJa, wisSessie, type Reden, type Rij, type Uitkomst } from "./opslag.js";
import { speel } from "./spelen.js";
import { MAX_STAPPEN, siteVan, zonderSleutel, type Doel, type Stap } from "./stappen.js";

const SEC = 1000, MIN = 60 * SEC;
/** Te vervangen in tests. */
export const tijden = { weg: 90 * SEC, venster: 20 * MIN, taak: 10 * MIN, antwoord: 5 * MIN };

/** Wat er onder de vinger van iemand zit. */
interface Wat { doe: "klik" | "vul" | "kies" | "lees" | "niets" | "vreemd"; wat: Doel; soort?: string; waarde?: string; geheim?: boolean; opties?: string[]; naam?: string; vraag?: boolean; wissel?: boolean; rij?: number }
export type Antwoord = "ja" | "nee" | "onthoud";
export type Actie =
  | { doe: "tik"; x: number; y: number } | { doe: "rol"; dy: number } | { doe: "typ"; tekst: string; enter?: boolean } | { doe: "kies"; tekst: string } | { doe: "lezen"; aan: boolean } | { doe: "lees"; naam: string }
  | { doe: "terug" } | { doe: "ongedaan" } | { doe: "opnemen" } | { doe: "antwoord"; met: Antwoord } | { doe: "klaar" };

interface Zitting {
  id: string; wie: number; taak: string; soort: "inloggen" | "voordoen" | "spelen"; fase: "inloggen" | "opnemen" | "bezig" | "klaar"; begon: number; gezien: number; b: Browser | null;
  n: number; beeld: string; beeldN: number; url: string; titel: string; aanmelden: boolean; lezen: boolean; veld: Wat | null; stappen: Stap[]; stap: number; gehaald: number;
  vraag: { tekst: string; onthoud: boolean; antwoord: (a: Antwoord) => void } | null; tip: "" | "vreemd" | "geheim" | "vol"; einde: { reden: Reden; stap: number; nieuw: number; gelezen: Record<string, string> } | null; waarom?: Zitting["einde"]; weg?: Promise<void>; wachters: Set<() => void>; klok?: NodeJS.Timeout; rij: Promise<unknown>;
}
let nu: Zitting | null = null, laatste: Zitting | null = null;
bijStoppen(() => sluit(nu));

export const bezigMet = (taak: string) => (nu && !nu.einde && nu.taak === taak ? nu.id : null);
const anders = (z: Zitting) => { z.n++; for (const w of z.wachters) w(); };
const slaap = (ms: number) => new Promise<void>((k) => setTimeout(k, ms));
const woord = (e: unknown): Reden => { const r = e instanceof Mis ? e.reden : storageFull(e) ? "ruimte" : "website"; return (REDENEN as readonly string[]).includes(r) ? r as Reden : "website"; };

/** Eerst de browser weg, dan pas zeggen dat het klaar is: wie meteen opnieuw begint, vindt dan een vrije plek. */
export async function sluit(z: Zitting | null, einde?: Zitting["einde"]) {
  if (!z) return; clearInterval(z.klok); z.vraag?.antwoord("nee"); const b = z.b; z.b = null; z.fase = "klaar"; z.veld = null; z.beeld = "";
  // Wat er nog liep in het venster merkt dat de browser weg is en sluit ook: de eerste reden telt, en iedereen wacht tot de browser echt weg is.
  z.waarom ??= einde ?? null; if (b) z.weg = b.stop(); await z.weg;
  if (nu === z) nu = null; laatste = z; z.einde ??= z.waarom ?? { reden: "gestopt", stap: 0, nieuw: 0, gelezen: {} }; anders(z);
}
const met = (reden: Reden): Zitting["einde"] => ({ reden, stap: 0, nieuw: 0, gelezen: {} });

function nieuw(r: Rij, soort: Zitting["soort"], kijkt = true): Zitting {
  if (nu) throw fail(409, nu.wie === r.user_id ? "Er loopt al een taak. Wacht tot die klaar is, of sluit hem eerst." : "Je server is bezig met een taak van iemand anders. Probeer het over een paar minuten nog eens.");
  const z: Zitting = { id: crypto.randomUUID(), wie: r.user_id, taak: r.id, soort, fase: soort === "spelen" ? "bezig" : "inloggen", begon: Date.now(), gezien: kijkt ? Date.now() : 0, b: null, n: 1, beeld: "", beeldN: 0, url: "", titel: "", aanmelden: false, lezen: false, veld: null, stappen: [], stap: 0, gehaald: 0, vraag: null, tip: "", einde: null, wachters: new Set(), rij: Promise.resolve() };
  return (nu = z);
}
const eigen = () => { const d = domain(); return d ? [`cloud.${d}`, `mail.${d}`] : []; };
async function opstarten(z: Zitting, r: Rij) {
  const b = await Browser.start({ breed: !!r.breed, eigen: eigen(), sessie: sessieVan(r.user_id, r.adres) });
  if (z.fase === "klaar") { await b.stop(); throw new Mis("gestopt"); } // intussen gesloten: dan is er niemand meer die hem stopt
  z.b = b;
  await b.toon((jpeg) => { z.beeld = jpeg; z.beeldN = z.n + 1; anders(z); });
  return b;
}
/** Vraagt iets aan wie er meekijkt. */
function vraagAan(z: Zitting, tekst: string, onthoud = false): Promise<Antwoord> {
  return new Promise((ok) => {
    const t = setTimeout(() => a("nee"), tijden.antwoord), a = (x: Antwoord) => { clearTimeout(t); if (z.vraag?.antwoord === a) z.vraag = null; anders(z); ok(x); };
    z.vraag = { tekst: tekst.slice(0, 300), onthoud, antwoord: a }; anders(z);
  });
}

// ───────── Zelf in het venster ─────────

const REDEN_NEE = { ontbreekt: "Je server heeft de browser voor webtaken nog niet. Die komt mee met de volgende versie.", slot: "Je server kan de browser niet veilig afschermen. Daarom doet hij het niet.", geheugen: "Je server is te klein voor webtaken. Hij heeft minstens 2 GB geheugen nodig." };
export function eisServer() {
  const nee = kanNiet(); if (nee) throw fail(409, REDEN_NEE[nee]);
  if (krap()) throw fail(503, "Je server heeft het nu te druk voor een browser. Probeer het over een paar minuten nog eens.");
}
export function openVenster(r: Rij, soort: "inloggen" | "voordoen"): string {
  eisServer(); const z = nieuw(r, soort);
  z.klok = setInterval(() => { const t = Date.now(); if (t - z.gezien > tijden.weg || t - z.begon > tijden.venster) void sluit(z, met("tijd")); else if (z.b?.reden) void sluit(z, met(woord(new Mis(z.b.reden)))); }, SEC); z.klok.unref();
  z.rij = volg("webtaken", async () => { const b = await opstarten(z, r); b.vraag = async (t) => (await vraagAan(z, t)) === "ja"; await b.ga(r.adres); await ververs(z, 15_000); await b.robot("cookies"); await ververs(z); })
    .catch((e) => sluit(z, met(woord(e))));
  return z.id;
}
async function ververs(z: Zitting, ms = 6_000) {
  const b = z.b; if (!b) return; const s = await b.rust(ms); z.url = s.url; z.titel = s.titel; z.aanmelden = s.aanmelden; kijkBestand(z); anders(z);
}
/** Haalde de laatste tik een bestand op? Dan is dat de stap: niet de tik, maar het bestand. */
function kijkBestand(z: Zitting) {
  const n = z.b?.begonnen ?? 0; if (n <= z.gehaald) return; z.gehaald = n; const s = z.stappen.at(-1);
  if (s?.doe === "klik") { z.stappen[z.stappen.length - 1] = { doe: "download", wat: s.wat, welke: lijstje.has(s) ? "eerste" : "deze" }; anders(z); }
}
/** Tikken op een regel uit een lijst, met een datum of nummer erin: de volgende keer staat daar iets nieuws. */
const lijstje = new WeakSet<Stap>();
function erbij(z: Zitting, s: Stap) { if (z.fase !== "opnemen") return; if (z.stappen.length >= MAX_STAPPEN) { z.tip = "vol"; return; } z.stappen.push(s); }

async function werk(z: Zitting, a: Actie, r: Rij): Promise<void> {
  const b = z.b; if (!b) return; const op = z.fase === "opnemen"; z.tip = "";
  /** Iets wat echt iets verstuurt of wijzigt: eerst vragen, of alleen onthouden. */
  const echt = async (tekst: string, doen: () => Promise<unknown>, s: Stap) => { const x = op ? await vraagAan(z, tekst, true) : "ja"; if (x === "nee") return; erbij(z, s); if (x === "ja") await doen(); };
  if (a.doe === "tik") {
    const w = await b.robot<Wat>("wat", a.x, a.y, z.lezen); z.veld = null;
    if (z.lezen) { z.lezen = false; if (w.doe === "lees") z.veld = w; anders(z); return; }
    if (w.doe === "kies") { z.veld = w; anders(z); return; }
    if (w.doe === "klik" && op) {
      const s: Stap = { doe: "klik", wat: w.wat, ...(w.vraag ? { vraag: true } : {}) }; if (w.wissel && (w.rij ?? 0) > 1) lijstje.add(s);
      if (w.vraag) await echt(w.wat.tekst ?? "", () => b.tik(a.x, a.y), s); else { erbij(z, s); anders(z); await b.tik(a.x, a.y); }
    } else { await b.tik(a.x, a.y); if (w.doe === "vul") z.veld = w; if (w.doe === "vreemd" && op) z.tip = "vreemd"; }
    anders(z); await slaap(150); await ververs(z);
  } else if (a.doe === "typ") {
    const v = z.veld?.doe === "vul" ? z.veld : null; await b.typ(a.tekst, !!v); if (v) v.waarde = v.geheim ? "" : a.tekst;
    if (op && v && !v.geheim) {
      const wie = JSON.stringify(v.wat), vorig = z.stappen.at(-1); if (vorig?.doe === "vul" && JSON.stringify(vorig.wat) === wie) z.stappen.pop();
      const e = a.enter ? await b.robot<{ vraag: boolean; tekst: string }>("enterVraagt", v.wat) : null, s: Stap = { doe: "vul", wat: v.wat, tekst: a.tekst, ...(a.enter ? { enter: true } : {}), ...(e?.vraag ? { vraag: true } : {}) };
      if (e?.vraag) await echt(e.tekst, () => b.toets("Enter"), s); else { erbij(z, s); if (a.enter) await b.toets("Enter"); }
    } else { if (op && v?.geheim) z.tip = "geheim"; if (a.enter) await b.toets("Enter"); }
    if (a.enter) z.veld = null; anders(z); await slaap(150); await ververs(z);
  } else if (a.doe === "kies") {
    const v = z.veld; if (v?.doe !== "kies" || !v.opties?.includes(a.tekst)) return; await b.robot("kies", v.wat, a.tekst); erbij(z, { doe: "kies", wat: v.wat, tekst: a.tekst }); z.veld = null; await ververs(z);
  } else if (a.doe === "lees") { const v = z.veld; if (v?.doe !== "lees") return; erbij(z, { doe: "lees", wat: v.wat, naam: a.naam.trim().slice(0, 60) || "Waarde" }); z.veld = null; anders(z); }
  else if (a.doe === "lezen") { z.lezen = a.aan; z.veld = null; anders(z); }
  else if (a.doe === "rol") { await b.rol(b.maat.breed / 2, b.maat.hoog / 2, a.dy); }
  else if (a.doe === "terug") { await b.terug(); z.veld = null; await ververs(z); }
  else if (a.doe === "ongedaan") { if (z.stappen.length > 1) z.stappen.pop(); anders(z); }
  else if (a.doe === "opnemen") {
    if (z.soort !== "voordoen") return; await ververs(z); bewaarSessie(z.wie, r.adres, await b.sessie());
    z.fase = "opnemen"; z.veld = null; z.gehaald = b.begonnen; z.stappen = [{ doe: "open", adres: zonderSleutel(z.url) }]; anders(z);
  }
}
export async function doe(z: Zitting, a: Actie): Promise<void> {
  if (a.doe === "antwoord") { z.vraag?.antwoord(a.met); return; }
  if (z.soort === "spelen" || !z.b) return; const r = rij(z.taak); if (!r) return;
  // Achter elkaar, en niet wachten tot het klaar is: wat er verandert komt vanzelf in beeld. Een venster van de website kan alles even ophouden.
  const taak = z.rij = z.rij.then(() => werk(z, a, r)).catch((e) => { if (z.b?.reden) return; console.warn("webtaken: een handeling in het venster lukte niet:", woord(e)); anders(z); });
  await Promise.race([taak, slaap(1_500)]);
}
/** Klaar met inloggen of voordoen: bewaren waar je bent ingelogd, en de stappen. */
export async function rondAf(z: Zitting): Promise<void> {
  const r = rij(z.taak); if (!r || !z.b || z.soort === "spelen") throw fail(409, "Dit venster is al gesloten.");
  if (z.soort === "voordoen" && z.stappen.length < 2) throw fail(400, "Doe eerst iets voor, zoals tikken op een knop of een bestand ophalen.");
  await Promise.race([z.rij, slaap(8_000)]); kijkBestand(z); const s = await z.b.sessie(), hosts = z.b.hosts(), t = Date.now();
  bewaarSessie(z.wie, r.adres, s);
  if (z.soort === "voordoen") { db.prepare("UPDATE webtaken SET stappen = ?, domeinen = ?, gewijzigd = ?, reden = '', stap = 0, mis = 0 WHERE id = ?").run(JSON.stringify(z.stappen), JSON.stringify(hosts), t, r.id); vergeet(r.id); }
  else db.prepare("UPDATE webtaken SET domeinen = ?, reden = CASE WHEN reden IN ('inloggen','mens','website') THEN '' ELSE reden END, mis = 0 WHERE id = ?").run(JSON.stringify([...new Set([...JSON.parse(r.domeinen) as string[], ...hosts])]), r.id);
  await sluit(z, met(""));
}

// ───────── Een taak laten lopen ─────────

async function loop(z: Zitting, r: Rij, door: Uitkomst["door"]): Promise<Uitkomst> {
  const aan = { stap: 0 }, gelezen: Record<string, string> = {}, domeinen = JSON.parse(r.domeinen) as string[]; let nieuwe = 0, reden: Reden = "", lijst: unknown = [];
  z.klok = setInterval(() => { if (Date.now() - z.begon > tijden.taak && z.b) { z.b.reden ||= "tijd"; void z.b.stop(); } }, SEC); z.klok.unref();
  const kijktMee = () => Date.now() - z.gezien < 20 * SEC;
  try {
    const b = await opstarten(z, r); b.naar = (h) => { z.url = `https://${h}/`; return domeinen.includes(hoofddomein(h)) ? null : "domein"; };
    await speel(b, stappenVan(r), {
      dag: vandaag(r.user_id), bij: (n) => { z.stap = n; anders(z); }, gelezen: (n, w) => { gelezen[n] = w; },
      akkoord: async (t) => (door === "vanzelf" && !kijktMee() ? null : (await vraagAan(z, t)) === "ja"),
      bestand: async (f) => { if (await legNeer(r, f)) { nieuwe++; anders(z); } },
    }, aan);
    bewaarSessie(r.user_id, r.adres, await b.sessie());
  } catch (e) { reden = z.b?.reden ? woord(new Mis(z.b.reden)) : woord(e); if (!(e instanceof Mis)) console.warn("webtaken: een taak stopte:", (e as Error).message.slice(0, 200)); if (reden === "inloggen") wisSessie(r.user_id, r.adres);
    // Staat er iets anders dan bij het voordoen, kijk dan nog even wat er wel staat. Lukt dat niet, dan doet iemand de taak gewoon opnieuw voor.
    const s = ANDERS.has(reden) && z.b ? stappenVan(r)[aan.stap - 1] : null; if (s && "wat" in s) lijst = await z.b!.robot<{ lijst: unknown }>("kandidaten", s.wat, s.doe === "download" ? s.welke : "deze").then((x) => x.lijst, () => []); }
  // Tussendoor weggehaald, dan is er niets te bewaren.
  const u: Uitkomst = { reden, stap: reden ? aan.stap : 0, nieuw: nieuwe, gelezen, begon: z.begon, duur: Date.now() - z.begon, waar: "server", door }; if (rij(r.id)) { klaar(r, u); onthoud(r, u, lijst); schrijf(r.user_id, { soort: "webtaak-liep", detail: siteVan(r.adres) }); }
  await sluit(z, { reden, stap: u.stap, nieuw: nieuwe, gelezen }); return u;
}
/** Nu, terwijl iemand meekijkt. */
export function start(r: Rij): string { eisServer(); const z = nieuw(r, "spelen"); void volg("webtaken", () => loop(z, r, "zelf")).catch((e) => { console.error("webtaken:", (e as Error).message); return sluit(z, met("website")); }); return z.id; }

/** Elke minuut: wat er aan de beurt is, een voor een. */
export async function webtaakRonde(t = Date.now()): Promise<void> {
  if (nu || !runtime.isLeader() || dicht() || !onderdeelAan(DEEL)) return;
  const wie = new Set(listUsers().filter((u) => u.status === "active" && onderdeelAan(DEEL, u.id)).map((u) => u.id));
  const l = (db.prepare("SELECT * FROM webtaken WHERE waar = 'server' AND schema IS NOT NULL").all() as Rij[]).filter((r) => wie.has(r.user_id) && !vraagtJa(r) && aanDeBeurt(r, t)); if (!l.length) return;
  if (kanNiet()) { for (const r of l) klaar(r, { reden: "server", stap: 0, nieuw: 0, gelezen: {}, begon: t, duur: 0, waar: "server", door: "vanzelf" }); return; }
  await zwaarRonde("webtaken", async () => { for (const r of l) { await adem(); if (nu || krap() || !runtime.isLeader()) return; const vers = rij(r.id); if (vers && aanDeBeurt(vers)) await loop(nieuw(vers, "spelen", false), vers, "vanzelf"); } });
}

// ───────── Meekijken ─────────

export function zitting(id: string, me: number): Zitting { const z = [nu, laatste].find((x) => x?.id === id && x.wie === me); if (!z) throw fail(410, "Dit venster is gesloten."); return z; }
/** Het nieuwste beeld en de stand. Is er sinds `na` niets veranderd, dan wacht dit even op iets nieuws. */
export async function kijk(z: Zitting, na: number) {
  z.gezien = Date.now();
  if (z.n <= na && !z.einde) await new Promise<void>((k) => { const w = () => { z.wachters.delete(w); clearTimeout(t); k(); }, t = setTimeout(w, 10 * SEC); z.wachters.add(w); });
  z.gezien = Date.now(); let host = ""; try { host = new URL(z.url).hostname; } catch { /* nog niets open */ }
  const v = z.veld; return { n: z.n, ...(z.beeldN > na && z.beeld ? { beeld: z.beeld } : {}), maat: z.b?.maat ?? null, soort: z.soort, fase: z.fase, host, titel: z.titel, aanmelden: z.aanmelden, lezen: z.lezen, tip: z.tip, stap: z.stap, stappen: z.stappen,
    veld: v && { doe: v.doe, soort: v.soort ?? "", waarde: v.waarde ?? "", geheim: !!v.geheim, opties: v.opties ?? [], naam: v.naam || v.wat.label || "" }, vraag: z.vraag && { tekst: z.vraag.tekst, onthoud: z.vraag.onthoud }, einde: z.einde };
}
export const opruimen = () => { if (!nu) ruimResten(); };
export type { Zitting };
