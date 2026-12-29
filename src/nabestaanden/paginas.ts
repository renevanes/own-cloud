/**
 * De pagina's voor een nabestaande: zonder account en zonder scripts (het slot en de opmaak: bestanden/linkslot.ts). Eerst de code
 * van het blad, dan aanvragen en wachten, en daarna alleen lezen en downloaden wat de eigenaar aanvinkte.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { tokenFrom, tokenUser } from "../auth.js";
import { ensureLocal } from "../blobs.js";
import { esc, html, linkPaginas, size, zegIn } from "../bestanden/linkslot.js";
import { pathOf, viewType } from "../bestanden/store.js";
import { stuurMap, stuurZip, type Rij } from "../bestanden/zip.js";
import { exportIcs } from "../calendar/ics.js";
import { expand, type EventRow } from "../calendar/recurrence.js";
import { runtime } from "../cluster/runtime.js";
import { detailsVan } from "../contacten/kaart.js";
import { db } from "../db.js";
import { visitorKey } from "../net.js";
import { beeld, type FotoRij } from "../photos/beeld.js";
import { platteTekst } from "../platteTekst.js";
import { mailOpSlot } from "../virus/stand.js";
import { sendFileRange } from "../bereik.js";
import { strafpunt } from "../security/blokkade.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { schrijf } from "../rollen/logboek.js";
import { streek, taalVan } from "../taal/index.js";
import { getUser } from "../users.js";
import { DAG, OPEN_DAGEN, delenVan, nabestaandenDicht, opCode, opId, stand, stop, vraagAan, type Deel, type Nabestaande } from "./index.js";
import { sendContent } from "../bestanden/stuur.js";
import { getFile, type FileRow } from "../bestanden/basis.js";
import { plat } from "../plat.js";

const PAD = "/d/nabestaanden", KOEKJE = "nabestaande", PROEF = "proef:", PER = 60;
const fout = (code: number, tekst: string) => Object.assign(new Error(tekst), { statusCode: code });
const NAAM: Record<Deel, string> = { fotos: "Foto's", bestanden: "Bestanden", contacten: "Contacten", agenda: "Agenda", notities: "Notities", mail: "Mail" };
const MAPPEN = { inbox: "Postvak in", sent: "Verzonden", archive: "Archief" } as const;

const bewijs = (n: Nabestaande, tot: number) => `${n.id}.${tot}.${crypto.createHmac("sha256", n.code_hash).update(`${n.id}:${tot}`).digest("base64url")}`;
/** Wie de code al invulde; met een nieuw blad vervalt dat vanzelf. */
function wieIsDit(req: FastifyRequest): Nabestaande | null {
  const given = req.cookies[KOEKJE] ?? "", [id, tot] = given.split(".");
  if (!id || !(Number(tot) > Date.now())) return null;
  const n = opId(id); if (!n) return null;
  const a = Buffer.from(given), b = Buffer.from(bewijs(n, Number(tot)));
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? n : null;
}

/** Iemand bekijkt zelf vooraf wat deze nabestaande straks ziet. Het koekje zegt alleen om wie het gaat; het werkt zolang je zelf bent ingelogd. */
function voorbeeldVan(req: FastifyRequest): Nabestaande | null {
  const given = req.cookies[KOEKJE] ?? ""; if (!given.startsWith(PROEF)) return null;
  const n = opId(given.slice(PROEF.length)); return n && tokenUser(tokenFrom(req)) === n.user_id ? n : null;
}

