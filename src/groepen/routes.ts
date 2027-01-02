/** Groepen maken en beheren (/api/groepen). Een lid maakt een groep tot de eigenaar dat uitzet; daarna kiest een beheerder van de groep de leden. Over de mensen erin beslist hij pas als de eigenaar dat aanzet (groepBeslist). Adres, mail van buiten en weghalen blijven bij de eigenaar. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { accountVast } from "../bewaartermijn/vast.js";
import { createFolder, restore, viewType } from "../bestanden/store.js";
import { runtime } from "../cluster/runtime.js";
import { db, getSetting, setSetting } from "../db.js";
import { gebruik } from "../gebruik/index.js";
import { meld } from "../meldingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { OWNER_ID, adresFout, deleteUserData, getUser, listUsers, mailDomain, usersBlocked } from "../users.js";
import { deelMetGroep, delingenVan, zetGroepsleden, zetPostvak } from "./delen.js";
import { omgevingen, plaatsNieuw } from "../omgevingen/index.js";
import { groepMetRechten } from "../rechten/stand.js";
import { alleGroepen, beheertGroep, beslistSleutel, groep, groepBeslist, groepenVan, isGroepslid, ledenVan, type Groep } from "./index.js";
import { oudersVan, regelsVan } from "../gezin/stil.js";
import { GROEPEN_LID_FEATURE, magGroepMaken } from "./maken.js";
import { getFile } from "../bestanden/basis.js";
import type { SharedKind } from "../delen/toegang.js";
import { HOE, NIEUW, VAN, magNaarGroep, postDicht, postVan, zetPost, type Post } from "./post.js";

export const GROEPEN_FEATURE = "groepen-v1";
const MAX_GROEPEN = 100, SOORTEN = ["groep", "gezin", "team"] as const, DELEN = ["file", "calendar", "tasklist", "album"] as const;
type Deel = (typeof DELEN)[number];
interface Lid { id: number; beheer?: boolean }
/** Mag elk lid iemand uit de cloud toevoegen? Eruit halen en beheerders kiezen blijft bij een beheerder. */
const openSleutel = (id: number) => `groep-open:${id}`, isOpen = (id: number) => getSetting(openSleutel(id)) === "1";
export const groepenBlocked = () => usersBlocked() ?? runtime.featuresBlocked()
  ?? (runtime.featureMissing(GROEPEN_FEATURE) ? "Je servers worden nog bijgewerkt. Groepen maken kan zodra alle dataservers de nieuwste versie draaien." : null);
const fail = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });

const maak: Record<Deel, (groep: number, naam: string) => number> = {
  file: (g, naam) => createFolder(g, null, naam.replace(/[/\\]/g, "-")).id,
  calendar: (g, naam) => Number(db.prepare("INSERT INTO calendars (name, color, user_id) VALUES (?,'#2f6db3',?)").run(naam, g).lastInsertRowid),
  tasklist: (g, naam) => Number(db.prepare("INSERT INTO task_lists (user_id, name, created) VALUES (?,?,?)").run(g, naam, Date.now()).lastInsertRowid),
  album: (g, naam) => Number(db.prepare("INSERT INTO albums (name, user_id) VALUES (?,?)").run(naam, g).lastInsertRowid),
};
const TABEL: Record<Deel, string> = { file: "files", calendar: "calendars", tasklist: "task_lists", album: "albums" };
/** Wat van de groep zelf is: per soort het nummer. */
const eigenVan = (id: number) => Object.fromEntries(delingenVan({ groep: id }).filter((d) => d.owner_id === id).map((d) => [d.kind, d.resource_id])) as Partial<Record<SharedKind, number>>;

