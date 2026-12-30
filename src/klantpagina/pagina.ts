/**
 * De pagina die je klant opent: /d/klant/<geheim>. Geen scripts en geen account. Alles wat erop staat, komt uit dingen.ts en dus alleen
 * van wat jij klaarzette. Onbekend, verlopen, ingetrokken en uitgezet geven overal hetzelfde antwoord.
 *
 * Open je hem zelf terwijl je bent ingelogd, dan zie je een voorbeeld: dat telt niet mee en er valt niets te beantwoorden.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { tokenFrom, tokenUser } from "../auth.js";
import type { FileRow } from "../bestanden/basis.js";
import { binnen, inhoudAdres, toonDeling } from "../bestanden/linkmap.js";
import { linksOn } from "../bestanden/linksaan.js";
import { ask, esc, html, linkPaginas, linksMag, ontgrendel, sha, size, unlocked, zegIn, type Slot } from "../bestanden/linkslot.js";
import { viewType } from "../bestanden/store.js";
import { gezien, gezienMap, houdtBij, ZEG } from "../bestanden/gezien.js";
import { sendContent } from "../bestanden/stuur.js";
import { stuurMap } from "../bestanden/zip.js";
import { zegBewaard } from "../bewaartermijn/buiten.js";
import { dichtVoor } from "../lekken/labellink.js";
import { exportIcs } from "../calendar/ics.js";
import { utcToWall } from "../calendar/recurrence.js";
import { runtime } from "../cluster/runtime.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { bedrijfVan, klantPdf, makerBij } from "../facturen/index.js";
import { onderdeelAan } from "../gebruik/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { visitorKey } from "../net.js";
import { offerteVoor, offerteVraag } from "../offertes/index.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { streek, taalVan } from "../taal/index.js";
import { voorKlant } from "../tickets/buiten.js";
import { getUser } from "../users.js";
import { stuurPdf } from "../werk/akkoord.js";
import { fail } from "../werk/basis.js";
import { briefjeVoor, briefjeVraag } from "../werk/briefje.js";
import type { KlantRij } from "../werk/klanten.js";
import { opPagina, type Ding } from "./dingen.js";
import { dicht, gekozen, vragenVan, type Pagina, type Soort } from "./opslag.js";

registreerSoort({ id: "werk.klantvraag", onderdeel: "werk", naam: "Vraag van een klant", uitleg: "Als je klant op zijn klantpagina een vraag stelt.", direct: true });

const PAD = "/d/klant", OPEN_VRAGEN = 50, WACHT = 5, IN_BLOK = 10, PER_BLAD = 20, WEG = "Deze link werkt niet (meer). Vraag een nieuwe aan degene die hem stuurde.", MIS = "Dit staat niet (meer) op deze pagina.";
const LIJSTEN = { offerte: ["Offertes", "Alle offertes"], tekenen: ["Ondertekenen", "Alles om te ondertekenen"], factuur: ["Facturen", "Alle facturen"], uren: ["Gewerkte uren", "Alle gewerkte uren"], bestand: ["Bestanden", "Alle bestanden"] } as const;
type Lijst = keyof typeof LIJSTEN;
const schoon = (s: unknown, max: number) => String(s ?? "").replace(/[\0-\x09\x0b-\x1f\x7f]/g, " ").trim().slice(0, max);

type Vraag = { Params: { token: string; id?: string; in?: string; soort?: string }; Querystring: { blad?: string; download?: string; klaar?: string }; Body: { wachtwoord?: string; naam?: string; tekst?: string; website?: string } };
type Verzoek = FastifyRequest<Vraag>;
interface Open { p: Pagina & Slot; k: KlantRij; pad: string; /** Je bekijkt je eigen pagina. */ proef: boolean }

