/**
 * Iemand gaat weg en een ander neemt zijn gegevens over. De eigenaar vraagt het; degene die weggaat ziet wat er overgaat, kan er
 * iets uit halen of het weigeren. Een rol opent immers nooit wat een ander bewaart. Zegt diegene een week niets, dan mag de eigenaar
 * doorgaan: dat staat ook in de vraag. De kluis, wachtwoorden en gezichten gaan nooit mee.
 *
 * Mail komt in een eigen postvak op het oude adres, zodat hij niet door de mail van de ander heen loopt en nieuwe mail aankomt.
 * De rest wordt van de ander, met de naam erbij. Alles gebeurt in één transactie: lukt er iets niet, dan verandert er niets.
 */
import type { FastifyInstance } from "fastify";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { accountVast, termijnenMee } from "../bewaartermijn/vast.js";
import { createFolder, freeName } from "../bestanden/store.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { werkBij } from "../groepen/delen.js";
import { meld } from "../meldingen/index.js";
import { maakPostvak, postvakkenBlocked } from "../postvakken/routes.js";
import { schrijf } from "../rollen/logboek.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { OWNER_ID, deleteUserData, getUser, listUsers, storageLimit, storageUsage } from "../users.js";
import { draagOver, overdraagbaar } from "./index.js";
import type { SharedKind } from "../delen/toegang.js";

export const VERTREK_FEATURE = "vertrek-v1", WACHT_MS = 7 * 864e5;
const fail = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const KERN = ["mail", "agenda", "bestanden", "fotos", "taken", "contacten"];
/** Alles wat over kan (hoe de eerste zes heten staat in web/features/vertrek.js), ook van onderdelen die zich aanmeldden met registreerVertrek. */
export const delenLijst = () => [...KERN.map((id) => ({ id, naam: id })), ...overdraagbaar().map((v) => ({ id: v.id, naam: v.naam }))];

interface Plan { user_id: number; naar: number; delen: string; adres: number; stand: "gevraagd" | "akkoord" | "geweigerd"; gevraagd: number }
const plan = (id: number) => db.prepare("SELECT * FROM vertrek WHERE user_id=?").get(id) as Plan | undefined;
const magVanaf = (p: Plan) => (p.stand === "akkoord" ? 0 : p.stand === "gevraagd" ? p.gevraagd + WACHT_MS : null);
function toon(p: Plan) {
  const namen = new Map(delenLijst().map((d) => [d.id, d.naam])), van = getUser(p.user_id);
  return { id: p.user_id, van: van?.name ?? "", mailadres: van?.address ?? "", naar: getUser(p.naar)?.name ?? "", delen: (JSON.parse(p.delen) as string[]).filter((d) => namen.has(d)).map((id) => ({ id, naam: namen.get(id)! })), adres: !!p.adres, stand: p.stand, vanaf: magVanaf(p) };
}
/** Voor "Wat moet er nog": wacht er een vraag op deze persoon? */
export const vertrekOpen = (id: number) => plan(id)?.stand === "gevraagd";

// ───────── Overdragen ─────────

const zet = (tabellen: string[], van: number, naar: number) => { for (const t of tabellen) db.prepare(`UPDATE ${t} SET user_id=? WHERE user_id=?`).run(naar, van); };

