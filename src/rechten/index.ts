/**
 * Rechten: wat iemand wel en niet mag, op één scherm (web/features/rechten.js). De eigenaar kiest het voor iedereen, per groep, per persoon of
 * met een rol; wie het logboek mag lezen, kijkt mee; en iedereen ziet wat hij zelf mag. Een recht opent nooit wat een ander bewaart, en alleen
 * de eigenaar deelt rechten uit. Hoe het werkt staat in stand.ts, wat er te kiezen is in lijst.ts, en wie het bewaakt in poort.ts en doen.ts.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { object, string } from "../apiContract.js";
import { persoon, requireAuth, requireOwner, tokenFrom, tokenUser, uid } from "../auth.js";
import { FEATURES } from "../cluster/updates.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { alleGroepen, gast, groep, groepenVan, ledenVan } from "../groepen/index.js";
import { regels } from "../inlogregels.js";
import { inEenKeer } from "../momentopname.js";
import { postvak } from "../postvakken/toegang.js";
import { logSoorten, schrijf } from "../rollen/logboek.js";
import { requireRecht, rollenDicht } from "../rollen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { OWNER_ID, getUser, listUsers } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { eisKoppelen } from "./doen.js";
import { bestaat, inRol, punten, rechtenVan, uitkomst, zetInRol, zetPunt } from "./lijst.js";
import { KERNAPPS } from "./poort.js";
import { alleRollen, EERSTE_ROLLEN, eigenRollen, IEDEREEN, keuzesVan, logRol, kanTot, magApp, rolMet, rolVan, totFout, zetKeuzes, zetRol } from "./stand.js";
import type { Keuzes, Rol } from "./rollen.js";

export { rechtenVan } from "./lijst.js";
export const RECHTEN_FEATURE = "rechten-v1";
FEATURES.push(RECHTEN_FEATURE);
registreerVertrek({ id: "rechten", naam: "Rechten", tabellen: ["rechten"], eigen: true });
logSoorten("mensen", { "recht-ja": "Recht gegeven", "recht-nee": "Recht weggehaald", "recht-weg": "Rechten weer volgens de rol", "rolsoort-bij": "Rol gemaakt", rolsoort: "Rol aangepast", "rolsoort-weg": "Rol verwijderd" });

const MAX_ROLLEN = 50;
const fout = (tekst: string, statusCode = 400) => Object.assign(new Error(tekst), { statusCode });
export const rechtenDicht = () => rollenDicht() ?? (runtime.featureMissing(RECHTEN_FEATURE) ? "Je servers worden nog bijgewerkt. Rechten instellen kan zodra alle dataservers de nieuwste versie draaien." : null);
/** Kan deze rol nu gegeven worden? Een oudere server zou een nieuwe rol niet kennen, en dan gewoon alles toestaan. */
export const rolDicht = (rol: string) => (rol === "lid" ? null : EERSTE_ROLLEN.includes(rol) ? rollenDicht() : rechtenDicht());

/** Voor de app zelf: wat deze persoon niet mag. Een app die uit staat verdwijnt, en een knop die toch niet kan ook. */
export function magNiet(id: number): string[] {
  if (id === OWNER_ID || gast(id)) return [];
  return inEenKeer(() => [...KERNAPPS.filter((a) => !magApp(id, a)).map((a) => `app-${a}`), ...punten().filter((p) => { if (p.soort !== "doen") return false; const u = uitkomst(id, p.id); return !u.mag && u.door !== "gewoon"; }).map((p) => p.id)]);
}

/** Iets nieuws koppelen of een eigen programma toegang geven: hier vooraan, zodat het niet per onderdeel hoeft. */
const KOPPELT = new Set(["/api/sleutels", "/api/seintjes", "/api/koppelingen", "/api/apps", "/api/mail-kopie", "/api/mail-kopie/microsoft", "/api/spotify/koppel"]);
const PROGRAMMA = new Set(["/api/security/credentials", "/api/security/apple-profile", "/api/security/computers"]);
export function installRechtgrens(app: FastifyInstance) {
  app.addHook("preHandler", async (req) => {
    const url = req.routeOptions.url ?? ""; if (req.method !== "POST" || !(KOPPELT.has(url) || PROGRAMMA.has(url))) return;
    const wie = tokenUser(tokenFrom(req)); if (wie === null) return; // requireAuth zegt het zo
    if (KOPPELT.has(url)) return eisKoppelen(wie);
    const wil = url.endsWith("computers") ? ["bestanden"] : url.endsWith("credentials") ? ((req.body as { scopes?: string[] })?.scopes ?? []) : ["caldav", "carddav"];
    if (regels.rechten.programma(wie, wil).length !== wil.length) throw fout("Dit in een eigen programma gebruiken staat voor jou uit. De eigenaar van de cloud kan dat veranderen.", 403);
  });
}