function vind(req: Verzoek): Open {
  checkRateLimit(`klantpagina:${visitorKey(req.ip)}`, 600);
  const { token } = req.params, p = linksOn() && /^[\w-]{43}$/.test(token) ? db.prepare("SELECT * FROM klant_paginas WHERE token_hash = ?").get(sha(token)) as (Pagina & Slot) | undefined : undefined;
  const k = p && p.expires > Date.now() ? db.prepare("SELECT * FROM klanten WHERE id = ? AND user_id = ?").get(p.klant_id, p.user_id) as KlantRij | undefined : undefined;
  if (!p || !k || !linksMag(p.user_id) || getUser(p.user_id)?.status !== "active" || !onderdeelAan("werk", p.user_id)) throw fail(404, WEG);
  return { p, k, pad: `${PAD}/${token}`, proef: tokenUser(tokenFrom(req)) === p.user_id };
}
/** Voor alles onder de voorkant: zit er een wachtwoord op en is dat nog niet ingevuld, dan eerst daarheen. */
const achterSlot = (o: Open, req: Verzoek) => !o.proef && !unlocked(req, o.p);
/** Van wie de pagina is: je bedrijf, of anders je eigen naam. */
const afzender = ({ p, k }: Open) => bedrijfVan(p.user_id, makerBij(p.user_id, k.id)).naam || getUser(p.user_id)!.name;

function opmaak(reply: FastifyReply) {
  const taal = streek(taalVan(reply.request)), dag = (ms: number, tz: string, weekdag = false) => new Date(ms).toLocaleDateString(taal, { ...(weekdag ? { weekday: "long" } : { year: "numeric" }), day: "numeric", month: "long", timeZone: tz });
  return {
    geld: (c: number) => (c / 100).toLocaleString(taal, { style: "currency", currency: "EUR" }), op: (d: string) => dag(Date.parse(`${d}T12:00:00Z`), "UTC"), moment: (ms: number) => dag(ms, "Europe/Amsterdam"),
    wanneer: (d: Ding) => { const s = dag(d.begin!, d.tz!, true); return d.heleDag ? s : `${s}, ${new Date(d.begin!).toLocaleTimeString(taal, { hour: "2-digit", minute: "2-digit", timeZone: d.tz })}`; },
  };
}
const duur = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;

