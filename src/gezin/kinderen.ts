/**
 * Kinderaccounts: afspraken die een ouder zet voor een kind in het gezin. Een ouder regelt met wie een kind mailt, of het iets buiten
 * de cloud deelt en wanneer het stil is, maar leest nooit mee: hier komen alleen adressen en namen voorbij, geen inhoud. Een kind ziet
 * de eigen afspraken en vraagt met één tik om meer. Zonder rij in `kinderen` is iemand vrij; loslaten is dus de rij weghalen.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { simpleParser } from "mailparser";
import { tokenFrom, tokenUser, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { blobWritten, relData } from "../blobs.js";
import { utcToWall } from "../calendar/recurrence.js";
import { runtime } from "../cluster/runtime.js";
import { config } from "../config.js";
import { db } from "../db.js";
import { alleOnderdelen, onderdeelAan, registreerGrens, voorAnderen } from "../gebruik/index.js";
import { groepenVan, ledenVan } from "../groepen/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { eenmaal } from "../momentopname.js";
import { getUser, OWNER_ID, removeUnreferencedFiles } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { fsyncFile } from "../work.js";
import { dagVan, fout, gezinSetup, netjes, ouder, thuis, type Thuis } from "./basis.js";

export const KIND_FEATURE = "kinderen-v1";
const DAG = 864e5, MAX_WACHT = 200, MAX_VRAGEN = 50, BEWAAR = 30 * DAG;
export const NIVEAUS = {
  jong: { mail: "goed", buiten: "vragen", stil_aan: 1, stil_van: "19:30", stil_tot: "07:00" },
  opgroeiend: { mail: "iedereen", buiten: "vragen", stil_aan: 1, stil_van: "21:30", stil_tot: "07:00" },
} as const;
type Niveau = keyof typeof NIVEAUS;
export interface Regels { user_id: number; niveau: Niveau; mail: "goed" | "iedereen"; buiten: "vragen" | "mag"; stil_aan: number; stil_van: string; stil_tot: string; geboren: string | null }
interface Vraag { id: string; user_id: number; soort: "adres" | "delen" | "onderdeel"; wat: string; naam: string; stand: "open" | "goed" | "nee"; at: number }

registreerVertrek({ id: "kinderen", naam: "Afspraken van een kind", tabellen: ["kinderen", "kind_vragen", "kind_onderdelen", "mail_wacht"], eigen: true });
registreerSoort({ id: "gezin.vraag", onderdeel: "gezin", naam: "Een vraag van je kind", uitleg: "Je kind wil met iemand mailen, iets delen buiten de cloud of een onderdeel gebruiken." });
registreerSoort({ id: "gezin.antwoord", onderdeel: "gezin", naam: "Antwoord van je ouders", uitleg: "Je ouders gaven antwoord op je vraag, of veranderden een afspraak." });

/** De ouders van iemand: wie het gezin beheert waar die persoon gewoon lid van is. */
export const oudersVan = (kind: number) => [...new Set(groepenVan(kind).filter((g) => g.soort === "gezin").flatMap((g) => { const l = ledenVan(g.id); return l.find((x) => x.id === kind)?.beheer ? [] : l.filter((x) => x.beheer && getUser(x.id)?.status === "active").map((x) => x.id); }))];
/** De afspraken van dit kind, of null als iemand vrij is. Zonder ouders kan niemand iets goedkeuren, dus dan gelden ze ook niet. */
export function regelsVan(id: number): Regels | null {
  if (id === OWNER_ID) return null;
  const r = db.prepare("SELECT * FROM kinderen WHERE user_id=?").get(id) as Regels | undefined;
  return r && oudersVan(id).length ? r : null;
}
/** Onderdelen die een ouder uitzette. Gezin zelf blijft altijd: daar staan de afspraken. */
const uitVoor = (id: number) => eenmaal(`kinddelen:${id}`, () => db.prepare("SELECT deel FROM kind_onderdelen WHERE user_id=?").pluck().all(id) as string[]);
registreerGrens((deel, id) => deel !== "thuis" && uitVoor(id).includes(deel) && regelsVan(id) !== null);
const delenVoor = (id: number) => { const uit = uitVoor(id); return alleOnderdelen().filter((o) => o.id !== "thuis" && onderdeelAan(o.id) && voorAnderen(o)).map((o) => ({ id: o.id, naam: o.naam, mag: !uit.includes(o.id) })); };
/** Is het nu stil voor dit kind? Komt bovenop de stille uren die het zelf koos. */
export function kindStil(id: number, at: number, tz = "Europe/Amsterdam"): boolean {
  const r = regelsVan(id); if (!r?.stil_aan) return false;
  const nu = new Date(utcToWall(at, tz)).toISOString().slice(11, 16);
  return r.stil_van < r.stil_tot ? nu >= r.stil_van && nu < r.stil_tot : nu >= r.stil_van || nu < r.stil_tot;
}