/** Wat met anderen of met een groep gedeeld was, blijft gedeeld, nu door de nieuwe eigenaar. */
function deelVerder(kind: SharedKind, van: number, naar: number) {
  const dingen = db.prepare("SELECT resource_id FROM resource_shares WHERE kind=? AND owner_id=? UNION SELECT resource_id FROM groep_delingen WHERE kind=? AND owner_id=?").pluck().all(kind, van, kind, van) as number[];
  for (const id of dingen) {
    db.prepare("DELETE FROM resource_shares WHERE kind=? AND resource_id=? AND member_id=?").run(kind, id, naar);
    db.prepare("UPDATE resource_shares SET owner_id=? WHERE kind=? AND resource_id=?").run(naar, kind, id);
    db.prepare("UPDATE groep_delingen SET owner_id=? WHERE kind=? AND resource_id=?").run(naar, kind, id);
    werkBij(kind, id);
  }
}
/** Plaatjes en bestanden bij een wiki gaan met de ruimte mee, ook als de rest van Bestanden niet overgaat. */
function wikiMee(van: number, naar: number, naam: string) {
  deelVerder("wiki", van, naar);
  const los = db.prepare("SELECT DISTINCT f.id, f.name FROM wiki_ruimtes r JOIN wiki_paginas p ON p.ruimte_id=r.id JOIN wiki_bijlagen b ON b.pagina_id=p.id JOIN files f ON f.id=b.file_id WHERE r.user_id=? AND f.user_id=? AND f.deleted_at IS NULL").all(van, van) as { id: number; name: string }[];
  if (!los.length) return;
  const map = createFolder(naar, null, freeName(naar, null, `Wiki (${naam.replace(/[/\\]/g, "-")})`, true));
  for (const f of los) {
    for (const t of BIJ_BESTAND) db.prepare(`UPDATE ${t} SET user_id=? WHERE file_id=?`).run(naar, f.id);
    db.prepare("UPDATE files SET parent_id=?, name=?, user_id=? WHERE id=?").run(map.id, freeName(naar, map.id, f.name), naar, f.id);
  }
}
/** Tabellen met een regel per bestand, van wie het bestand is. */
const BIJ_BESTAND = ["file_versions", "file_text", "opslag_vast", "file_labels", "opslag_archief", "archief_nee"];
/** "Werk" wordt "Werk (Sanne)", of met een nummer als dat al bestaat. */
function vrijeNaam(tabel: string, gebruiker: number, naam: string, van: string) {
  const bestaat = db.prepare(`SELECT 1 FROM ${tabel} WHERE user_id=? AND name=?`);
  for (let n = 1; ; n++) { const s = `${naam} (${van}${n > 1 ? ` ${n}` : ""})`; if (!bestaat.get(gebruiker, s)) return s; }
}

