/**
 * Wat de helper ziet: eigen, kale pagina's zonder scripts die alleen lezen. Ze staan los van de gewone API, dus een nieuw onderdeel
 * van de cloud is hier vanzelf niet te zien. Nooit te zien, wat je ook toestaat: de tekst en bijlagen van mail, de omschrijving en
 * gasten van een afspraak, de inhoud van bestanden, de foto's zelf, de kluis, wachtwoorden en sleutels.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { esc, html, linkPaginas, size, zegIn } from "../bestanden/linkslot.js";
import { expand, type EventRow } from "../calendar/recurrence.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { groep, titel } from "../fouten.js";
import * as health from "../health.js";
import { mailOutOpen } from "../mail/slot.js";
import { keuze, lees as leesMeldingen } from "../meldingen/instellingen.js";
import { soorten } from "../meldingen/soorten.js";
import { visitorKey } from "../net.js";
import { strafpunt } from "../security/blokkade.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { clusterHealth } from "../settingsRoutes.js";
import { taalKeuze } from "../taal/gebruiker.js";
import { streek, taalVan } from "../taal/index.js";
import { getUser, listUsers, OWNER_ID, storageLimit, storageUsage } from "../users.js";
import { VERSION } from "../version.js";
import { dienst } from "./dienst.js";
import { begin, type Deel, delenVan, eis, fout, helper, noteer, opCode, opToken, stop, tip, type Toestemming } from "./kern.js";

const PAD = "/d/meekijken", COOKIE = "meekijken", TZ = "Europe/Amsterdam", PER_BLAD = 25;
const NAAM: Record<Deel, string> = { techniek: "Techniek", instellingen: "Instellingen", mail: "Mail", agenda: "Agenda", bestanden: "Bestanden", fotos: "Foto's" };
const MAPPEN: Record<string, string> = { inbox: "Inbox", sent: "Verzonden", drafts: "Concepten", archive: "Archief", spam: "Spam", trash: "Prullenbak" };
const VELD: Record<string, string> = { from: "afzender", to: "ontvanger", subject: "onderwerp" };
const schoon = (s: unknown, max: number) => String(s ?? "").replace(/[\0-\x09\x0b-\x1f\x7f]/g, " ").trim().slice(0, max);

let cache: { at: number; checks: health.Check[] } | null = null;
async function controles() {
  if (!cache || Date.now() - cache.at > 30_000) cache = { at: Date.now(), checks: await health.runChecks(clusterHealth.info?.() ?? null) };
  return cache.checks;
}

interface Blad { t: Toestemming; z: (s: string) => string; op: (ms: number, dag?: boolean) => string; vraag: { map?: string; vanaf?: string } }
const rij = (naam: string, klein = "", rechts = "") => `<li><span class="grow"><b>${naam}</b>${klein ? `<small>${klein}</small>` : ""}</span>${rechts ? `<small>${rechts}</small>` : ""}</li>`;
const lijst = (rijen: string[], leeg: string) => (rijen.length ? `<ul>${rijen.join("")}</ul>` : `<p>${leeg}</p>`);
/** Verder en terug bij een lange lijst. */
function bladeren(b: Blad, deel: Deel, meer: boolean, vanaf: number) {
  const naar = (n: number) => `${PAD}/${deel}?${new URLSearchParams({ ...(b.vraag.map ? { map: b.vraag.map } : {}), vanaf: String(n) })}`.replaceAll("&", "&amp;");
  return `<p class="knoppen">${vanaf ? `<a class="knop licht" href="${naar(Math.max(0, vanaf - PER_BLAD))}">${b.z("Vorige")}</a>` : ""}${meer ? `<a class="knop licht" href="${naar(vanaf + PER_BLAD)}">${b.z("Volgende")}</a>` : ""}</p>`;
}
const vanafVan = (b: Blad) => Math.min(100_000, Math.max(0, Math.floor(Number(b.vraag.vanaf)) || 0));

