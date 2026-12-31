/**
 * Logboek van de hele cloud: wie erbij kwam of wegging, wie wat mag, wat er gedeeld werd en wat er verwijderd is. Voor de
 * eigenaar en de controleur. Er staat nooit in wát iemand deelt (geen namen van bestanden of albums), alleen welke soort.
 *
 * Een nieuwe handeling in het logboek: één regel bij HANDELINGEN. De route zelf hoeft niets te doen.
 * Inloggen en beveiliging staan al in security_events (src/security/logboek.ts); die lezen we erbij, zonder netwerkadres.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { persoon } from "../auth.js";
import { logboekDagen } from "../bewaren.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { delingVan } from "../groepen/delen.js";
import { postVan } from "../groepen/post.js";
import { findLogin, getUser } from "../users.js";
import { logRol } from "../rechten/stand.js";
import { rollenDicht } from "./index.js";

/** Hoe lang het blijft kiest de eigenaar (src/bewaren.ts); per jaar hooguit zoveel regels. */
export const MAX_REGELS = 10_000;
export type Groep = "mensen" | "delen" | "inloggen" | "weg";
interface Wat { soort: string; over?: number | null; detail?: string }
/** `voor` = wat er staat voordat de handeling gebeurt; na verwijderen is dat niet meer op te zoeken. */
type Handeling = (req: FastifyRequest, antwoord: () => any, voor: any) => Wat | null;
interface Regel { doe: Handeling; voor?: (req: FastifyRequest) => unknown }

const id = (req: FastifyRequest) => Number((req.params as { id: string }).id), body = (req: FastifyRequest) => (req.body ?? {}) as Record<string, any>;
const over = (soort: string): Regel => ({ doe: (req) => ({ soort, over: id(req) }) });
const weg = (soort: string): Regel => ({ voor: (req) => { const u = getUser(id(req)); return u && `${u.name}${u.address ? ` (${u.address})` : ""}`; }, doe: (req, _a, naam) => ({ soort, over: id(req), detail: naam ?? "" }) });
const vast = (soort: string, detail: string): Regel => ({ doe: () => ({ soort, detail }) });