// ───────── Vragen ─────────

const stand = (kind: number, soort: Vraag["soort"], wat: string) => db.prepare("SELECT * FROM kind_vragen WHERE user_id=? AND soort=? AND wat=?").get(kind, soort, wat) as Vraag | undefined;
/** Een vraag aan de ouders. Een open vraag stel je één keer, en na een nee pas na een week opnieuw. */
export function vraag(kind: number, soort: Vraag["soort"], wat: string, naam: string, now = Date.now()) {
  const al = stand(kind, soort, wat); if (al && (al.stand !== "nee" || al.at > now - 7 * DAG)) return;
  if (!al && (db.prepare("SELECT COUNT(*) FROM kind_vragen WHERE user_id=? AND stand='open'").pluck().get(kind) as number) >= MAX_VRAGEN) return;
  db.prepare("INSERT INTO kind_vragen VALUES (?,?,?,?,?,'open',?) ON CONFLICT(user_id,soort,wat) DO UPDATE SET stand='open', naam=excluded.naam, at=excluded.at").run(crypto.randomUUID(), kind, soort, wat, netjes(naam, 200), now);
  const wie = getUser(kind)?.name ?? "";
  for (const o of oudersVan(kind)) meld(o, "gezin.vraag", { titel: soort === "adres" ? `${wie} wil met iemand mailen` : soort === "onderdeel" ? `${wie} wil een onderdeel gebruiken` : `${wie} wil iets delen buiten de cloud`, link: "thuis/leden", sleutel: `kind:${kind}:${soort}:${wat}:${dagVan(now)}` });
}

// ───────── Mail ─────────

