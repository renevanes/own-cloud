/**
 * De pagina's voor wie geen account heeft: het formulier van een loket (/d/melden/<adres>) en de eigen pagina van één ticket (/d/ticket/<geheim>). Zonder scripts, en er
 * gaat vanaf hier nooit een mail uit. Op de eigen pagina staat alleen wat voor de melder is: geen notities, geen voorrang en geen namen van wie het oplost.
 */
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { tokenFrom, tokenUser } from "../auth.js";
import { getFile } from "../bestanden/basis.js";
import { esc, html, linkPaginas, size, zegIn } from "../bestanden/linkslot.js";
import { cleanName, uploadDir } from "../bestanden/store.js";
import { sendContent } from "../bestanden/stuur.js";
import { ticketDagen } from "../bewaren.js";
import { erNog, stuur } from "../chat/bijlagen.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { dichtVoor } from "../lekken/labellink.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { streek, taalVan } from "../taal/index.js";
import { spoolUpload } from "../work.js";
import { behandelt, BUITEN, fout, isOpen, keuze, loket, rij, type Loket, type Ticket } from "./basis.js";
import { bewaarder, buitenDicht, erbij, goedAdres, hangBuiten, leesKlant, leesStempel, lijktSpam, loketBuiten, loketOpAdres, maakBuiten, MAX_BESTAND, MAX_KEER, MELD_PAD, NA, opPagina, past, stempel, TICKET_PAD, tokenVan, VOORHEM, type Buiten, type Los, type LoketBuiten } from "./buiten.js";
import { melderZegt, zegIets } from "./opslag.js";

const UUR = 36e5, WEG = "Deze link werkt niet (meer). Vraag een nieuwe aan degene die hem stuurde.", MIS = "Dit is niet gelukt. Probeer het opnieuw.";
type Velden = Record<string, string | undefined>;
type Verzoek = { Params: { token: string; id?: string }; Querystring: { k?: string; klant?: string; klaar?: string }; Body: Velden };
interface Binnen { b: Velden; los: Los[]; weg: () => void }
const schoon = (s: unknown, max: number) => String(s ?? "").replace(/[\0-\x09\x0b-\x1f\x7f]/g, " ").trim().slice(0, max);
/** Het adres van iemands pagina, voor op het scherm en in een mail. */
export const pagina = (b: Buiten) => { const t = tokenVan(b); return t && `${TICKET_PAD}/${t}`; };

/** Een ingevuld formulier, met of zonder bestanden. Wat meekomt staat tijdelijk op schijf; `weg` ruimt dat altijd op. */
async function leesFormulier(req: FastifyRequest<Verzoek>, wie: number): Promise<Binnen> {
  if (!req.isMultipart()) return { b: req.body ?? {}, los: [], weg: () => {} };
  const dir = uploadDir(), vrij: (() => void)[] = [], uit: Binnen = { b: {}, los: [], weg: () => { for (const f of vrij) f(); fs.rmSync(dir, { recursive: true, force: true }); } };
  try {
    for await (const deel of req.parts({ limits: { fields: 30, fieldSize: 25_000, files: MAX_KEER } })) {
      if (deel.type === "field") { uit.b[deel.fieldname] = String(deel.value ?? ""); continue; }
      if (!deel.filename) { deel.file.resume(); continue; }
      const tmp = path.join(dir, String(uit.los.length)), { release, ...r } = await spoolUpload(deel.file, tmp, wie, { maximum: MAX_BESTAND, rij: "ontvangen", teGroot: `Een bestand mag hooguit ${size(MAX_BESTAND)} zijn.` });
      vrij.push(release); if (r.size) uit.los.push({ tmp, naam: cleanName(path.basename(deel.filename)), ...r });
    }
    return uit;
  } catch (e) {
    uit.weg(); const f = e as { code?: string; statusCode?: number };
    // Hoe vol de cloud van een ander is, gaat de bezoeker niets aan.
    throw f.code === "FST_FILES_LIMIT" ? fout(413, `Je kunt hooguit ${MAX_KEER} bestanden tegelijk meesturen.`) : f.statusCode === 507 ? fout(413, "Er is nu geen ruimte voor bestanden. Verstuur het zonder.") : e;
  }
}
/** Pas 'gelukt' zeggen als er een tweede kopie van is. */
async function zeker(zin: string) { if (runtime.enabled && !(await runtime.waitDurable())) throw fout(503, zin); }