const naamApp = (veld: "id" | "pakket", w: string) => db.prepare(`SELECT naam_id FROM apps WHERE ${veld} = ?`).pluck().get(w) as string | undefined;
const HANDELINGEN: Record<string, Regel> = {
  "POST /api/users": { doe: (_r, a) => ({ soort: "persoon-bij", over: a().user?.id }) },
  "POST /api/users/:id/reset": over("wachtwoord-nieuw"),
  "PATCH /api/users/:id": { doe: (req) => (body(req).disabled === undefined ? null : { soort: body(req).disabled ? "persoon-uit" : "persoon-aan", over: id(req) }) },
  "DELETE /api/users/:id": weg("persoon-weg"),
  "POST /api/domeinen": { doe: (req) => ({ soort: "domein-bij", detail: String(body(req).domein) }) }, "DELETE /api/domeinen/:domein": { doe: (req) => ({ soort: "domein-weg", detail: (req.params as { domein: string }).domein }) },
  "POST /api/adressen": { doe: (req) => ({ soort: "adres-bij", over: body(req).id, detail: String(body(req).adres) }) }, "DELETE /api/adressen/:adres": { doe: (req) => ({ soort: "adres-weg", detail: (req.params as { adres: string }).adres }) },
  "PUT /api/beleid": { doe: (req) => ({ soort: "regel", detail: String(body(req).id) }) }, "PUT /api/groepen/:id/beleid": { doe: (req) => ({ soort: "regel", over: id(req), detail: String(body(req).id) }) },
  "PUT /api/backups/schema": vast("backup-schema", ""), "PUT /api/backups/schema/:plek": vast("backup-schema", ""), "PUT /api/backups/langslot": vast("backup-schema", ""), "DELETE /api/backups/schema/:plek": vast("backup-schema", ""), "POST /api/backups/los": { doe: (req) => ({ soort: "backup-bij", detail: String(body(req).naam) }) },
  "DELETE /api/backups/los/:id": { voor: (req) => db.prepare("SELECT naam FROM losse_backups WHERE id = ?").pluck().get((req.params as { id: string }).id), doe: (_r, _a, naam) => ({ soort: "backup-weg", detail: String(naam ?? "") }) },
  "POST /api/users/:id/vertrek": over("overdracht-vraag"),
  "POST /api/toestellen/dicht": { doe: (req) => (body(req).persoon && body(req).persoon !== persoon(req) ? { soort: "toestel-dicht", over: body(req).persoon } : null) },
  "PUT /api/users/:id/rol": { doe: (req) => ({ soort: "rol", over: id(req), detail: logRol(body(req).rol) }) },
  "POST /api/postvakken": { doe: (_r, a) => ({ soort: "postvak-bij", over: a().id }) },
  "PATCH /api/postvakken/:id": { doe: (req) => (body(req).members ? { soort: "postvak-leden", over: id(req) } : null) },
  "DELETE /api/postvakken/:id": weg("postvak-weg"),
  "POST /api/groepen": { doe: (_r, a) => ({ soort: "groep-bij", over: a().id }) },
  "PATCH /api/groepen/:id": { doe: (req) => (body(req).leden ? { soort: "groep-leden", over: id(req) } : body(req).post || body(req).adres ? { soort: "groep-post", over: id(req), detail: postVan(id(req)).van } : null) },
  "POST /api/groepen/:id/leden": over("groep-leden"),
  "DELETE /api/groepen/:id": weg("groep-weg"),
  "POST /api/sharing": { doe: (req) => { const met = String(body(req).member); return { soort: "deelt", over: met.startsWith("groep:") ? Number(met.slice(6)) : findLogin(met)?.id, detail: body(req).kind }; } },
  "POST /api/sharing/:id/respond": {
    voor: (req) => db.prepare("SELECT kind, owner_id FROM resource_shares WHERE id=?").get((req.params as { id: string }).id),
    doe: (req, _a, s) => (body(req).accept && s ? { soort: "doet-mee", over: s.owner_id, detail: s.kind } : null),
  },
  "DELETE /api/sharing/:id": {
    voor: (req) => {
      const share = (req.params as { id: string }).id, d = delingVan(share);
      return d ? { kind: d.kind, owner_id: d.owner_id, member_id: d.groep_id } : db.prepare("SELECT kind, owner_id, member_id FROM resource_shares WHERE id=?").get(share);
    },
    doe: (req, _a, s) => s && { soort: "deelt-niet", over: s.owner_id === persoon(req) ? s.member_id : s.owner_id, detail: s.kind },
  },
  "POST /api/bestanden/:id/links": vast("link-bij", "file"), "DELETE /api/bestanden/:id/links/:link": vast("link-weg", "file"),
  "POST /api/bestanden/:id/ontvangen": vast("link-bij", "ontvangen"), "DELETE /api/bestanden/:id/ontvangen/:link": vast("link-weg", "ontvangen"),
  "POST /api/albums/:id/links": vast("link-bij", "album"), "DELETE /api/albums/:id/links/:link": vast("link-weg", "album"),
  "POST /api/boeken": vast("link-bij", "boeken"), "DELETE /api/boeken/:id": vast("link-weg", "boeken"),
  "PATCH /api/boeken/:id": { doe: (req) => (body(req).aan === undefined ? null : { soort: body(req).aan ? "link-bij" : "link-weg", detail: "boeken" }) },
  "PUT /api/vragenlijsten/:id/delen": {
    voor: (req) => db.prepare("SELECT token IS NOT NULL FROM vragenlijsten WHERE id = ? AND user_id = ?").pluck().get((req.params as { id: string }).id, persoon(req)),
    doe: (req, _a, had) => (!!had === (body(req).dagen !== null) ? null : { soort: had ? "link-weg" : "link-bij", detail: "vragen" }),
  },
  "PUT /api/tickets/loketten/:id/buiten": {
    voor: (req) => !!db.prepare("SELECT 1 FROM ticket_loket_buiten WHERE loket = ? AND (link = 1 OR klantpagina = 1)").get(id(req)),
    doe: (req, _a, had) => { const nu = !!(body(req).link || body(req).klantpagina); return nu === !!had ? null : { soort: nu ? "link-bij" : "link-weg", detail: "melden" }; },
  }, "POST /api/tickets/:id/buiten/link": { doe: (req) => ({ soort: body(req).aan ? "link-bij" : "link-weg", detail: "melden" }) },
  "PATCH /api/bestelformulieren/:id": { doe: (req) => (body(req).aan === undefined ? null : { soort: body(req).aan ? "link-bij" : "link-weg", detail: "bestellen" }) }, "DELETE /api/bestelformulieren/:id": vast("link-weg", "bestellen"),
  "DELETE /api/vragenlijsten/:id/link": vast("link-weg", "vragen"),
  "POST /api/klanten/:id/pagina/link": vast("link-bij", "klantpagina"), "DELETE /api/klanten/:id/pagina/link": vast("link-weg", "klantpagina"),
  "POST /api/kluis/geheimlinks": vast("link-bij", "geheim"), "DELETE /api/kluis/geheimlinks/:id": vast("link-weg", "geheim"),
  "POST /api/tekenen/:id/klaar": vast("link-bij", "tekenen"), "POST /api/tekenen/:id/mensen/:mens/link": vast("link-bij", "tekenen"), "DELETE /api/tekenen/:id/mensen/:mens/link": vast("link-weg", "tekenen"), "POST /api/tekenen/:id/intrekken": vast("link-weg", "tekenen"),
  "POST /api/apps": { doe: (req) => ({ soort: "app-bij", detail: naamApp("pakket", body(req).pakket) }) },
  "DELETE /api/apps/:id": { voor: (req) => naamApp("id", (req.params as { id: string }).id), doe: (_r, _a, naam) => ({ soort: "app-weg", detail: naam }) },
  "POST /api/webtaken": { doe: (_r, antwoord) => ({ soort: "webtaak-bij", detail: new URL(antwoord()?.adres ?? "https://x").hostname }) }, "DELETE /api/webtaken/:id": { voor: (req) => db.prepare("SELECT adres FROM webtaken WHERE id = ? AND user_id = ?").pluck().get((req.params as { id: string }).id, persoon(req)), doe: (_r, _a, adres) => ({ soort: "webtaak-weg", detail: adres ? new URL(String(adres)).hostname : "" }) },
  "POST /api/koppelingen": { doe: (_r, antwoord) => ({ soort: "koppeling-bij", detail: antwoord()?.naam }) },
  "DELETE /api/koppelingen/:id": { voor: (req) => db.prepare("SELECT naam FROM koppelingen WHERE id = ?").pluck().get((req.params as { id: string }).id), doe: (_r, _a, naam) => ({ soort: "koppeling-weg", detail: naam ?? "" }) },
  "POST /api/sleutels": { doe: (req) => ({ soort: "sleutel-bij", detail: body(req).naam }) },
  "DELETE /api/sleutels/:id": { voor: (req) => db.prepare("SELECT naam FROM koppelsleutels WHERE id = ? AND user_id = ?").pluck().get((req.params as { id: string }).id, persoon(req)), doe: (_r, _a, naam) => ({ soort: "sleutel-weg", detail: naam }) },
  "DELETE /api/calendars/:id": vast("weg", "calendar"), "DELETE /api/albums/:id": vast("weg", "album"), "DELETE /api/taken/lijsten/:id": vast("weg", "tasklist"), "DELETE /api/adresboeken/:id": vast("weg", "addressbook"), "DELETE /api/wiki/ruimtes/:id": vast("weg", "wiki"),
  "DELETE /api/bestanden/prullenbak": vast("weg", "prullenbak"),
  "POST /api/virusscanner/:sha/vrij": { doe: (req) => ({ soort: body(req).vrij ? "slot-eraf" : "slot-erop" }) },
};