const DOE: Record<string, (van: number, naar: number, naam: string) => void> = {
  agenda(van, naar, naam) {
    db.prepare("DELETE FROM calendars WHERE id IN (SELECT calendar_id FROM agenda_volgen WHERE user_id=? AND soort='rooster')").run(van); // iemands diensten zijn niet over te nemen
    // Staat dezelfde uitnodiging bij allebei, dan krijgt deze een eigen kenmerk; anders zou er een verdwijnen.
    db.prepare("UPDATE events SET uid = uid || '-van-' || id WHERE user_id=? AND uid IN (SELECT uid FROM events WHERE user_id=?)").run(van, naar);
    const wijzig = db.prepare("UPDATE calendars SET name=? WHERE id=?");
    for (const c of db.prepare("SELECT id, name FROM calendars WHERE user_id=?").all(van) as { id: number; name: string }[]) wijzig.run(vrijeNaam("calendars", naar, c.name, naam), c.id);
    // Hoe een agendaprogramma de agenda noemde, hoort bij het oude account.
    for (const t of ["dav_resources", "dav_collections"]) db.prepare(`DELETE FROM ${t} WHERE user_id=?`).run(van);
    deelVerder("calendar", van, naar); zet(["calendars", "events", "event_guests", "event_meetings", "agenda_volgen"], van, naar);
  },
  bestanden(van, naar, naam) {
    const levend = "SELECT id FROM files WHERE user_id=? AND deleted_at IS NULL";
    if (!db.prepare(`${levend} LIMIT 1`).get(van)) return;
    const map = createFolder(naar, null, freeName(naar, null, `Van ${naam.replace(/[/\\]/g, "-")}`, true));
    deelVerder("file", van, naar);
    for (const t of BIJ_BESTAND) db.prepare(`UPDATE ${t} SET user_id=? WHERE file_id IN (${levend})`).run(naar, van);
    db.prepare("UPDATE files SET parent_id=CASE WHEN parent_id IS NULL THEN ? ELSE parent_id END, user_id=? WHERE user_id=? AND deleted_at IS NULL").run(map.id, naar, van); termijnenMee("bestanden", van, naar);
  },
  fotos(van, naar, naam) {
    // Dezelfde foto bij allebei: die van de ander blijft, en komt in de albums waar deze in zat.
    const dubbel = db.prepare("SELECT a.id AS oud, b.id AS nieuw, a.deleted_at FROM photos a JOIN photos b ON b.sha256=a.sha256 AND b.user_id=? WHERE a.user_id=?").all(naar, van) as { oud: number; nieuw: number; deleted_at: number | null }[];
    for (const d of dubbel) {
      db.prepare("INSERT OR IGNORE INTO album_photos (album_id, photo_id) SELECT album_id, ? FROM album_photos WHERE photo_id=?").run(d.nieuw, d.oud);
      if (!d.deleted_at) db.prepare("UPDATE photos SET deleted_at=NULL WHERE id=?").run(d.nieuw);
    }
    const wijzig = db.prepare("UPDATE albums SET name=? WHERE id=?");
    for (const a of db.prepare("SELECT id, name FROM albums WHERE user_id=?").all(van) as { id: number; name: string }[]) wijzig.run(vrijeNaam("albums", naar, a.name, naam), a.id);
    deelVerder("album", van, naar); zet(["albums"], van, naar);
    for (const t of ["faces", "face_scans"]) db.prepare(`DELETE FROM ${t} WHERE user_id=?`).run(van); // gezichten zijn van wie ze een naam gaf
    db.prepare("UPDATE photos SET user_id=? WHERE user_id=? AND deleted_at IS NULL AND sha256 NOT IN (SELECT sha256 FROM photos WHERE user_id=?)").run(naar, van, naar);
    db.prepare("UPDATE foto_inhoud SET user_id=? WHERE user_id=? AND photo_id IN (SELECT id FROM photos WHERE user_id=?)").run(naar, van, naar);
  },
  taken(van, naar, naam) {
    const los = db.prepare("SELECT 1 FROM tasks WHERE user_id=? AND list_id IS NULL AND deleted_at IS NULL LIMIT 1").get(van);
    const wijzig = db.prepare("UPDATE task_lists SET name=? WHERE id=?");
    for (const l of db.prepare("SELECT id, name FROM task_lists WHERE user_id=?").all(van) as { id: number; name: string }[]) wijzig.run(vrijeNaam("task_lists", naar, l.name, naam), l.id);
    if (los) db.prepare("UPDATE tasks SET list_id=? WHERE user_id=? AND list_id IS NULL").run(db.prepare("INSERT INTO task_lists (user_id, name, created) VALUES (?,?,?)").run(naar, vrijeNaam("task_lists", naar, "Taken", naam), Date.now()).lastInsertRowid, van);
    db.prepare("UPDATE user_notes SET pinned=0 WHERE user_id=?").run(van);
    deelVerder("tasklist", van, naar); deelVerder("note", van, naar); zet(["task_lists", "tasks", "user_notes"], van, naar);
  },
  /** Een contact in een adresboek gaat alleen mee met dat adresboek (contacten/boeken.ts). */
  contacten(van, naar) {
    db.prepare("DELETE FROM contact_resources WHERE user_id=?").run(van);
    db.prepare("UPDATE contacts SET user_id=? WHERE user_id=? AND id NOT IN (SELECT contact_id FROM contact_boek)").run(naar, van);
  },
};
const MAIL = ["messages", "mail_labels", "mail_rules", "mail_rule_extra", "mail_lijst", "mail_afzender", "spam_model", "spam_geleerd", "spam_oordeel", "nepmail", "mail_snooze", "mail_drafts", "imap_uids", "imap_folders", "bijlage_tekst"];