const schoon = (a: string) => (/<([^<>]+)>\s*$/.exec(a.trim())?.[1] ?? a).trim().toLowerCase();
/** Mag dit kind met dit adres mailen? Het gezin mag altijd: iedereen erin, en het gezin zelf. */
function bekend(kind: number, adres: string): boolean {
  if (stand(kind, "adres", adres)?.stand === "goed") return true;
  return groepenVan(kind).filter((g) => g.soort === "gezin").some((g) => [g.id, ...ledenVan(g.id).map((l) => l.id)].some((id) => { const a = getUser(id)?.address.toLowerCase(); return !!a && a === adres.replace(/\+[^@]*@/, "@"); }));
}
/** Uitgaande mail, ook vanuit een mailprogramma of een gedeeld postvak. Mag het nog niet, dan is het meteen gevraagd. */
export function magMailen(wie: number, aan: string[]) {
  const r = regelsVan(wie); if (r?.mail !== "goed") return;
  const nieuw = aan.map(schoon).filter((a) => !bekend(wie, a)); if (!nieuw.length) return;
  for (const a of nieuw) vraag(wie, "adres", a, "");
  throw fout(403, "Hier moet eerst een ouder ja op zeggen. We hebben het gevraagd; daarna kun je je mail versturen.");
}
/** Binnenkomende mail van iemand die nog niet is goedgekeurd wacht buiten het postvak. Geeft true als het bericht wacht. */
export async function houdTegen(raw: Buffer, kind: number, plek: { folder?: string }, dedup: string, now = Date.now()): Promise<boolean> {
  if (regelsVan(kind)?.mail !== "goed" || runtime.featureMissing(KIND_FEATURE)) return false;
  const m = await simpleParser(raw, { skipImageLinks: true, skipTextToHtml: true, skipHtmlToText: true }), van = m.from?.value[0], adres = schoon(van?.address ?? "") || "onbekend";
  if (bekend(kind, adres)) return false;
  const spam = plek.folder === "spam" || plek.folder === "trash";
  const sha = crypto.createHash("sha256").update(raw).digest("hex"), file = path.join(config.dataDir, "mail", "wacht", `${sha}.eml`), rel = relData(file), weg: string[] = [];
  fs.mkdirSync(path.dirname(file), { recursive: true }); if (!fs.existsSync(file)) fs.writeFileSync(file, raw, { mode: 0o600 }); fsyncFile(file);
  db.transaction(() => {
    const r = db.prepare("INSERT OR IGNORE INTO mail_wacht VALUES (?,?,?,?,?,?,?,?,?)").run(crypto.randomUUID(), kind, adres, rel, dedup, JSON.stringify(plek), spam ? 1 : 0, raw.length, now);
    if (r.changes) blobWritten(rel);
    // Bij een stortvloed blijft het nieuwste staan.
    for (const o of db.prepare("SELECT id, raw_path FROM mail_wacht WHERE user_id=? ORDER BY at DESC, id LIMIT -1 OFFSET ?").all(kind, MAX_WACHT) as { id: string; raw_path: string }[]) { db.prepare("DELETE FROM mail_wacht WHERE id=?").run(o.id); weg.push(o.raw_path); }
    if (r.changes && !spam && adres !== "onbekend") vraag(kind, "adres", adres, van?.name ?? "", now);
  })();
  removeUnreferencedFiles(weg);
  return true;
}
/** Alles van dit adres (of alles) alsnog in het postvak zetten, zoals het daar anders ook was gekomen. */
async function laatDoor(kind: number, van?: string) {
  const { storeRawMessage } = await import("../mail/store.js"), { nieuweMail } = await import("../meldingen/mail.js"), { ensureLocal } = await import("../blobs.js"), { mailEvents } = await import("../mail/events.js");
  const nieuw: { userId: number; id: number }[] = [];
  for (const w of db.prepare(`SELECT * FROM mail_wacht WHERE user_id=? ${van ? "AND van=?" : ""} ORDER BY at, id`).all(...(van ? [kind, van] : [kind])) as { id: string; raw_path: string; dedup: string; plek: string; at: number }[]) {
    try {
      const plek = JSON.parse(w.plek), file = path.join(config.dataDir, w.raw_path); if (!await ensureLocal(file)) continue;
      const id = await storeRawMessage(fs.readFileSync(file), { ...plek, userId: kind, dedupKey: w.dedup, inbound: true });
      db.prepare("DELETE FROM mail_wacht WHERE id=?").run(w.id); removeUnreferencedFiles([w.raw_path]);
      if (id && plek.folder === "inbox" && !plek.isRead) nieuw.push({ userId: kind, id });
    } catch (e) { console.error("wachtende mail:", (e as Error).message); } // blijft wachten; de volgende ronde probeert het weer
  }
  if (nieuw.length) { nieuweMail(nieuw); mailEvents.emit("new", nieuw.map((n) => n.userId)); }
}
function gooiWeg(waar: string, ...p: unknown[]) {
  const weg = db.prepare(`SELECT id, raw_path FROM mail_wacht WHERE ${waar}`).all(...p) as { id: string; raw_path: string }[];
  db.transaction(() => { for (const w of weg) db.prepare("DELETE FROM mail_wacht WHERE id=?").run(w.id); })(); removeUnreferencedFiles(weg.map((w) => w.raw_path));
}

// ───────── Delen buiten de cloud ─────────

/** Vóór het maken van een link voor iemand van buiten. Eén keer ja geldt voor dit ene ding, zolang het bestaat. */
export function magDelen(wie: number, wat: string, naam: string) {
  if (regelsVan(wie)?.buiten !== "vragen" || stand(wie, "delen", wat)?.stand === "goed") return;
  vraag(wie, "delen", wat, naam);
  throw fout(403, "Hier moet eerst een ouder ja op zeggen. We hebben het gevraagd; daarna kun je het delen.");
}