export function rechtRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const zegt = (req: FastifyRequest) => { const taal = taalVan(req); return (s: string) => vertaalBericht(taal, s, { los: true }); };
  /** Een eigen rol heet zoals de eigenaar hem noemde, in elke taal. */
  const toonRol = (r: Rol, z: (s: string) => string) => ({ id: r.id, naam: r.eigen ? r.naam : z(r.naam), uitleg: r.eigen ? r.uitleg : z(r.uitleg), eigen: !!r.eigen, kanTot: kanTot(r) });

  const NUMMER = /^\d{1,9}$/;
  /** Iedereen, een groep of een persoon met een account. Een gast en een los postvak hebben geen rechten: die zien alleen wat met hen gedeeld is. */
  const wie = (req: FastifyRequest) => {
    const s = (req.params as { wie: string }).wie, id = s === "iedereen" ? IEDEREEN : NUMMER.test(s) && Number(s) > 0 ? Number(s) : NaN, g = id > 0 ? groep(id) : undefined, u = id > 0 && !g ? getUser(id) : null;
    if (id !== IEDEREEN && !g && (!u || postvak(id) || gast(id))) throw fout("Deze persoon of groep bestaat niet meer", 404);
    return { id, soort: id === IEDEREEN ? "iedereen" as const : g ? "groep" as const : "persoon" as const, naam: g?.naam ?? u?.name ?? "", adres: u?.address ?? "" };
  };
  const detail = (req: FastifyRequest, w = wie(req)) => inEenKeer(() => {
    const z = zegt(req), eigen = keuzesVan(w.id), r = w.id === IEDEREEN ? { rol: "lid", tot: null } : rolVan(w.id), groepen = w.soort === "persoon" ? groepenVan(w.id) : [], rol = rolMet(r.rol)!;
    return {
      wie: { ...w, eigenaar: w.id === OWNER_ID }, rol: { ...toonRol(rol, z), tot: r.tot }, beheer: uid(req) === OWNER_ID, dicht: rechtenDicht(),
      groepen: groepen.map((g) => { const x = rolVan(g.id).rol; return { id: g.id, naam: g.naam, rol: x === "lid" ? null : toonRol(rolMet(x)!, z).naam }; }), leden: w.soort === "groep" ? ledenVan(w.id).length : 0,
      punten: punten({ ...eigen, ...rol.keuzes }).filter((p) => w.id !== IEDEREEN || (p.soort !== "beheer" && p.id !== "apps-overig"))
        .map((p) => { const u = uitkomst(w.id, p.id); return { ...p, naam: z(p.naam), uitleg: z(p.uitleg), ...u, ...(u.wie && u.door !== "groep" ? { wie: z(u.wie) } : {}), eigen: w.id === IEDEREEN ? u.door === "iedereen" : p.id in eigen }; }),
      rollen: alleRollen().map((x) => toonRol(x, z)),
    };
  });
  const moet = () => { const dicht = rechtenDicht(); if (dicht) throw fout(dicht, 409); };

  /** Wat je zelf mag. Meekijken en meebeheren staat er alleen bij als je het mag. */
  app.get("/api/rechten/mij", async (req) => {
    const z = zegt(req), id = persoon(req), r = rechtenVan(id), rol = rolMet(r.rol.id)!;
    return { eigenaar: r.eigenaar, rol: { ...toonRol(rol, z), tot: r.tot }, groepen: r.groepen, punten: r.punten.filter((p) => p.id !== "apps-overig" && (p.mag || p.soort !== "beheer")).map((p) => ({ ...p, naam: z(p.naam), uitleg: z(p.uitleg), ...(p.wie && p.door !== "groep" ? { wie: z(p.wie) } : {}) })) };
  });

  /** Iedereen, de groepen, de mensen en de rollen, met per regel hoeveel er apart gekozen is. */
  const overzicht = (req: FastifyRequest) => inEenKeer(() => {
    const z = zegt(req), nu = Date.now(), rollen = alleRollen(), namen = new Map(rollen.map((r) => [r.id, toonRol(r, z).naam]));
    const gegeven = new Map((db.prepare("SELECT user_id, rol, tot FROM rollen WHERE tot IS NULL OR tot > ?").all(nu) as { user_id: number; rol: string; tot: number | null }[]).filter((r) => namen.has(r.rol)).map((r) => [r.user_id, r]));
    const apart = new Map((db.prepare("SELECT user_id, (SELECT COUNT(*) FROM json_each(keuzes)) AS n FROM rechten").all() as { user_id: number; n: number }[]).map((r) => [r.user_id, r.n]));
    const met = (id: number) => { const r = gegeven.get(id); return { rol: r?.rol ?? "lid", rolNaam: namen.get(r?.rol ?? "lid")!, tot: r?.tot ?? null, apart: apart.get(id) ?? 0 }; };
    return {
      beheer: uid(req) === OWNER_ID, dicht: rechtenDicht(),
      iedereen: punten().filter((p) => p.soort !== "beheer" && p.id !== "apps-overig" && uitkomst(IEDEREEN, p.id).door === "iedereen").length,
      groepen: alleGroepen().map((g) => ({ id: g.id, naam: g.naam, leden: ledenVan(g.id).length, ...met(g.id) })),
      mensen: listUsers().map((u) => ({ id: u.id, naam: u.name, adres: u.address, eigenaar: u.owner, uit: u.status === "disabled", ...met(u.id) })),
      rollen: rollen.map((r) => ({ ...toonRol(r, z), bij: [...gegeven.values()].filter((x) => x.rol === r.id).length })),
    };
  });
  app.get("/api/rechten", { preHandler: requireRecht("logboek") }, async (req) => overzicht(req));
  app.get("/api/rechten/van/:wie", { preHandler: requireRecht("logboek") }, async (req) => detail(req));

  /** Eén recht (`mag`: null = weer zoals zonder deze keuze), een rol, of alles wat apart gekozen was weer weg. */
  app.put<{ Params: { wie: string }; Body: { punt?: string; mag?: boolean | null; rol?: string; tot?: number | null; wis?: boolean } }>("/api/rechten/van/:wie", {
    preHandler: requireOwner, schema: { body: object({ punt: string(60), mag: { type: ["boolean", "null"] }, rol: string(40), tot: { type: ["integer", "null"], minimum: 1, maximum: Number.MAX_SAFE_INTEGER }, wis: { type: "boolean" } }) },
  }, async (req) => {
    const w = wie(req), b = req.body, me = uid(req), over = w.id === IEDEREEN ? null : w.id; moet();
    if (w.id === OWNER_ID) throw fout("De eigenaar van de cloud mag altijd alles");
    if (b.rol !== undefined) {
      if (w.id === IEDEREEN) throw fout("Een rol geef je aan een persoon of een groep");
      const rol = rolMet(b.rol); if (!rol) throw fout("Deze rol bestaat niet meer", 404);
      const tot = b.rol === "lid" ? null : b.tot ?? null, mis = totFout(rol, tot); if (mis) throw fout(mis);
      zetRol(w.id, b.rol, tot); schrijf(me, { soort: "rol", over, detail: logRol(b.rol) });
    }
    if (b.wis) { if (w.id === IEDEREEN) throw fout("Kies per recht wat er voor iedereen geldt"); zetKeuzes(w.id, Object.fromEntries(Object.keys(keuzesVan(w.id)).map((k) => [k, null]))); schrijf(me, { soort: "recht-weg", over }); }
    if (b.punt !== undefined) {
      if (b.mag === undefined) throw fout("Kies of het mag");
      zetPunt(w.id, b.punt, b.mag); schrijf(me, { soort: uitkomst(w.id, b.punt).mag ? "recht-ja" : "recht-nee", over, detail: punten({ [b.punt]: true }).find((p) => p.id === b.punt)?.naam });
    }
    return detail(req, w);
  });

  // ───────── Rollen ─────────

  const rolVraag = (req: FastifyRequest) => { const r = rolMet((req.params as { rol: string }).rol); if (!r) throw fout("Deze rol bestaat niet meer", 404); return r; };
  const eigenRol = (req: FastifyRequest) => { const r = rolVraag(req); if (!r.eigen) throw fout("Deze rol staat vast. Maak er een kopie van om hem aan te passen."); return r; };
  const wieHeeft = (rol: string) => (db.prepare("SELECT user_id FROM rollen WHERE rol = ?").pluck().all(rol) as number[]).flatMap((id) => { const u = groep(id) ?? getUser(id); return u ? [{ id, naam: "naam" in u ? u.naam : u.name }] : []; });
  const toonHeel = (req: FastifyRequest, r: Rol) => inEenKeer(() => {
    const z = zegt(req);
    return { rol: toonRol(r, z), beheer: uid(req) === OWNER_ID, dicht: rechtenDicht(), wie: r.id === "lid" ? [] : wieHeeft(r.id), punten: punten(r.keuzes).map((p) => ({ ...p, naam: z(p.naam), uitleg: z(p.uitleg), ...inRol(r.keuzes, p.id) })) };
  });
  const netjes = (s: string, leeg: string) => { const n = s.replace(/[\u0000-\u001f\u007f]/g, " ").trim(); if (!n && leeg) throw fout(leeg); return n; };
  const bewaar = (r: Omit<Rol, "eigen">) => db.prepare("INSERT INTO eigen_rollen (id, naam, uitleg, keuzes, gewijzigd) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET naam = excluded.naam, uitleg = excluded.uitleg, keuzes = excluded.keuzes, gewijzigd = excluded.gewijzigd")
    .run(r.id, r.naam, r.uitleg, JSON.stringify(r.keuzes), Date.now());
  /** Twee rollen met dezelfde naam kun je niet uit elkaar houden, ook niet in een lijst met nieuwe mensen. */
  const vrijeNaam = (naam: string, z: (s: string) => string, zelf?: string) => { if (alleRollen().some((r) => r.id !== zelf && [r.naam, z(r.naam)].some((n) => n.localeCompare(naam, "nl", { sensitivity: "base" }) === 0))) throw fout("Er is al een rol met deze naam", 409); return naam; };

  app.get("/api/rechten/rollen/:rol", { preHandler: requireRecht("logboek") }, async (req) => toonHeel(req, rolVraag(req)));
  /** `van`: begin met wat deze rol mag. */
  app.post<{ Body: { naam: string; uitleg?: string; van?: string } }>("/api/rechten/rollen", { preHandler: requireOwner, schema: { body: object({ naam: string(40), uitleg: string(200), van: string(40) }, ["naam"]) } }, async (req) => {
    moet(); const van = req.body.van === undefined ? undefined : rolMet(req.body.van); if (req.body.van !== undefined && !van) throw fout("Deze rol bestaat niet meer", 404);
    if (eigenRollen().length >= MAX_ROLLEN) throw fout(`Je kunt hooguit ${MAX_ROLLEN} eigen rollen maken`);
    const r = { id: `eigen-${crypto.randomBytes(6).toString("hex")}`, naam: vrijeNaam(netjes(req.body.naam, "Geef de rol een naam"), zegt(req)), uitleg: netjes(req.body.uitleg ?? "", ""), keuzes: { ...van?.keuzes } as Keuzes };
    bewaar(r); schrijf(uid(req), { soort: "rolsoort-bij", detail: r.naam });
    return toonHeel(req, { ...r, eigen: true });
  });
  app.put<{ Params: { rol: string }; Body: { naam?: string; uitleg?: string; punt?: string; mag?: boolean | null } }>("/api/rechten/rollen/:rol", { preHandler: requireOwner, schema: { body: object({ naam: string(40), uitleg: string(200), punt: string(60), mag: { type: ["boolean", "null"] } }) } }, async (req) => {
    const r = eigenRol(req), b = req.body; moet();
    if (b.punt !== undefined && (b.mag === undefined || !bestaat(b.punt))) throw fout("Dit recht bestaat niet");
    const nieuw: Rol = { ...r, naam: b.naam === undefined ? r.naam : vrijeNaam(netjes(b.naam, "Geef de rol een naam"), zegt(req), r.id), uitleg: b.uitleg === undefined ? r.uitleg : netjes(b.uitleg, ""), keuzes: b.punt === undefined ? r.keuzes : zetInRol(r.keuzes, b.punt, b.mag!) };
    if (!kanTot(nieuw) && db.prepare("SELECT 1 FROM rollen WHERE rol = ? AND tot > ?").get(r.id, Date.now())) throw fout("Iemand heeft deze rol tot een einddatum. Een rol die iets uitzet kan dat niet hebben: haal eerst die einddatum weg.", 409);
    bewaar(nieuw); schrijf(uid(req), { soort: "rolsoort", detail: nieuw.naam });
    return toonHeel(req, nieuw);
  });
  /** Alleen als niemand hem heeft: anders zou iemand door het weghalen ineens meer mogen. */
  app.delete<{ Params: { rol: string } }>("/api/rechten/rollen/:rol", { preHandler: requireOwner }, async (req) => {
    const r = eigenRol(req), bij = wieHeeft(r.id); moet();
    if (bij.length) { const namen = bij.slice(0, 3).map((w) => w.naam).join(", "); throw fout(bij.length > 3 ? `Deze rol is nog van ${namen} en anderen. Geef hun eerst een andere rol.` : `Deze rol is nog van ${namen}. Geef eerst een andere rol.`, 409); }
    db.transaction(() => { db.prepare("DELETE FROM rollen WHERE rol = ?").run(r.id); db.prepare("DELETE FROM eigen_rollen WHERE id = ?").run(r.id); })();
    schrijf(uid(req), { soort: "rolsoort-weg", detail: r.naam });
    return overzicht(req);
  });
}