/** Voert het uit en sluit het account. Geeft het nummer van het nieuwe postvak terug, als dat er kwam. */
export function voerUit(p: Pick<Plan, "user_id" | "naar" | "delen" | "adres">): number | null {
  const van = p.user_id, naar = p.naar, u = getUser(van)!, delen = new Set(JSON.parse(p.delen) as string[]);
  return db.transaction(() => {
    db.prepare("UPDATE users SET localpart=NULL, session_gen=session_gen+1 WHERE id=?").run(van); // eerst vrij, dan kan het postvak het adres krijgen
    let vak: number | null = null;
    if (u.localpart && (p.adres || delen.has("mail"))) {
      vak = maakPostvak({ name: `Mail van ${u.name}`.slice(0, 60), localpart: u.localpart, kind: "adres", members: [naar] });
      if (p.adres) zet(["adressen"], van, vak);
      if (delen.has("mail")) { zet(MAIL, van, vak); termijnenMee("mail", van, vak); }
    }
    for (const [deel, doe] of Object.entries(DOE)) if (delen.has(deel)) doe(van, naar, u.name);
    if (delen.has("adresboeken")) deelVerder("addressbook", van, naar);
    if (delen.has("wiki")) wikiMee(van, naar, u.name);
    draagOver(van, naar, delen);
    db.prepare("DELETE FROM vertrek WHERE user_id=? OR naar=?").run(van, van);
    deleteUserData(van);
    db.prepare("UPDATE users SET status='removed', name='', password_hash=NULL, invite_hash=NULL, invite_expires=NULL, updated=? WHERE id=?").run(Date.now(), van);
    return vak;
  })();
}

// ───────── Routes ─────────