/** `wie`: het nummer van een gebruiker, of de naam van iemand die geen gebruiker is (een hulpverlener van je aanbieder). */
export function schrijf(wie: number | string, w: Wat, nu = Date.now()) {
  if (runtime.enabled && !runtime.isLeader() || rollenDicht()) return;
  db.prepare("INSERT INTO cloud_log (id, at, wie, soort, over, detail, van_buiten) VALUES (?,?,?,?,?,?,?)")
    .run(crypto.randomUUID(), nu, typeof wie === "number" ? wie : 0, w.soort, w.over ?? null, String(w.detail ?? "").slice(0, 200), typeof wie === "string" ? wie.slice(0, 80) : "");
  const dagen = logboekDagen();
  db.prepare("DELETE FROM cloud_log WHERE at < ? OR id IN (SELECT id FROM cloud_log ORDER BY at DESC, id LIMIT -1 OFFSET ?)").run(nu - dagen * 864e5, MAX_REGELS * Math.ceil(dagen / 365));
}

/** Vóór de routes aanroepen. Het logboek houdt een handeling nooit tegen: gaat het schrijven mis, dan gaat de rest gewoon door. */
export function installCloudlog(app: FastifyInstance) {
  const voor = new WeakMap<FastifyRequest, unknown>();
  const regel = (req: FastifyRequest) => HANDELINGEN[`${req.method} ${req.routeOptions.url}`];
  const veilig = (doe: () => void) => { try { doe(); } catch (e) { console.error("logboek van de cloud:", (e as Error).message); } };
  app.addHook("preHandler", async (req) => { const r = regel(req); if (r?.voor && req.userId !== undefined) veilig(() => voor.set(req, r.voor!(req))); });
  app.addHook("onSend", async (req, reply, payload) => {
    const r = regel(req);
    // Een herhaald verzoek krijgt het antwoord van toen; dat staat er al in.
    if (r && reply.statusCode < 300 && req.userId !== undefined && !reply.hasHeader("Idempotency-Replayed")) veilig(() => {
      const w = r.doe(req, () => JSON.parse(String(payload)), voor.get(req));
      if (w) schrijf(persoon(req), w);
    });
    return payload;
  });
}