/** Geeft de inhoud van het blad, en wat er in het logboek komt te staan. */
const BLADEN: Record<Deel, (b: Blad) => Promise<{ body: string; detail?: string }> | { body: string; detail?: string }> = {
  async techniek({ t, z, op }) {
    const eigenaar = t.user_id === OWNER_ID, checks = await controles(), gebruik = storageUsage().get(t.user_id), max = storageLimit(t.user_id), stand = { ok: z("In orde"), warn: z("Let op"), fail: z("Probleem"), skip: z("Overgeslagen") };
    const fouten = db.prepare("SELECT soort, text, version, android, at FROM app_errors WHERE user_id=? ORDER BY at DESC LIMIT 200").all(t.user_id) as { soort: string; text: string; version: string; android: string; at: number }[];
    const groepen = new Map<string, { f: (typeof fouten)[number]; n: number }>();
    for (const f of fouten) { const g = groep(f.soort, f.text), al = groepen.get(g); if (al) al.n++; else groepen.set(g, { f, n: 1 }); }
    const s = health.summarize(checks), mis = checks.filter((c) => c.status === "fail" || c.status === "warn");
    return { body: `<ul>${rij(z("Versie"), "", esc(VERSION()))}${rij(z("Opslag van deze persoon"), "", gebruik ? `${size(gebruik.total)}${max ? ` / ${size(max)}` : ""}` : size(0))}${eigenaar ? rij(z("Gebruikers"), "", String(listUsers().length)) : ""}${rij(z("Mail naar buiten"), "", z(mailOutOpen() ? "Open" : "Dicht"))}</ul>
      <h2>${z("Gezondheid")}</h2>${eigenaar ? lijst([...mis, ...checks.filter((c) => c.status === "ok")].map((c) => rij(esc(z(c.title)), c.status === "ok" ? "" : esc(z(c.detail)), stand[c.status])), z("Er zijn geen controles."))
        : `<p>${z(s.fail ? "Er is een probleem met deze cloud. De eigenaar kan zien wat er is." : "Deze cloud werkt goed.")}</p>`}
      <h2>${z("Fouten op de telefoon")}</h2>${lijst([...groepen.values()].slice(0, 20).map(({ f, n }) => rij(esc(titel(f.text)), `${esc(op(f.at))} · ${z("app")} ${esc(f.version)} · Android ${esc(f.android)}`, `${n}×`)), z("De app liep niet vast."))}` };
  },

  instellingen({ t, z }) {
    const m = leesMeldingen(t.user_id), taal = taalKeuze(t.user_id), regels = db.prepare("SELECT field, pattern, folder, enabled FROM mail_rules WHERE user_id=? ORDER BY id LIMIT 200").all(t.user_id) as { field: string; pattern: string; folder: string; enabled: number }[];
    const uit = z("Uit"), waar = (k: { telefoon: boolean; computer: boolean; lijst: boolean }) => [k.telefoon && z("telefoon"), k.computer && z("computer"), k.lijst && z("lijst")].filter(Boolean).join(", ") || uit;
    return { body: `<ul>${rij(z("Taal"), "", esc(taal ?? "auto"))}${rij(z("Meldingen"), "", z(m.aan ? "Aan" : "Uit"))}</ul>
      <h2>${z("Meldingen per soort")}</h2><ul>${soorten().filter((s) => !s.eigenaar || t.user_id === OWNER_ID).map((s) => rij(esc(z(s.naam)), "", waar(keuze(m, s)))).join("")}</ul>
      <h2>${z("Mailregels")}</h2>${lijst(regels.map((r) => rij(`${z(VELD[r.field] ?? r.field)}: ${esc(r.pattern)}`, r.enabled ? "" : uit, esc(z(MAPPEN[r.folder] ?? r.folder)))), z("Er zijn geen mailregels."))}` };
  },

  mail(b) {
    const { t, z, op } = b, map = b.vraag.map && Object.hasOwn(MAPPEN, b.vraag.map) ? b.vraag.map : null;
    if (!map) {
      const n = new Map((db.prepare("SELECT folder, COUNT(*) AS alle, SUM(is_read=0) AS nieuw FROM messages WHERE user_id=? GROUP BY folder").all(t.user_id) as { folder: string; alle: number; nieuw: number }[]).map((r) => [r.folder, r]));
      return { body: `<ul>${Object.entries(MAPPEN).map(([id, naam]) => `<li><a href="${PAD}/mail?map=${id}"><b>${z(naam)}</b></a><small>${z(`${n.get(id)?.alle ?? 0} berichten`)}${n.get(id)?.nieuw ? `, ${z(`${n.get(id)!.nieuw} ongelezen`)}` : ""}</small></li>`).join("")}</ul>` };
    }
    const vanaf = vanafVan(b), rijen = db.prepare("SELECT from_addr, from_name, subject, date, is_read FROM messages WHERE user_id=? AND folder=? ORDER BY date DESC, id DESC LIMIT ? OFFSET ?").all(t.user_id, map, PER_BLAD + 1, vanaf) as { from_addr: string; from_name: string; subject: string; date: number; is_read: number }[];
    return { detail: map, body: `<h2>${z(MAPPEN[map])}</h2>${lijst(rijen.slice(0, PER_BLAD).map((r) => rij(esc(r.subject || z("(geen onderwerp)")), `${esc(r.from_name || "")} ${esc(r.from_addr ?? "")}${r.is_read ? "" : ` · ${z("ongelezen")}`}`, esc(op(r.date)))), z("Deze map is leeg."))}${bladeren(b, "mail", rijen.length > PER_BLAD, vanaf)}<p class="terug"><a href="${PAD}/mail">${z("Alle mappen")}</a></p>` };
  },

  agenda({ t, z, op }) {
    const nu = Date.now(), tot = nu + 30 * 864e5, agendas = db.prepare("SELECT c.id, c.name, COUNT(e.id) AS n FROM calendars c LEFT JOIN events e ON e.calendar_id=c.id WHERE c.user_id=? GROUP BY c.id ORDER BY c.id").all(t.user_id) as { id: number; name: string; n: number }[];
    const rijen = (db.prepare("SELECT e.* FROM events e JOIN calendars c ON c.id=e.calendar_id WHERE c.user_id=? AND e.start<? AND (e.rrule IS NOT NULL OR e.end>?)").all(t.user_id, tot, nu) as EventRow[])
      .flatMap((e) => expand(e, nu, tot).map((o) => ({ e, at: o.occurrence_start }))).sort((a, b) => a.at - b.at).slice(0, 100);
    return { body: `<ul>${agendas.map((a) => rij(esc(a.name), "", z(`${a.n} afspraken`))).join("")}</ul><h2>${z("De komende 30 dagen")}</h2>${lijst(rijen.map(({ e, at }) => rij(esc(e.title || z("(geen titel)")), "", esc(op(at, !!e.all_day)))), z("Er staat niets gepland."))}` };
  },

  bestanden(b) {
    const { t, z, op } = b, id = Number(b.vraag.map) || 0;
    const map = id ? db.prepare("SELECT id, name, parent_id FROM files WHERE id=? AND user_id=? AND is_folder=1 AND deleted_at IS NULL").get(id, t.user_id) as { id: number; name: string; parent_id: number | null } | undefined : null;
    if (map === undefined) throw fout(404, "Deze map bestaat niet meer.");
    const vanaf = vanafVan(b), rijen = db.prepare("SELECT id, name, size, updated, is_folder FROM files WHERE user_id=? AND parent_id IS ? AND deleted_at IS NULL ORDER BY is_folder DESC, name COLLATE NOCASE, id LIMIT ? OFFSET ?").all(t.user_id, map?.id ?? null, PER_BLAD + 1, vanaf) as { id: number; name: string; size: number; updated: number; is_folder: number }[];
    return { detail: map?.name ?? "", body: `${map ? `<h2>${esc(map.name)}</h2>` : ""}${lijst(rijen.slice(0, PER_BLAD).map((r) => (r.is_folder ? `<li><a href="${PAD}/bestanden?map=${r.id}"><b>${esc(r.name)}</b></a><small>${z("Map")}</small></li>` : rij(esc(r.name), esc(op(r.updated)), size(r.size)))), z("Deze map is leeg."))}
      ${bladeren(b, "bestanden", rijen.length > PER_BLAD, vanaf)}${map ? `<p class="terug"><a href="${PAD}/bestanden${map.parent_id ? `?map=${map.parent_id}` : ""}">${z("Een map omhoog")}</a></p>` : ""}` };
  },

  fotos({ t, z }) {
    const jaren = db.prepare("SELECT strftime('%Y', taken_at/1000, 'unixepoch') AS jaar, COUNT(*) AS n, SUM(is_video) AS films, SUM(size) AS bytes FROM photos WHERE user_id=? AND deleted_at IS NULL GROUP BY jaar ORDER BY jaar DESC").all(t.user_id) as { jaar: string | null; n: number; films: number; bytes: number }[];
    const albums = db.prepare("SELECT a.name, COUNT(p.photo_id) AS n FROM albums a LEFT JOIN album_photos p ON p.album_id=a.id WHERE a.user_id=? GROUP BY a.id ORDER BY a.name COLLATE NOCASE LIMIT 200").all(t.user_id) as { name: string; n: number }[];
    return { body: `<h2>${z("Per jaar")}</h2>${lijst(jaren.map((j) => rij(esc(j.jaar ?? z("Onbekend")), z(`${j.n - j.films} foto's, ${j.films} video's`), size(j.bytes))), z("Er zijn geen foto's."))}<h2>${z("Albums")}</h2>${lijst(albums.map((a) => rij(esc(a.name), "", String(a.n))), z("Er zijn geen albums."))}` };
  },
};

