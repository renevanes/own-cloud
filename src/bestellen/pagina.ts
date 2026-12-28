/**
 * Het bestelformulier voor bezoekers, en de pagina waarop iemand ziet hoe het met zijn bestelling staat. Zonder scripts, zonder account, en
 * er gaat nooit een mail uit.
 *
 * Bestellen gaat in twee stappen. Na het invullen rekent de server alles uit en laat hij het totaal zien; pas met de knop daaronder is het
 * besteld. Met dat overzicht gaat een handtekening mee over precies deze inhoud. Zo kan niemand een andere prijs insturen, komt twee keer
 * tikken maar één keer binnen, en merkt een klant het als jij het formulier ondertussen wijzigde.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { tokenFrom, tokenUser } from "../auth.js";
import { publicBase } from "../adres.js";
import { esc, html, linkPaginas, sha, zegIn } from "../bestanden/linkslot.js";
import { runtime } from "../cluster/runtime.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { betaalAdres } from "../facturen/betaaladres.js";
import { facturenVan, klantPdf, pdfMet } from "../facturen/index.js";
import { HEEL, telOp, type Eenheid } from "../facturen/rekenen.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { visitorKey } from "../net.js";
import { offerteVoor, offerteVraag } from "../offertes/index.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { streek, taalVan } from "../taal/index.js";
import { uitFormulier, veld } from "../vragenlijsten/paginas.js";
import { stuurPdf } from "../werk/akkoord.js";
import { fail } from "../werk/basis.js";
import { antwoordTekst, BEDENKTIJD, kaal, leesBestelling, reken, verdacht, type Bestelling, type Inhoud, type Velden } from "./formulier.js";
import { dicht, inhoudVan, mag, magStoppen, mist, plaats, teken, tokenBij, vastVan, zaakGegevens, type Formulier, type Rij, type Vast } from "./opslag.js";

registreerSoort({ id: "werk.bestelling", onderdeel: "werk", naam: "Nieuwe bestelling of aanvraag", uitleg: "Als iemand je bestelformulier invult, of een bestelling herroept. Wat op spam lijkt, meldt je cloud niet.", direct: true });

const PAD = "/d/bestellen", EIGEN = "/d/bestelling", UUR = 3600_000, DAG = 864e5, GELDIG = DAG, WEG = "Deze link werkt niet (meer). Vraag een nieuwe aan degene die hem stuurde.";
const PER: Record<Eenheid, string> = { uur: "per uur", km: "per kilometer", dag: "per dag", maand: "per maand", stuk: "per stuk" };
const GEWOON = ["lever", "naam", "mail", "telefoon", "bedrijf", "straat", "postcode", "plaats", "kenmerk", "opmerking", "begin"];
type Z = (s: string) => string;
type Verzoek = { Params: { token: string }; Body: Velden };
interface Open { f: Formulier; i: Inhoud; pad: string; naam: string; kor: boolean; /** Je bekijkt je eigen formulier. */ proef: boolean; open: boolean }

const versie = (o: Open) => sha(JSON.stringify([o.f.titel, o.f.inhoud, o.kor, o.naam])).slice(0, 16);
/** Een tijdstip met onze handtekening: null als er iets niet klopt. */
const stempel = (f: Formulier, nu = Date.now()) => `${nu}.${teken("begin", f.id, nu)}`;
const leesStempel = (f: Formulier, s = "") => { const ms = Number(s.split(".")[0]); return Number.isSafeInteger(ms) && s === stempel(f, ms) ? ms : null; };
const bewijs = (o: Open, b: Bestelling, nr: string, nu: number) => `${nr}.${nu}.${teken("bewijs", o.f.id, versie(o), nr, nu, b)}`;
function leesBewijs(o: Open, b: Bestelling, s = "", nu = Date.now()): string | null {
  const [nr, ms] = s.split("."); return /^[0-9a-f-]{36}$/.test(nr ?? "") && nu - Number(ms) < GELDIG && s === bewijs(o, b, nr, Number(ms)) ? nr : null;
}