export async function nabestaandenPaginas(app: FastifyInstance) {
  linkPaginas(app);
  const stil = { logLevel: "silent" as const };
  app.addHook("onSend", async (req, reply, payload) => {
    const n = typeof payload === "string" && String(reply.getHeader("content-type")).startsWith("text/html") ? voorbeeldVan(req) : null, z = zegIn(reply);
    return n ? (payload as string).replace("<body>", () => `<body><p class="voorbeeld"><span>${z(`Zo ziet ${esc(n.naam)} het straks.`)}</span><a href="${PAD}/voorbeeld">${z("Stoppen")}</a></p>`) : payload;
  });
  app.addHook("onRequest", async (req) => { checkRateLimit(`nabestaande:${visitorKey(req.ip)}`, 6000); });
  const datum = (req: FastifyRequest, ms: number, o: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" }) => new Date(ms).toLocaleDateString(streek(taalVan(req)), { timeZone: "Europe/Amsterdam", ...o });
  const vanWie = (n: Nabestaande) => getUser(n.user_id)!.name;
  const terug = (z: (s: string) => string, naar = PAD, tekst = "Terug") => `<p class="terug"><a href="${naar}">${z(tekst)}</a></p>`;
  const knop = (naar: string, tekst: string, licht = true) => `<a class="knop${licht ? " licht" : ""}" href="${esc(naar)}">${tekst}</a>`;
  /** Vorige en volgende bladzijde; `q` zijn de andere keuzes in het adres. */
  const bladeren = (z: (s: string) => string, naar: string, vanaf: number, meer: boolean, q: Record<string, string> = {}) => {
    const adres = (v: number) => { const p = new URLSearchParams({ ...q, ...(v ? { vanaf: String(v) } : {}) }).toString(); return `${naar}${p ? `?${p}` : ""}`; };
    return vanaf || meer ? `<p class="knoppen">${vanaf ? knop(adres(Math.max(0, vanaf - PER)), z("Nieuwere")) : ""}${meer ? knop(adres(vanaf + PER), z("Oudere")) : ""}</p>` : "";
  };
  const start = (q: unknown) => Math.max(0, Math.floor(Number(q)) || 0);
  /** Alleen als de wachttijd voorbij is en dit deel is aangevinkt. Anders overal hetzelfde antwoord. */
  const mag = (req: FastifyRequest, deel: Deel) => {
    const proef = voorbeeldVan(req), n = proef ?? wieIsDit(req);
    if (!n || !proef && stand(n) !== "open" || !delenVan(n).includes(deel)) throw fout(404, "Dit is er niet, of je kunt er niet meer bij. Begin opnieuw met de code van het blad.");
    return n;
  };

  const vraagCode = (reply: FastifyReply, mis = false, z = zegIn(reply)) => html(reply.code(mis ? 403 : 200), z("Voor nabestaanden"), `<h1>${z("Voor nabestaanden")}</h1><p>${z("Heb je een blad met een code gekregen van iemand die er niet meer is? Vul die code hier in.")}</p><form method="post" action="${PAD}"><label>${z("Code van het blad")}<input name="code" required maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"></label>${mis ? `<p class="fout" role="alert">${z("Deze code klopt niet. Kijk of je alles goed hebt overgenomen.")}</p>` : ""}<button>${z("Verder")}</button></form>`);

  app.get(PAD, stil, async (req, reply) => {
    const proef = voorbeeldVan(req), n = proef ?? wieIsDit(req), z = zegIn(reply);
    if (!n) return vraagCode(reply);
    const s = proef ? "open" : stand(n), naam = esc(vanWie(n));
    if (s === "rust") return html(reply, z("Voor nabestaanden"), `<h1>${z(`De gegevens van ${naam}`)}</h1><p>${z(`${naam} heeft jou gekozen om hierbij te kunnen als er iets gebeurt. We gaan eerst na of ${naam} er echt niet meer is. Dat duurt ${n.dagen} dagen.`)}</p><p>${z("Komt er in die tijd geen reactie, dan kun je hier 90 dagen alles bekijken en downloaden wat voor jou is aangevinkt.")}</p><form method="post" action="${PAD}/vraag"><label>${z("Je naam")}<input name="naam" required maxlength="80" value="${esc(n.naam)}"></label><button>${z("Toegang vragen")}</button></form>`);
    if (s === "wacht") return html(reply, z("Voor nabestaanden"), `<h1>${z("Je vraag is binnen")}</h1><p>${z(`Komt er geen reactie, dan kun je hier vanaf ${datum(req, n.vanaf!)} verder. Bewaar het blad met de code goed.`)}</p><p>${z("Heb je hulp nodig of heeft het haast? Vraag het degene die deze cloud beheert.")}</p><form method="post" action="${PAD}/terug"><button class="licht">${z("Toch niet, trek mijn vraag in")}</button></form>`);
    if (!proef && !n.geopend && runtime.isLeader() && !nabestaandenDicht()) {
      db.prepare("UPDATE nabestaanden SET geopend=? WHERE id=?").run(Date.now(), n.id);
      schrijf(n.aanvrager ?? n.naam, { soort: "nabestaande-binnen", over: n.user_id });
    }
    const w = n.user_id, tel = (sql: string) => db.prepare(sql).pluck().get(w) as number;
    const aantal: Record<Deel, () => number> = {
      fotos: () => tel("SELECT COUNT(*) FROM photos WHERE user_id=? AND deleted_at IS NULL"), bestanden: () => tel("SELECT COUNT(*) FROM files WHERE user_id=? AND is_folder=0 AND deleted_at IS NULL"),
      contacten: () => tel("SELECT COUNT(*) FROM contacts WHERE user_id=?"), agenda: () => tel("SELECT COUNT(*) FROM events WHERE user_id=?"),
      notities: () => tel("SELECT COUNT(*) FROM user_notes WHERE user_id=? AND deleted_at IS NULL"), mail: () => tel("SELECT COUNT(*) FROM messages WHERE user_id=? AND folder IN ('inbox','sent','archive')"),
    };
    return html(reply, vanWie(n), `<h1>${z(`De gegevens van ${naam}`)}</h1><p>${z("Gecondoleerd met je verlies. Neem rustig de tijd.")}</p><ul>${delenVan(n).map((d) => `<li><a href="${PAD}/${d}"><b>${z(NAAM[d])}</b></a><small>${aantal[d]().toLocaleString(streek(taalVan(req)))}</small></li>`).join("")}</ul><p class="klein">${z(`Je kunt hier terecht tot ${datum(req, proef ? Date.now() + OPEN_DAGEN * DAG : n.tot!)}. Download voor die tijd wat je wilt bewaren.`)}</p>`);
  });

  app.get<{ Params: { id: string } }>(`${PAD}/voorbeeld/:id`, stil, async (req, reply) => {
    const n = opId(req.params.id); if (!n || tokenUser(tokenFrom(req)) !== n.user_id) throw fout(404, "Dit is er niet, of je bent niet ingelogd.");
    reply.setCookie(KOEKJE, PROEF + n.id, { path: PAD, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 3600 });
    return reply.redirect(PAD, 303);
  });
  app.get(`${PAD}/voorbeeld`, stil, async (_req, reply) => { reply.clearCookie(KOEKJE, { path: PAD }); return reply.redirect("/#instellingen/nabestaanden", 303); });

  app.post<{ Body: { code?: string } }>(PAD, stil, async (req, reply) => {
    checkRateLimit(`nabestaandecode:${visitorKey(req.ip)}`, 10);
    const code = String(req.body?.code ?? "").slice(0, 60), n = opCode(code);
    if (!n) { strafpunt(req.ip, 1, `nabestaande|${code}`); return vraagCode(reply, true); }
    const tot = Date.now() + DAG;
    reply.setCookie(KOEKJE, bewijs(n, tot), { path: PAD, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", expires: new Date(tot) });
    return reply.redirect(PAD, 303);
  });
  app.post<{ Body: { naam?: string } }>(`${PAD}/vraag`, stil, async (req, reply) => {
    const n = wieIsDit(req); if (!n) return reply.redirect(PAD, 303);
    if (stand(n) === "rust") checkRateLimit(`nabestaandevraag:${n.id}`, 3, DAG); // elke vraag geeft de eigenaar een bericht
    vraagAan(n, String(req.body?.naam ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || n.naam);
    return reply.redirect(PAD, 303);
  });
  app.post(`${PAD}/terug`, stil, async (req, reply) => {
    const n = wieIsDit(req); if (n && stand(n) === "wacht" && !nabestaandenDicht()) stop(n, true);
    return reply.redirect(PAD, 303);
  });

  // ───────── Foto's ─────────
  type Q = { Querystring: { vanaf?: string; jaar?: string; map?: string; q?: string; download?: string }; Params: { id: string; wat?: string } };
  const FOTOS = "FROM photos WHERE user_id=? AND deleted_at IS NULL";
  app.get<Q>(`${PAD}/fotos`, stil, async (req, reply) => {
    const n = mag(req, "fotos"), z = zegIn(reply), jaar = Math.floor(Number(req.query.jaar)) || 0, vanaf = start(req.query.vanaf);
    if (!jaar) {
      const jaren = db.prepare(`SELECT CAST(strftime('%Y', taken_at/1000, 'unixepoch') AS INTEGER) AS jaar, COUNT(*) AS n ${FOTOS} GROUP BY jaar ORDER BY jaar DESC`).all(n.user_id) as { jaar: number; n: number }[];
      return html(reply, z("Foto's"), `${terug(z)}<h1>${z("Foto's")}</h1><ul>${jaren.map((j) => `<li><a href="${PAD}/fotos?jaar=${j.jaar}"><b>${j.jaar}</b></a><small>${j.n}</small></li>`).join("") || `<li>${z("Er zijn geen foto's.")}</li>`}</ul>`);
    }
    const rijen = db.prepare(`SELECT id, is_video, thumb_path IS NOT NULL AS mini ${FOTOS} AND CAST(strftime('%Y', taken_at/1000, 'unixepoch') AS INTEGER)=? ORDER BY taken_at DESC, id DESC LIMIT ? OFFSET ?`).all(n.user_id, jaar, PER + 1, vanaf) as { id: number; is_video: number; mini: number }[];
    return html(reply, String(jaar), `${terug(z, `${PAD}/fotos`)}<h1>${jaar}</h1><p class="knoppen">${knop(`${PAD}/fotos/jaar/${jaar}`, z("Alles van dit jaar downloaden"))}</p><div class="fotos">${rijen.slice(0, PER).map((r) => `<a href="${PAD}/fotos/${r.id}"${r.is_video ? ' class="film"' : ""} aria-label="${z(r.is_video ? "Video openen" : "Foto openen")}">${r.mini ? `<img src="${PAD}/fotos/${r.id}/mini" alt="" loading="lazy">` : ""}</a>`).join("")}</div>${bladeren(z, `${PAD}/fotos`, vanaf, rijen.length > PER, { jaar: String(jaar) })}`, "album");
  });
  const foto = (req: FastifyRequest<Q>, n: Nabestaande) => {
    const p = db.prepare(`SELECT id, sha256, path, thumb_path, mime, size, filename, is_video, taken_at ${FOTOS} AND id=?`).get(n.user_id, req.params.id) as (FotoRij & { taken_at: number }) | undefined;
    if (!p) throw fout(404, "Deze foto is er niet meer.");
    return p;
  };
  app.get<Q>(`${PAD}/fotos/jaar/:id`, stil, async (req, reply) => {
    const n = mag(req, "fotos"), rijen = db.prepare(`SELECT id, path, filename, taken_at ${FOTOS} AND CAST(strftime('%Y', taken_at/1000, 'unixepoch') AS INTEGER)=? ORDER BY taken_at, id`).all(n.user_id, Number(req.params.id)) as { id: number; path: string; filename: string; taken_at: number }[];
    return stuurZip(reply, `fotos-${Number(req.params.id)}`, rijen.map((p): Rij => ({ id: p.id, is_folder: 0, path: p.path, updated: p.taken_at, pad: `${new Date(p.taken_at).toISOString().slice(0, 10)}-${p.id}-${veiligeNaam(p.filename)}` })), "ziplink");
  });
  app.get<Q>(`${PAD}/fotos/:id`, stil, async (req, reply) => {
    const p = foto(req, mag(req, "fotos")), z = zegIn(reply), bij = `${PAD}/fotos/${p.id}`, dag = datum(req, p.taken_at);
    return html(reply, dag, `${terug(z, `${PAD}/fotos?jaar=${new Date(p.taken_at).getUTCFullYear()}`)}<p>${dag}</p>${p.is_video ? `<video src="${bij}/origineel" controls playsinline preload="metadata"></video>` : `<img class="foto" src="${bij}/beeld" alt="">`}<p class="knoppen">${knop(`${bij}/download`, z("Downloaden"), false)}</p>`, "album");
  });
  app.get<Q>(`${PAD}/fotos/:id/:wat`, stil, async (req, reply) => {
    const p = foto(req, mag(req, "fotos")), wat = req.params.wat;
    if (wat === "mini" || wat === "beeld") {
      const b = p.is_video ? (p.thumb_path ? { file: await ensureLocal(p.thumb_path), mime: "image/webp" } : null) : await beeld(p, wat === "mini" ? "mini" : "groot");
      return b?.file ? sendFileRange(req, reply, b.file, b.mime) : reply.code(404).send();
    }
    const lokaal = wat === "origineel" || wat === "download" ? await ensureLocal(p.path) : null;
    if (!lokaal) throw fout(404, "Deze foto is er niet meer.");
    if (wat === "download") alsBestand(reply, p.filename);
    return sendFileRange(req, reply, lokaal, p.mime);
  });

  // ───────── Bestanden ─────────
  const bestand = (n: Nabestaande, id: string) => {
    const f = getFile(Number(id));
    // Ook iets in een weggegooide map telt als weg.
    if (!f || f.user_id !== n.user_id || f.deleted_at || pathOf(db, f.id).some((p) => getFile(p.id)?.deleted_at)) throw fout(404, "Dit bestand is er niet meer.");
    return f;
  };
  const map = async (req: FastifyRequest<Q>, reply: FastifyReply) => {
    const n = mag(req, "bestanden"), z = zegIn(reply), at = req.params.id ? bestand(n, req.params.id) : null;
    if (at && !at.is_folder) throw fout(404, "Dit bestand is er niet meer.");
    const items = db.prepare("SELECT * FROM files WHERE user_id=? AND COALESCE(parent_id,0)=? AND deleted_at IS NULL ORDER BY is_folder DESC, name COLLATE NOCASE LIMIT 1000").all(n.user_id, at?.id ?? 0) as FileRow[];
    const naar = (f: FileRow) => esc(`${PAD}/bestanden/${f.id}/inhoud/${encodeURIComponent(f.name)}`), titel = at ? at.name : z("Bestanden");
    return html(reply, titel, `${terug(z, at ? `${PAD}/bestanden${at.parent_id ? `/${at.parent_id}` : ""}` : PAD)}<h1>${esc(titel)}</h1>${at && items.length ? `<p class="knoppen">${knop(`${PAD}/bestanden/${at.id}/zip`, z("Alles downloaden"))}</p>` : ""}<ul>${items.map((f) => (f.is_folder ? `<li><a href="${PAD}/bestanden/${f.id}"><b>${esc(f.name)}</b><small>${z("Map")}</small></a><a href="${PAD}/bestanden/${f.id}/zip">${z("Downloaden")}</a></li>`
      : `<li><a href="${naar(f)}${viewType(f.name) ? "" : "?download=1"}"><b>${esc(f.name)}</b><small>${size(f.size)}</small></a><a href="${naar(f)}?download=1">${z("Downloaden")}</a></li>`)).join("") || `<li>${z("Deze map is leeg.")}</li>`}</ul>`);
  };
  app.get<Q>(`${PAD}/bestanden`, stil, map);
  app.get<Q>(`${PAD}/bestanden/:id`, stil, map);
  app.get<Q>(`${PAD}/bestanden/:id/zip`, stil, async (req, reply) => {
    const f = bestand(mag(req, "bestanden"), req.params.id); if (!f.is_folder) throw fout(404, "Dit bestand is er niet meer.");
    return stuurMap(reply, f, "ziplink");
  });
  app.get<Q>(`${PAD}/bestanden/:id/inhoud/*`, stil, async (req, reply) => {
    const f = bestand(mag(req, "bestanden"), req.params.id); if (f.is_folder) throw fout(404, "Dit bestand is er niet meer.");
    return sendContent(req, reply, f, !!req.query.download);
  });

  // ───────── Contacten, agenda en notities ─────────
  app.get<Q>(`${PAD}/contacten`, stil, async (req, reply) => {
    const n = mag(req, "contacten"), z = zegIn(reply), rijen = db.prepare("SELECT name, vcard FROM contacts WHERE user_id=? ORDER BY name COLLATE NOCASE LIMIT 5000").all(n.user_id) as { name: string; vcard: string }[];
    return html(reply, z("Contacten"), `${terug(z)}<h1>${z("Contacten")}</h1>${rijen.length ? `<p class="knoppen">${knop(`${PAD}/contacten/contacten.vcf`, z("Alles downloaden"))}</p>` : ""}<ul>${rijen.map((c) => { const d = detailsVan(c.vcard); return `<li class="open"><span><b>${esc(c.name)}</b><small>${[...d.phones, ...d.emails].map((w) => esc(w.waarde)).join("<br>")}${d.adressen.map((a) => `<br>${esc([a.straat, a.postcode, a.plaats].filter(Boolean).join(", "))}`).join("")}</small></span></li>`; }).join("") || `<li>${z("Er zijn geen contacten.")}</li>`}</ul>`);
  });
  app.get(`${PAD}/contacten/contacten.vcf`, stil, async (req, reply) => { const n = mag(req, "contacten"); alsBestand(reply, "contacten.vcf"); return reply.type("text/vcard; charset=utf-8").send((db.prepare("SELECT vcard FROM contacts WHERE user_id=? ORDER BY name").pluck().all(n.user_id) as string[]).join("")); });
  const afspraken = (n: Nabestaande) => db.prepare("SELECT * FROM events WHERE user_id=? ORDER BY start").all(n.user_id) as EventRow[];
  app.get<Q>(`${PAD}/agenda`, stil, async (req, reply) => {
    const n = mag(req, "agenda"), z = zegIn(reply), nu = Date.now() - DAG, rijen = afspraken(n).flatMap((e) => expand(e, nu, nu + 90 * DAG)).sort((a, b) => a.occurrence_start - b.occurrence_start).slice(0, 300);
    return html(reply, z("Agenda"), `${terug(z)}<h1>${z("Agenda")}</h1><p>${z("Dit staat er de komende drie maanden. In de download zit alles, ook van vroeger.")}</p><p class="knoppen">${knop(`${PAD}/agenda/agenda.ics`, z("Alles downloaden"))}</p><ul>${rijen.map((e) => `<li class="open"><span><b>${esc(e.title)}</b><small>${e.all_day ? datum(req, e.occurrence_start, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }) : new Date(e.occurrence_start).toLocaleString(streek(taalVan(req)), { timeZone: "Europe/Amsterdam", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}${e.location ? `<br>${esc(e.location)}` : ""}</small></span></li>`).join("") || `<li>${z("Er staat niets gepland.")}</li>`}</ul>`);
  });
  app.get(`${PAD}/agenda/agenda.ics`, stil, async (req, reply) => { const n = mag(req, "agenda"); alsBestand(reply, "agenda.ics"); return reply.type("text/calendar; charset=utf-8").send(exportIcs(afspraken(n))); });
  const NOTITIES = "FROM user_notes WHERE user_id=? AND deleted_at IS NULL";
  const notitieNaam = (x: { title: string; body: string }) => x.title || x.body.split("\n")[0].slice(0, 80);
  app.get<Q>(`${PAD}/notities`, stil, async (req, reply) => {
    const n = mag(req, "notities"), z = zegIn(reply), vanaf = start(req.query.vanaf), rijen = db.prepare(`SELECT id,title,body,updated ${NOTITIES} ORDER BY updated DESC, id LIMIT ? OFFSET ?`).all(n.user_id, PER + 1, vanaf) as { id: number; title: string; body: string; updated: number }[];
    return html(reply, z("Notities"), `${terug(z)}<h1>${z("Notities")}</h1>${rijen.length ? `<p class="knoppen">${knop(`${PAD}/notities/alles`, z("Alles downloaden"))}</p>` : ""}<ul>${rijen.slice(0, PER).map((x) => `<li><a href="${PAD}/notities/${x.id}"><b>${esc(notitieNaam(x))}</b><small>${datum(req, x.updated)}</small></a></li>`).join("") || `<li>${z("Er zijn geen notities.")}</li>`}</ul>${bladeren(z, `${PAD}/notities`, vanaf, rijen.length > PER)}`);
  });
  app.get(`${PAD}/notities/alles`, stil, async (req, reply) => {
    const n = mag(req, "notities"), rijen = db.prepare(`SELECT id,title,body,updated ${NOTITIES} ORDER BY id`).all(n.user_id) as { id: number; title: string; body: string; updated: number }[];
    return stuurZip(reply, "notities", rijen.map((x): Rij => ({ id: x.id, is_folder: 0, path: null, updated: x.updated, pad: `${x.id}-${veiligeNaam(notitieNaam(x) || "notitie")}.txt`, tekst: `${x.title}\n\n${x.body}\n` })), "ziplink");
  });
  app.get<Q>(`${PAD}/notities/:id`, stil, async (req, reply) => {
    const n = mag(req, "notities"), z = zegIn(reply), x = db.prepare(`SELECT title,body,updated ${NOTITIES} AND id=?`).get(n.user_id, req.params.id) as { title: string; body: string; updated: number } | undefined;
    if (!x) throw fout(404, "Deze notitie is er niet meer.");
    return html(reply, notitieNaam(x), `${terug(z, `${PAD}/notities`)}<h1>${esc(x.title)}</h1><p>${datum(req, x.updated)}</p><div class="tekst">${esc(x.body)}</div>`);
  });

  // ───────── Mail ─────────
  const POST = "FROM messages WHERE user_id=? AND folder IN ('inbox','sent','archive')";
  app.get<Q>(`${PAD}/mail`, stil, async (req, reply) => {
    const n = mag(req, "mail"), z = zegIn(reply), vanaf = start(req.query.vanaf), welke = (Object.hasOwn(MAPPEN, req.query.map ?? "") ? req.query.map : "inbox") as keyof typeof MAPPEN, q = String(req.query.q ?? "").trim().slice(0, 100);
    const zoek = plat(q), waar = q ? "AND instr(plat(concat_ws(' ', subject, from_name, from_addr, to_addrs)), ?)" : "AND folder=?";
    const rijen = db.prepare(`SELECT id,from_name,from_addr,to_addrs,subject,date ${POST} ${waar} ORDER BY date DESC, id DESC LIMIT ? OFFSET ?`).all(n.user_id, q ? zoek : welke, PER + 1, vanaf) as { id: number; from_name: string; from_addr: string; to_addrs: string; subject: string; date: number }[];
    const jaren = db.prepare(`SELECT DISTINCT CAST(strftime('%Y', date/1000, 'unixepoch') AS INTEGER) ${POST} ORDER BY 1 DESC`).pluck().all(n.user_id) as number[];
    return html(reply, z("Mail"), `${terug(z)}<h1>${z("Mail")}</h1><form method="get" action="${PAD}/mail"><label>${z("Zoeken op naam of onderwerp")}<input name="q" maxlength="100" value="${esc(q)}"></label></form><p class="knoppen">${Object.entries(MAPPEN).map(([k, naam]) => knop(`${PAD}/mail?map=${k}`, z(naam), q !== "" || k !== welke)).join("")}</p><ul>${rijen.slice(0, PER).map((m) => `<li><a href="${PAD}/mail/${m.id}"><b>${esc(m.subject || z("Geen onderwerp"))}</b><small>${esc(welke === "sent" && !q ? adressen(m.to_addrs) : m.from_name || m.from_addr)} · ${datum(req, m.date)}</small></a></li>`).join("") || `<li>${z("Er is geen mail.")}</li>`}</ul>${bladeren(z, `${PAD}/mail`, vanaf, rijen.length > PER, q ? { q } : { map: welke })}${jaren.length ? `<p class="klein">${z("Alles van een jaar downloaden:")} ${jaren.map((j) => `<a href="${PAD}/mail/jaar/${j}">${j}</a>`).join(" · ")}</p>` : ""}`);
  });
  app.get<Q>(`${PAD}/mail/jaar/:id`, stil, async (req, reply) => {
    const n = mag(req, "mail"), rijen = db.prepare(`SELECT id,raw_path,subject,date ${POST} AND raw_path IS NOT NULL AND CAST(strftime('%Y', date/1000, 'unixepoch') AS INTEGER)=? ORDER BY date`).all(n.user_id, Number(req.params.id)) as { id: number; raw_path: string; subject: string; date: number }[];
    return stuurZip(reply, `mail-${Number(req.params.id)}`, rijen.map((m): Rij => ({ id: m.id, is_folder: 0, path: m.raw_path, updated: m.date, tekst: mailOpSlot(m.id) ?? undefined, pad: `${new Date(m.date).toISOString().slice(0, 10)}-${m.id}-${veiligeNaam(m.subject || "mail").slice(0, 80)}.eml${mailOpSlot(m.id) ? ".op-slot.txt" : ""}` })), "ziplink");
  });
  const mailtje = (n: Nabestaande, id: string) => {
    const m = db.prepare(`SELECT id,from_name,from_addr,to_addrs,subject,date,body_text,body_html,raw_path ${POST} AND id=?`).get(n.user_id, id) as { id: number; from_name: string; from_addr: string; to_addrs: string; subject: string; date: number; body_text: string | null; body_html: string | null; raw_path: string | null } | undefined;
    if (!m) throw fout(404, "Deze mail is er niet meer.");
    return m;
  };
  app.get<Q>(`${PAD}/mail/:id`, stil, async (req, reply) => {
    const z = zegIn(reply), m = mailtje(mag(req, "mail"), req.params.id), bij = db.prepare("SELECT id,filename,size FROM attachments WHERE message_id=? ORDER BY id").all(m.id) as { id: number; filename: string | null; size: number }[];
    return html(reply, m.subject || z("Geen onderwerp"), `${terug(z, `${PAD}/mail`)}<h1>${esc(m.subject || z("Geen onderwerp"))}</h1><p>${z("Van")}: ${esc(m.from_name ? `${m.from_name} <${m.from_addr}>` : m.from_addr)}<br>${z("Aan")}: ${esc(adressen(m.to_addrs))}<br>${datum(req, m.date)}</p><div class="tekst">${esc(m.body_text?.trim() || platteTekst(m.body_html ?? ""))}</div>${bij.length ? `<ul>${bij.map((a) => `<li><a href="${PAD}/mail/${m.id}/${a.id}"><b>${esc(a.filename ?? z("Bijlage"))}</b><small>${size(a.size)}</small></a></li>`).join("")}</ul>` : ""}`);
  });
  app.get<Q>(`${PAD}/mail/:id/:wat`, stil, async (req, reply) => {
    const m = mailtje(mag(req, "mail"), req.params.id), a = db.prepare("SELECT filename,path FROM attachments WHERE id=? AND message_id=?").get(req.params.wat, m.id) as { filename: string | null; path: string } | undefined, lokaal = a && await ensureLocal(a.path);
    if (!a || !lokaal) throw fout(404, "Deze bijlage is er niet meer.");
    alsBestand(reply, a.filename ?? "bijlage"); return sendFileRange(req, reply, lokaal, "application/octet-stream");
  });
}

const veiligeNaam = (s: string) => s.replace(/[^\p{L}\p{N}. _-]/gu, "_").replace(/^\.+/, "_").slice(0, 150);
const alsBestand = (reply: FastifyReply, naam: string) => reply.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(naam).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`);
const adressen = (json: string) => { try { return (JSON.parse(json || "[]") as { name?: string; address: string }[]).map((a) => a.name || a.address).join(", "); } catch { return ""; } };