/** Sleutels, seintjes, apps en koppelingen sturen zelf gegevens naar buiten. Per keer vragen past daar niet bij: het mag, of het mag niet. */
const NAAR_BUITEN = new Set(["/api/sleutels", "/api/seintjes", "/api/koppelingen", "/api/apps", "/api/gasten", "/api/meekijken", "/api/spotify/koppel", "/api/offertes/:id/klaar", "/api/klanten/:id/briefjes"]);
export function installKindgrens(app: FastifyInstance) {
  app.addHook("preHandler", async (req) => {
    if (req.method !== "POST" || !NAAR_BUITEN.has(req.routeOptions.url ?? "")) return;
    const wie = tokenUser(tokenFrom(req));
    if (wie !== null && regelsVan(wie)?.buiten === "vragen") throw fout(403, "Iets naar buiten sturen of koppelen mag nog niet volgens de afspraken met je ouders. Vraag of ze die veranderen.");
  });
}

// ───────── Ronde ─────────

/** Elk uur: wat door een storing bleef hangen alsnog bezorgen, wat te oud is weg, en een seintje als een kind 12 of 16 wordt. */
export async function kindRonde(now = Date.now()) {
  if (!runtime.isLeader() || runtime.featuresBlocked() || runtime.featureMissing(KIND_FEATURE)) return;
  gooiWeg("at<?", now - BEWAAR);
  for (const { user_id } of db.prepare("SELECT DISTINCT user_id FROM mail_wacht").all() as { user_id: number }[]) {
    const vrij = regelsVan(user_id)?.mail !== "goed"; if (vrij) { await laatDoor(user_id); continue; }
    for (const van of db.prepare("SELECT DISTINCT van FROM mail_wacht WHERE user_id=?").pluck().all(user_id) as string[]) if (bekend(user_id, van)) await laatDoor(user_id, van);
  }
  for (const r of db.prepare("SELECT * FROM kinderen WHERE geboren IS NOT NULL").all() as Regels[]) {
    const jaar = leeftijd(r.geboren!, now), grens = jaar >= 16 ? 16 : jaar >= 12 && r.niveau === "jong" ? 12 : 0, naam = getUser(r.user_id)?.name; if (!grens || !naam) continue;
    const sleutel = `kind_leeftijd:${r.user_id}`; if (Number(db.prepare("SELECT value FROM settings WHERE key=?").pluck().get(sleutel) ?? 0) >= grens) continue;
    db.prepare("INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(sleutel, String(grens));
    for (const o of oudersVan(r.user_id)) meld(o, "gezin.vraag", { titel: grens === 16 ? `${naam} is 16. Tijd om los te laten?` : `${naam} is 12. Passen jullie afspraken nog?`, link: "thuis/leden", sleutel: `kindjaar:${r.user_id}:${grens}` });
  }
}
/** Hele jaren, uit JJJJ-MM. */
export const leeftijd = (geboren: string, now = Date.now()) => { const [j, m] = geboren.split("-").map(Number), [nj, nm] = dagVan(now).split("-").map(Number); return nj - j - (nm < m ? 1 : 0); };

// ───────── Voor het scherm ─────────

const eis = () => { if (runtime.featureMissing(KIND_FEATURE)) throw fout(503, "Je servers worden nog bijgewerkt. Afspraken met kinderen kunnen daarna."); };
export const openVragen = (t: Thuis) => (t.ouder ? t.leden.filter((l) => !l.ouder).reduce((n, l) => n + (regelsVan(l.id) ? db.prepare("SELECT COUNT(*) FROM kind_vragen WHERE user_id=? AND stand='open'").pluck().get(l.id) as number : 0), 0) : 0);
const toon = (id: number) => { const r = regelsVan(id); return r ? { niveau: r.niveau, mail: r.mail, buiten: r.buiten, stil: r.stil_aan ? { van: r.stil_van, tot: r.stil_tot } : null, geboren: r.geboren } : null; };
const vragenVan = (id: number, s: string) => (db.prepare("SELECT id,soort,wat,naam,stand,at FROM kind_vragen WHERE user_id=? AND stand=? ORDER BY at DESC, id LIMIT 200").all(id, s) as Vraag[]).map((v) => ({ id: v.id, soort: v.soort, wat: v.soort === "adres" ? v.wat : v.wat.split(":")[0], naam: v.naam, at: v.at, wacht: v.soort === "adres" ? db.prepare("SELECT COUNT(*) FROM mail_wacht WHERE user_id=? AND van=?").pluck().get(id, v.wat) as number : 0 }));

export function kindRoutes(app: FastifyInstance) {
  gezinSetup(app);
  const kind = (t: Thuis, id: string) => { const l = t.leden.find((x) => x.id === Number(id)); if (!l || l.ouder || l.id === OWNER_ID) throw fout(404, "Dit is geen kind in jullie gezin"); return l.id; };
  const tijd = { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" };
  app.get("/api/gezin/leden", async (req) => {
    const t = thuis(req);
    return { ouder: t.ouder, ik: t.ik, leden: t.leden.map((l) => ({ ...l, eigenaar: l.id === OWNER_ID, ...(t.ouder && !l.ouder || l.id === t.ik ? { afspraken: toon(l.id), delen: l.id === OWNER_ID ? [] : delenVoor(l.id), vragen: vragenVan(l.id, "open") } : {}) })) };
  });
  app.get<{ Params: { id: string } }>("/api/gezin/leden/:id/adressen", async (req) => { const t = thuis(req), id = Number(req.params.id) === t.ik ? t.ik : kind(ouder(req), req.params.id); return { goed: vragenVan(id, "goed"), nee: vragenVan(id, "nee") }; });
  /** Afspraken zetten of wijzigen. Wat je niet meestuurt volgt het gekozen niveau, of blijft zoals het was. */
  app.put<{ Params: { id: string }; Body: { niveau: Niveau; mail?: Regels["mail"]; buiten?: Regels["buiten"]; stil?: { van: string; tot: string } | null; geboren?: string | null; delen?: Record<string, boolean> } }>("/api/gezin/leden/:id/afspraken", {
    schema: { body: object({ niveau: { type: "string", enum: Object.keys(NIVEAUS) }, mail: { type: "string", enum: ["goed", "iedereen"] }, buiten: { type: "string", enum: ["vragen", "mag"] }, stil: { ...object({ van: tijd, tot: tijd }, ["van", "tot"]), type: ["object", "null"] }, geboren: { type: ["string", "null"], pattern: "^(19|20)\\d\\d-(0[1-9]|1[0-2])$" }, delen: { type: "object", maxProperties: 60, additionalProperties: { type: "boolean" } } }, ["niveau"]) },
  }, async (req) => {
    eis(); const t = ouder(req), id = kind(t, req.params.id), b = req.body, oud = regelsVan(id), basis = oud?.niveau === b.niveau ? oud : NIVEAUS[b.niveau];
    const stil = b.stil === undefined ? basis : { stil_aan: b.stil ? 1 : 0, stil_van: b.stil?.van ?? basis.stil_van, stil_tot: b.stil?.tot ?? basis.stil_tot };
    // Wie een groep beheert, kan er iemand bij zetten. De eigenaar van de cloud bepaalt daarom de eerste keer of iemand hier een kind is.
    if (!oud && t.ik !== OWNER_ID) throw fout(403, "De eigenaar van de cloud maakt de eerste afspraken met iemand. Daarna kun jij ze ook aanpassen.");
    if (b.delen && Object.keys(b.delen).some((d) => d === "thuis" || !alleOnderdelen().some((o) => o.id === d))) throw fout(400, "Dit onderdeel bestaat niet");
    if (b.stil && b.stil.van === b.stil.tot) throw fout(400, "Kies twee verschillende tijden");
    db.prepare(`INSERT INTO kinderen VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET niveau=excluded.niveau, mail=excluded.mail, buiten=excluded.buiten, stil_aan=excluded.stil_aan, stil_van=excluded.stil_van, stil_tot=excluded.stil_tot, geboren=excluded.geboren, door=excluded.door`)
      .run(id, b.niveau, b.mail ?? basis.mail, b.buiten ?? basis.buiten, stil.stil_aan, stil.stil_van, stil.stil_tot, b.geboren === undefined ? oud?.geboren ?? null : b.geboren, Date.now(), t.ik);
    for (const [deel, mag] of Object.entries(b.delen ?? {})) db.prepare(mag ? "DELETE FROM kind_onderdelen WHERE user_id=? AND deel=?" : "INSERT OR IGNORE INTO kind_onderdelen VALUES (?,?)").run(id, deel);
    for (const [deel, mag] of Object.entries(b.delen ?? {})) if (mag) db.prepare("DELETE FROM kind_vragen WHERE user_id=? AND soort='onderdeel' AND wat=?").run(id, deel);
    meld(id, "gezin.antwoord", { titel: "Je ouders hebben jullie afspraken aangepast", link: "thuis/leden" });
    if ((b.mail ?? basis.mail) !== "goed") await laatDoor(id);
    return toon(id);
  });
  /** Loslaten: vanaf nu beslist het kind alles zelf. */
  app.delete<{ Params: { id: string } }>("/api/gezin/leden/:id/afspraken", async (req) => {
    eis(); const id = kind(ouder(req), req.params.id);
    db.transaction(() => { db.prepare("DELETE FROM kinderen WHERE user_id=?").run(id); db.prepare("DELETE FROM kind_vragen WHERE user_id=?").run(id); db.prepare("DELETE FROM kind_onderdelen WHERE user_id=?").run(id); })();
    meld(id, "gezin.antwoord", { titel: "Je beslist vanaf nu alles zelf", link: "thuis/leden" });
    await laatDoor(id); return { ok: true };
  });
  /** Een ouder zet zelf een adres klaar, zoals dat van opa. */
  app.post<{ Params: { id: string }; Body: { adres: string } }>("/api/gezin/leden/:id/adressen", { schema: { body: object({ adres: string(320) }, ["adres"]) } }, async (req) => {
    eis(); const id = kind(ouder(req), req.params.id), adres = schoon(req.body.adres); if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(adres)) throw fout(400, "Vul een geldig mailadres in");
    db.prepare("INSERT INTO kind_vragen VALUES (?,?,'adres',?,'','goed',?) ON CONFLICT(user_id,soort,wat) DO UPDATE SET stand='goed', at=excluded.at").run(crypto.randomUUID(), id, adres, Date.now());
    await laatDoor(id, adres); return { goed: vragenVan(id, "goed"), nee: vragenVan(id, "nee") };
  });
  /** Een kind vraagt om een onderdeel dat een ouder uitzette. */
  app.post<{ Body: { deel: string } }>("/api/gezin/vragen", { schema: { body: object({ deel: string(40) }, ["deel"]) } }, async (req) => {
    eis(); const t = thuis(req), { deel } = req.body, d = regelsVan(t.ik) && delenVoor(t.ik).find((x) => x.id === deel);
    if (!d || d.mag) throw fout(404, "Dit staat niet uit");
    vraag(t.ik, "onderdeel", deel, d.naam);
    if (stand(t.ik, "onderdeel", deel)?.stand === "nee") throw fout(409, "Je ouders zeiden pas nog nee. Een week later kun je het opnieuw vragen.");
    return { vragen: vragenVan(t.ik, "open") };
  });
  /** Het antwoord op een vraag; ook later nog om te draaien. */
  app.post<{ Params: { id: string }; Body: { goed: boolean } }>("/api/gezin/vragen/:id", { schema: { body: object({ goed: { type: "boolean" } }, ["goed"]) } }, async (req) => {
    eis(); const t = ouder(req), v = db.prepare("SELECT * FROM kind_vragen WHERE id=?").get(req.params.id) as Vraag | undefined; if (!v || !t.leden.some((l) => l.id === v.user_id && !l.ouder)) throw fout(404, "Deze vraag bestaat niet meer");
    const { goed } = req.body; db.prepare("UPDATE kind_vragen SET stand=?, at=? WHERE id=?").run(goed ? "goed" : "nee", Date.now(), v.id);
    const over = v.soort === "adres" ? v.wat : v.naam;
    if (v.stand !== (goed ? "goed" : "nee")) meld(v.user_id, "gezin.antwoord", { titel: goed ? `Het mag: ${over}` : `Dit mag nu niet: ${over}`, link: "thuis/leden" });
    // Een ja zet het onderdeel aan. De vraag gaat weg, zodat het kind het opnieuw kan vragen als het later weer uit gaat.
    if (v.soort === "onderdeel" && goed) db.transaction(() => { db.prepare("DELETE FROM kind_onderdelen WHERE user_id=? AND deel=?").run(v.user_id, v.wat); db.prepare("DELETE FROM kind_vragen WHERE id=?").run(v.id); })();
    if (v.soort === "adres") { if (goed) await laatDoor(v.user_id, v.wat); else gooiWeg("user_id=? AND van=?", v.user_id, v.wat); }
    return { ok: true };
  });
}