function opmaak(reply: FastifyReply) {
  const taal = streek(taalVan(reply.request));
  return { taal, geld: (c: number) => (c / 100).toLocaleString(taal, { style: "currency", currency: "EUR" }), aantal: (n: number) => (n / HEEL).toLocaleString(taal), moment: (ms: number) => new Date(ms).toLocaleString(taal, { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" }) };
}
/** De opmaak in web/deel.css. */
const KLAS = ["klant", "vragen", "bestel"].join(" ");
const vang = '<label class="vang" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>';
const mis = (tekst: string, z: Z) => (tekst ? `<p class="fout" role="alert">${esc(z(tekst))}</p>` : "");

/** Bij wie je koopt. Dat moet een klant kunnen zien voordat hij bestelt. */
function verkoper(f: Pick<Formulier, "user_id" | "maker">, z: Z) {
  const b = zaakGegevens(f), regel = (kop: string, s: string) => (s ? `${z(kop)} ${esc(s)}` : "");
  return `<p class="klein verkoper"><b>${esc(b.naam)}</b>${[[b.straat, `${b.postcode} ${b.plaats}`.trim()].filter(Boolean).map(esc).join(", "), regel("KVK", b.kvk), b.kor ? "" : regel("Btw-nummer", b.btw), b.mail && `<a href="mailto:${esc(b.mail)}">${esc(b.mail)}</a>`, b.telefoon && `<a href="tel:${esc(b.telefoon.replace(/[^\d+]/g, ""))}">${esc(b.telefoon)}</a>`].filter(Boolean).map((s) => `<br>${s}`).join("")}</p>`;
}
type Som = Pick<Vast, "regels" | "totaal" | "open" | "kor" | "wie" | "lever">;
/** Wat iemand koos en wat het kost. Voor een consument staat het bedrag met btw voorop. */
function overzicht(v: Som, z: Z, f: ReturnType<typeof opmaak>) {
  const met = v.wie === "iedereen", rij = (r: Som["regels"][number]) => `<li><span class="grow"><b>${esc(r.tekst)}</b>${r.tekst === v.lever ? "" : `<small>${f.aantal(r.aantal)} × ${r.open ? z("prijs op aanvraag") : `${f.geld(r.met ?? r.prijs)} ${z(PER[r.eenheid])}`}</small>`}</span><span class="bedrag">${r.open ? "" : f.geld(Math.round(((r.met ?? r.prijs) * r.aantal) / HEEL))}</span></li>`;
  const { excl, btw, incl } = v.totaal, som = (kop: string, c: number, vet = false) => `<div${vet ? ' class="vet"' : ""}><dt>${z(kop)}</dt><dd>${f.geld(c)}</dd></div>`;
  if (!v.regels.length) return "";
  const totaal = v.open && !incl ? "" : `<dl class="som">${v.kor ? som("Totaal", incl, true) : met ? `${som("Totaal met btw", incl, true)}${btw ? som("Waarvan btw", btw) : ""}` : `${som("Totaal zonder btw", excl)}${som("Btw", btw)}${som("Totaal", incl, true)}`}</dl>`;
  return `<ul class="gekozen">${v.regels.map(rij).join("")}</ul>${totaal}${v.open && incl ? `<p class="klein">${z("Hier komt bij waar nog geen prijs bij staat.")}</p>` : ""}`;
}
/** Wat iemand over zichzelf invulde. */
function gegevens(v: Vast, naam: string, mail: string, z: Z, taal: string) {
  const rij = (kop: string, waarde: string, zelf = false) => (waarde ? `<div><dt>${zelf ? esc(kop) : z(kop)}</dt><dd>${esc(waarde).replace(/\n/g, "<br>")}</dd></div>` : "");
  return `<dl class="gegevens">${rij("Naam", naam)}${rij("Bedrijf", v.bedrijf)}${rij("Mailadres", mail)}${rij("Telefoon", v.telefoon)}${rij("Adres", v.straat && `${v.straat}\n${v.postcode} ${v.plaats}`)}${rij("Levering", v.lever)}${rij("Je eigen kenmerk", v.kenmerk)}${v.vragen.map((q, n) => rij(q.tekst, antwoordTekst(q, v.antwoorden[n], taal), true)).join("")}${rij("Opmerking", v.opmerking)}</dl>`;
}
/** Wat een consument over zijn bedenktijd moet weten. */
const bedenktijd = (v: Pick<Vast, "wie" | "bedenktijd">, soort: Inhoud["soort"]) => (soort !== "bestelling" || v.wie !== "iedereen" ? "" : v.bedenktijd ? `Je hebt ${BEDENKTIJD} dagen bedenktijd nadat je alles hebt gekregen. Herroepen kan op de pagina van je bestelling, zonder reden.` : "Op deze bestelling is geen bedenktijd, omdat het op maat gemaakt is, snel bederft of op een vaste dag plaatsvindt.");

export function maakVast(i: Inhoud, b: Bestelling, kor: boolean, taal: "nl" | "en"): Vast {
  const { aantallen: _, lever, naam: _n, mail: _m, ...rest } = b, l = lever === null ? undefined : i.leveren[lever];
  return { ...rest, ...reken(i, b, kor), kor, lever: l?.naam ?? "", adres: !!l?.adres, vragen: i.vragen, wie: i.wie, bedenktijd: i.bedenktijd, voorwaarden: i.voorwaarden, daarna: i.daarna, taal };
}
/** De bestelling als pdf, om te bewaren. */
export function bestelPdf(r: Rij, adres = "") {
  const v = vastVan(r), z: Z = (s) => vertaalBericht(v.taal, s, { los: true }), b = zaakGegevens(r), op = (ms: number) => new Date(ms).toLocaleString(streek(v.taal), { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" });
  const tekst = [`${z("Besteld op")} ${op(r.gemaakt)}`, v.lever && `${z("Levering")}: ${v.lever}`, v.kenmerk && `${z("Je eigen kenmerk")}: ${v.kenmerk}`, ...v.vragen.map((q, n) => { const a = antwoordTekst(q, v.antwoorden[n], streek(v.taal)); return a && `${q.tekst}: ${a}`; }), v.opmerking && `${z("Opmerking")}: ${v.opmerking}`,
    r.herroepen ? `${z("Herroepen op")} ${op(r.herroepen)}${r.herroep_tekst ? `: ${r.herroep_tekst}` : ""}` : z(bedenktijd(v, r.soort)), adres && !r.herroepen ? `${z("Je bestelling")}: ${adres}` : "", v.voorwaarden && `${z("Voorwaarden")}\n${v.voorwaarden}`].filter(Boolean).join("\n\n");
  return pdfMet({ soort: "bestelling", nummer: r.nummer, datum: dagHier(r.gemaakt), vervalt: dagHier(r.gemaakt), van: null, tot: null, kenmerk: "", tekst, taal: v.taal, regels: kaal(v.regels), bedrijf: { ...b, kor: v.kor }, aan: { naam: v.bedrijf || r.naam, tav: v.bedrijf ? r.naam : "", straat: v.straat, postcode: v.postcode, plaats: v.plaats, land: b.land, mail: r.mail, kvk: "", btw: "", nummer: "" }, creditVan: null, definitief: null }, r.maker);
}

export async function bestelPaginas(app: FastifyInstance) {
  linkPaginas(app);
  // De link van een bestelling is de sleutel en hoort dus niet in het logboek van de server.
  const quiet = { logLevel: "silent" as const }, proeven = new WeakMap<FastifyRequest, string>();
  app.addHook("onSend", async (req, reply, payload) => {
    const naar = proeven.get(req); if (!naar || typeof payload !== "string" || !String(reply.getHeader("content-type")).startsWith("text/html")) return payload;
    const z = zegIn(reply); return payload.replace("<body>", () => `<body><p class="voorbeeld"><span>${z("Zo ziet je klant het.")}</span><a href="/#werk/${naar}">${z("Terug naar Werk")}</a></p>`);
  });

  // ───────── Het formulier ─────────
  const vind = (req: FastifyRequest<Verzoek>): Open => {
    checkRateLimit(`bestellen:${visitorKey(req.ip)}`, 300);
    const f = /^[\w-]{22}$/.test(req.params.token) ? db.prepare("SELECT * FROM bestelformulieren WHERE token = ?").get(req.params.token) as Formulier | undefined : undefined; if (!f || !mag(f.user_id)) throw fail(404, WEG);
    const b = zaakGegevens(f), proef = tokenUser(tokenFrom(req)) === f.user_id; if (proef) proeven.set(req, `bestelformulier/${f.id}`);
    return { f, i: inhoudVan(f), pad: `${PAD}/${f.token}`, naam: b.naam, kor: b.kor, proef, open: proef || (!!f.aan && !mist(f).length) };
  };
  const kop = (o: Open) => `<h1>${esc(o.f.titel)}</h1><p>${esc(o.naam)}</p>`;
  const gesloten = (reply: FastifyReply, o: Open) => { const z = zegIn(reply); return html(reply, o.f.titel, `${kop(o)}<p>${z("Dit formulier is nu gesloten. Neem gerust contact op als je iets wilt vragen.")}</p>`, "klant"); };

  function formulier(reply: FastifyReply, o: Open, b: Velden = {}, melding = "") {
    const { i, f, kor } = o, z = zegIn(reply), g = opmaak(reply), koop = i.soort === "bestelling", bedrijven = i.wie === "bedrijven", eerste = !Object.keys(b).length, mogelijk = i.dingen.filter((d) => !d.op);
    const optie = (moet: boolean) => (moet ? "" : ` <small>${z("(mag leeg blijven)")}</small>`);
    const invoer = (naam: string, tekst: string, max: number, auto: string, moet: boolean, soort = "", stil = false) => `<label class="vraag"><span>${z(tekst)}${optie(moet || stil)}</span><input name="${naam}" ${soort} maxlength="${max}" autocomplete="${auto}"${moet ? " required" : ""} value="${esc(b[naam] ?? "")}"></label>`;
    const ding = (d: Inhoud["dingen"][number]) => {
      const nu = b[`n_${d.id}`] ?? (eerste && mogelijk.length === 1 && koop ? "1" : ""), prijs = d.prijs === null ? z("Prijs op aanvraag") : d.prijs ? `${g.geld(d.prijs)} ${z(PER[d.eenheid])}` : z("Gratis"), tekst = `<span class="grow"><b>${esc(d.naam)}</b>${d.uitleg ? `<small>${esc(d.uitleg)}</small>` : ""}<small class="prijs">${prijs}</small></span>`;
      if (d.op) return `<li class="op">${tekst}<small>${z("Even niet te krijgen")}</small></li>`;
      return `<li><label>${tekst}${d.max === 1 ? `<input type="checkbox" name="n_${d.id}" value="1"${nu === "1" ? " checked" : ""}>` : `<input type="number" inputmode="numeric" name="n_${d.id}" min="0" max="${d.max}" step="1" value="${esc(nu)}">`}</label></li>`;
    };
    const lever = i.leveren.length < 2 ? (i.leveren[0] ? `<p><b>${esc(i.leveren[0].naam)}</b>${i.leveren[0].prijs ? `, ${g.geld(i.leveren[0].prijs)}` : ""}</p>` : "") : `<fieldset><legend>${z("Hoe wil je het krijgen?")}</legend>${i.leveren.map((l, n) => `<label class="kies"><input type="radio" name="lever" value="${n}"${b.lever === String(n) ? " checked" : ""} required><span>${esc(l.naam)}${l.prijs ? `, ${g.geld(l.prijs)}` : ""}</span></label>`).join("")}</fieldset>`;
    const moetAdres = i.velden.adres === "moet" || (i.leveren.length === 1 && i.leveren[0].adres), adres = i.velden.adres !== "niet" || i.leveren.some((l) => l.adres), soms = !moetAdres && i.leveren.some((l) => l.adres);
    return html(reply, f.titel, `${kop(o)}${i.uitleg ? `<p class="toelichting">${esc(i.uitleg)}</p>` : ""}${mis(melding, z)}
      <form method="post" action="${o.pad}"><input type="hidden" name="begin" value="${esc(leesStempel(f, b.begin) ? b.begin : stempel(f))}">
      ${i.dingen.length ? `<fieldset class="dingen"><legend>${z(koop ? "Wat wil je bestellen?" : "Waar gaat het om?")}</legend>${mogelijk.some((d) => d.max > 1) ? `<p class="klein">${z("Vul in hoeveel je er wilt.")}</p>` : ""}<ul>${i.dingen.map(ding).join("")}</ul>${kor || !i.dingen.some((d) => d.prijs) ? "" : `<p class="klein">${z(bedrijven ? "Alle prijzen zijn zonder btw." : "Alle prijzen zijn met btw.")}</p>`}</fieldset>` : ""}
      ${lever}${i.vragen.map((v, n) => veld(v, n, b, z)).join("")}
      ${invoer("naam", "Je naam", 100, "name", true)}${bedrijven || i.velden.bedrijf !== "niet" ? invoer("bedrijf", "Je bedrijf", 120, "organization", bedrijven || i.velden.bedrijf === "moet") : ""}${invoer("mail", "Je mailadres", 200, "email", true, 'type="email"')}${i.velden.telefoon === "niet" ? "" : invoer("telefoon", "Je telefoonnummer", 40, "tel", i.velden.telefoon === "moet", 'type="tel"')}
      ${adres ? `${soms ? `<p class="klein">${z("Je adres hebben we alleen nodig als we iets bij je bezorgen.")}</p>` : ""}${invoer("straat", "Straat en huisnummer", 150, "street-address", moetAdres, "", soms)}<div class="naast">${invoer("postcode", "Postcode", 12, "postal-code", moetAdres, "", true)}${invoer("plaats", "Plaatsnaam", 80, "address-level2", moetAdres, "", true)}</div>` : ""}${bedrijven ? invoer("kenmerk", "Je eigen kenmerk", 100, "off", false) : ""}
      <label class="vraag"><span>${z("Opmerking")}${optie(false)}</span><textarea name="opmerking" rows="3" maxlength="2000">${esc(b.opmerking ?? "")}</textarea></label>${vang}
      <button name="stap" value="controle">${z("Verder")}</button></form>
      <p class="klein">${z(koop ? "Je ziet eerst een overzicht. Daarna bestel je pas." : "Je ziet eerst een overzicht. Daarna verstuur je het pas.")}</p>${koop ? verkoper(f, z) : ""}`, KLAS);
  }

  /** Alles nog eens op een rij, met de knop waarmee iemand echt bestelt. */
  function controle(reply: FastifyReply, o: Open, b: Velden, x: Bestelling, melding = "") {
    const { i, f } = o, z = zegIn(reply), g = opmaak(reply), koop = i.soort === "bestelling", v = maakVast(i, x, o.kor, taalVan(reply.request) === "en" ? "en" : "nl"), begin = leesStempel(f, b.begin) ? b.begin! : stempel(f);
    const namen = [...GEWOON, ...i.dingen.map((d) => `n_${d.id}`), ...i.vragen.flatMap((q, n) => (q.opties && q.soort === "meer" ? q.opties.map((_, k) => `v${n}_${k}`) : [`v${n}`]))];
    const knop = !koop ? "Aanvraag versturen" : v.totaal.incl ? "Bestellen met betalingsverplichting" : "Bestelling plaatsen", extra = bedenktijd(v, i.soort);
    return html(reply, f.titel, `<h1>${z(koop ? "Klopt je bestelling?" : "Klopt je aanvraag?")}</h1><p>${esc(o.naam)}</p>${mis(melding, z)}${overzicht(v, z, g)}${gegevens(v, x.naam, x.mail, z, g.taal)}
      <form method="post" action="${o.pad}">${namen.flatMap((n) => { const w = n === "begin" ? begin : b[n]; return w ? [`<input type="hidden" name="${n}" value="${esc(w)}">`] : []; }).join("")}<input type="hidden" name="bewijs" value="${bewijs(o, x, crypto.randomUUID(), Date.now())}">
      <p>${i.daarna ? esc(i.daarna) : z(koop ? "Je betaalt pas als je de factuur krijgt." : "Dit is nog geen bestelling. Je krijgt eerst een voorstel.")}</p>${extra ? `<p class="klein">${z(extra)}</p>` : ""}
      ${i.voorwaarden ? `<details><summary>${z("Voorwaarden")}</summary><p class="tekst">${esc(i.voorwaarden)}</p></details><label class="kies"><input type="checkbox" name="akkoord" value="1" required><span>${z("Ik ga akkoord met de voorwaarden")}</span></label>` : ""}${vang}
      <p class="knoppen"><button name="stap" value="plaats">${z(knop)}</button><button name="stap" value="terug" class="licht" formnovalidate>${z("Wijzigen")}</button></p></form>${koop ? verkoper(f, z) : ""}`, KLAS);
  }

  app.get<Verzoek>(`${PAD}/:token`, quiet, async (req, reply) => { const o = vind(req); return o.open ? formulier(reply, o) : gesloten(reply, o); });
  app.post<Verzoek>(`${PAD}/:token`, { ...quiet, bodyLimit: 256 * 1024 }, async (req, reply) => {
    const o = vind(req), { f, i } = o, b = req.body ?? {}, waarom = dicht(); if (!o.open) return gesloten(reply, o);
    if (waarom) throw fail(503, waarom);
    if (b.website) throw fail(400, "Dit is niet gelukt. Probeer het opnieuw.");
    if (b.stap === "terug") return formulier(reply, o, b);
    checkRateLimit(`bestelcontrole:${visitorKey(req.ip)}`, 60, UUR);
    let x: Bestelling;
    try { x = leesBestelling(i, b, uitFormulier(i.vragen, b)); } catch (e) { const { statusCode, message } = e as Error & { statusCode?: number }; if (statusCode !== 400) throw e; return formulier(reply.code(400), o, b, message); } // wat er al stond blijft staan
    if (b.stap !== "plaats") return controle(reply, o, b, x);
    const nr = leesBewijs(o, x, b.bewijs); if (!nr) return controle(reply.code(409), o, b, x, "Er is ondertussen iets gewijzigd. Kijk het nog eens na.");
    if (i.voorwaarden && !b.akkoord) return controle(reply.code(400), o, b, x, "Vink aan dat je akkoord gaat met de voorwaarden");
    const z = zegIn(reply);
    if (o.proef) return html(reply, f.titel, `<h1>${z("Tot hier ziet je klant het zo")}</h1><p>${z("Dit was een proef: er is niets besteld. Je klant krijgt nu een eigen pagina waarop hij ziet hoe het ervoor staat.")}</p><p class="knoppen"><a class="knop licht" href="${o.pad}">${z("Opnieuw")}</a></p>`, "klant");
    if (!db.prepare("SELECT 1 FROM bestellingen WHERE id = ?").get(nr)) {
      checkRateLimit(`bestelling:${visitorKey(req.ip)}`, 5, UUR);
      const begin = leesStempel(f, b.begin), spam = verdacht(x, begin === null ? 0 : Date.now() - begin), v = maakVast(i, x, o.kor, taalVan(req) === "en" ? "en" : "nl"), r = plaats(f, nr, x, v, i.soort, i.perDag, spam), taal = taalVoor(f.user_id);
      if (!spam) meld(f.user_id, "werk.bestelling", { titel: vertaalBericht(taal, i.soort === "aanvraag" ? "Er is een aanvraag binnen" : "Er is een bestelling binnen", { los: true }), tekst: [r.naam, r.nummer, r.incl ? (r.incl / 100).toLocaleString(streek(taal), { style: "currency", currency: "EUR" }) : ""].filter(Boolean).join(", "), vertaald: true, link: `werk/bestelling/${r.id}`, sleutel: `bestelling:${r.id}` });
    }
    // Pas 'gelukt' zeggen als er een tweede kopie van is. Nog eens insturen kan altijd: het komt er nooit dubbel in.
    if (runtime.enabled && !(await runtime.waitDurable())) throw fail(503, "We konden dit nog niet zeker opslaan. Ververs deze pagina over een minuut. Je bestelling komt er nooit dubbel in.");
    return reply.redirect(`${EIGEN}/${tokenBij(nr)}`, 303);
  });

  // ───────── Hoe het ervoor staat ─────────
  interface Eigen { r: Rij; v: Vast; pad: string; proef: boolean }
  const eigen = (req: FastifyRequest<Verzoek>): Eigen => {
    checkRateLimit(`bestellen:${visitorKey(req.ip)}`, 300);
    const r = /^[\w-]{43}$/.test(req.params.token) ? db.prepare("SELECT * FROM bestellingen WHERE token_hash = ?").get(sha(req.params.token)) as Rij | undefined : undefined;
    if (!r || !mag(r.user_id) || r.gewijzigd < Date.now() - 2 * 365 * DAG) throw fail(404, WEG);
    const proef = tokenUser(tokenFrom(req)) === r.user_id; if (proef) proeven.set(req, `bestelling/${r.id}`);
    return { r, v: vastVan(r), pad: `${EIGEN}/${req.params.token}`, proef };
  };
  const eisKlant = (e: Eigen) => { if (e.proef) throw fail(403, "Dit is een voorbeeld. Alleen je klant kan hier antwoorden."); };
  /** De offerte en de factuur, als je die hier laat zien. Een factuur die je van de offerte maakte, hoort er ook bij. */
  const offerteBij = (r: Rij) => (r.toon && r.klant_id && r.offerte_id ? offerteVoor(r.user_id, r.klant_id, r.offerte_id) : undefined);
  const factuurBij = (r: Rij) => { const id = r.factuur_id ?? (r.offerte_id ? db.prepare("SELECT factuur_id FROM offertes WHERE id = ? AND user_id = ?").pluck().get(r.offerte_id, r.user_id) as string | null | undefined : null); return r.toon && r.klant_id && id ? facturenVan(r.user_id, r.klant_id).find((x) => x.id === id) : undefined; };
  const STAND: Record<Inhoud["soort"], Record<Rij["status"], string>> = {
    bestelling: { verdacht: "Je bestelling is binnen", nieuw: "Je bestelling is binnen", bezig: "Je bestelling is aangenomen", klaar: "Je bestelling is klaar", nee: "Je bestelling gaat niet door", herroepen: "Je hebt je bestelling herroepen", terug: "Je hebt je bestelling herroepen" },
    aanvraag: { verdacht: "Je aanvraag is binnen", nieuw: "Je aanvraag is binnen", bezig: "Er wordt aan je aanvraag gewerkt", klaar: "Je aanvraag is klaar", nee: "Je aanvraag gaat niet door", herroepen: "Je hebt je aanvraag ingetrokken", terug: "Je hebt je aanvraag ingetrokken" },
  };
  app.get<Verzoek>(`${EIGEN}/:token`, quiet, async (req, reply) => {
    const e = eigen(req), { r, v, pad } = e, z = zegIn(reply), g = opmaak(reply), koop = r.soort === "bestelling", o = offerteBij(r), f = factuurBij(r), betaal = f ? betaalAdres(f.id, f.open) : "", extra = ["nee", "herroepen", "terug"].includes(r.status) ? "" : bedenktijd(v, r.soort);
    const rij = (naam: string, sub: string, href: string, knop = "", naar = href) => `<li><a href="${esc(href)}"><b>${naam}</b><small>${sub}</small></a>${knop ? `<a class="knop" href="${esc(naar)}">${z(knop)}</a>` : ""}</li>`;
    const stukken = [o ? rij(`${z("Offerte")} ${esc(o.titel)}`, z(o.status === "akkoord" ? "Akkoord" : o.status === "nee" ? "Afgewezen" : o.verlopen ? "Verlopen" : "Wacht op je antwoord"), `${pad}/offerte`, o.status === "open" && !o.verlopen ? "Reageren" : "") : "", f ? rij(`${z("Factuur")} ${esc(f.nummer)}`, `${g.geld(f.open > 0 ? f.open : f.incl)} · ${z(f.open > 0 ? "Nog te betalen" : f.betaald <= 0 && f.gecrediteerd > 0 ? "Vervallen" : "Betaald")}`, `${pad}/factuur.pdf`, betaal ? "Betalen" : "", betaal) : ""].filter(Boolean);
    const nieuw = ["nieuw", "verdacht"].includes(r.status), bewaar = `<b>${z("Bewaar deze pagina.")}</b> ${z("Je krijgt geen mail. Hier zie je hoe het ervoor staat.")}`;
    return html(reply, r.nummer, `<h1>${z(STAND[r.soort][r.status])}</h1><p>${esc(zaakGegevens(r).naam)}<br>${z("Nummer")} ${esc(r.nummer)}, ${g.moment(r.gemaakt)}</p>
      ${r.herroepen ? `<p><b>${z(koop ? "Herroepen op" : "Ingetrokken op")} ${g.moment(r.herroepen)}</b>${r.herroep_tekst ? `<br>${esc(r.herroep_tekst)}` : ""}</p>` : ""}${r.bericht ? `<p class="welkom">${esc(r.bericht)}</p>` : v.daarna && nieuw ? `<p>${esc(v.daarna)}</p>` : ""}
      ${nieuw ? `<p class="goed">${bewaar}</p>` : ""}${stukken.length ? `<ul>${stukken.join("")}</ul>` : ""}${overzicht(v, z, g)}<details><summary>${z("Je gegevens")}</summary>${gegevens(v, r.naam, r.mail, z, g.taal)}</details>
      ${nieuw ? "" : `<p>${bewaar}</p>`}${extra ? `<p class="klein">${z(extra)}</p>` : ""}
      <p class="knoppen">${koop ? `<a class="knop" href="${pad}/bestelling.pdf">${z("Bewaren als pdf")}</a>` : ""}${magStoppen(r, BEDENKTIJD) ? `<a class="knop licht" href="${pad}/herroepen">${z(koop ? "Bestelling herroepen" : "Aanvraag intrekken")}</a>` : ""}</p>${verkoper(r, z)}`, KLAS);
  });
  app.get<Verzoek>(`${EIGEN}/:token/bestelling.pdf`, quiet, async (req, reply) => { const { r, pad } = eigen(req); if (r.soort !== "bestelling") throw fail(404, WEG); return stuurPdf(reply, bestelPdf(r, `${publicBase(req)}${pad}`), r.nummer, true); });
  app.get<Verzoek>(`${EIGEN}/:token/factuur.pdf`, quiet, async (req, reply) => { const { r } = eigen(req), f = factuurBij(r); if (!f) throw fail(404, WEG); const { naam, pdf } = await klantPdf(r.user_id, r.klant_id!, f.id); return stuurPdf(reply, pdf, naam); });
  const offerte = (e: Eigen) => { const x = offerteBij(e.r); if (!x) throw fail(404, WEG); return x; };
  app.get<Verzoek>(`${EIGEN}/:token/offerte`, quiet, async (req, reply) => { const e = eigen(req); return offerteVraag.toon(reply, offerte(e), `${e.pad}/offerte`, e.pad); });
  app.get<Verzoek>(`${EIGEN}/:token/offerte/${offerteVraag.bestand}`, quiet, async (req, reply) => offerteVraag.pdf(reply, offerte(eigen(req))));
  app.post<Verzoek>(`${EIGEN}/:token/offerte`, { ...quiet, bodyLimit: 8192 }, async (req, reply) => { const e = eigen(req), x = offerte(e); eisKlant(e); return offerteVraag.antwoord(req, reply, x, `${e.pad}/offerte`); });

  // ───────── Herroepen ─────────
  const stopbaar = (e: Eigen) => { if (!magStoppen(e.r, BEDENKTIJD)) throw fail(409, e.r.herroepen ? "Dit is al gedaan. Kijk op de pagina van je bestelling." : "Dit kan hier niet meer. Neem contact op met degene bij wie je bestelde."); };
  app.get<Verzoek>(`${EIGEN}/:token/herroepen`, quiet, async (req, reply) => {
    const e = eigen(req), { r, v, pad } = e, z = zegIn(reply), koop = r.soort === "bestelling"; stopbaar(e);
    return html(reply, r.nummer, `<h1>${z(koop ? "Bestelling herroepen" : "Aanvraag intrekken")}</h1><p>${z("Nummer")} ${esc(r.nummer)}, ${z("op naam van")} ${esc(r.naam)}</p>${overzicht(v, z, opmaak(reply))}
      <form method="post" action="${pad}/herroepen"><label class="vraag"><span>${z(koop ? "Wil je maar een deel herroepen? Schrijf dan wat." : "Wil je er iets bij schrijven?")} <small>${z("(mag leeg blijven)")}</small></span><textarea name="opmerking" rows="3" maxlength="1000"></textarea></label>${vang}
      ${koop ? `<p class="klein">${z(`Je hoeft geen reden te geven. Heb je al iets gekregen, stuur het dan binnen ${BEDENKTIJD} dagen terug.`)}</p>` : ""}<p class="knoppen"><button>${z(koop ? "Herroeping bevestigen" : "Ja, intrekken")}</button><a class="knop licht" href="${pad}">${z("Terug")}</a></p></form>`, KLAS);
  });
  app.post<Verzoek>(`${EIGEN}/:token/herroepen`, { ...quiet, bodyLimit: 16_384 }, async (req, reply) => {
    const e = eigen(req), { r, pad } = e, b = req.body ?? {}, nu = Date.now(), waarom = dicht(); if (waarom) throw fail(503, waarom); eisKlant(e);
    if (b.website) throw fail(400, "Dit is niet gelukt. Probeer het opnieuw.");
    if (!r.herroepen) {
      stopbaar(e); const spam = r.status === "verdacht";
      // Wat op spam leek en weer weg mag, hoeft de eigenaar niet meer te zien.
      db.prepare("UPDATE bestellingen SET status = ?, herroepen = ?, herroep_tekst = ?, gewijzigd = ? WHERE id = ? AND herroepen IS NULL").run(spam ? "terug" : "herroepen", nu, String(b.opmerking ?? "").replace(/[\0-\x09\x0b-\x1f\x7f]/g, " ").trim().slice(0, 1000), nu, r.id);
      const taal = taalVoor(r.user_id); if (!spam) meld(r.user_id, "werk.bestelling", { titel: vertaalBericht(taal, r.soort === "aanvraag" ? "Een aanvraag is ingetrokken" : "Een bestelling is herroepen", { los: true }), tekst: `${r.naam}, ${r.nummer}`, vertaald: true, link: `werk/bestelling/${r.id}`, sleutel: `herroepen:${r.id}` });
      if (runtime.enabled && !(await runtime.waitDurable())) throw fail(503, "We konden dit nog niet zeker opslaan. Open de link over een minuut nog eens.");
    }
    return reply.redirect(pad, 303);
  });
}