export async function klantpaginaPaginas(app: FastifyInstance) {
  linkPaginas(app);
  // De link zelf is de sleutel en hoort dus niet in het logboek van de server.
  const quiet = { logLevel: "silent" as const }, proeven = new WeakMap<FastifyRequest, string>();
  app.addHook("onSend", async (req, reply, payload) => {
    const klant = proeven.get(req); if (!klant || typeof payload !== "string" || !String(reply.getHeader("content-type")).startsWith("text/html")) return payload;
    const z = zegIn(reply); return payload.replace("<body>", () => `<body><p class="voorbeeld"><span>${z("Zo ziet je klant het.")}</span><a href="/#werk/klant/${klant}/pagina">${z("Terug naar de klant")}</a></p>`);
  });
  const open = (req: Verzoek) => { const o = vind(req); if (o.proef) proeven.set(req, o.k.id); return o; };
  const ding = (o: Open, soort: Soort, id: string) => { if (!gekozen(o.p)[soort].has(id)) throw fail(404, MIS); const d = opPagina(o.p, o.k, [soort])[soort].find((x) => x.id === id); if (!d) throw fail(404, MIS); return d; };
  const eisKlant = (o: Open) => { if (o.proef) throw fail(403, "Dit is een voorbeeld. Alleen je klant kan hier antwoorden."); };
  const terug = (pad: string, z: (s: string) => string) => `<p class="terug"><a href="${pad}">${z("Terug")}</a></p>`;

  /** Eén regel in een lijst. `wacht`: je klant moet er nog iets mee, dan staat de knop erbij. */
  function regel(d: Ding, pad: string, reply: FastifyReply, wacht = false) {
    const z = zegIn(reply), f = opmaak(reply), rij = (href: string, naam: string, sub: string[], knop = "") => `<li>${href ? `<a href="${esc(href)}">` : '<span class="grow">'}<b>${naam}</b><small>${sub.filter(Boolean).join(" · ")}</small>${href ? "</a>" : "</span>"}${knop}</li>`, doe = (href: string, tekst: string, licht = "") => `<a class="knop${licht}" href="${esc(href)}">${z(tekst)}</a>`;
    if (d.soort === "offerte") return rij(`${pad}/offerte/${d.id}`, `${z("Offerte")} ${esc(d.naam)}`, [f.geld(d.bedrag!), d.status === "open" ? z(`Geldig tot en met ${f.op(d.tot!)}`) : z(({ akkoord: "Akkoord", nee: "Afgewezen", verlopen: "Verlopen" } as Record<string, string>)[d.status!])], wacht ? doe(`${pad}/offerte/${d.id}`, "Reageren") : "");
    if (d.soort === "tekenen") return rij(d.adres ?? "", esc(d.naam), [z(({ open: d.adres ? "Nog te ondertekenen" : "Iedereen die tekent, heeft een eigen link gekregen", akkoord: "Door jou ondertekend", klaar: "Door iedereen ondertekend", nee: "Niet ondertekend", verlopen: "Verlopen" } as Record<string, string>)[d.status!])], wacht && d.adres ? doe(d.adres, "Ondertekenen") : "");
    if (d.soort === "factuur") return rij(d.pdf ? `${pad}/factuur/${d.id}/factuur.pdf` : "", `${z(d.status === "credit" ? "Creditfactuur" : "Factuur")} ${esc(d.naam)}`, [f.geld(d.status === "open" ? d.open! : d.bedrag!), d.status === "open" ? (d.tot ? z(`Betalen tot en met ${f.op(d.tot)}`) : z("Nog te betalen")) : d.status === "credit" ? f.op(d.dag!) : z(d.status === "betaald" ? "Betaald" : "Vervallen")], !wacht ? "" : d.adres ? doe(d.adres, "Betalen") : d.pdf ? doe(`${pad}/factuur/${d.id}/factuur.pdf`, "Bekijken", " licht") : "");
    if (d.soort === "uren") return rij(`${pad}/uren/${d.id}`, z(`${duur(d.minuten!)} uur gewerkt`), [`${f.op(d.dag!)} ${z("tot en met")} ${f.op(d.tot!)}`, d.status === "open" ? "" : z(({ akkoord: "Akkoord", nee: "Niet akkoord", verlopen: "Verlopen" } as Record<string, string>)[d.status!])], wacht ? doe(`${pad}/uren/${d.id}`, "Reageren") : "");
    if (d.soort === "bestand") { const naar = `${pad}/bestand/${d.id}`; return d.map ? rij(naar, esc(d.naam), [z("Map")]) : rij(viewType(d.naam) ? inhoudAdres(naar, d.bestand!) : `${inhoudAdres(naar, d.bestand!)}?download=1`, esc(d.naam), [size(d.grootte!)], `<a class="licht" href="${esc(inhoudAdres(naar, d.bestand!))}?download=1">${z("Downloaden")}</a>`); }
    if (d.soort === "vragen") return rij(d.status === "open" ? d.adres! : "", esc(d.naam), [d.status === "open" ? z("Vragenlijst") : z("Deze vragenlijst is gesloten")], d.status === "open" ? doe(d.adres!, "Invullen") : "");
    return rij("", esc(d.naam), [esc(f.wanneer(d)), esc(d.plek)], `<a class="licht" href="${pad}/afspraak/${sha(d.id).slice(0, 24)}/afspraak.ics">${z("In mijn agenda")}</a>`);
  }

  // ───────── De voorkant ─────────
  app.get<Vraag>(`${PAD}/:token`, quiet, async (req, reply) => {
    const o = open(req), { p, k, pad } = o, z = zegIn(reply), f = opmaak(reply); if (achterSlot(o, req)) return ask(reply);
    if (!o.proef && runtime.isLeader() && !dicht()) {
      const nu = Date.now(); db.prepare("UPDATE klant_paginas SET opened=opened+1, last_opened=? WHERE id=?").run(nu, p.id);
      meld(p.user_id, "delen.link", { vertaald: true, titel: vertaalBericht(taalVoor(p.user_id), "Je klantpagina is geopend", { los: true }), tekst: k.naam, link: `werk/klant/${k.id}/pagina`, sleutel: `link:${p.id}:${dagHier(nu)}` });
    }
    const op = opPagina(p, k), wacht = [...op.offerte, ...op.tekenen.filter((d) => d.adres), ...op.uren, ...op.factuur].filter((d) => d.status === "open").sort((a, b) => (a.tot ?? "").localeCompare(b.tot ?? "")), alles = (Object.keys(LIJSTEN) as Lijst[]).reduce((n, s) => n + op[s].length, 0);
    // Wat al bij "Wacht op jou" staat, staat er niet nog een keer onder.
    const boven = new Set(wacht.slice(0, WACHT)), rest = (Object.keys(LIJSTEN) as Lijst[]).map((s) => [s, op[s].filter((d) => !boven.has(d))] as const).filter(([, l]) => l.length);
    const blok = (kop: string, inhoud: string) => (inhoud ? `<section><h2>${z(kop)}</h2>${inhoud}</section>` : ""), lijst = (l: Ding[], w = false) => (l.length ? `<ul>${l.map((d) => regel(d, pad, reply, w)).join("")}</ul>` : "");
    const boeken = p.boeken ? db.prepare("SELECT token FROM boekingspaginas WHERE id = ? AND user_id = ? AND aan = 1").pluck().get(p.boeken, p.user_id) as string | undefined : undefined, vragen = vragenVan(k.id), beantwoord = vragen.filter((v) => v.antwoord).length, tickets = voorKlant(k.id);
    const knop = (href: string, tekst: string) => `<p class="knoppen"><a class="knop licht" href="${href}">${z(tekst)}</a></p>`;
    return html(reply, afzender(o), `<h1>${esc(afzender(o))}</h1><p>${z("Voor")} ${esc(k.naam)}</p>${p.tekst ? `<p class="welkom">${esc(p.tekst)}</p>` : ""}
      ${blok("Wacht op jou", `${lijst(wacht.slice(0, WACHT), true)}${wacht.length > WACHT ? `<p class="klein">${z(wacht.length - WACHT === 1 ? "En nog 1 hieronder." : `En nog ${wacht.length - WACHT} hieronder.`)}</p>` : ""}`)}
      ${blok("Afspraken", `${lijst(op.afspraak.slice(0, 3))}${boeken ? knop(`/d/afspraak/${boeken}`, "Afspraak maken") : ""}`)}
      ${blok("Vragen", `${lijst(op.vragen)}${vragen.length ? `<ul><li><a href="${pad}/vraag"><b>${z("Je vragen")}</b><small>${z(`${beantwoord} van ${vragen.length} beantwoord`)}</small></a></li></ul>` : ""}${p.vragen ? knop(`${pad}/vraag`, "Stel een vraag") : ""}`)}
      ${blok("Meldingen", `${tickets.items.length ? `<ul>${tickets.items.slice(0, IN_BLOK).map((t) => `<li><a href="${t.adres}"><b>${esc(t.titel)}</b><small>${z(t.stand)} · ${f.moment(t.op)}</small></a></li>`).join("")}</ul>` : ""}${tickets.melden.length === 1 ? knop(tickets.melden[0].adres, "Iets melden") : tickets.melden.length ? `<p class="klein">${z("Iets melden bij")}</p><p class="knoppen">${tickets.melden.map((m) => `<a class="knop licht" href="${m.adres}">${esc(m.naam)}</a>`).join("")}</p>` : ""}`)}
      ${rest.map(([s, l]) => `<details${alles <= 6 ? " open" : ""}><summary>${z(LIJSTEN[s][0])}<small>${l.length}</small></summary>${lijst(l.slice(0, IN_BLOK))}${l.length > IN_BLOK ? `<p class="terug"><a href="${pad}/lijst/${s}">${z(LIJSTEN[s][1])}</a></p>` : ""}</details>`).join("")}
      ${alles || op.afspraak.length || op.vragen.length || tickets.items.length ? "" : `<p>${z("Er staat nog niets voor je klaar. Kijk later nog eens.")}</p>`}
      <p class="klein">${z(`Deze pagina werkt tot ${f.moment(p.expires)}. Deel de link niet met anderen.`)}</p>`, "klant");
  });
  app.post<Vraag>(`${PAD}/:token`, { ...quiet, bodyLimit: 4096 }, async (req, reply) => {
    const { p, pad } = open(req); return ontgrendel(req, reply, p, pad) ? reply.redirect(pad, 303) : ask(reply, true);
  });
  app.get<Vraag>(`${PAD}/:token/lijst/:soort`, quiet, async (req, reply) => {
    const o = open(req), { p, k, pad } = o, z = zegIn(reply), soort = req.params.soort as Lijst; if (achterSlot(o, req)) return reply.redirect(pad, 303);
    if (!Object.hasOwn(LIJSTEN, soort)) throw fail(404, MIS);
    const l = opPagina(p, k, [soort])[soort], bladen = Math.max(1, Math.ceil(l.length / PER_BLAD)), blad = Math.min(bladen - 1, Math.max(0, Math.floor(Number(req.query.blad)) || 0)), naar = (n: number, tekst: string) => `<a class="knop licht" href="${pad}/lijst/${soort}?blad=${n}">${z(tekst)}</a>`;
    return html(reply, z(LIJSTEN[soort][0]), `<h1>${z(LIJSTEN[soort][0])}</h1>${l.length ? `<ul>${l.slice(blad * PER_BLAD, (blad + 1) * PER_BLAD).map((d) => regel(d, pad, reply)).join("")}</ul>` : `<p>${z("Hier staat nu niets.")}</p>`}
      ${bladen > 1 ? `<p class="knoppen">${blad ? naar(blad - 1, "Vorige") : ""}${blad < bladen - 1 ? naar(blad + 1, "Volgende") : ""}</p>` : ""}${terug(pad, z)}`, "klant");
  });

  // ───────── Offertes, uren en facturen ─────────
  const offerte = (o: Open, id: string) => { const x = gekozen(o.p).offerte.has(id) && offerteVoor(o.p.user_id, o.k.id, id); if (!x) throw fail(404, MIS); return x; };
  const uren = (o: Open, id: string) => { const x = gekozen(o.p).uren.has(id) && briefjeVoor(o.p.user_id, o.k.id, id); if (!x) throw fail(404, MIS); return x; };
  app.get<Vraag>(`${PAD}/:token/offerte/:id`, quiet, async (req, reply) => { const o = open(req), id = req.params.id!; return achterSlot(o, req) ? reply.redirect(o.pad, 303) : offerteVraag.toon(reply, offerte(o, id), `${o.pad}/offerte/${id}`, o.pad); });
  app.get<Vraag>(`${PAD}/:token/offerte/:id/${offerteVraag.bestand}`, quiet, async (req, reply) => { const o = open(req); return achterSlot(o, req) ? reply.redirect(o.pad, 303) : offerteVraag.pdf(reply, offerte(o, req.params.id!)); });
  app.post<Vraag>(`${PAD}/:token/offerte/:id`, { ...quiet, bodyLimit: 8192 }, async (req, reply) => { const o = open(req), id = req.params.id!; if (achterSlot(o, req)) return reply.redirect(o.pad, 303); eisKlant(o); return offerteVraag.antwoord(req, reply, offerte(o, id), `${o.pad}/offerte/${id}`); });
  app.get<Vraag>(`${PAD}/:token/uren/:id`, quiet, async (req, reply) => { const o = open(req), id = req.params.id!; return achterSlot(o, req) ? reply.redirect(o.pad, 303) : briefjeVraag.toon(reply, uren(o, id), `${o.pad}/uren/${id}`, o.pad); });
  app.get<Vraag>(`${PAD}/:token/uren/:id/${briefjeVraag.bestand}`, quiet, async (req, reply) => { const o = open(req); return achterSlot(o, req) ? reply.redirect(o.pad, 303) : briefjeVraag.pdf(reply, uren(o, req.params.id!)); });
  app.post<Vraag>(`${PAD}/:token/uren/:id`, { ...quiet, bodyLimit: 8192 }, async (req, reply) => { const o = open(req), id = req.params.id!; if (achterSlot(o, req)) return reply.redirect(o.pad, 303); eisKlant(o); return briefjeVraag.antwoord(req, reply, uren(o, id), `${o.pad}/uren/${id}`); });
  app.get<Vraag>(`${PAD}/:token/factuur/:id/factuur.pdf`, quiet, async (req, reply) => {
    const o = open(req), id = req.params.id!; if (achterSlot(o, req)) return reply.redirect(o.pad, 303);
    if (!gekozen(o.p).factuur.has(id)) throw fail(404, MIS);
    const f = await klantPdf(o.p.user_id, o.k.id, id).catch((e: { statusCode?: number }) => { throw e.statusCode === 404 ? fail(404, MIS) : e; }); return stuurPdf(reply, f.pdf, f.naam);
  });

  // ───────── Bestanden en afspraken ─────────
  const bestand = (o: Open, req: Verzoek): FileRow => ding(o, "bestand", req.params.id!).bestand!, deel = (o: Open, req: Verzoek) => `${o.pad}/bestand/${req.params.id}`;
  const map = async (req: Verzoek, reply: FastifyReply) => {
    const o = open(req); if (achterSlot(o, req)) return reply.redirect(o.pad, 303);
    const root = bestand(o, req); return toonDeling(reply, { base: deel(o, req), root, at: req.params.in ? binnen(root, req.params.in, dichtVoor(o.p)) : root, onder: houdtBij(o.p.user_id) ? `<p class="klein">${zegIn(reply)(ZEG)}</p>` : "", terug: o.pad, dicht: dichtVoor(o.p) });
  };
  app.get<Vraag>(`${PAD}/:token/bestand/:id`, quiet, map);
  app.get<Vraag>(`${PAD}/:token/bestand/:id/:in`, quiet, map);
  const zip = async (req: Verzoek, reply: FastifyReply) => {
    checkRateLimit(`deelzip:${visitorKey(req.ip)}`, 30); const o = open(req); if (achterSlot(o, req)) return reply.redirect(o.pad, 303);
    const root = bestand(o, req), at = req.params.in ? binnen(root, req.params.in, dichtVoor(o.p)) : root; if (!at.is_folder) throw fail(404, MIS); if (!o.proef) gezienMap(at, { klant: o.p.id, naam: o.k.naam }, dichtVoor(o.p)); return stuurMap(reply, at, "ziplink", dichtVoor(o.p));
  };
  app.get<Vraag>(`${PAD}/:token/bestand/:id/zip`, quiet, zip);
  app.get<Vraag>(`${PAD}/:token/bestand/:id/:in/zip`, quiet, zip);
  app.get<Vraag>(`${PAD}/:token/bestand/:id/:in/inhoud/*`, quiet, async (req, reply) => {
    const o = open(req); if (achterSlot(o, req)) return reply.redirect(o.pad, 303);
    const f = binnen(bestand(o, req), req.params.in!, dichtVoor(o.p)); if (f.is_folder) throw fail(404, MIS); if (!o.proef) gezien(f, { klant: o.p.id, naam: o.k.naam }, !!req.query.download); return sendContent(req, reply, f, !!req.query.download);
  });
  app.get<Vraag>(`${PAD}/:token/afspraak/:id/afspraak.ics`, quiet, async (req, reply) => {
    const o = open(req); if (achterSlot(o, req)) return reply.redirect(o.pad, 303);
    const e = opPagina(o.p, o.k, ["afspraak"]).afspraak.find((d) => sha(d.id).slice(0, 24) === req.params.id)?.keer; if (!e) throw fail(404, MIS);
    // Alleen wat ook op de pagina staat: niet wat je er zelf bij schreef, en niet je eigen herinnering.
    return reply.type("text/calendar; charset=utf-8").header("Content-Disposition", 'attachment; filename="afspraak.ics"').send(exportIcs([{ ...e, description: null, reminder_min: null }], afzender(o)));
  });

  // ───────── Vragen ─────────
  app.get<Vraag>(`${PAD}/:token/vraag`, quiet, async (req, reply) => {
    const o = open(req), { p, k, pad } = o, z = zegIn(reply), f = opmaak(reply), l = vragenVan(k.id, 30); if (achterSlot(o, req)) return reply.redirect(pad, 303);
    if (!p.vragen && !l.length) throw fail(404, MIS);
    return html(reply, z("Vragen"), `<h1>${z("Vragen")}</h1>${req.query.klaar ? `<p class="goed" role="status">${z("Je vraag is verstuurd. Het antwoord komt op deze pagina te staan; je krijgt er geen mail over.")}</p>` : ""}
      ${p.vragen ? `<form method="post" action="${pad}/vraag"><label>${z("Je naam")}<input name="naam" required maxlength="100" autocomplete="name"></label><label>${z("Je vraag")}<textarea name="tekst" required maxlength="2000" rows="4"></textarea></label><label class="vang" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><button>${z("Versturen")}</button></form>${zegBewaard(o.p.user_id) && `<p class="klein">${z(zegBewaard(o.p.user_id))}</p>`}` : ""}
      ${l.map((v) => `<article><p><b>${esc(v.naam)}</b> <small>${f.moment(v.gemaakt)}</small></p><p class="welkom">${esc(v.tekst)}</p>${v.antwoord ? `<p><b>${esc(afzender(o))}</b> <small>${f.moment(v.beantwoord!)}</small></p><p class="welkom">${esc(v.antwoord)}</p>` : `<p class="klein">${z("Nog geen antwoord.")}</p>`}</article>`).join("")}${terug(pad, z)}`, "klant");
  });
  app.post<Vraag>(`${PAD}/:token/vraag`, { ...quiet, bodyLimit: 16_384 }, async (req, reply) => {
    const o = open(req), { p, k, pad } = o, b = req.body ?? {}, naam = schoon(b.naam, 100).replace(/\s+/g, " "), tekst = schoon(b.tekst, 2000); if (achterSlot(o, req)) return reply.redirect(pad, 303);
    eisKlant(o); if (dicht() || b.website) throw fail(dicht() ? 503 : 400, "Dit is niet gelukt. Probeer het opnieuw."); if (!p.vragen) throw fail(404, MIS);
    if (!naam || !tekst) throw fail(400, "Vul je naam en je vraag in.");
    checkRateLimit(`klantvraag:${visitorKey(req.ip)}`, 10, 3600_000); checkRateLimit(`klantvraag:${p.id}`, 30, 864e5);
    if ((db.prepare("SELECT COUNT(*) FROM klant_vragen WHERE klant_id = ? AND beantwoord IS NULL").pluck().get(k.id) as number) >= OPEN_VRAGEN) throw fail(429, "Er staan al veel vragen open. Wacht even op antwoord.");
    const id = crypto.randomUUID(), nu = Date.now();
    db.transaction(() => {
      db.prepare("INSERT INTO klant_vragen (id,user_id,klant_id,naam,tekst,gemaakt) VALUES (?,?,?,?,?,?)").run(id, p.user_id, k.id, naam, tekst, nu);
      db.prepare("INSERT INTO klant_contact (id,user_id,klant_id,moment,soort,tekst,gemaakt) VALUES (?,?,?,?,'bericht',?,?)").run(crypto.randomUUID(), p.user_id, k.id, nu, `${naam}: ${tekst}`, nu);
    })();
    meld(p.user_id, "werk.klantvraag", { vertaald: true, titel: vertaalBericht(taalVoor(p.user_id), `Vraag van ${k.naam}`, { los: true }), tekst: tekst.slice(0, 200), link: `werk/klant/${k.id}/pagina`, sleutel: `klantvraag:${id}` });
    if (runtime.enabled && !(await runtime.waitDurable())) throw fail(503, "We konden dit nog niet zeker opslaan. Open de link over een minuut nog eens.");
    return reply.redirect(`${pad}/vraag?klaar=1`, 303);
  });
}