function zetDelen(id: number, delen: Deel[]) {
  const had = eigenVan(id), naam = groep(id)!.naam;
  for (const kind of DELEN.filter((k) => delen.includes(k))) if (had[kind] === undefined) deelMetGroep({ groep_id: id, kind, resource_id: maak[kind](id, naam), owner_id: id, role: "write" });
}
function geldigAdres(invoer: string) {
  const [local, domain] = invoer.trim().toLowerCase().split("@");
  if (domain !== undefined && domain !== mailDomain()) throw fail(`Het adres moet eindigen op @${mailDomain()}`);
  const mis = adresFout(local);
  if (mis) throw fail(mis);
  return local;
}
function geldigeLeden(leden: Lid[], had: number[] = []) {
  const mag = new Set([...had, ...listUsers().filter((u) => u.status !== "disabled").map((u) => u.id)]), uit = new Map(leden.map((l) => [l.id, { id: l.id, beheer: !!l.beheer }]));
  if (!uit.size) throw fail("Kies minstens één persoon voor deze groep");
  if ([...uit.keys()].some((id) => !mag.has(id))) throw fail("Kies mensen met een account in deze cloud");
  return [...uit.values()];
}
/** Hangen er rechten aan een groep, dan geeft wie de leden kiest ook die rechten: dat doet alleen de eigenaar van de cloud. */
function magLeden(id: number, me: number, wil: Lid[]) {
  if (me === OWNER_ID || !groepMetRechten(id)) return;
  const heet = (l: Lid) => `${l.id}:${!!l.beheer}`, had = new Set(ledenVan(id).map(heet)), straks = new Set(wil.map(heet));
  if (had.size !== straks.size || [...straks].some((l) => !had.has(l))) throw fail("Aan deze groep hangen rechten. Alleen de eigenaar van de cloud verandert wie erin zit.", 403);
}
/** Wie een gezin beheert telt als ouder van wie erin zit. Een kind met afspraken komt daarom alleen door een eigen ouder of de eigenaar in nog een gezin. */
function magKind(g: Groep, me: number, soort: string, wil: Lid[]) {
  if (me === OWNER_ID || soort !== "gezin" || !groepBeslist(g.id)) return;
  const had = g.soort === "gezin" ? ledenVan(g.id).filter((l) => !l.beheer).map((l) => l.id) : [];
  if (wil.some((l) => !l.beheer && !had.includes(l.id) && regelsVan(l.id) && !oudersVan(l.id).includes(me))) throw fail("Dit kind heeft afspraken met zijn ouders. Alleen een ouder of de eigenaar van de cloud zet het in nog een gezin.", 403);
}
/** Een ander programma dat met deze cloud inlogt, geeft iemand soms rechten op de naam van een groep (src/inloggen/programmas.ts). */
const naamTelt = (id: number) => groepBeslist(id) && !!db.prepare("SELECT 1 FROM oidc_programmas WHERE aan = 1 LIMIT 1").get();
const geldigeNaam = (s: string) => { const n = s.replace(/[\u0000-\u001f\u007f]/g, " ").trim(); if (!n) throw fail("Geef de groep een naam"); return n; };

/** Zet de groep neer, met wat ervan zelf is. `leden` zijn al nagekeken. */
export function maakGroep(g: { naam: string; soort?: string; adres?: string | null; leden: { id: number; beheer: boolean }[]; delen?: Deel[]; post?: Partial<Post> }): number {
  if (alleGroepen().length >= MAX_GROEPEN) throw fail(`Je kunt hooguit ${MAX_GROEPEN} groepen maken`);
  return db.transaction(() => {
    const nieuw = Math.max(OWNER_ID, (db.prepare("SELECT MAX(id) FROM users").pluck().get() as number | null) ?? 0) + 1, nu = Date.now();
    db.prepare("INSERT INTO users (id, localpart, name, status, session_gen, created, updated) VALUES (?,?,?,'active',0,?,?)").run(nieuw, g.adres ?? null, g.naam, nu, nu);
    db.prepare("INSERT INTO postvakken (user_id, kind, created) VALUES (?,?,?)").run(nieuw, g.adres ? "adres" : "groep", nu);
    db.prepare("INSERT INTO groepen (user_id, soort, created) VALUES (?,?,?)").run(nieuw, g.soort ?? "groep", nu);
    zetGroepsleden(nieuw, g.leden);
    if (g.adres) zetPost(nieuw, g.post ?? {}, NIEUW);
    zetDelen(nieuw, g.delen ?? []);
    return nieuw;
  })();
}
/** De eigen map van de groep. Had hij er nog geen, dan komt die er nu bij. */
export function groepsmap(id: number): number { zetDelen(id, ["file"]); return eigenVan(id).file!; }

