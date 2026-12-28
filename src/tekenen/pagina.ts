/**
 * De pagina voor wie moet ondertekenen: /d/tekenen/<geheim>, zonder account. Je leest de pdf, vult je naam in en tekent. Met een script (web/tekenen.js)
 * staan de bladzijden op de pagina zelf en kun je tekenen met je vinger; zonder script open je de pdf en is je getypte naam je handtekening.
 *
 * Open je hem zelf terwijl je bent ingelogd, dan zie je een voorbeeld: dat telt niet mee en er valt niets te ondertekenen.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { tokenFrom, tokenUser } from "../auth.js";
import { getFile } from "../bestanden/basis.js";
import { linksOn } from "../bestanden/linksaan.js";
import { esc, html, linkPaginas, linksMag, ontgrendel, sha, unlocked, zegIn, type Slot } from "../bestanden/linkslot.js";
import { sendContent } from "../bestanden/stuur.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { visitorKey } from "../net.js";
import { apparaat } from "../security/logboek.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { streek, taalVan } from "../taal/index.js";
import { getUser } from "../users.js";
import { fail } from "../werk/basis.js";
import { afzenderVan, onderteken, weiger } from "./klaar.js";
import { leesTekening } from "./lijnen.js";
import { DEEL, dicht, haal, log, mensenVan, schoon, veldVan, type Mens, type Stuk } from "./opslag.js";

const PAD = "/d/tekenen", WEG = "Deze link werkt niet (meer). Vraag een nieuwe aan degene die hem stuurde.", MAX_CONTROLE = 60e6;
type Vraag = { Params: { token: string }; Querystring: { download?: string }; Body: { wachtwoord?: string; naam?: string; lijnen?: string; gelezen?: string; versie?: string; reden?: string; website?: string } };
type Verzoek = FastifyRequest<Vraag>;
interface Open { m: Mens & Slot; s: Stuk; pad: string; /** Je bekijkt je eigen pagina. */ proef: boolean }

function vind(req: Verzoek): Open {
  checkRateLimit(`tekenen:${visitorKey(req.ip)}`, 600);
  const { token } = req.params, m = linksOn() && /^[\w-]{43}$/.test(token) ? db.prepare("SELECT * FROM teken_mensen WHERE token_hash = ?").get(sha(token)) as (Mens & Slot) | undefined : undefined, s = m && m.expires > Date.now() ? haal(m.stuk_id) : undefined;
  if (!m || !s || s.status === "concept" || s.status === "ingetrokken" || !linksMag(s.user_id) || getUser(s.user_id)?.status !== "active" || !onderdeelAan(DEEL, s.user_id)) throw fail(404, WEG);
  return { m, s, pad: `${PAD}/${token}`, proef: tokenUser(tokenFrom(req)) === s.user_id };
}
const opSlot = (o: Open, req: Verzoek) => !o.proef && !unlocked(req, o.m);