export function paginas(app: FastifyInstance) {
  linkPaginas(app);
  const stil = { logLevel: "silent" as const };
  const klok = (reply: FastifyReply) => { const taal = streek(taalVan(reply.request)); return (ms: number, dag = false) => new Date(ms).toLocaleString(taal, dag ? { day: "numeric", month: "short", timeZone: "UTC" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TZ }); };
  const wie = (req: FastifyRequest) => opToken(req.cookies[COOKIE] ?? "");
  const bewijsVan = (s: unknown) => (/^[\w-]{20,64}$/.test(String(s ?? "")) ? String(s) : "");

  function inloggen(reply: FastifyReply, bewijs: string, mis = "", naam = "") {
    const z = zegIn(reply);
    return html(reply.code(mis ? 403 : 200), z("Meekijken"), `<h1>${z("Meekijken")}</h1><p>${z("Vraag de code aan degene die je helpt. Je kunt alleen kijken, en de ander ziet precies wat je opent.")}</p>
      <form method="post" action="${PAD}">${bewijs ? `<input type="hidden" name="bewijs" value="${esc(bewijs)}"><p>${z("Je aanbieder bevestigt wie je bent.")}</p>` : `<label>${z("Je naam")}<input name="naam" required maxlength="80" autocomplete="name" value="${esc(naam)}"></label>`}
      <label>${z("Code")}<input name="code" required maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="${z("Bijvoorbeeld ABCDE-23456")}"></label>${mis ? `<p class="fout" role="alert">${esc(z(mis))}</p>` : ""}<button>${z("Meekijken")}</button></form>`);
  }
  /** De kop met wie, tot wanneer, de onderdelen en stoppen, op elk blad. */
  function blad(reply: FastifyReply, t: Toestemming, nu: Deel | null, body: string) {
    const z = zegIn(reply), van = getUser(t.user_id)?.name ?? "";
    return html(reply, z("Meekijken"), `<h1>${esc(z(`Meekijken bij ${van}`))}</h1><p>${esc(z(`Tot ${klok(reply)(t.tot)}. Je kunt alleen kijken, en ${van} ziet wat je opent.`))}</p>
      <nav class="tabs"><a href="${PAD}"${nu ? "" : ' aria-current="page"'}>${z("Start")}</a>${delenVan(t).map((d) => `<a href="${PAD}/${d}"${d === nu ? ' aria-current="page"' : ""}>${z(NAAM[d])}</a>`).join("")}</nav>${body}`, "meekijk");
  }

  app.get<{ Querystring: { bewijs?: string } }>(PAD, stil, async (req, reply) => {
    checkRateLimit(`meekijken:${visitorKey(req.ip)}`, 300);
    const t = wie(req), z = zegIn(reply);
    if (!t) return inloggen(reply, bewijsVan(req.query.bewijs));
    const tips = db.prepare("SELECT at, detail FROM meekijk_log WHERE toestemming_id=? AND soort='tip' ORDER BY at").all(t.id) as { at: number; detail: string }[];
    return blad(reply, t, null, `<p>${esc(z(`Je bent hier als ${helper(t)}.`))} ${z("Kies hierboven wat je wilt zien.")}</p>${tips.length ? `<h2>${z("Je tips")}</h2><ul>${tips.map((x) => rij(esc(x.detail), "", esc(klok(reply)(x.at)))).join("")}</ul>` : ""}
      <h2>${z("Een tip geven")}</h2><form method="post" action="${PAD}/tip"><label>${z("Wat kan de ander het beste doen? Je tekst komt als melding aan.")}<textarea name="tekst" required maxlength="500" rows="3"></textarea></label><button>${z("Versturen")}</button></form>
      <form method="post" action="${PAD}/klaar" class="terug"><button class="licht">${z("Ik ben klaar")}</button></form>`);
  });

  app.post<{ Body: { code?: string; naam?: string; bewijs?: string } }>(PAD, stil, async (req, reply) => {
    eis();
    checkRateLimit(`meekijkcode:${visitorKey(req.ip)}`, 10);
    const b = req.body ?? {}, bewijs = bewijsVan(b.bewijs), naam = schoon(b.naam, 80).replace(/\s+/g, " "), t = opCode(String(b.code ?? "").slice(0, 40));
    if (!t) { strafpunt(req.ip, 1, `meekijken|${b.code ?? ""}`); return inloggen(reply, bewijs, "Deze code klopt niet, is al gebruikt of is verlopen.", naam); }
    // Eerst de code, dan pas het bewijs: dat werkt ook maar één keer.
    const zeker = bewijs ? await dienst.vraag?.(bewijs) ?? null : null;
    if (bewijs && !zeker) return inloggen(reply, "", "Je aanbieder kon niet bevestigen wie je bent. Vul je naam in, of open deze pagina opnieuw vanuit je Dienst.");
    if (!zeker && !naam) return inloggen(reply, "", "Vul je naam in.");
    const token = begin(t, zeker ? { ...zeker, bevestigd: true } : { naam, bedrijf: "", bevestigd: false });
    if (!token) return inloggen(reply, "", "Deze code klopt niet, is al gebruikt of is verlopen.", naam);
    if (runtime.enabled && !(await runtime.waitDurable())) throw fout(503, "We konden dit nog niet zeker opslaan. Vraag om een nieuwe code en probeer het opnieuw.");
    reply.setCookie(COOKIE, token, { path: PAD, httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", expires: new Date(t.tot) });
    return reply.redirect(PAD, 303);
  });

  const nodig = (req: FastifyRequest) => { const t = wie(req); if (!t) throw fout(403, "Het meekijken is gestopt. Vraag om een nieuwe code als je nog verder moet kijken."); return t; };
  app.post<{ Body: { tekst?: string } }>(`${PAD}/tip`, stil, async (req, reply) => { eis(); tip(nodig(req), schoon(req.body?.tekst, 500)); return reply.redirect(PAD, 303); });
  app.post(`${PAD}/klaar`, stil, async (req, reply) => {
    stop(nodig(req), "helper"); reply.clearCookie(COOKIE, { path: PAD });
    const z = zegIn(reply);
    return html(reply, z("Meekijken"), `<h1>${z("Je bent klaar")}</h1><p>${z("Het meekijken is gestopt. De code werkt niet meer.")}</p>`);
  });
  app.get<{ Params: { deel: string }; Querystring: { map?: string; vanaf?: string } }>(`${PAD}/:deel`, stil, async (req, reply) => {
    checkRateLimit(`meekijken:${visitorKey(req.ip)}`, 300); eis();
    const t = nodig(req), deel = delenVan(t).find((d) => d === req.params.deel);
    if (!deel) throw fout(403, "Dit onderdeel mag je niet zien.");
    const z = zegIn(reply), r = await BLADEN[deel]({ t, z, op: klok(reply), vraag: { map: String(req.query.map ?? "").slice(0, 20), vanaf: String(req.query.vanaf ?? "") } });
    // Eerst in het logboek, dan pas laten zien.
    noteer(t, deel, r.detail);
    return blad(reply, t, deel, r.body);
  });
}