/** Iedereen die er nieuw bij komt, hoort dat. */
export function welkom(id: number, had: number[], door: number) {
  const naam = groep(id)!.naam;
  for (const l of ledenVan(id)) if (!had.includes(l.id) && l.id !== door)
    meld(l.id, "delen.groep", { titel: vertaalBericht(taalVoor(l.id), `Je zit nu in de groep ${naam}`), vertaald: true, tekst: vertaalBericht(taalVoor(l.id), omgevingen(l.id).length > 1 ? "Wat de groep deelt, staat meteen bij jou. Je kiest zelf in welke omgeving." : "Wat de groep deelt, staat meteen bij jou."), link: "instellingen/groepen" });
}

export function groepRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  const toon = (g: Groep, me: number) => ({
    id: g.id, naam: g.naam, soort: g.soort, adres: g.adres && `${g.adres}@${mailDomain()}`, lid: isGroepslid(g.id, me), beheer: beheertGroep(g.id, me), open: isOpen(g.id), beslist: groepBeslist(g.id), ...(groepMetRechten(g.id) ? { rechten: true } : {}),
    leden: ledenVan(g.id).map((l) => ({ ...l, naam: getUser(l.id)?.name ?? "Onbekend" })), delen: eigenVan(g.id),
    post: g.adres ? { ...postVan(g.id), mailen: magNaarGroep(g.id, me) } : null,
  });
  const stand = (me: number) => {
    const eigenaar = me === OWNER_ID, maken = magGroepMaken(me), groepen = (eigenaar ? alleGroepen() : groepenVan(me)).map((g) => toon(g, me));
    return {
      groepen, maken, eigenaar, reden: maken ? groepenBlocked() : null, domein: mailDomain(), soort: gebruik() === "gezin" ? "gezin" : gebruik() === "bedrijf" ? "team" : "groep",
      ...(groepen.some((g) => g.beheer || g.lid && g.open) || maken ? { mensen: listUsers().filter((u) => u.status !== "disabled").map((u) => ({ id: u.id, naam: u.name })) } : {}),
    };
  };
  const zoek = (req: FastifyRequest, recht: "lid" | "beheer") => {
    const id = Number((req.params as { id: string }).id), g = Number.isInteger(id) ? groep(id) : undefined, me = uid(req);
    if (!g || !(isGroepslid(id, me) || beheertGroep(id, me))) throw fail("Deze groep bestaat niet meer", 404);
    if (recht === "lid" ? !isGroepslid(id, me) : !beheertGroep(id, me)) throw fail(recht === "lid" ? "Alleen wie in de groep zit kan dit" : "Alleen een beheerder van de groep kan dit", 403);
    return g;
  };
  const post = object({ hoe: { type: "string", enum: HOE }, van: { type: "string", enum: VAN } });
  const leden = { ...list(object({ id: integer(1), beheer: { type: "boolean" } }, ["id"]), 200) }, delen = list({ type: "string", enum: DELEN }, DELEN.length);

  app.get("/api/groepen", async (req) => stand(uid(req)));

  app.post<{ Body: { naam: string; soort?: string; adres?: string; leden: Lid[]; delen?: Deel[]; post?: Partial<Post> } }>("/api/groepen", {
    schema: { body: object({ naam: string(60), soort: { type: "string", enum: SOORTEN }, adres: string(320), leden, delen, post }, ["naam", "leden"]) },
  }, async (req) => {
    const me = uid(req), b = req.body;
    if (me !== OWNER_ID && runtime.featureMissing(GROEPEN_LID_FEATURE)) throw fail("Je servers worden nog bijgewerkt. Groepen maken kan zodra alle dataservers de nieuwste versie draaien.", 409);
    if (!magGroepMaken(me)) throw fail("Je mag in deze cloud geen groep maken. Vraag het aan de eigenaar.", 403);
    if ((b.adres?.trim() || b.post) && me !== OWNER_ID) throw fail("Alleen de eigenaar van de cloud geeft een groep een adres", 403);
    const dicht = groepenBlocked() ?? (b.adres?.trim() ? postDicht() : null), naam = geldigeNaam(b.naam), adres = b.adres?.trim() ? geldigAdres(b.adres) : null;
    if (dicht) throw fail(dicht, 409);
    // Wie de groep maakt, zit er zelf in en beheert hem. De eigenaar mag een groep maken zonder zelf lid te zijn.
    let wie = geldigeLeden(b.leden);
    if (me !== OWNER_ID) {
      const zelf = wie.find((l) => l.id === me);
      if (zelf) zelf.beheer = true; else wie = geldigeLeden([...wie, { id: me, beheer: true }]);
    }
    const id = db.transaction(() => {
      const nieuw = maakGroep({ naam, soort: b.soort, adres, leden: wie, delen: b.delen, post: b.post });
      if (me !== OWNER_ID) setSetting(beslistSleutel(nieuw), "0");
      return nieuw;
    })();
    if (isGroepslid(id, me)) plaatsNieuw(req, me, "groep", id);
    welkom(id, [], me);
    return { id, ...stand(me) };
  });

  /** Alleen wat je meestuurt verandert. `delen` maakt iets erbij; weghalen kan alleen met de hele groep. Een adres geeft alleen de eigenaar, en alleen die zet het open voor mail van buiten. */
  app.patch<{ Params: { id: string }; Body: { naam?: string; soort?: string; adres?: string; leden?: Lid[]; delen?: Deel[]; open?: boolean; beslist?: boolean; post?: Partial<Post> } }>("/api/groepen/:id", {
    schema: { body: object({ open: { type: "boolean" }, beslist: { type: "boolean" }, naam: string(60), soort: { type: "string", enum: SOORTEN }, adres: string(320), leden, delen, post }) },
  }, async (req) => {
    const g = zoek(req, "beheer"), b = req.body, me = uid(req), had = ledenVan(g.id).map((l) => l.id);
    if (b.adres !== undefined && me !== OWNER_ID) throw fail("Alleen de eigenaar van de cloud geeft een groep een adres", 403);
    if (b.beslist !== undefined && me !== OWNER_ID) throw fail("Alleen de eigenaar van de cloud kiest of een beheerder over de leden beslist", 403);
    if (b.leden) magLeden(g.id, me, b.leden);
    if (b.leden || b.soort) magKind(g, me, b.soort ?? g.soort, b.leden ?? ledenVan(g.id));
    if (b.naam !== undefined && me !== OWNER_ID && naamTelt(g.id) && geldigeNaam(b.naam) !== g.naam) throw fail("Een ander programma dat bij deze cloud hoort, kijkt naar de naam van deze groep. Alleen de eigenaar van de cloud verandert die.", 403);
    if (b.adres !== undefined && g.adres) throw fail("Deze groep heeft al een adres");
    if (b.post && !g.adres && b.adres === undefined) throw fail("Deze groep heeft nog geen adres");
    if (b.post?.van === "iedereen" && me !== OWNER_ID && postVan(g.id).van !== "iedereen") throw fail("Alleen de eigenaar van de cloud zet een groep open voor mail van buiten", 403);
    if (b.adres !== undefined || b.post) { const dicht = postDicht(); if (dicht) throw fail(dicht, 409); }
    if (b.adres !== undefined || b.delen?.length) { const dicht = groepenBlocked(); if (dicht) throw fail(dicht, 409); }
    db.transaction(() => {
      if (b.naam !== undefined) {
        const naam = geldigeNaam(b.naam);
        // Wat nog naar de groep heet, gaat mee. Een map met een naam die al bestaat kan hier niet: een groep heeft er één.
        for (const [kind, id] of Object.entries(eigenVan(g.id)) as [Deel, number][]) {
          const heet = (n: string) => (kind === "file" ? n.replace(/[/\\]/g, "-") : n);
          db.prepare(`UPDATE ${TABEL[kind]} SET name=? WHERE id=? AND name=?`).run(heet(naam), id, heet(g.naam));
        }
        db.prepare("UPDATE users SET name=?, updated=? WHERE id=?").run(naam, Date.now(), g.id);
      }
      if (b.soort) db.prepare("UPDATE groepen SET soort=? WHERE user_id=?").run(b.soort, g.id);
      if (b.adres !== undefined) {
        db.prepare("UPDATE users SET localpart=?, updated=? WHERE id=?").run(geldigAdres(b.adres), Date.now(), g.id);
        db.prepare("UPDATE postvakken SET kind='adres' WHERE user_id=?").run(g.id);
        zetPostvak(g.id);
      }
      if (b.adres !== undefined || b.post) zetPost(g.id, b.post ?? {}, b.adres === undefined ? undefined : NIEUW);
      if (b.leden) zetGroepsleden(g.id, geldigeLeden(b.leden, had));
      if (b.delen) zetDelen(g.id, b.delen);
      if (b.beslist !== undefined) setSetting(beslistSleutel(g.id), b.beslist ? "1" : "0");
      if (b.open !== undefined) setSetting(openSleutel(g.id), b.open ? "1" : "");
    })();
    if (b.leden) welkom(g.id, had, me);
    return stand(me);
  });

  /** Eén persoon erbij, door een beheerder of, als de groep dat goedvindt, door elk lid. */
  app.post<{ Params: { id: string }; Body: { id: number } }>("/api/groepen/:id/leden", { schema: { body: object({ id: integer(1) }, ["id"]) } }, async (req) => {
    const me = uid(req), nr = Number(req.params.id), g = zoek(req, Number.isInteger(nr) && groep(nr) && isOpen(nr) && isGroepslid(nr, me) ? "lid" : "beheer"), had = ledenVan(g.id);
    if (had.some((l) => l.id === req.body.id)) throw fail("Deze persoon zit al in de groep", 409);
    magLeden(g.id, me, [...had, { id: req.body.id }]); magKind(g, me, g.soort, [...had, { id: req.body.id }]);
    zetGroepsleden(g.id, geldigeLeden([...had, { id: req.body.id }], had.map((l) => l.id)));
    welkom(g.id, had.map((l) => l.id), me);
    return stand(me);
  });

  /** Met alles wat van de groep is. Ter bevestiging moet de naam meekomen. */
  app.delete<{ Params: { id: string }; Body: { confirm: string } }>("/api/groepen/:id", {
    preHandler: requireOwner, schema: { body: object({ confirm: string(120) }, ["confirm"]) },
  }, async (req) => {
    const g = zoek(req, "beheer");
    if (req.body.confirm.trim().toLowerCase() !== g.naam.toLowerCase()) throw fail(`Typ ter bevestiging de naam ${g.naam}`);
    if (accountVast(g.id)) throw fail("Van deze groep ligt nog iets vast tot een datum. Haal dat slot er eerst af bij Bewaartermijnen; dat kan wie de groep beheert.", 409);
    deleteUserData(g.id); for (const s of [openSleutel(g.id), beslistSleutel(g.id)]) setSetting(s, "");
    db.prepare("UPDATE users SET status='removed', localpart=NULL, name='', session_gen=session_gen+1, updated=? WHERE id=?").run(Date.now(), g.id);
    return stand(uid(req));
  });

  /** De prullenbak van de map van de groep: elk lid kan er iets in zetten, dus elk lid kan het ook terughalen. */
  app.get<{ Params: { id: string } }>("/api/groepen/:id/prullenbak", async (req) => ({
    items: (db.prepare("SELECT * FROM files WHERE user_id=? AND trash_root=id ORDER BY deleted_at DESC, id DESC LIMIT 100").all(zoek(req, "lid").id) as { id: number; name: string; is_folder: number; deleted_at: number }[])
      .map((f) => ({ id: f.id, naam: f.name, isMap: !!f.is_folder, type: f.is_folder ? null : viewType(f.name), weg: f.deleted_at })),
  }));
  app.post<{ Params: { id: string; bestand: string } }>("/api/groepen/:id/prullenbak/:bestand", async (req) => {
    const g = zoek(req, "lid"), f = getFile(Number(req.params.bestand));
    if (!f || f.user_id !== g.id) throw fail("Dit bestand of deze map bestaat niet meer", 404);
    const map = eigenVan(g.id).file, oud = f.parent_id === null ? undefined : getFile(f.parent_id);
    // De oude map is weg: dan in de map van de groep, want daarbuiten kan niemand erbij.
    if (map !== undefined && f.id !== map && (!oud || oud.deleted_at)) db.prepare("UPDATE files SET parent_id=? WHERE id=?").run(map, f.id);
    return { ok: true, naam: restore(getFile(f.id)!).name };
  });
}