export async function tekenPaginas(app: FastifyInstance) {
  linkPaginas(app);
  // De link zelf is de sleutel en hoort dus niet in het logboek van de server.
  const quiet = { logLevel: "silent" as const }, proeven = new WeakMap<FastifyRequest, string>();
  app.addHook("onSend", async (req, reply, payload) => {
    const stuk = proeven.get(req); if (!stuk || typeof payload !== "string" || !String(reply.getHeader("content-type")).startsWith("text/html")) return payload;
    const z = zegIn(reply); return payload.replace("<body>", () => `<body><p class="voorbeeld"><span>${z("Zo ziet de ander het.")}</span><a href="/#deel/${DEEL}/${stuk}">${z("Terug naar Ondertekenen")}</a></p>`);
  });
  const open = (req: Verzoek) => { const o = vind(req); if (o.proef) proeven.set(req, o.s.id); return o; };
  const moment = (reply: FastifyReply, ms: number, tijd = true) => new Date(ms).toLocaleString(streek(taalVan(reply.request)), { day: "numeric", month: "long", year: "numeric", ...(tijd ? { hour: "2-digit", minute: "2-digit" } : {}), timeZone: "Europe/Amsterdam" });
  const vraagCode = (reply: FastifyReply, mis = false) => { const z = zegIn(reply); return html(reply.code(mis ? 403 : 200), z("Code nodig"), `<h1>${z("Code nodig")}</h1><p>${z("Degene die je deze link stuurde, geeft je ook een code van zes cijfers. Zo weten jullie allebei zeker dat jij het bent.")}</p><form method="post"><label>${z("Code")}<input name="wachtwoord" inputmode="numeric" maxlength="20" required autofocus autocomplete="one-time-code"></label>${mis ? `<p class="fout" role="alert">${z("Deze code klopt niet.")}</p>` : ""}<button>${z("Openen")}</button></form>`); };
  const waard = (z: (s: string) => string) => `<details><summary>${z("Wat is deze handtekening waard?")}</summary><p>${z("Dit is een gewone elektronische handtekening. Voor de meeste afspraken is dat genoeg. Reken erop dat je eraan vastzit, net als bij een handtekening op papier. Lees het stuk dus goed.")}</p><p>${z("Voor sommige dingen is meer nodig, zoals een huis kopen, een testament of privé borg staan. Onderteken die niet op deze manier.")}</p></details>`;

  // ───────── Is een bestand nog hetzelfde? ─────────
  const controle = (reply: FastifyReply, uitslag = "", klas = "") => { const z = zegIn(reply); return html(reply, z("Getekende pdf controleren"), `<h1>${z("Getekende pdf controleren")}</h1><p>${z("Kies een pdf die via deze cloud is ondertekend. Je ziet of er daarna nog iets in is veranderd. We bewaren het bestand niet.")}</p>${uitslag ? `<p class="${klas}" role="status">${uitslag}</p>` : ""}<form method="post" enctype="multipart/form-data"><label>${z("Getekende pdf")}<input type="file" name="bestand" accept="application/pdf,.pdf" required></label><button>${z("Controleren")}</button></form>`); };
  app.get(`${PAD}/controle`, quiet, async (_req, reply) => { if (!linksOn()) throw fail(404, WEG); return controle(reply); });
  app.post(`${PAD}/controle`, quiet, async (req, reply) => {
    if (!linksOn()) throw fail(404, WEG); checkRateLimit(`tekencontrole:${visitorKey(req.ip)}`, 30, 3600_000);
    const z = zegIn(reply), deel = req.isMultipart() ? await req.file({ limits: { fileSize: MAX_CONTROLE, files: 1, fields: 2 } }) : undefined; if (!deel) throw fail(400, "Kies eerst een bestand");
    const h = crypto.createHash("sha256"); for await (const stuk of deel.file) h.update(stuk as Buffer); if (deel.file.truncated) throw fail(413, "Dit bestand is te groot");
    const s = db.prepare("SELECT id, klaar_op FROM teken_stukken WHERE klaar_sha = ? AND status = 'klaar' LIMIT 1").get(h.digest("hex")) as Pick<Stuk, "id" | "klaar_op"> | undefined;
    return s ? controle(reply, z(`Dit bestand is niet veranderd. Het is precies zoals het op ${moment(reply, s.klaar_op!)} door iedereen was ondertekend.`), "goed") : controle(reply, z("Dit bestand kennen we niet. Er is iets in veranderd, het is weggehaald uit deze cloud, of het komt ergens anders vandaan."), "fout");
  });

  // ───────── Lezen en ondertekenen ─────────
  app.get<Vraag>(`${PAD}/:token`, quiet, async (req, reply) => {
    const o = open(req), { m, s, pad } = o, z = zegIn(reply), van = afzenderVan(s), alle = mensenVan(s.id), nog = alle.filter((x) => x.status === "wacht").length; if (opSlot(o, req)) return vraagCode(reply);
    if (!o.proef && runtime.isLeader() && !dicht()) { const nu = Date.now(); db.transaction(() => { db.prepare("UPDATE teken_mensen SET opened=opened+1, first_opened=COALESCE(first_opened, ?), last_opened=? WHERE id=?").run(nu, nu, m.id); if (!m.first_opened) log(s, "geopend", m.naam, nu); })(); }
    const kop = `<h1>${esc(s.titel)}</h1>`, tot = `<p class="klein">${z(`Deze link werkt tot ${moment(reply, m.expires, false)}. Deel hem niet met anderen.`)}</p>`, lees = `<p class="knoppen"><a class="knop licht" href="${pad}/stuk.pdf">${z("Pdf openen")}</a></p>`;
    if (s.status === "klaar") return html(reply, s.titel, `${kop}<p class="goed" role="status">${z("Iedereen heeft ondertekend.")}</p><p>${z("Bewaar de getekende pdf goed. De handtekeningen en het bewijs staan erin.")}</p><p class="knoppen"><a class="knop" href="${pad}/getekend.pdf?download=1">${z("Getekende pdf downloaden")}</a><a class="knop licht" href="${pad}/getekend.pdf">${z("Bekijken")}</a></p><p class="klein">${z("Later nagaan of het bestand niet is veranderd?")} <a href="${PAD}/controle">${z("Getekende pdf controleren")}</a></p>${tot}`);
    if (s.status === "maken") return html(reply, s.titel, `${kop}<p class="goed" role="status">${z("Iedereen heeft ondertekend.")}</p><p>${z("De getekende pdf wordt nu gemaakt. Kijk over een minuut nog eens.")}</p><p class="knoppen"><a class="knop licht" href="${pad}">${z("Opnieuw kijken")}</a></p>${tot}`);
    if (s.status === "nee") return html(reply, s.titel, `${kop}<p>${z(m.status === "nee" ? "Je hebt laten weten dat je dit niet ondertekent." : "Dit gaat niet door: iemand anders wilde niet ondertekenen.")}</p><p>${z("Was dat een vergissing? Neem dan contact op met")} ${esc(van)}.</p>`);
    if (m.status === "getekend") return html(reply, s.titel, `${kop}<p class="goed" role="status">${z(`Je hebt ondertekend op ${moment(reply, m.op!)}.`)}</p><p>${z(nog === 1 ? "Er moet nog één ander tekenen. Daarna haal je hier de getekende pdf op, met dezelfde link." : `Er moeten nog ${nog} anderen tekenen. Daarna haal je hier de getekende pdf op, met dezelfde link.`)} ${z("Je krijgt er geen mail over.")}</p>${lees}${tot}`);
    const v = veldVan(m);
    return html(reply, s.titel, `${kop}<p>${esc(van)} ${z("vraagt je om dit te ondertekenen.")}</p>
      <div id="lezen">${s.bericht ? `<p class="welkom">${esc(s.bericht)}</p>` : ""}<div id="bladen" data-pdf="${pad}/stuk.pdf" data-maten="${esc(s.bladen)}"${v ? ` data-veld="${esc(JSON.stringify(v))}"` : ""} hidden></div>${lees}</div>
      <div id="zetten"><form method="post" action="${pad}/teken" id="teken"><input type="hidden" name="versie" value="${s.sha256}"><input type="hidden" name="lijnen">
        <label>${z("Je naam")}<input name="naam" required maxlength="100" autocomplete="name" value="${esc(m.naam)}"></label>
        <div id="vlak" hidden></div><p class="klein" id="getypt">${z("Je getypte naam is je handtekening.")}</p>
        <label class="kies"><input type="checkbox" name="gelezen" value="ja" required>${z("Ik heb dit gelezen en ik onderteken het.")}</label>
        <label class="vang" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><p class="fout" role="alert" id="mis" hidden></p>
        <p class="knoppen"><button${o.proef ? " disabled" : ""}>${z("Ondertekenen")}</button></p></form>
      <p class="klein">${z("Bij je handtekening bewaren we je naam, de tijd, je ip-adres en wat voor apparaat je gebruikt. Dat komt op een bewijspagina in de pdf, en die krijgt iedereen die tekent.")}</p>
      ${waard(z)}<details><summary>${z("Ik onderteken dit niet")}</summary><form method="post" action="${pad}/nee"><label>${z("Waarom niet? (mag leeg blijven)")}<textarea name="reden" maxlength="500" rows="2"></textarea></label><button class="licht"${o.proef ? " disabled" : ""}>${z("Niet ondertekenen")}</button></form></details></div>${tot}`, "tekenen", "/tekenen.js");
  });
  app.post<Vraag>(`${PAD}/:token`, { ...quiet, bodyLimit: 4096 }, async (req, reply) => { const { m, pad } = open(req); return ontgrendel(req, reply, m, pad) ? reply.redirect(pad, 303) : vraagCode(reply, true); });

  /** Alleen de pdf van dit ene stuk: eerst zoals hij klaarstaat, en als iedereen tekende de getekende versie. */
  const stuur = (welk: "file_id" | "klaar_id") => async (req: Verzoek, reply: FastifyReply) => {
    const o = open(req), { s } = o, id = s[welk], f = id === null ? undefined : getFile(id); if (opSlot(o, req)) return reply.redirect(o.pad, 303);
    if (!f || f.deleted_at || f.user_id !== s.user_id || f.sha256 !== (welk === "file_id" ? s.sha256 : s.klaar_sha)) throw fail(404, "Deze pdf is er niet (meer). Vraag hem aan degene die je de link stuurde.");
    return sendContent(req, reply, f, !!req.query.download);
  };
  app.get<Vraag>(`${PAD}/:token/stuk.pdf`, quiet, stuur("file_id"));
  app.get<Vraag>(`${PAD}/:token/getekend.pdf`, quiet, stuur("klaar_id"));

  /** Wat voor allebei de antwoorden geldt: niet als voorbeeld, niet als de cloud net niets kan opslaan, en niet door een robot. */
  const mag = (o: Open, b: Vraag["Body"], req: Verzoek) => {
    if (o.proef) throw fail(403, "Dit is een voorbeeld. Alleen de ander kan hier ondertekenen."); if (dicht() || !runtime.isLeader()) throw fail(503, "Dit is niet gelukt. Probeer het opnieuw.");
    if (b.website) throw fail(400, "Dit is niet gelukt. Probeer het opnieuw."); checkRateLimit(`tekenen-zet:${visitorKey(req.ip)}`, 20, 3600_000);
  };
  app.post<Vraag>(`${PAD}/:token/teken`, { ...quiet, bodyLimit: 200_000 }, async (req, reply) => {
    const o = open(req), { m, s, pad } = o, b = req.body ?? {}, naam = schoon(b.naam, 100); if (opSlot(o, req)) return reply.redirect(pad, 303); mag(o, b, req);
    if (s.status !== "open" || m.status !== "wacht") return reply.redirect(pad, 303);
    if (b.versie !== s.sha256) throw fail(409, "Dit is net gewijzigd. Open de pagina opnieuw en bekijk het nog eens.");
    if (!naam) throw fail(400, "Vul je naam in."); if (b.gelezen !== "ja") throw fail(400, "Zet eerst het vinkje dat je het hebt gelezen.");
    const tekening = b.lijnen ? leesTekening(b.lijnen) : null; if (b.lijnen && !tekening) throw fail(400, "Dit is te weinig voor een handtekening. Teken hem opnieuw.");
    await onderteken(m, { naam, tekening, ip: req.ip, toestel: apparaat(req.headers["user-agent"]), code: !!m.password_hash }); return reply.redirect(pad, 303);
  });
  app.post<Vraag>(`${PAD}/:token/nee`, { ...quiet, bodyLimit: 8192 }, async (req, reply) => {
    const o = open(req), { m, s, pad } = o, b = req.body ?? {}; if (opSlot(o, req)) return reply.redirect(pad, 303); mag(o, b, req);
    if (s.status === "open" && m.status === "wacht") await weiger(m, schoon(b.reden, 500), req.ip, apparaat(req.headers["user-agent"])); return reply.redirect(pad, 303);
  });
}