export async function ticketPaginas(app: FastifyInstance) {
  linkPaginas(app);
  // Het adres van een ticket is de sleutel en hoort dus niet in het logboek van de server.
  const quiet = { logLevel: "silent" as const }, banen = new WeakMap<FastifyRequest, { zin: string; naar: string }>();
  app.addHook("onSend", async (req, reply, payload) => {
    const b = banen.get(req); if (!b || typeof payload !== "string" || !String(reply.getHeader("content-type")).startsWith("text/html")) return payload;
    const z = zegIn(reply); return payload.replace("<body>", () => `<body><p class="voorbeeld"><span>${z(b.zin)}</span><a href="${b.naar}">${z("Terug naar Tickets")}</a></p>`);
  });
  const vang = '<label class="vang" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>';
  const fouten = (tekst: string, z: (s: string) => string) => (tekst ? `<p class="fout" role="alert">${esc(z(tekst))}</p>` : "");
  const bestandVeld = (z: (s: string) => string, n: number) => (n > 0 ? `<label class="vraag"><span>${z("Foto of bestand erbij")} <small>${z("(mag leeg blijven)")}</small></span><input type="file" name="bestand" multiple></label>` : "");
  const nietNu = () => { const waarom = buitenDicht(); if (waarom || !runtime.isLeader()) throw fout(503, "Even geduld, dit kan zo weer. Probeer het over een paar minuten opnieuw."); };

  // ───────── Iets melden ─────────
  interface Open { l: Loket; b: LoketBuiten; pad: string; klant: string | null; vast: string }
  const vind = (req: FastifyRequest<Verzoek>, code = req.query.klant): Open => {
    checkRateLimit(`ticketlink:${visitorKey(req.ip)}`, 300); const o = loketOpAdres(req.params.token), klant = leesKlant(code); if (!o || !(o.b.link || (o.b.klantpagina && klant))) throw fout(404, WEG);
    const ik = tokenUser(tokenFrom(req)); if (ik && behandelt(ik, { loket: o.l.id, wie: null })) banen.set(req, { zin: "Zo ziet je klant het. Wat je hier verstuurt, komt echt binnen.", naar: "/#deel/tickets/instellen" });
    return { ...o, pad: `${MELD_PAD}/${o.b.token}`, klant: o.b.klantpagina ? klant : null, vast: klant && o.b.klantpagina ? `klant=${encodeURIComponent(code!)}` : "" };
  };
  const adres = (o: Open, k = "") => { const q = [k && `k=${k}`, o.vast].filter(Boolean).join("&"); return q ? `${o.pad}?${q}` : o.pad; };
  const kiesbaar = (o: Open) => o.b.keuzes.map((id) => keuze(id)).filter((k) => k && !k.weg);

  function formulier(reply: FastifyReply, o: Open, k: string, b: Velden = {}, mis = "") {
    const z = zegIn(reply), er = kiesbaar(o), deze = er.find((x) => String(x!.id) === k), kop = (sub: string) => `<h1>${z("Iets melden")}</h1><p>${esc(sub)}</p>`, optie = ` <small>${z("(mag leeg blijven)")}</small>`;
    if (er.length && !deze && k !== "anders") return html(reply, z("Iets melden"), `${kop(o.l.naam)}${o.b.uitleg ? `<p class="toelichting">${esc(o.b.uitleg)}</p>` : ""}<ul>${er.map((x) => `<li><a href="${esc(adres(o, String(x!.id)))}"><b>${esc(x!.naam)}</b><small>${esc(x!.uitleg)}</small></a></li>`).join("")}<li><a href="${esc(adres(o, "anders"))}"><b>${z("Iets anders")}</b><small>${z("Vertel zelf wat er is")}</small></a></li></ul>`, "klant vragen");
    const invoer = (naam: string, tekst: string, max: number, auto: string, moet: boolean, soort = "") => `<label class="vraag"><span>${tekst}${moet ? "" : optie}</span><input name="${naam}" ${soort} maxlength="${max}" autocomplete="${auto}"${moet ? " required" : ""} value="${esc(b[naam] ?? "")}"></label>`;
    const dagen = ticketDagen();
    return html(reply, z("Iets melden"), `${kop(deze ? deze.naam : o.l.naam)}${!deze && o.b.uitleg ? `<p class="toelichting">${esc(o.b.uitleg)}</p>` : ""}${fouten(mis, z)}<form method="post" enctype="multipart/form-data" action="${esc(adres(o, k))}"><input type="hidden" name="begin" value="${leesStempel(o.l.id, b.begin) ? esc(b.begin) : stempel(o.l.id)}">
      ${invoer("titel", z("Waar gaat het over?"), 200, "off", true)}${(deze?.vragen ?? []).map((q, i) => invoer(`a${i}`, esc(q), 2000, "off", false)).join("")}<label class="vraag"><span>${z("Vertel er meer over")}${optie}</span><textarea name="tekst" rows="5" maxlength="10000">${esc(b.tekst ?? "")}</textarea></label>
      ${deze ? "" : `<label class="kies"><input type="checkbox" name="haast" value="1"${b.haast ? " checked" : ""}><span>${z("Er is iets stuk en ik kan niet verder")}</span></label>`}${o.b.bijlagen ? bestandVeld(z, 1) : ""}
      ${invoer("naam", z("Je naam"), 100, "name", true)}${invoer("mail", z("Je mailadres"), 200, "email", true, 'type="email"')}${invoer("telefoon", z("Je telefoonnummer"), 40, "tel", false, 'type="tel"')}${vang}<button>${z("Versturen")}</button></form>
      <p class="klein">${z("Hierna krijg je een eigen pagina waarop je ziet hoe het ervoor staat.")}${dagen ? ` ${z(`Wat je meldt, gaat ${dagen} dagen na het afsluiten vanzelf weg.`)}` : ""}</p>${er.length ? `<p class="terug"><a href="${esc(adres(o))}">${z("Terug")}</a></p>` : ""}`, "klant vragen");
  }
  app.get<Verzoek>(`${MELD_PAD}/:token`, quiet, async (req, reply) => formulier(reply, vind(req), req.query.k ?? ""));
  app.post<Verzoek>(`${MELD_PAD}/:token`, { ...quiet, bodyLimit: 64 * 1024 }, async (req, reply) => {
    const o = vind(req); nietNu(); checkRateLimit(`ticketmeld:${visitorKey(req.ip)}`, 20, UUR); past(o.l);
    const { b, los, weg } = await leesFormulier(req, bewaarder(o.l));
    try {
      if (b.website) throw fout(400, MIS); vind(req); const k = kiesbaar(o).find((x) => String(x!.id) === req.query.k), terug = (mis: string) => formulier(reply.code(400), o, req.query.k ?? "", b, mis), begin = leesStempel(o.l.id, b.begin);
      const titel = schoon(b.titel, 200).replace(/\s+/g, " "), naam = schoon(b.naam, 100), mail = goedAdres(String(b.mail ?? "")), tekst = schoon(b.tekst, 10_000), antwoorden = (k?.vragen ?? []).map((_, i) => schoon(b[`a${i}`], 2000));
      if (!titel || !naam) return terug("Vul in waar het over gaat en hoe je heet."); if (!mail) return terug("Dit mailadres klopt niet."); if (!begin) return terug("Deze pagina stond lang open. Kijk het na en verstuur het nog een keer.");
      const t = db.transaction(() => {
        const sleutel = `link:${begin.nr}`, er = db.prepare("SELECT id FROM tickets WHERE sleutel = ?").pluck().get(sleutel) as number | undefined; if (er) return rij(er)!;
        const x = maakBuiten(o.l, { naam, mail, telefoon: schoon(b.telefoon, 40), klant: o.klant, via: o.klant ? "klant" : "link", taal: taalVan(req) === "en" ? "en" : "nl", verdacht: !o.klant && lijktSpam([titel, tekst, ...antwoorden].join(" "), Date.now() - begin.ms) },
          { titel, tekst, antwoorden, keuze: k?.id ?? null, ...(k ? {} : b.haast ? { soort: "storing" as const, haast: 1 } : {}) }, { sleutel });
        if (o.b.bijlagen) hangBuiten(x, los, null); return x;
      })();
      await zeker("We konden dit nog niet zeker opslaan. Verstuur het over een minuut nog een keer; het komt er nooit dubbel in.");
      const p = db.prepare("SELECT * FROM ticket_buiten WHERE ticket_id = ?").get(t.id) as Buiten; return reply.redirect(`${pagina(p)}?klaar=1`, 303);
    } finally { weg(); }
  });

  // ───────── De eigen pagina ─────────
  interface Eigen { t: Ticket; b: Buiten; l: Loket; pad: string; proef: boolean }
  const eigen = (req: FastifyRequest<Verzoek>): Eigen => {
    checkRateLimit(`ticketlink:${visitorKey(req.ip)}`, 300); const o = opPagina(req.params.token), l = o && loket(o.t.loket); if (!o || !l) throw fout(404, WEG);
    const ik = tokenUser(tokenFrom(req)), proef = !!ik && behandelt(ik, o.t); if (proef) banen.set(req, { zin: "Zo ziet je klant het.", naar: `/#deel/tickets/${o.t.id}` });
    return { ...o, l, pad: `${TICKET_PAD}/${req.params.token}`, proef };
  };
  interface Bij { id: number; ticket_id: number; regel_id: number | null; van: number; soort: "bestand" | "foto"; ding: number; naam: string; grootte: number; kijk: string; intern: number }
  /** Wat iemand van buiten mag openen: geen interne bijlage, niets met het label Vertrouwelijk, en alleen zolang het er nog is. */
  const bijlagen = (t: Ticket) => { const dicht = new Map<number, Set<number>>(); return (db.prepare("SELECT * FROM ticket_bijlagen WHERE ticket_id = ? AND intern = 0 ORDER BY id").all(t.id) as Bij[]).filter((b) => { if (!dicht.has(b.van)) dicht.set(b.van, dichtVoor({ user_id: b.van, password_hash: null })); return !(b.soort === "bestand" && dicht.get(b.van)!.has(b.ding)) && erNog(b as never, b.van); }); };

  function toon(reply: FastifyReply, { t, b, l, pad, proef }: Eigen, mis = "", tekst = "", klaar = "") {
    const z = zegIn(reply), taal = streek(taalVan(reply.request)), moment = (ms: number) => new Date(ms).toLocaleString(taal, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" }), dag = (ms: number) => new Date(ms).toLocaleDateString(taal, { day: "numeric", month: "long", timeZone: "Europe/Amsterdam" });
    const alle = bijlagen(t), mee = (regel: number | null) => alle.filter((x) => x.regel_id === regel).map((x) => `<p class="klein"><a href="${pad}/bijlage/${x.id}">${esc(x.naam)}</a>${x.grootte ? ` ${size(x.grootte)}` : ""}</p>`).join("");
    const stuk = (wie: string, ms: number, s: string, onder: string) => `<article><p><b>${wie}</b> <small>${moment(ms)}</small></p>${s ? `<p class="welkom">${esc(s)}</p>` : ""}${onder}</article>`;
    const regels = db.prepare("SELECT id, soort, wie, tekst, gegevens, tijd FROM ticket_regels WHERE ticket_id = ? AND soort <> 'notitie' ORDER BY tijd, id").all(t.id) as { id: number; soort: string; wie: number | null; tekst: string; gegevens: string; tijd: number }[];
    const gesprek = regels.flatMap((r) => { const g = JSON.parse(r.gegevens) as { buiten?: number; naam?: string; oplossing?: string }; return r.soort === "antwoord" ? [stuk(g.buiten ? esc(g.naam || b.naam) : esc(l.naam), r.tijd, r.tekst, mee(r.id))] : g.oplossing ? [stuk(`${esc(l.naam)}: ${z("opgelost")}`, r.tijd, g.oplossing, "")] : []; });
    const open = isOpen(t.stand), knop = (doe: string, zin: string, licht = false) => `<button name="doe" value="${doe}"${licht ? ' class="licht"' : ""} formnovalidate>${z(zin)}</button>`, dicht = proef ? " disabled" : "", loketLink = loketBuiten(l.id);
    const veld = (naam: string, moet: boolean) => `<label class="vraag"><span>${z(naam)}</span><textarea name="tekst" rows="4" maxlength="10000"${moet ? " required" : ""}>${esc(tekst)}</textarea></label>`, form = (in_: string) => `<form method="post" enctype="multipart/form-data" action="${pad}"><fieldset${dicht}>${in_}${vang}</fieldset></form>`;
    const wat = t.stand === "dicht" ? `${t.cijfer === null && t.opgelost ? form(`<p>${z("Ben je goed geholpen?")}</p><p class="knoppen">${knop("goed", "Ja")}${knop("beter", "Kon beter", true)}</p>`) : ""}<p class="klein">${z(`Je kunt deze pagina nog openen tot ${dag((t.gesloten ?? 0) + NA)}.`)}</p>${loketLink.link && loketLink.token ? `<p class="knoppen"><a class="knop licht" href="${MELD_PAD}/${loketLink.token}">${z("Iets nieuws melden")}</a></p>` : ""}`
      : `${t.stand === "opgelost" ? form(`<p>${z("Is het opgelost?")}</p><p class="knoppen">${knop("klaar", "Ja, het is klaar")}</p>`) : ""}${form(`${veld(t.stand === "opgelost" ? "Wat is er nog niet goed?" : t.stand === "wacht" ? "Je antwoord" : "Iets toevoegen", true)}${loketLink.bijlagen ? bestandVeld(z, erbij(t.id)) : ""}<p class="knoppen"><button name="doe" value="${t.stand === "opgelost" ? "open" : "zeg"}">${z(t.stand === "opgelost" ? "Nee, nog niet opgelost" : "Versturen")}</button></p>`)}${open ? form(`<p class="knoppen">${knop("klaar", "Ik heb het niet meer nodig", true)}</p>`) : ""}`;
    return html(reply, t.titel, `<h1>${esc(t.titel)}</h1><p>${esc(l.naam)} · ${z(`Nummer ${t.id}`)}</p>${klaar ? `<p class="melding" role="status">${z(klaar)}</p>` : ""}<h2>${z(VOORHEM[t.stand])}</h2>${fouten(mis, z)}
      ${stuk(esc(b.naam), t.gemaakt, t.tekst, mee(null))}${gesprek.join("")}${wat}<p class="klein">${z("Deel de link van deze pagina niet met anderen. Wie hem heeft, kan alles hier lezen.")}</p>`, "klant vragen");
  }
  app.get<Verzoek>(`${TICKET_PAD}/:token`, quiet, async (req, reply) => {
    const e = eigen(req); if (!e.proef && runtime.isLeader() && !buitenDicht() && (e.b.geopend ?? 0) < Date.now() - UUR / 6) db.prepare("UPDATE ticket_buiten SET geopend = ? WHERE ticket_id = ?").run(Date.now(), e.t.id);
    return toon(reply, e, "", "", req.query.klaar === "1" ? "Je melding is binnen. Bewaar deze pagina: hier lees je het antwoord." : req.query.klaar === "2" ? "Verstuurd." : "");
  });
  app.post<Verzoek>(`${TICKET_PAD}/:token`, { ...quiet, bodyLimit: 64 * 1024 }, async (req, reply) => {
    const e = eigen(req), { t, l, pad } = e; if (e.proef) throw fout(403, "Dit is een voorbeeld. Alleen je klant kan hier antwoorden."); nietNu(); checkRateLimit(`ticketzeg:${visitorKey(req.ip)}`, 60, UUR); checkRateLimit(`ticketzeg:${t.id}`, 60, 24 * UUR);
    const { b, los, weg } = await leesFormulier(req, bewaarder(l));
    try {
      if (b.website) throw fout(400, MIS); const nu = eigen(req), tekst = schoon(b.tekst, 10_000), doe = b.doe ?? "zeg";
      if (doe === "goed" || doe === "beter" || doe === "klaar") melderZegt(BUITEN, t.id, doe);
      else if (nu.t.stand === "dicht") throw fout(409, "Dit is al afgesloten. Meld het opnieuw als er nog iets is.");
      else {
        if (!tekst && !(doe === "zeg" && los.length)) return toon(reply.code(400), nu, "Schrijf eerst iets.", tekst);
        // Twee keer op de knop: dezelfde tekst binnen een minuut telt één keer.
        const al = db.prepare("SELECT 1 FROM ticket_regels WHERE ticket_id = ? AND soort = 'antwoord' AND wie IS NULL AND tekst = ? AND tijd > ?").get(t.id, tekst, Date.now() - 6e4);
        if (!al) db.transaction(() => { let r: number; if (doe === "open" && nu.t.stand === "opgelost") { melderZegt(BUITEN, t.id, "open", tekst); r = db.prepare("SELECT MAX(id) FROM ticket_regels WHERE ticket_id = ?").pluck().get(t.id) as number; } else r = zegIets(BUITEN, t.id, tekst, false, Date.now(), !!los.length); if (loketBuiten(l.id).bijlagen) hangBuiten(t, los, r); })();
      }
      await zeker("We konden dit nog niet zeker opslaan. Open de link over een minuut nog eens."); return reply.redirect(`${pad}?klaar=2`, 303);
    } finally { weg(); }
  });
  /** Altijd als download: wat een ander stuurde openen we nooit in de browser van onze eigen cloud. */
  app.get<Verzoek>(`${TICKET_PAD}/:token/bijlage/:id`, quiet, async (req, reply) => {
    const { t } = eigen(req), b = bijlagen(t).find((x) => String(x.id) === req.params.id); if (!b) throw fout(404, "Dit bestand is er niet meer"); if (b.soort === "bestand") return sendContent(req, reply, getFile(b.ding)!, true); return stuur(req, reply, b as never, b.van, "beeld", true);
  });
}