// ───────── Lezen ─────────

const GROEPEN: Record<Groep, string[]> = {
  mensen: ["persoon-bij", "persoon-uit", "persoon-aan", "rol", "wachtwoord-nieuw", "toestel-dicht", "postvak-bij", "postvak-leden", "groep-bij", "groep-leden", "groep-post", "overdracht-vraag", "eigenaar-vraag", "eigenaar", "domein-bij", "domein-weg", "adres-bij", "adres-weg", "overzet-begin", "overzet", "overzet-klaar", "regel", "dienst-regels", "inlog-bij", "inlog-weg", "programma-bij", "programma-weg", "gast-bij", "gast-weg", "noodhulp-bij", "noodhulp-weg", "noodhulp-vraagt", "noodhulp-ja", "noodhulp-open", "noodhulp-stop", "noodhulp-doet", "onderhoud"],
  delen: ["deelt", "doet-mee", "deelt-niet", "link-bij", "link-weg", "ingetrokken", "koppeling-bij", "koppeling-weg", "sleutel-bij", "sleutel-weg", "app-bij", "app-weg", "namens-bij", "namens-weg", "namens-mail", "namens-lezen", "namens-agenda", "meekijk-open", "meekijk-begin", "meekijk-stop", "nabestaande-vraagt", "nabestaande-binnen", "keuken-bij", "slot-eraf", "slot-erop", "webtaak-bij", "webtaak-weg", "webtaak-liep"],
  inloggen: [],
  weg: ["persoon-weg", "postvak-weg", "groep-weg", "overgedragen", "weg", "backup-schema", "backup-bij", "backup-weg", "logboek-mee"],
};
/** Hoe een regel heet in de lijst die je opslaat; op het scherm staat er een zin (web/features/toegang.js). */
export const HEET: Record<string, string> = {
  "persoon-bij": "Persoon toegevoegd", "persoon-uit": "Persoon uitgeschakeld", "persoon-aan": "Persoon weer aangezet", "persoon-weg": "Persoon verwijderd", rol: "Rol gewijzigd", "wachtwoord-nieuw": "Nieuw wachtwoord gegeven", "toestel-dicht": "Toestel afgesloten",
  "postvak-bij": "Postvak gemaakt", "postvak-leden": "Leden van postvak gewijzigd", "postvak-weg": "Postvak verwijderd", "groep-bij": "Groep gemaakt", "groep-leden": "Leden van groep gewijzigd", "groep-post": "Mail van groep gewijzigd", "groep-weg": "Groep verwijderd",
  "domein-bij": "Domein toegevoegd", "domein-weg": "Domein weggehaald", "adres-bij": "Adres toegevoegd", "adres-weg": "Adres weggehaald", "overzet-begin": "Bedrijf overzetten begonnen", overzet: "Postvak wordt overgezet", "overzet-klaar": "Bedrijf overzetten gestopt", regel: "Regel gewijzigd", "dienst-regels": "Regels van de aanbieder gewijzigd",
  "overdracht-vraag": "Overdracht gevraagd", overgedragen: "Account gesloten en overgedragen", "eigenaar-vraag": "Nieuwe eigenaar gevraagd", eigenaar: "Nieuwe eigenaar", "inlog-bij": "Bedrijfsaccount aangezet", "inlog-weg": "Bedrijfsaccount weggehaald", "programma-bij": "Programma aangemeld", "programma-weg": "Programma weggehaald",
  "gast-bij": "Gast uitgenodigd", "gast-weg": "Gast weggehaald", deelt: "Gedeeld", "doet-mee": "Uitnodiging aangenomen", "deelt-niet": "Delen gestopt", "link-bij": "Link gemaakt", "link-weg": "Link ingetrokken", ingetrokken: "Toegang ingetrokken",
  "koppeling-bij": "Koppeling toegevoegd", "koppeling-weg": "Koppeling weggehaald", "sleutel-bij": "Sleutel gegeven", "sleutel-weg": "Sleutel ingetrokken", "app-bij": "App toegevoegd", "app-weg": "App weggehaald", "namens-bij": "Mag namens een ander", "namens-weg": "Mag niet meer namens een ander", "namens-mail": "Mail gestuurd namens een ander", "namens-lezen": "Mail gelezen namens een ander", "namens-agenda": "Agenda bijgewerkt namens een ander", "meekijk-open": "Meekijken toegestaan", "meekijk-begin": "Meekijken begonnen", "meekijk-stop": "Meekijken gestopt",
  "backup-schema": "Bewaarschema van back-ups gewijzigd", "backup-bij": "Losse back-up gevraagd", "backup-weg": "Losse back-up weggehaald",
  "nabestaande-vraagt": "Nabestaande vraagt toegang", "nabestaande-binnen": "Nabestaande heeft toegang", "keuken-bij": "Keukenscherm gekoppeld", "slot-eraf": "Bestand van het slot gehaald (virusscanner)", "slot-erop": "Bestand weer op slot gezet (virusscanner)", "webtaak-bij": "Webtaak gemaakt", "webtaak-weg": "Webtaak weggehaald", "webtaak-liep": "Webtaak liep", "noodhulp-bij": "Noodhulp aangewezen", "noodhulp-weg": "Noodhulp weggehaald", "noodhulp-vraagt": "Noodhulp gevraagd", "noodhulp-ja": "Noodhulp goedgevonden", "noodhulp-open": "Noodhulp vanzelf geopend", "noodhulp-stop": "Noodhulp gestopt", "noodhulp-doet": "Noodhulp deed iets", onderhoud: "Onderhoud", weg: "Verwijderd", "logboek-mee": "Logboek opgeslagen",
  "veilig-nieuw": "Ingelogd op een nieuw apparaat", "veilig-mislukt": "Inloggen mislukt", "veilig-geblokkeerd": "Bezoeker geblokkeerd", "veilig-wachtwoord": "Wachtwoord gewijzigd", "veilig-scheids-bij": "Telefoon beslist mee", "veilig-scheids-weg": "Telefoon beslist niet meer mee", "veilig-opslagstem-aan": "Eigen opslag beslist mee", "veilig-opslagstem-uit": "Eigen opslag beslist niet meer mee", "veilig-tweestap-aan": "Tweede inlogstap aan", "veilig-tweestap-uit": "Tweede inlogstap uit",
  "veilig-mail-open": "Mail naar buiten open", "veilig-mail-dicht": "Mail naar buiten dicht", "veilig-links-open": "Delen met een link aan", "veilig-links-dicht": "Delen met een link uit", "veilig-cloud-bij": "Sleutel van aanbieder ingevuld", "veilig-cloud-weg": "Sleutel van aanbieder weggehaald", "veilig-beheer-code": "Code gemaakt om je cloud in Beheer te zetten", "veilig-beheer-bij": "Cloud opgehaald in Beheer", "veilig-server-bij": "Opdracht voor een eigen server gemaakt", "veilig-kastje-bij": "Kastje thuis aangemeld", "veilig-kastje-rol": "Kastje thuis kreeg een taak", "veilig-kastje-weg": "Kastje thuis weggehaald", "veilig-server-herstart": "Server opnieuw gestart", "veilig-server-groter": "Server groter gemaakt", "veilig-server-kleiner": "Server kleiner gemaakt", "veilig-resten-weg": "Iets ongebruikts weggehaald bij een aanbieder",
};
/** Gewoon inloggen op een bekend apparaat staat er niet in: dat zegt een ander niets. */
const VEILIG = ["nieuw", "mislukt", "geblokkeerd", "wachtwoord", "tweestap-aan", "tweestap-uit", "mail-open", "mail-dicht", "links-open", "links-dicht", "cloud-bij", "cloud-weg", "beheer-code", "sleutel-bekeken", "beheer-bij", "server-bij", "kastje-bij", "kastje-rol", "kastje-weg", "server-herstart", "server-groter", "server-kleiner", "resten-weg", "scheids-bij", "scheids-weg", "opslagstem-aan", "opslagstem-uit"];