export function vertrekRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const dicht = () => postvakkenBlocked() ?? (runtime.featureMissing(VERTREK_FEATURE) ? "Je servers worden nog bijgewerkt. Overdragen kan zodra alle dataservers de nieuwste versie draaien." : null);
  const wie = (id: string) => {
    const u = listUsers().find((x) => x.id === Number(id));
    if (!u) throw fail("Deze gebruiker bestaat niet", 404);
    if (u.id === OWNER_ID) throw fail("De eigenaar van de cloud kan niet vertrekken");
    return u;
  };
  const geldig = (delen: string[]) => { const kan = new Set(delenLijst().map((d) => d.id)); if (delen.some((d) => !kan.has(d))) throw fail("Kies uit de lijst wat er overgaat"); return [...new Set(delen)]; };
  const params = { params: object({ id: { type: "string", pattern: "^[1-9]\\d{0,14}$" } }) };

  app.get<{ Params: { id: string } }>("/api/users/:id/vertrek", { preHandler: requireOwner, schema: params }, async (req) => {
    const u = wie(req.params.id), p = plan(u.id);
    return { plan: p ? toon(p) : null, delen: delenLijst(), mensen: listUsers().filter((x) => x.status === "active" && x.id !== u.id).map((x) => ({ id: x.id, naam: x.name })), adres: u.address, reden: dicht() };
  });
  /** De eigenaar vraagt het. Opnieuw vragen begint opnieuw, ook met wachten. */
  app.post<{ Params: { id: string }; Body: { naar: number; delen: string[]; adres?: boolean } }>("/api/users/:id/vertrek", {
    preHandler: requireOwner, schema: { ...params, body: object({ naar: integer(1), delen: list(string(40), 60), adres: { type: "boolean" } }, ["naar", "delen"]) },
  }, async (req) => {
    const u = wie(req.params.id), reden = dicht(), naar = listUsers().find((x) => x.id === req.body.naar), delen = geldig(req.body.delen), nu = Date.now();
    if (reden) throw fail(reden, 409);
    if (!naar || naar.status !== "active" || naar.id === u.id) throw fail("Kies iemand met een account in deze cloud");
    db.prepare("INSERT INTO vertrek (user_id, naar, delen, adres, stand, gevraagd) VALUES (?,?,?,?,'gevraagd',?) ON CONFLICT(user_id) DO UPDATE SET naar=excluded.naar, delen=excluded.delen, adres=excluded.adres, stand='gevraagd', gevraagd=excluded.gevraagd")
      .run(u.id, naar.id, JSON.stringify(delen), req.body.adres === false ? 0 : 1, nu);
    meld(u.id, "cloud.vertrek", { eigen: true, titel: "Je account wordt gesloten en overgedragen", tekst: "Bekijk wat er overgaat. Zeg je een week niets, dan mag het doorgaan.", link: "instellingen/vertrek" });
    return { plan: toon(plan(u.id)!) };
  });
  app.delete<{ Params: { id: string } }>("/api/users/:id/vertrek", { preHandler: requireOwner, schema: params }, async (req) => { db.prepare("DELETE FROM vertrek WHERE user_id=?").run(wie(req.params.id).id); return { plan: null }; });

  app.post<{ Params: { id: string }; Body: { confirm: string } }>("/api/users/:id/vertrek/uitvoeren", {
    preHandler: requireOwner, schema: { ...params, body: object({ confirm: string(320) }, ["confirm"]) },
  }, async (req) => {
    const u = wie(req.params.id), p = plan(u.id), reden = dicht(), vanaf = p && magVanaf(p), naar = p && getUser(p.naar), typ = req.body.confirm.trim().toLowerCase();
    if (reden) throw fail(reden, 409);
    if (!p || !naar) throw fail("Vraag eerst om de overdracht", 409);
    if (naar.status !== "active") throw fail(`${naar.name} kan nu niet inloggen. Kies iemand anders.`, 409);
    if (vanaf === null) throw fail(`${u.name} wil dit niet overdragen`, 409);
    if (vanaf! > Date.now()) throw fail(`${u.name} heeft nog niet geantwoord`, 409);
    if (typ !== u.address && typ !== u.localpart) throw fail(`Typ ter bevestiging het adres ${u.address}`);
    const delen = new Set(JSON.parse(p.delen) as string[]), gebruik = storageUsage(), van = gebruik.get(u.id), max = storageLimit(naar.id);
    if (accountVast(u.id, delen)) throw fail(`Van ${u.name} ligt nog iets vast tot een datum, en dat gaat nu niet over. Kies Wijzigen en laat ook de bestanden en mail overgaan.`, 409);
    const erbij = (delen.has("bestanden") ? van?.files ?? 0 : 0) + (delen.has("fotos") ? van?.photos ?? 0 : 0);
    if (max && (gebruik.get(naar.id)?.total ?? 0) + erbij > max) throw fail(`${naar.name} heeft hier niet genoeg ruimte voor. Geef eerst meer opslag.`, 409);
    const postvak = voerUit(p);
    schrijf(uid(req), { soort: "overgedragen", over: naar.id, detail: u.name });
    if (naar.id !== uid(req)) meld(naar.id, "delen.overdracht", { titel: vertaalBericht(taalVoor(naar.id), `Je kreeg de gegevens van ${u.name}`), vertaald: true, tekst: vertaalBericht(taalVoor(naar.id), "Je vindt ze bij jezelf, met de naam erbij."), link: "vandaag" });
    return { ok: true, postvak };
  });

  // ───────── Voor wie weggaat ─────────

  app.get("/api/vertrek", async (req) => { const p = plan(uid(req)); return { plan: p ? toon(p) : null }; });
  /** Akkoord met alles of met een deel, of niet. Terugkomen op je antwoord kan tot het is uitgevoerd. */
  app.put<{ Body: { akkoord: boolean; delen?: string[] } }>("/api/vertrek", { schema: { body: object({ akkoord: { type: "boolean" }, delen: list(string(40), 60) }, ["akkoord"]) } }, async (req) => {
    const me = uid(req), p = plan(me);
    if (!p) throw fail("Er is niets gevraagd", 404);
    const gevraagd = JSON.parse(p.delen) as string[], delen = req.body.akkoord && req.body.delen ? gevraagd.filter((d) => req.body.delen!.includes(d)) : gevraagd;
    db.prepare("UPDATE vertrek SET stand=?, delen=? WHERE user_id=?").run(req.body.akkoord ? "akkoord" : "geweigerd", JSON.stringify(delen), me);
    meld(OWNER_ID, "cloud.vertrek", { titel: vertaalBericht(taalVoor(OWNER_ID), req.body.akkoord ? `${getUser(me)!.name} vindt de overdracht goed` : `${getUser(me)!.name} wil niets overdragen`), vertaald: true, link: "instellingen/gebruikers" });
    return { plan: toon(plan(me)!) };
  });
}