export interface Logregel { at: number; soort: string; wie: string; /** Deed iemand dit die geen gebruiker is? */ buiten: boolean; over: string | null; detail: string; aantal: number }
/** `over`: alleen regels over deze persoon (zijn eigen regels mag iedereen lezen). */
export function lees(o: { groep?: Groep; aantal: number; over?: number; soorten?: string[] }): { regels: Logregel[]; meer: boolean } {
  const soorten = o.soorten ?? (o.groep ? GROEPEN[o.groep] : Object.values(GROEPEN).flat()), veilig = o.over === undefined && !o.soorten && (!o.groep || o.groep === "inloggen"), gaten = (l: string[]) => l.map(() => "?").join(",");
  const rij = db.prepare(`SELECT * FROM (
      SELECT id, at, soort, wie, over, detail, 1 AS aantal, van_buiten FROM cloud_log WHERE soort IN (${gaten(soorten)})${o.over === undefined ? "" : " AND over = ?"}
      ${veilig ? `UNION ALL SELECT id, at, 'veilig-' || soort, user_id, NULL, CASE WHEN soort IN ('nieuw','mislukt') THEN apparaat ELSE '' END, aantal, '' FROM security_events WHERE soort IN (${gaten(VEILIG)})` : ""}
    ) ORDER BY at DESC, id LIMIT ?`).all(...soorten, ...(o.over === undefined ? [] : [o.over]), ...(veilig ? VEILIG : []), o.aantal + 1) as { at: number; soort: string; wie: number; over: number | null; detail: string; aantal: number; van_buiten: string }[];
  // Wie weg is, heeft geen naam meer; die staat nog in de regel over het verwijderen.
  const namen = new Map<number, string>();
  const naam = (n: number) => {
    if (!namen.has(n)) namen.set(n, getUser(n)?.name ?? (db.prepare("SELECT detail FROM cloud_log WHERE over = ? AND soort IN ('persoon-weg','postvak-weg') LIMIT 1").pluck().get(n) as string | undefined)?.replace(/ \([^()]*\)$/, "") ?? "");
    return namen.get(n)!;
  };
  return { meer: rij.length > o.aantal, regels: rij.slice(0, o.aantal).map((r) => ({ at: r.at, soort: r.soort, wie: r.van_buiten || naam(r.wie), buiten: !!r.van_buiten, over: r.over === null ? null : naam(r.over), detail: r.detail, aantal: r.aantal })) };
}

/** Een onderdeel meldt zijn eigen regels hier aan, zodat de lijsten hierboven niet mee hoeven. */
export function logSoorten(groep: Groep, namen: Record<string, string>) { GROEPEN[groep].push(...Object.keys(namen)); Object.assign(HEET, namen); }
