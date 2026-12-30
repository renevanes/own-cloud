import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";
import { phoneScreen } from "./fold.js";
import { melding } from "./melding.js";
import { zonderToetsenbord } from "./ruimte.js";
import { jira, maandstaat } from "/shared/serviceuren.js";
import { dagTekst, dagVan } from "./taken.js";
import { createFacturen } from "./facturen.js";
import { createGeld } from "./geld.js";
import { createInkoop } from "./inkoop.js";
import { createOffertes } from "./offertes.js";
import { createBestellingen } from "./bestellingen.js";
import { createKlantpagina } from "./klantpagina.js";
import { createMijnWeek } from "./mijnweek.js";
import { createInlezen } from "./klantlijst.js";
import { createWerksamen } from "./werksamen.js";
import { createWerkuren, UREN_SOORT } from "./werkuren.js";
import { euro, kilometers, leesDuur, leesEuro, uurTekst } from "/shared/werkgetallen.js";
import { naastElkaar } from "/shared/naastelkaar.js";
import { schermHoogte } from "/shared/schermhoogte.js";
import { plat } from "/shared/plat.js";

const DELEN = { overzicht: "Overzicht", klanten: "Klanten", uren: "Uren", ritten: "Ritten", facturen: "Facturen" };
const HOE = { bellen: ["Gebeld", "telefoon"], bezoek: ["Bezoek", "plek"], bericht: ["Bericht", "bericht"], anders: ["Anders", "persoon"] };
const STATUS = { nieuw: "Nog geen klant", actief: "Klant", archief: "Archief" };
const DAG = 864e5, tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const verder = (dag, n) => { const [y, m, d] = dag.split("-").map(Number); return dagVan(new Date(y, m - 1, d + n, 12)); };
const maandag = (dag) => { const [y, m, d] = dag.split("-").map(Number); return verder(dag, -((new Date(y, m - 1, d, 12).getDay() + 6) % 7)); };

/** Klanten, uren, ritten en facturen (src/werk, src/facturen). Eén scherm met vijf delen, en per klant een dossier. */
export function createWerk({ api, esc, me, openers, agenda }, delen) {
  const $ = (s, el = document) => el.querySelector(s), tab = $("#tab-werk"), vak = $("#werkVak"), balk = $("#werkDelen"), titel = $("#werkTitel"), terug = $("#werkTerug");
  const st = { deel: "overzicht", klant: null, factuur: null, inkoop: null, geld: null, offerte: null, bestel: null, kant: "verkoop", blok: "contact", klanten: [], bedrijven: [], bedrijf: null, van: null, projecten: [], keuzes: null, loopt: null, zoek: "", soort: "actief", blad: 0, week: maandag(dagVan(new Date())), jaar: new Date().getFullYear() };
  let beurt = 0, klok, meer = null; const naastKnop = $("#werkWeergave"), naast = naastElkaar({ id: "werk", knop: naastKnop, vak, klaar: () => { if (st.deel === "uren") teken(); } });

  const naam = (id) => st.klanten.find((k) => k.id === id)?.naam ?? "";
  /** Alleen met meer dan één eigen bedrijf, en als er geen open staat: het rondje van het bedrijf waar iets bij hoort. */
  const stip = (id) => { const b = st.bedrijf === null && st.bedrijven.find((x) => x.id === id); return b ? `<i class="omg-stip" role="img" aria-label="${esc(b.naam)}" title="${esc(b.naam)}" style="background:${esc(b.kleur)}"></i>` : ""; };
  const klantStip = (id) => stip(st.klanten.find((k) => k.id === id)?.bedrijf);
  /** Zet het bedrijf open waar dit bij hoort, als dat nog niet zo is. */
  const naarBedrijf = async (id) => { if (id && st.bedrijven.length && id !== st.bedrijf) { await delen.omgevingen.zet(id); st.bedrijf = id; } };
  const bedrijven = () => `<ul class="file-list" id="werkBedrijven">${st.bedrijven.map((b) => rij(`data-bedrijf="${b.id}"`, `<i class="omg-stip" style="background:${esc(b.kleur)}"></i>${esc(b.naam)}`, "")).join("")}</ul>`;
  const bedrijfVeld = (nu) => (st.bedrijven.length ? `<label>Bedrijf<select name="bedrijf">${st.bedrijven.map((b) => `<option value="${b.id}" ${b.id === (nu ?? st.bedrijf) ? "selected" : ""}>${esc(b.naam)}</option>`).join("")}</select></label>` : "");
  /** In een samenwerking schrijf je uren en ritten, maar maak je geen facturen. */
  const alleenUren = () => delen.omgevingen.open()?.soort === "samenwerking";
  const zeg = (tekst, undo) => melding(tekst, undo && (async () => { await undo(); await teken(); }));
  const leeg = (ic, tekst, knop = "") => `<div class="files-empty werk-leeg">${icoon(ic)}<span>${tekst}</span>${knop}</div>`;
  const rij = (data, kop, sub, rechts = "", teken = "") => `<li><button type="button" class="file-row" ${data}>${teken ? `<span class="tegel">${icoon(teken)}</span>` : ""}<span class="grow"><b>${kop}</b>${sub ? `<small>${sub}</small>` : ""}</span>${rechts ? `<span class="werk-getal">${rechts}</span>` : ""}</button></li>`;
  const perBlad = () => (phoneScreen() ? Math.min(10, Math.max(4, Math.floor((schermHoogte() - 400) / 58))) : 50);

  async function basis() {
    const [k, u] = await Promise.all([api("/api/klanten"), api("/api/uren/klok")]);
    st.klanten = k.items; st.bedrijven = k.bedrijven ?? []; st.bedrijf = k.bedrijf ?? null; st.projecten = k.projecten; st.keuzes = u.keuzes; st.loopt = u.loopt; st.samen = u.samen ?? []; st.wacht = u.wacht; st.terug = u.terug;
    // De app zet hem ook in je meldingen, met een knop om te stoppen.
    window.EigenPhone?.klok?.(String(st.loopt?.begin ?? 0), st.loopt ? [naam(st.loopt.klant) || st.loopt.samen, st.loopt.tekst].filter(Boolean).join(", ") : "");
  }
  /** Het deel dat open staat opnieuw ophalen en tekenen. Komt er intussen een ander aan de beurt, dan telt dit niet meer. */
  async function teken() {
    const mij = ++beurt; st.van = null;
    if (alleenUren() && !st.klant && ["klanten", "facturen"].includes(st.deel) && !(st.factuur || st.inkoop || st.geld || st.offerte || st.bestel)) st.deel = "overzicht";
    clearInterval(klok);
    for (const b of balk.children) b.hidden = alleenUren() && ["klanten", "facturen"].includes(b.dataset.deel);
    for (const b of balk.children) b.setAttribute("aria-pressed", String(b.dataset.deel === (st.klant ? "klanten" : st.deel)));
    const los = !!(st.klant || st.factuur || st.inkoop || st.geld || st.offerte || st.bestel); balk.hidden = los; terug.hidden = !los; $("#werkNieuw").hidden = los; naastKnop.hidden = los || st.deel !== "uren"; tab.classList.toggle("met-dagen", !naastKnop.hidden); $("#werkKeuzes").hidden = !!st.geld; $("#werkKeuzes").setAttribute("aria-label", st.factuur || st.inkoop || st.deel === "facturen" ? "Facturen instellen" : "Uren en ritten instellen");
    try {
      await basis();
      const html = await (st.factuur ? facturen.scherm(st.factuur) : st.inkoop ? inkoop.scherm(st.inkoop) : st.geld ? geld.scherm(st.geld) : st.offerte ? offertes.scherm(st.offerte) : st.bestel ? bestellingen.scherm(st.bestel) : st.klant ? klantScherm() : { overzicht, klanten: klantenLijst, uren: urenLijst, ritten: rittenLijst, facturen: async () => kanten() + await (st.kant === "geld" ? geld.overzicht() : (st.kant === "inkoop" ? inkoop : facturen).lijst()) }[st.deel]());
      if (mij !== beurt) return;
      if (!los) titel.textContent = "Werk";
      const q = document.activeElement?.id === "werkZoek" ? document.activeElement.selectionStart : null;
      vak.innerHTML = html; vak.querySelector('.werk-delen [aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (q !== null && $("#werkZoek")) { $("#werkZoek").focus(); $("#werkZoek").setSelectionRange(q, q); }
      if (st.loopt) { loop(); klok = setInterval(loop, 1000); }
    } catch (err) { if (mij === beurt) vak.innerHTML = err.status === 428 && st.bedrijven.length ? `<p class="muted werk-kort">Dit gaat altijd over één bedrijf. Welk wil je zien?</p>${bedrijven()}` : leeg("fout", esc(err.message)); }
  }
  const kanten = () => `<nav class="werk-delen werk-kant" aria-label="Welke facturen"><button type="button" data-kant="facturen" aria-pressed="${st.kant === "verkoop"}">Aan klanten</button><button type="button" data-kant="inkoop" aria-pressed="${st.kant === "inkoop"}">Leveranciers</button><button type="button" data-kant="geld" aria-pressed="${st.kant === "geld"}">Geld</button></nav>`;
  const ga = (pad) => { location.hash = "werk/" + pad; };

  // ───────── Overzicht ─────────
  const klokKaart = () => {
    const l = st.loopt;
    return `<section class="werk-klok${l ? " loopt" : ""}"><div class="grow"><b id="werkTeller">${l ? "0:00:00" : "Stopwatch"}</b><small>${l ? esc([naam(l.klant) || l.samen, l.tekst].filter(Boolean).join(" · ") || "Zonder klant") : "Tik op start als je begint"}</small></div>
      ${l ? `<button type="button" class="ghost icoonknop" data-doe="klokwijzig" aria-label="Wijzigen">${icoon("schrijf")}</button><button type="button" class="primary" data-doe="stop">${icoon("stop")}Stop</button>` : `<button type="button" class="primary" data-doe="start">${icoon("speel")}Start</button>`}</section>`;
  };
  function loop() {
    const el = $("#werkTeller"); if (!el || !st.loopt) return;
    const s = Math.max(0, Math.floor((Date.now() - st.loopt.begin) / 1000)), p = (n) => String(n).padStart(2, "0");
    el.textContent = `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
  }
  async function overzicht() {
    const van = maandag(dagVan(new Date())), tot = verder(van, 6), jaar = new Date().getFullYear();
    const [i, w, v, f, n, b] = await Promise.all([api(`/api/uren/inzicht?jaar=${jaar}`), api(`/api/uren?van=${van}&tot=${tot}&aantal=1`), api(`/api/uren/voorstellen?van=${verder(dagVan(new Date()), -30)}&tot=${dagVan(new Date())}&tz=${encodeURIComponent(tz())}`), api(`/api/facturen?wat=open&aantal=1&vandaag=${dagVan(new Date())}`), api("/api/inkoop?aantal=1"), alleenUren() ? "" : bestellingen.regel()]);
    const doel = i.doel * 60, deel = doel ? Math.min(100, Math.round((i.minuten / doel) * 100)) : 0;
    const stil = st.klanten.filter((k) => k.contactDagen && k.status !== "archief" && (k.laatst ?? 0) < Date.now() - k.contactDagen * DAG);
    const tegel = (doe, getal, sub) => `<button type="button" class="werk-tegel" data-doe="${doe}"><b>${getal}</b><small>${sub}</small></button>`;
    return `${klokKaart()}
      <div class="werk-tegels">${tegel("mijnweek", uurTekst(w.zelf ?? w.minuten), "Uren deze week")}${alleenUren() ? "" : tegel("afrekenen", i.open.bedrag ? euro(i.open.bedrag) : uurTekst(i.open.minuten), "Nog op een factuur te zetten")}</div>
      ${doel ? `<button type="button" class="werk-doel" data-doe="inzicht"><span><b>${uurTekst(i.minuten)}</b> van ${i.doel} uur in ${jaar}</span><progress max="100" value="${deel}" aria-label="Uren dit jaar"></progress></button>` : ""}
      <ul class="file-list">${samen.regels()}${v.items.length ? rij('data-doe="voorstellen"', "Uren overnemen", v.items.length === 1 ? "Eén afspraak of taak zonder uren" : `${v.items.length} afspraken en taken zonder uren`, "", "agenda") : ""}
      ${b}${f.stand.aantalOpen && !alleenUren() ? rij('data-doe="naarfacturen"', "Nog te ontvangen", f.stand.aantalTelaat ? (f.stand.aantalTelaat === 1 ? "Eén factuur is te laat" : `${f.stand.aantalTelaat} facturen zijn te laat`) : f.stand.aantalOpen === 1 ? "Eén factuur" : `${f.stand.aantalOpen} facturen`, euro(f.stand.open), "bon") : ""}
      ${n.stand.nieuw && !alleenUren() ? rij('data-doe="nakijken"', "Facturen nakijken", n.stand.nieuw === 1 ? "Eén factuur van een leverancier" : `${n.stand.nieuw} facturen van leveranciers`, "", "let-op") : ""}
      ${stil.length ? rij(stil.length === 1 ? `data-klant="${stil[0].id}"` : 'data-doe="stil"', "Lang niet gesproken", stil.length === 1 ? esc(stil[0].naam) : `${stil.length} klanten`, "", "klok") : ""}
      ${rij('data-doe="inzicht"', "Inzicht", "Uren en kilometers per maand en per klant", "", "overzicht")}
      ${st.klanten.length || alleenUren() ? "" : rij('data-doe="voorstelklant"', "Je eerste klanten", "Kies ze uit de mensen met wie je mailt", "", "personen")}</ul>`;
  }

  // ───────── Klanten ─────────
  const geleden = (ms) => (ms ? dagTekst(dagVan(new Date(ms))) : "");
  async function klantenLijst() {
    const q = plat(st.zoek).trim(), alle = st.klanten.filter((k) => (st.soort === "archief") === (k.status === "archief") && (!q || [k.naam, k.plaats, k.nummer, ...k.adressen].some((s) => plat(s).includes(q))));
    const n = perBlad(), bladen = Math.max(1, Math.ceil(alle.length / n)); st.blad = Math.min(st.blad, bladen - 1);
    if (!st.klanten.length) return leeg("bedrijf", "Nog geen klanten. Eigen Cloud zet alle mail, afspraken en uren per klant bij elkaar.", '<button type="button" class="primary" data-doe="voorstelklant">Kiezen uit mijn mail</button><button type="button" class="ghost" data-doe="klantlijst">Uit een lijst</button><button type="button" class="ghost" data-doe="nieuweklant">Zelf invullen</button>');
    const archief = st.klanten.some((k) => k.status === "archief");
    return `<div class="werk-zoek"><input id="werkZoek" type="search" placeholder="Zoek een klant" aria-label="Zoek een klant" value="${esc(st.zoek)}">${archief ? `<select data-soort aria-label="Welke klanten"><option value="actief">Lopend</option><option value="archief" ${st.soort === "archief" ? "selected" : ""}>Archief</option></select>` : ""}<button type="button" class="ghost icoonknop" data-doe="voorstelklant" aria-label="Kiezen uit mijn mail">${icoon("mail")}</button><button type="button" class="ghost icoonknop" data-doe="klantlijst" aria-label="Uit een lijst">${icoon("bestand")}</button></div>
      <ul class="file-list" id="klantLijst">${alle.slice(st.blad * n, (st.blad + 1) * n).map((k) => rij(`data-klant="${k.id}"`, stip(k.bedrijf) + esc(k.naam), [k.status === "nieuw" ? STATUS.nieuw : "", k.laatst ? `Laatste contact: ${geleden(k.laatst)}` : "Nog geen contact"].filter(Boolean).join(" · "), k.openMinuten ? uurTekst(k.openMinuten) : "")).join("") || `<li class="files-empty">Geen klant gevonden.</li>`}</ul>
      ${bladen > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${st.blad ? "" : "disabled"}>Vorige</button><span class="muted">${st.blad + 1} van ${bladen}</span><button type="button" class="ghost" data-blad="1" ${st.blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}`;
  }
  const BLOKKEN = { contact: "Contact", open: "Te doen", projecten: "Projecten", facturen: "Facturen", contracten: "Contracten", pagina: "Klantpagina", gegevens: "Gegevens" };
  async function klantScherm() {
    const k = await api(`/api/klanten/${st.klant}`); st.dossier = k; titel.textContent = k.naam; meer = null; if (st.blok === "contracten" && !delen.tekenen.aan()) st.blok = "contact";
    const mail = k.adressen.find((a) => !a.startsWith("@")), veld = (label, waarde) => (waarde ? `<li class="werk-veld"><small>${label}</small><span>${waarde}</span></li>` : "");
    const blok = {
      contact: () => `<ul class="file-list" id="klantTijd">${k.tijdlijn.map(moment).join("") || `<li class="files-empty">${k.adressen.length ? "Nog geen contact." : "Vul bij Gegevens het mailadres in. Dan zie je hier alle mail."}</li>`}</ul>${k.tijdlijn.length === 20 ? '<button type="button" class="ghost werk-meer" data-doe="verder">Verder terug</button>' : ""}`,
      open: () => `<ul class="file-list">${k.straks.map((a) => rij(`data-afspraak="${a.id}@${a.begin}"`, esc(a.titel), wanneer(a.begin, a.heleDag), "", "agenda")).join("")}${k.taken.map((t) => rij(`data-taak="${t.id}"`, esc(t.titel), t.datum ? dagTekst(t.datum) : "Zonder datum", "", "taken")).join("")}</ul>${k.straks.length + k.taken.length ? "" : leeg("taken", "Niets gepland met deze klant.")}
        <div class="row-actions"><button type="button" class="ghost" data-doe="taakerbij">Taak erbij</button><button type="button" class="ghost" data-doe="afspraakerbij">Afspraak erbij</button>${delen.tickets.aan() ? `<button type="button" class="ghost" data-doe="ticketerbij">Ticket maken</button>` : ""}</div>`,
      projecten: async () => `<ul class="file-list">${await werkuren.afsprakenHtml(k)}${k.projecten.map((p, i) => rij(`data-project="${i}"`, esc(p.naam), p.klaar ? "Klaar" : p.budget ? `${uurTekst(p.minuten)} van ${uurTekst(p.budget)} uur` : "", p.budget ? "" : uurTekst(p.minuten), "map")).join("")}</ul>${k.projecten.length ? "" : leeg("map", "Met projecten houd je uren per opdracht bij.")}
        <div class="row-actions"><button type="button" class="ghost" data-doe="projecterbij">Project erbij</button><button type="button" class="ghost" data-doe="afspraakvast">Vaste afspraak</button><button type="button" class="ghost" data-doe="briefjes">Urenbriefjes</button><button type="button" class="ghost" data-doe="jira">Uren uit Jira</button><button type="button" class="ghost" data-doe="maandstaat">Maandstaat</button></div>`,
      contracten: async () => { const c = await delen.tekenen.vanKlant(st.klant); return `${c.html || leeg("schrijf", "Maak een contract of kies een pdf. Je klant ondertekent met een link, zonder account.")}<div class="row-actions"><button type="button" class="ghost" data-doe="laattekenen">Iets laten ondertekenen</button></div>`; },
      facturen: () => facturen.lijst(st.klant), pagina: () => klantpagina.scherm(),
      gegevens: () => `<ul class="werk-velden">${veld("Mail", k.adressen.map(esc).join("<br>"))}${veld("Telefoon", esc(k.telefoon))}${veld("Adres", esc(k.plaats))}${veld("KVK-nummer", esc(k.kvk))}${veld("Btw-nummer", esc(k.btw))}${veld("Klantnummer", esc(k.nummer))}${veld("Uurtarief", k.tarief === null ? "" : euro(k.tarief))}${veld("Notitie", esc(k.notitie).replace(/\n/g, "<br>"))}</ul>
        <div class="row-actions"><button type="button" class="ghost" data-doe="wijzigklant">Wijzigen</button><button type="button" class="ghost" data-doe="map">${k.map ? `Bestanden (${k.map.bestanden})` : "Map maken in Bestanden"}</button></div>`,
    };
    return `<div class="werk-acties">${mail ? `<button type="button" class="ghost" data-doe="mail">${icoon("mail")}Mail</button>` : ""}${k.telefoon ? `<a class="btn ghost" href="tel:${esc(k.telefoon.replace(/[^\d+]/g, ""))}">${icoon("telefoon")}Bellen</a>` : ""}<button type="button" class="ghost" data-doe="contact">${icoon("bericht")}Contact</button><button type="button" class="ghost" data-doe="urenerbij">${icoon("klok")}Uren</button>${k.projecten.some((p) => p.team) ? delen.chat.knop('data-doe="praat"') : ""}</div>
      <p class="muted werk-kort">Deze maand ${uurTekst(k.uren.maand)} uur, dit jaar ${uurTekst(k.uren.jaar)} uur.${k.uren.open ? ` <button type="button" class="link" data-doe="afrekenklant">Nog ${uurTekst(k.uren.open)} uur op een factuur te zetten</button>` : ""}</p>
      <nav class="werk-delen" aria-label="Over deze klant">${Object.entries(BLOKKEN).filter(([id]) => id !== "contracten" || delen.tekenen.aan()).map(([id, l]) => `<button type="button" data-blok="${id}" aria-pressed="${st.blok === id}">${l}</button>`).join("")}</nav>${await blok[st.blok]()}`;
  }
  const wanneer = (ms, heleDag) => `${dagTekst(dagVan(new Date(ms)))}${heleDag ? "" : ` ${tijd(ms)}`}`;
  function moment(m) {
    if (m.soort === "mail") return rij(`data-mail="${m.id}"`, esc(m.titel || "(geen onderwerp)"), `${m.uit ? "Verstuurd" : "Ontvangen"} ${wanneer(m.op)}`, "", m.uit ? "verzonden" : "mail");
    if (m.soort === "agenda") return rij(`data-afspraak="${m.id}@${m.op}"`, esc(m.titel), wanneer(m.op, m.heleDag), "", "agenda");
    if (m.soort === "taak") return rij(`data-taak="${m.id}"`, esc(m.titel), `Afgevinkt ${wanneer(m.op)}`, "", "taken");
    if (m.soort === "notitie") return rij(`data-notitie="${m.id}"`, esc(m.titel || m.tekst), wanneer(m.op), "", "notitie");
    return rij(`data-contact="${esc(m.id)}"`, esc(m.tekst.split("\n")[0]) || HOE[m.hoe][0], `${HOE[m.hoe][0]} ${wanneer(m.op)}`, "", HOE[m.hoe][1]);
  }

  // ───────── Uren en ritten ─────────
  const urenRij = (u, i) => rij(`data-uur="${i}"`, klantStip(u.klant) + esc(naam(u.klant) || samen.naam(u) || u.tekst || "Zonder klant"), [u.klant || u.samen ? esc(u.tekst) : "", samen.stand(u), u.soort !== "werk" ? UREN_SOORT[u.soort] : !u.declarabel && !u.samen ? "Niet op een factuur" : "", u.afspraak ? "Hoort bij een vaste afspraak" : "", u.gefactureerd ? "Op een factuur" : ""].filter(Boolean).join(" · "), uurTekst(u.minuten));
  async function urenLijst() {
    const tot = verder(st.week, 6), [r, v] = await Promise.all([api(`/api/uren?van=${st.week}&tot=${tot}&aantal=500`), api(`/api/uren/voorstellen?van=${st.week}&tot=${tot}&tz=${encodeURIComponent(tz())}`)]);
    st.uren = r.items;
    // Per dag een blok: onder elkaar zie je alleen de dagen met uren, naast elkaar de hele week van maandag tot zondag.
    const kopDag = (dag) => { const t = dagTekst(dag); return t.charAt(0).toUpperCase() + t.slice(1); }, per = new Map(); r.items.forEach((u, i) => per.set(u.dag, [...(per.get(u.dag) ?? []), i]));
    const blok = (dag) => { const mijn = per.get(dag); return mijn ? `<li><div class="taak-kop">${kopDag(dag)}<span>${uurTekst(mijn.reduce((n, i) => n + r.items[i].minuten, 0))}</span></div><ul class="file-list">${mijn.map((i) => urenRij(r.items[i], i)).join("")}</ul></li>` : `<li class="zonder"><b>${kopDag(dag)}</b></li>`; };
    const week = Array.from({ length: 7 }, (_, i) => verder(st.week, i)), lijst = r.items.length ? `<ul class="file-list werk-uren zeven">${(naast.staat() ? week : [...per.keys()]).map(blok).join("")}</ul>` : "";
    return `${klokKaart()}<div class="werk-week"><button type="button" class="ghost icoonknop" data-week="-7" aria-label="Vorige week">${icoon("links")}</button><span class="grow"><b>${st.week === maandag(dagVan(new Date())) ? "Deze week" : `${dagTekst(st.week)} tot en met ${dagTekst(tot)}`}</b><small>${uurTekst(r.minuten)} uur, waarvan ${uurTekst(r.declarabel)} voor klanten</small></span><button type="button" class="ghost icoonknop" data-week="7" aria-label="Volgende week">${icoon("rechts")}</button></div>
      ${v.items.length ? `<ul class="file-list">${rij('data-doe="voorstellenweek"', "Uren overnemen", v.items.length === 1 ? "Eén afspraak of taak zonder uren" : `${v.items.length} afspraken en taken zonder uren`, "", "agenda")}</ul>` : ""}${lijst}${r.items.length ? "" : leeg("klok", "Nog geen uren in deze week.")}
      <div class="row-actions"><button type="button" class="ghost" data-doe="weekstaat">Hele week invullen</button></div>`;
  }
  async function rittenLijst() {
    const r = await api(`/api/ritten?van=${st.jaar}-01-01&tot=${st.jaar}-12-31`), n = perBlad(), bladen = Math.max(1, Math.ceil(r.items.length / n)); st.ritten = r.items; st.vaak = r.vaak; st.blad = Math.min(st.blad, bladen - 1);
    return `<div class="werk-week"><button type="button" class="ghost icoonknop" data-jaar="-1" aria-label="Vorig jaar">${icoon("links")}</button><span class="grow"><b>${st.jaar}</b><small>${kilometers(r.meters)} km, ${euro(r.bedrag)}</small></span><button type="button" class="ghost icoonknop" data-jaar="1" aria-label="Volgend jaar">${icoon("rechts")}</button></div>
      <ul class="file-list">${r.items.slice(st.blad * n, (st.blad + 1) * n).map((x, i) => rij(`data-rit="${st.blad * n + i}"`, `${esc(x.van)} – ${esc(x.naar)}`, [dagTekst(x.dag), x.retour ? "heen en terug" : "", esc(naam(x.klant))].filter(Boolean).join(" · "), `${kilometers(x.meters * (x.retour ? 2 : 1))} km`)).join("")}</ul>${r.items.length ? "" : leeg("kaart", "Nog geen ritten in dit jaar.", '<button type="button" class="primary" data-doe="ritterbij">Rit erbij</button>')}
      ${bladen > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${st.blad ? "" : "disabled"}>Vorige</button><span class="muted">${st.blad + 1} van ${bladen}</span><button type="button" class="ghost" data-blad="1" ${st.blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}
      ${r.items.length ? `<div class="row-actions"><a class="btn ghost" href="/api/uren/export.csv?soort=ritten&van=${st.jaar}-01-01&tot=${st.jaar}-12-31" download="ritten-${st.jaar}.csv">Downloaden voor je boekhouding</a></div>` : ""}`;
  }

  // ───────── Vensters ─────────
  const dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "werkDlg"; document.body.append(dlg);
  dlg.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) dlg.close(); });
  /** Een venster met een formulier. `bewaar` krijgt de velden; gooit het een fout, dan blijft het venster open met die tekst. */
  function venster(html, { knop = "Opslaan", bewaar, weg, wegTekst = "Verwijderen", vol = false, daarna = teken } = {}) {
    dlg.className = `dlg${vol ? " vol" : ""}`;
    dlg.innerHTML = `<form>${html}<p class="error" role="alert"></p><div class="row">${weg ? `<button type="button" class="ghost danger" data-weg>${wegTekst}</button>` : ""}<span class="grow"></span>${bewaar ? `<button type="button" class="ghost" data-close>Annuleren</button><button class="primary">${knop}</button>` : '<button type="button" class="primary" data-close>Sluiten</button>'}</div></form>`;
    const form = $("form", dlg), fout = $(".error", form), doe = async (wat) => { try { const na = await wat(form.elements); if (na === false) return; dlg.close(); await daarna(); if (typeof na === "function") na(); } catch (err) { fout.textContent = err.message; } };
    form.onsubmit = (e) => { e.preventDefault(); if (bewaar) doe(bewaar); };
    if (weg) $("[data-weg]", form).onclick = () => doe(weg);
    if (!dlg.open) dlg.showModal();
    return form;
  }
  const klantKeuze = (gekozen, leegTekst = "Geen klant") => `<option value="">${leegTekst}</option>${st.klanten.filter((k) => k.status !== "archief" || k.id === gekozen).map((k) => `<option value="${k.id}" ${k.id === gekozen ? "selected" : ""}>${esc(k.naam)}${st.bedrijf === null && k.bedrijf ? ` (${esc(st.bedrijven.find((b) => b.id === k.bedrijf)?.naam ?? "")})` : ""}</option>`).join("")}`;
  const klantVelden = (klant, project) => `<label>Klant<select name="klant">${klantKeuze(klant)}${samen.keuze(klant ? null : project)}</select></label><label data-project-veld>Project<select name="project" data-gekozen="${project ?? ""}"></select></label>`;
  function projectBij(form) {
    const k = form.elements.klant, p = form.elements.project;
    const vul = () => { const l = st.projecten.filter((x) => x.klant === k.value); p.innerHTML = `<option value="">Geen project</option>${l.map((x) => `<option value="${x.id}" ${x.id === p.dataset.gekozen ? "selected" : ""}>${esc(x.naam)}</option>`).join("")}`; $("[data-project-veld]", form).hidden = !l.length; };
    k.addEventListener("change", vul); vul();
  }

  function klantVenster(k = {}) {
    const nieuw = !k.id;
    venster(`<h3>${nieuw ? "Nieuwe klant" : "Klant wijzigen"}</h3><label>Naam<input name="naam" required maxlength="200" autocomplete="off" value="${esc(k.naam ?? "")}"></label>${nieuw && st.bedrijf ? "" : bedrijfVeld(k.bedrijf)}
      <label>Mailadressen<textarea name="adressen" rows="2" placeholder="Bijvoorbeeld jan@bakkerij.nl">${esc((k.adressen ?? []).join("\n"))}</textarea><small>Eén per regel. Met @bakkerij.nl hoort iedereen van dat bedrijf erbij.</small></label>
      <div class="row taak-rij"><label>Telefoon<input name="telefoon" type="tel" maxlength="100" value="${esc(k.telefoon ?? "")}"></label><label>Uurtarief<input name="tarief" inputmode="decimal" placeholder="${st.keuzes.tarief ? euro(st.keuzes.tarief) : ""}" value="${k.tarief == null ? "" : euro(k.tarief, false)}"></label></div>
      <details ${nieuw ? "" : "open"}><summary>Meer gegevens</summary>
      <label>Adres<input name="plaats" maxlength="300" value="${esc(k.plaats ?? "")}"></label>
      <div class="row taak-rij"><label>KVK-nummer<input name="kvk" maxlength="40" value="${esc(k.kvk ?? "")}"></label><label>Btw-nummer<input name="btw" maxlength="40" value="${esc(k.btw ?? "")}"></label></div>
      <div class="row taak-rij"><label>Klantnummer<input name="nummer" maxlength="60" value="${esc(k.nummer ?? "")}"></label><label>Status<select name="status">${Object.entries(STATUS).map(([id, l]) => `<option value="${id}" ${id === (k.status ?? "actief") ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>
      <label>Seintje als je elkaar lang niet sprak<select name="contactDagen">${[["", "Nooit"], [30, "Na een maand"], [90, "Na drie maanden"], [180, "Na een half jaar"], [365, "Na een jaar"]].map(([n, l]) => `<option value="${n}" ${String(k.contactDagen ?? "") === String(n) ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label>Notitie<textarea name="notitie" rows="3" maxlength="20000">${esc(k.notitie ?? "")}</textarea></label></details>`, {
      vol: true, weg: nieuw ? null : async () => { if (!confirm(`${k.naam} verwijderen? De mail, afspraken en taken blijven bestaan.`)) return false; await api(`/api/klanten/${k.id}`, { method: "DELETE" }); st.klant = null; st.deel = "klanten"; history.replaceState(null, "", "#werk/klanten"); },
      bewaar: async (f) => {
        const body = { naam: f.naam.value, ...(f.bedrijf ? { bedrijf: Number(f.bedrijf.value) } : {}), adressen: f.adressen.value.split(/[\n,;]+/).map((a) => a.trim()).filter(Boolean), telefoon: f.telefoon.value, tarief: f.tarief.value.trim() ? leesEuro(f.tarief.value) : null, plaats: f.plaats.value, kvk: f.kvk.value, btw: f.btw.value, nummer: f.nummer.value, status: f.status.value, contactDagen: f.contactDagen.value ? Number(f.contactDagen.value) : null, notitie: f.notitie.value };
        const r = await api(nieuw ? "/api/klanten" : `/api/klanten/${k.id}`, { method: nieuw ? "POST" : "PATCH", body });
        if (nieuw) return () => ga(`klant/${r.id}`);
      },
    });
    if (!nieuw) zonderToetsenbord(dlg);
  }
  async function voorstelKlant() {
    const { items } = await api("/api/klant-voorstellen");
    if (!items.length) { zeg("Je mailt nog met niemand heen en weer. Vul je klant zelf in."); return klantVenster(); }
    venster(`<h3>Wie zijn je klanten?</h3><p class="muted">Met deze mensen mail je heen en weer. Je kunt de naam later wijzigen.</p><ul class="werk-kies">${items.map((v, i) => `<li><label><input type="checkbox" name="kies" value="${i}"><span class="grow"><b>${esc(v.naam)}</b><small>${esc(v.adressen[0])} · ${v.bericht} berichten</small></span></label></li>`).join("")}</ul>`, {
      knop: "Toevoegen", vol: true, bewaar: async () => {
        const gekozen = [...dlg.querySelectorAll("[name=kies]:checked")].map((el) => items[el.value]);
        if (!gekozen.length) throw new Error("Kies minstens één klant");
        for (const v of gekozen) await api("/api/klanten", { method: "POST", body: { naam: v.naam, adressen: v.adressen, soort: v.adressen[0].startsWith("@") ? "bedrijf" : "persoon" } });
        return () => ga("klanten");
      },
    });
  }
  function contactVenster(k) {
    const nu = new Date(), lokaal = `${dagVan(nu)}T${String(nu.getHours()).padStart(2, "0")}:${String(nu.getMinutes()).padStart(2, "0")}`;
    const form = venster(`<h3>Contact vastleggen</h3><div class="seg">${Object.entries(HOE).map(([id, [l]], i) => `<label><input type="radio" name="soort" value="${id}" ${i ? "" : "checked"}>${l}</label>`).join("")}</div>
      <label>Wat is er besproken<textarea name="tekst" rows="4" maxlength="20000"></textarea></label><label>Wanneer<input type="datetime-local" name="moment" required value="${lokaal}"></label>`, {
      bewaar: async (f) => { await api(`/api/klanten/${k.id}/contact`, { method: "POST", body: { soort: f.soort.value, tekst: f.tekst.value, ...(f.moment.value === lokaal ? {} : { moment: new Date(f.moment.value).getTime() }) } }); st.blok = "contact"; },
    });
    form.elements.tekst.focus();
  }
  function contactLezen(id) {
    const m = [...st.dossier.tijdlijn, ...(meer ?? [])].find((x) => x.id === id);
    venster(`<h3>${HOE[m.hoe][0]}</h3><p class="muted">${wanneer(m.op)}</p><p class="werk-tekst">${esc(m.tekst)}</p>`, { weg: async () => { await api(`/api/klant-contact/${id}`, { method: "DELETE" }); return () => zeg("Verwijderd.", () => api(`/api/klanten/${st.klant}/contact`, { method: "POST", body: { soort: m.hoe, tekst: m.tekst, moment: m.op } })); } });
  }
  function projectVenster(p = {}) {
    venster(`<h3>${p.id ? "Project wijzigen" : "Nieuw project"}</h3><label>Naam<input name="naam" required maxlength="200" autocomplete="off" value="${esc(p.naam ?? "")}"></label>
      <div class="row taak-rij"><label>Afgesproken uren<input name="budget" inputmode="decimal" placeholder="Bijv. 40" value="${p.budget ? uurTekst(p.budget) : ""}"></label><label>Uurtarief<input name="tarief" inputmode="decimal" value="${p.tarief == null ? "" : euro(p.tarief, false)}"></label></div>
      ${p.id ? `<label class="check"><input type="checkbox" name="klaar" ${p.klaar ? "checked" : ""}>Klaar</label><button type="button" class="ghost" data-team>${p.team ? (p.team === 1 ? "Eén collega schrijft mee" : `${p.team} collega's schrijven mee`) : "Samen met collega's"}</button>${p.team ? delen.chat.knop("data-praat") : ""}` : ""}`, {
      weg: p.id ? async () => { await api(`/api/projecten/${p.id}`, { method: "DELETE" }); } : null,
      bewaar: async (f) => { await api(p.id ? `/api/projecten/${p.id}` : `/api/klanten/${st.klant}/projecten`, { method: p.id ? "PATCH" : "POST", body: { naam: f.naam.value, budget: f.budget.value.trim() ? leesDuur(f.budget.value) : null, tarief: f.tarief.value.trim() ? leesEuro(f.tarief.value) : null, ...(p.id ? { klaar: f.klaar.checked } : {}) } }); },
    });
    const t = $("[data-team]", dlg); if (t) t.onclick = () => probeer(() => samen.team(p));
    const c = $("[data-praat]", dlg); if (c) c.onclick = () => { dlg.close(); void delen.chat.open({ over: "project", ding: p.id }); };
  }
  function uurVenster(u = {}, daarna) {
    if (u.factuur) return venster(`<h3>Op een factuur</h3><p>Deze uren staan op een factuur en liggen daarom vast.</p><p class="muted">${esc(naam(u.klant))}, ${dagTekst(u.dag)}, ${uurTekst(u.minuten)} uur</p>`, { knop: "Naar de factuur", bewaar: async () => () => ga(`factuur/${u.factuur}`) });
    if (u.samen?.stand === "goed") return samen.vast(u);
    if (u.gefactureerd) return venster(`<h3>Op een factuur</h3><p>Deze uren zijn klaargezet voor een factuur en liggen daarom vast.</p><p class="muted">${esc(naam(u.klant))}, ${dagTekst(u.dag)}, ${uurTekst(u.minuten)} uur</p>`, { knop: "Weer openzetten", bewaar: async () => { const r = await api("/api/uren/heropenen", { method: "POST", body: { moment: u.gefactureerd } }); return () => zeg(r.aantal === 1 ? "De uren staan weer open." : `Alle ${r.aantal} regels van die factuur staan weer open.`); } });
    const mag = (f) => !!f.klant.value && !samen.vanAnder(f) && !["admin", "werving"].includes(f.soort.value);
    const form = venster(`<h3>${u.id ? "Uren wijzigen" : "Uren erbij"}</h3>${u.samen?.stand === "terug" ? `<p class="note">${esc(u.samen.van)} gaf deze uren terug${u.samen.reden ? `: ${esc(u.samen.reden)}` : "."}</p>` : ""}<div class="row taak-rij"><label>Datum<input type="date" name="dag" required value="${u.dag ?? dagVan(new Date())}"></label><label>Uren<input name="duur" required inputmode="decimal" autocomplete="off" placeholder="Bijv. 1:30" value="${u.minuten ? uurTekst(u.minuten) : ""}"></label></div>
      ${klantVelden(u.klant, u.project)}<label>Wat heb je gedaan<input name="tekst" maxlength="2000" value="${esc(u.tekst ?? "")}"></label><label>Soort uren<select name="soort">${Object.entries(UREN_SOORT).map(([id, l]) => `<option value="${id}" ${id === (u.soort ?? "werk") ? "selected" : ""}>${l}</option>`).join("")}</select></label><label class="check"><input type="checkbox" name="declarabel" ${u.declarabel === false ? "" : "checked"}>Op een factuur zetten</label>`, {
      daarna, wegTekst: u.door ? "Teruggeven" : undefined, weg: u.door ? async () => () => samen.terug(u) : u.id ? async () => { const r = await api(`/api/uren/${u.id}`, { method: "DELETE" }); return () => zeg("De uren zijn verwijderd.", () => api("/api/uren", { method: "POST", body: r.terug })); } : null,
      bewaar: async (f) => { await api(u.id ? `/api/uren/${u.id}` : "/api/uren", { method: u.id ? "PATCH" : "POST", body: { dag: f.dag.value, minuten: leesDuur(f.duur.value), ...samen.waarbij(f), tekst: f.tekst.value, soort: f.soort.value, declarabel: mag(f) && f.declarabel.checked, ...(u.bron && !u.id ? { bron: u.bron } : {}) } }); },
    });
    projectBij(form); const bij = () => { form.elements.declarabel.closest("label").hidden = !mag(form.elements); }; form.elements.klant.addEventListener("change", bij); form.elements.soort.onchange = bij; bij();
    if (!u.id) form.elements.duur.focus(); else zonderToetsenbord(dlg);
  }
  function ritVenster(r = {}) {
    if (r.factuur) return venster(`<h3>Op een factuur</h3><p>Deze rit staat op een factuur en ligt daarom vast.</p>`, { knop: "Naar de factuur", bewaar: async () => () => ga(`factuur/${r.factuur}`) });
    const vaak = st.vaak ?? [];
    const form = venster(`<h3>${r.id ? "Rit wijzigen" : "Rit erbij"}</h3>${!r.id && vaak.length ? `<div class="chips werk-vaak">${vaak.map((v, i) => `<button type="button" data-vaak="${i}">${esc(v.van)} – ${esc(v.naar)}</button>`).join("")}</div>` : ""}
      <div class="row taak-rij"><label>Van<input name="van" required maxlength="200" value="${esc(r.van ?? "")}"></label><label>Naar<input name="naar" required maxlength="200" value="${esc(r.naar ?? "")}"></label></div>
      <div class="row taak-rij"><label>Datum<input type="date" name="dag" required value="${r.dag ?? dagVan(new Date())}"></label><label>Kilometers<input name="km" required inputmode="decimal" value="${r.meters ? kilometers(r.meters) : ""}"></label></div>
      <label class="check"><input type="checkbox" name="retour" ${r.retour || !r.id ? "checked" : ""}>Heen en terug</label><label>Klant<select name="klant">${klantKeuze(r.klant)}</select></label><label>Waarvoor<input name="tekst" maxlength="500" value="${esc(r.tekst ?? "")}"></label>`, {
      weg: r.id ? async () => { await api(`/api/ritten/${r.id}`, { method: "DELETE" }); const { dag, van, naar, meters, retour, klant, tekst } = r; return () => zeg("De rit is verwijderd.", () => api("/api/ritten", { method: "POST", body: { dag, van, naar, meters, retour, klant, tekst } })); } : null,
      bewaar: async (f) => {
        const km = Number(f.km.value.replace(",", ".")); if (!(km >= 0.1)) throw new Error("Vul het aantal kilometers in, zoals 12,5");
        await api(r.id ? `/api/ritten/${r.id}` : "/api/ritten", { method: r.id ? "PATCH" : "POST", body: { dag: f.dag.value, van: f.van.value, naar: f.naar.value, meters: Math.round(km * 1000), retour: f.retour.checked, klant: f.klant.value || null, tekst: f.tekst.value } });
        st.deel = "ritten";
      },
    });
    for (const b of dlg.querySelectorAll("[data-vaak]")) b.onclick = () => { const v = vaak[b.dataset.vaak], f = form.elements; f.van.value = v.van; f.naar.value = v.naar; f.km.value = kilometers(v.meters); };
  }
  function klokVenster() {
    const l = st.loopt, form = venster(`<h3>${l ? "Waar ben je mee bezig" : "Stopwatch starten"}</h3>${klantVelden(l?.klant, l?.project)}<label>Wat ga je doen<input name="tekst" maxlength="2000" value="${esc(l?.tekst ?? "")}"></label>${l ? `<label>Begonnen om<input type="time" name="begin" value="${new Date(l.begin).toTimeString().slice(0, 5)}"></label>` : ""}`, {
      knop: l ? "Opslaan" : "Start", wegTekst: "Weggooien", weg: l ? async () => { await api("/api/uren/klok/stop", { method: "POST", body: { weg: true } }); } : null,
      bewaar: async (f) => {
        const body = { ...samen.waarbij(f), tekst: f.tekst.value };
        // Alleen een tijd: valt die later dan nu, dan was het gisteren.
        if (l && f.begin.value !== new Date(l.begin).toTimeString().slice(0, 5)) { const [u, m] = f.begin.value.split(":").map(Number), d = new Date(); d.setHours(u, m, 0, 0); if (d > new Date()) d.setDate(d.getDate() - 1); body.begin = d.getTime(); }
        await api("/api/uren/klok", { method: "POST", body });
      },
    });
    projectBij(form);
  }
  async function stop() {
    const r = await api("/api/uren/klok/stop", { method: "POST", body: { tz: tz() } }); await teken();
    if (r.lang || !(r.uren.klant || r.uren.samen)) return uurVenster(r.uren); // vergeten uit te zetten, of nog zonder klant: meteen nakijken
    zeg(`${uurTekst(r.uren.minuten)} uur opgeschreven bij ${naam(r.uren.klant) || samen.naam(r.uren)}.`);
  }
  async function voorstellen(van, tot) {
    const { items } = await api(`/api/uren/voorstellen?van=${van}&tot=${tot}&tz=${encodeURIComponent(tz())}`);
    if (!items.length) { dlg.close(); return teken(); }
    venster(`<h3>Uren overnemen</h3><p class="muted">Uit je agenda en je afgevinkte taken.</p><ul class="file-list werk-voorstel">${items.slice(0, 6).map((v, i) => `<li><button type="button" class="file-row" data-neem="${i}"><span class="grow"><b>${esc(v.tekst)}</b><small>${esc(naam(v.klant))} · ${dagTekst(v.dag)}${v.minuten ? ` · ${uurTekst(v.minuten)}` : ""}</small></span></button><button type="button" class="ghost icoonknop" data-sla="${i}" aria-label="Overslaan">${icoon("sluit")}</button>${v.minuten ? `<button type="button" class="primary icoonknop" data-zo="${i}" aria-label="Overnemen">${icoon("vink")}</button>` : ""}</li>`).join("")}</ul>${items.length > 6 ? `<p class="muted">En nog ${items.length - 6} hierna.</p>` : ""}`);
    const opnieuw = () => voorstellen(van, tot), fout = $(".error", dlg);
    $(".werk-voorstel", dlg).onclick = async (e) => {
      const b = e.target.closest("button"); if (!b) return; const v = items[b.dataset.neem ?? b.dataset.sla ?? b.dataset.zo];
      if (b.dataset.neem) return uurVenster({ ...v, minuten: v.minuten ?? 0 }, opnieuw);
      b.disabled = true;
      try { await api(b.dataset.sla ? "/api/uren/overslaan" : "/api/uren", { method: "POST", body: b.dataset.sla ? { bron: v.bron } : { bron: v.bron, dag: v.dag, minuten: v.minuten, tekst: v.tekst, klant: v.klant } }); await opnieuw(); teken(); }
      catch (err) { fout.textContent = err.message; b.disabled = false; }
    };
  }
  /** Welke klant heeft nog open uren? Met één klant meteen door. */
  async function afrekenen(id) {
    const open = st.klanten.filter((k) => k.openMinuten);
    if (!id && open.length === 1) id = open[0].id;
    if (!id) {
      if (!open.length) return zeg("Er staan geen open uren.");
      venster(`<h3>Voor welke klant?</h3><ul class="file-list">${open.map((k) => rij(`data-reken="${k.id}"`, esc(k.naam), "", uurTekst(k.openMinuten))).join("")}</ul>`);
      $("ul", dlg).onclick = (e) => { const b = e.target.closest("[data-reken]"); if (b) afrekenen(b.dataset.reken); };
      return;
    }
    const nu = dagVan(new Date()), vorige = verder(`${nu.slice(0, 8)}01`, -1), r = await api(`/api/uren?klant=${id}&open=1&aantal=500`), som = (tot) => r.items.filter((u) => u.dag <= tot).reduce((s, u) => ({ minuten: s.minuten + u.minuten, bedrag: s.bedrag + u.bedrag }), { minuten: 0, bedrag: 0 });
    const form = venster(`<h3>Klaarzetten voor je factuur</h3><p>${esc(naam(id))}</p><label>Uren tot en met<input type="date" name="tot" required value="${som(vorige).minuten ? vorige : nu}"></label><p class="werk-som"></p><p class="muted">Je krijgt een lijst om in je boekhouding op de factuur te zetten. Daarna liggen deze uren vast; je kunt ze altijd weer openzetten.</p>`, {
      knop: "Klaarzetten", bewaar: async (f) => { const x = await api("/api/uren/afrekenen", { method: "POST", body: { klant: id, tot: f.tot.value } }); return () => klaar(id, x); },
    });
    const bij = () => { const s = som(form.elements.tot.value); $(".werk-som", form).innerHTML = `<b>${uurTekst(s.minuten)} uur</b>${s.bedrag ? `<span>${euro(s.bedrag)} zonder btw</span>` : ""}`; }; form.elements.tot.oninput = bij; bij();
  }
  function klaar(id, x) {
    const per = new Map(); for (const u of x.items) { const s = u.tekst || "Werkzaamheden", p = per.get(s) ?? { minuten: 0, bedrag: 0 }; p.minuten += u.minuten; p.bedrag += u.bedrag; per.set(s, p); }
    const regels = [...per].map(([t, p]) => `${t}: ${uurTekst(p.minuten)} uur${p.bedrag ? `, ${euro(p.bedrag)}` : ""}`);
    venster(`<h3>Klaar voor je factuur</h3><p><b>${esc(naam(id))}</b><br>${uurTekst(x.minuten)} uur${x.bedrag ? `, ${euro(x.bedrag)} zonder btw` : ""}</p><p class="werk-tekst werk-regels">${esc(regels.join("\n"))}</p><div class="row-actions"><button type="button" class="ghost" data-kopieer>Kopiëren</button><a class="btn ghost" href="/api/uren/export.csv?factuur=${x.moment}" download="uren.csv">Downloaden</a></div>`);
    $("[data-kopieer]", dlg).onclick = async () => { await navigator.clipboard.writeText(regels.join("\n")); zeg("Gekopieerd."); };
  }
  async function inzicht(jaar = new Date().getFullYear(), per = "maand") {
    const i = await api(`/api/uren/inzicht?jaar=${jaar}`), top = Math.max(1, ...i.maanden.map((m) => m.minuten)), maand = (n) => new Date(2026, n, 1).toLocaleDateString("nl-NL", { month: "short" });
    const maanden = `<ul class="werk-staven">${i.maanden.map((m, n) => `<li><small>${maand(n)}</small><span><i style="width:${(m.declarabel / top) * 100}%"></i><i class="licht" style="width:${((m.minuten - m.declarabel) / top) * 100}%"></i></span><b>${uurTekst(m.minuten)}</b></li>`).join("")}</ul><p class="muted">Donker is voor klanten, licht is de rest.</p>`;
    const klanten = `<ul class="file-list">${i.klanten.slice(0, 10).map((k) => rij("disabled", esc(naam(k.klant) || "Zonder klant"), k.bedrag ? euro(k.bedrag) : "", uurTekst(k.minuten))).join("") || `<li class="files-empty">Nog geen uren in dit jaar.</li>`}</ul>`;
    venster(`<div class="werk-week"><button type="button" class="ghost icoonknop" data-j="-1" aria-label="Vorig jaar">${icoon("links")}</button><span class="grow"><b data-titel>${jaar}</b><small>${uurTekst(i.minuten)} uur, ${kilometers(i.ritten.meters)} km</small></span><button type="button" class="ghost icoonknop" data-j="1" aria-label="Volgend jaar">${icoon("rechts")}</button></div>
      <nav class="werk-delen"><button type="button" data-per="maand" aria-pressed="${per === "maand"}">Per maand</button><button type="button" data-per="klant" aria-pressed="${per === "klant"}">Per klant</button></nav>${per === "maand" ? maanden : klanten}
      <div class="row-actions"><a class="btn ghost" href="/api/uren/export.csv?van=${jaar}-01-01&tot=${jaar}-12-31" download="uren-${jaar}.csv">Uren downloaden</a></div>`, { vol: true });
    for (const b of dlg.querySelectorAll("[data-j]")) b.onclick = () => inzicht(jaar + Number(b.dataset.j), per);
    for (const b of dlg.querySelectorAll("[data-per]")) b.onclick = () => inzicht(jaar, b.dataset.per);
  }
  function keuzes() {
    const k = st.keuzes;
    venster(`<h3>Uren en ritten instellen</h3><div class="row taak-rij"><label>Gewoon uurtarief<input name="tarief" inputmode="decimal" value="${k.tarief ? euro(k.tarief, false) : ""}"></label><label>Per kilometer<input name="km" inputmode="decimal" value="${euro(k.km, false)}"></label></div>
      <label>Reistijd, in procent van je uurtarief<input name="reis" type="number" min="0" max="100" required value="${k.reis}"></label>
      <label>Uren die je per jaar wilt halen<input name="jaardoel" type="number" min="0" max="8784" value="${k.jaardoel}"><small>1225 uur is het urencriterium van de Belastingdienst. Met 0 zie je geen doel.</small></label>
      <label>Stopwatch afronden<select name="afronden">${[[1, "Niet"], [5, "Op 5 minuten"], [6, "Op 6 minuten"], [10, "Op 10 minuten"], [15, "Op een kwartier"], [30, "Op een half uur"]].map(([n, l]) => `<option value="${n}" ${n === k.afronden ? "selected" : ""}>${l}</option>`).join("")}</select></label>`, {
      bewaar: async (f) => { await api("/api/uren/keuzes", { method: "PUT", body: { tarief: f.tarief.value.trim() ? leesEuro(f.tarief.value) : 0, km: leesEuro(f.km.value), jaardoel: Number(f.jaardoel.value), afronden: Number(f.afronden.value), reis: Number(f.reis.value) } }); },
    });
    zonderToetsenbord(dlg);
  }
  function erbij() {
    venster(`<h3>Toevoegen</h3><ul class="file-list">${[["urenerbij", "Uren", "klok"], ["ritterbij", "Rit", "kaart"], ["factuurerbij", "Factuur", "bon"], ["offerteerbij", "Offerte", "tekst"], ["formuliererbij", "Bestelformulier", "koop"], ...(delen.tekenen.aan() ? [["contracterbij", "Contract", "schrijf"]] : []), ["bonerbij", "Bon of factuur van een ander", "scan"], ["nieuweklant", "Klant", "bedrijf"]].filter(([d]) => !alleenUren() || ["urenerbij", "ritterbij"].includes(d)).map(([d, l, ic]) => rij(`data-doe="${d}"`, l, "", "", ic)).join("")}</ul>`);
    $("ul", dlg).onclick = (e) => { const b = e.target.closest("[data-doe]"); if (b) { dlg.close(); probeer(() => DOE[b.dataset.doe]()); } };
  }

  // ───────── Tikken ─────────
  const probeer = async (wat) => { try { await wat(); } catch (err) { if (err.status === 428 && st.bedrijven.length) kiesBedrijf(wat); else zeg(err.message); } };
  /** Btw, nummers en je bedrijfsgegevens gaan over één bedrijf. Stond er geen open, dan kies je er een en gaan we daarna verder. */
  function kiesBedrijf(daarna) {
    venster(`<h3>Voor welk bedrijf?</h3>${bedrijven()}<p class="muted">Daarna zie je alleen dit bedrijf. Bovenin wissel je weer.</p>`);
    $("ul", dlg).onclick = (e) => { const b = e.target.closest("[data-bedrijf]"); if (b) { dlg.close(); void probeer(async () => { await naarBedrijf(Number(b.dataset.bedrijf)); await daarna(); }); } };
  }
  const DOE = {
    jira: () => jira({ api, esc, venster, zeg }, st.dossier),
    maandstaat: () => maandstaat({ api, esc, venster }, st.dossier, dagVan(new Date()).slice(0, 7)),
    samen: () => samen.nakijken(), start: klokVenster, klokwijzig: klokVenster, stop, inzicht: () => inzicht(), nieuweklant: () => klantVenster(), voorstelklant: voorstelKlant, klantlijst: () => klantLijst.open(), mijnweek: () => mijnWeek.open(),
    voorstellen: () => voorstellen(verder(dagVan(new Date()), -30), dagVan(new Date())), voorstellenweek: () => voorstellen(st.week, verder(st.week, 6)),
    stil: () => { st.klanten.sort((a, b) => (a.laatst ?? 0) - (b.laatst ?? 0)); venster(`<h3>Lang niet gesproken</h3><ul class="file-list">${st.klanten.filter((k) => k.contactDagen && k.status !== "archief" && (k.laatst ?? 0) < Date.now() - k.contactDagen * DAG).slice(0, 8).map((k) => rij(`data-klant="${k.id}"`, esc(k.naam), k.laatst ? geleden(k.laatst) : "Nog geen contact")).join("")}</ul>`); $("ul", dlg).onclick = (e) => { const b = e.target.closest("[data-klant]"); if (b) { dlg.close(); ga(`klant/${b.dataset.klant}`); } }; },
    afrekenen: () => facturen.nieuw(null, true), afrekenklant: () => facturen.nieuw(st.klant), factuurerbij: () => facturen.nieuw(st.klant), offerteerbij: () => offertes.nieuw(), formuliererbij: () => bestellingen.nieuw(), weekstaat: () => werkuren.weekstaat(st.week), afspraakvast: () => werkuren.afspraakVenster(), briefjes: () => werkuren.briefjes(st.klant), naarfacturen: () => ga("facturen"), bonerbij: () => inkoop.erbij(), nakijken: () => ga("inkoop"),
    urenerbij: () => uurVenster(st.klant ? { klant: st.klant } : { dag: st.deel === "uren" && st.week !== maandag(dagVan(new Date())) ? st.week : undefined }), ritterbij: async () => { st.vaak ??= (await api("/api/ritten?van=9999-01-01")).vaak; ritVenster(); },
    laattekenen: () => delen.tekenen.nieuw(st.klant), contracterbij: () => { location.hash = "deel/tekenen/contract"; },
    contact: () => contactVenster(st.dossier), wijzigklant: () => klantVenster(st.dossier), projecterbij: () => projectVenster(),
    praat: () => delen.chat.open({ over: "klant", ding: st.klant }),
    ticketerbij: () => delen.tickets.nieuw({ dingen: [{ soort: "klanten", id: st.klant, titel: st.dossier.naam }] }),
    mail: () => delen.mail.open({ to: st.dossier.adressen.find((a) => !a.startsWith("@")) }),
    map: async () => { const r = await api(`/api/klanten/${st.klant}/map`, { method: "POST", body: {} }); location.hash = `bestanden/${r.id}`; },
    taakerbij: () => { const id = st.klant, form = venster(`<h3>Taak voor ${esc(st.dossier.naam)}</h3><label>Wat moet er gebeuren<input name="titel" required maxlength="500" autocomplete="off"></label><label>Datum<input type="date" name="datum"></label>`, { bewaar: async (f) => { const t = await delen.taken.maak({ titel: f.titel.value, datum: f.datum.value || null }); await api(`/api/klanten/${id}/koppel`, { method: "POST", body: { soort: "taak", ding: t.id } }); } }); form.elements.titel.focus(); },
    afspraakerbij: () => { const d = new Date(Date.now() + DAG); d.setHours(10, 0, 0, 0); return agenda.nieuw({ title: st.dossier.naam, start: d.getTime(), end: d.getTime() + 36e5 }, () => teken()); },
    verder: async () => {
      const laatste = (meer ?? st.dossier.tijdlijn).at(-1), r = await api(`/api/klanten/${st.klant}/tijdlijn?voor=${laatste.op}`); meer = [...(meer ?? []), ...r.items];
      $("#klantTijd").insertAdjacentHTML("beforeend", r.items.map(moment).join("")); if (r.items.length < 20) $("[data-doe=verder]", vak).remove();
    },
  };
  const facturen = createFacturen({ api, esc, st, stip, naarBedrijf, naam, zeg, leeg, rij, venster, dlg, klantKeuze, ga, teken, perBlad, probeer, titel, afrekenen, klantVenster }, delen);
  const offertes = createOffertes({ api, esc, st, stip, naam, zeg, leeg, rij, venster, dlg, klantKeuze, ga, teken, perBlad, probeer, titel, klantVenster, facturen }, delen); facturen.metOffertes(offertes);
  const bestellingen = createBestellingen({ api, esc, me, st, stip, zeg, leeg, rij, venster, dlg, klantKeuze, ga, teken, perBlad, probeer, titel, facturen }, delen);
  const klantpagina = createKlantpagina({ api, esc, me, st, zeg, leeg, rij, venster, dlg, ga, teken, perBlad, probeer, openers }, delen);
  const inkoop = createInkoop({ api, esc, st, stip, bedrijfVeld, klantKeuze, naam, zeg, leeg, rij, venster, dlg, ga, teken, perBlad, probeer, titel, openers }, delen);
  const samen = createWerksamen({ api, esc, st, zeg, rij, venster, dlg, probeer });
  const werkuren = createWerkuren({ api, esc, st, naam, zeg, leeg, rij, venster, dlg, klantKeuze, ga, teken, probeer, verder, facturen }, delen);
  const klantLijst = createInlezen({ api, esc, zeg, venster, dlg, ga });
  const mijnWeek = createMijnWeek({ api, esc, naam, rij, venster, dlg, ga, probeer, maandag, verder });
  const geld = createGeld({ api, esc, st, zeg, kiesBedrijf, leeg, rij, venster, dlg, ga, teken, perBlad, probeer, titel, delen });
  balk.innerHTML = Object.entries(DELEN).map(([id, l]) => `<button type="button" data-deel="${id}">${l}</button>`).join("");
  balk.onclick = (e) => { const b = e.target.closest("[data-deel]"); if (b) { st.blad = 0; ga(b.dataset.deel); } };
  terug.onclick = () => ga(st.offerte ? offertes.terug(st.offerte) : st.bestel ? bestellingen.terug(st.bestel) : st.factuur ? "facturen" : st.inkoop ? "inkoop" : st.geld ? "geld" : "klanten"); $("#werkNieuw").onclick = () => (st.deel === "klanten" ? klantVenster() : st.deel === "uren" ? DOE.urenerbij() : st.deel === "ritten" ? probeer(DOE.ritterbij) : st.deel === "facturen" ? probeer(st.kant === "inkoop" ? inkoop.erbij : DOE.factuurerbij) : erbij()); $("#werkKeuzes").onclick = () => (st.inkoop || (st.deel === "facturen" && st.kant === "inkoop") ? probeer(inkoop.instellen) : st.factuur || st.deel === "facturen" ? probeer(facturen.instellen) : st.keuzes && keuzes());
  vak.onclick = (e) => {
    const b = e.target.closest("button, a"); if (!b || b.tagName === "A") return; const d = b.dataset;
    if (d.kant) return ga(d.kant); if (d.opklantpagina) { const [klant, soort, id] = d.opklantpagina.split(" "); return probeer(() => klantpagina.zetErop(klant, soort, id)); } if (klantpagina.tik(d) || inkoop.tik(d) || geld.tik(d) || werkuren.tik(d) || bestellingen.tik(d) || offertes.tik(d) || facturen.tik(d)) return;
    if (d.deelNaar) return ga(d.deelNaar); if (d.bedrijf) return probeer(async () => { await naarBedrijf(Number(d.bedrijf)); await teken(); });
    if (d.doe) return probeer(() => DOE[d.doe]());
    if (d.klant) return ga(`klant/${d.klant}`);
    if (d.blok) { st.blok = d.blok; return teken(); }
    if (d.blad) { st.blad += Number(d.blad); return teken(); }
    if (d.week) { st.week = verder(st.week, Number(d.week)); return teken(); }
    if (d.jaar) { st.jaar += Number(d.jaar); st.blad = 0; return teken(); }
    if (d.uur) return uurVenster(st.uren[d.uur]);
    if (d.rit) return ritVenster(st.ritten[d.rit]);
    if (d.project) return projectVenster(st.dossier.projecten[d.project]);
    if (d.contact) return contactLezen(d.contact);
    if (d.mail) return probeer(() => openers.mail({ id: Number(d.mail) }));
    if (d.taak) { location.hash = `taken/${d.taak}`; return; }
    if (d.notitie) { location.hash = `notities/${d.notitie}`; return; }
    if (d.afspraak) { const [id, op] = d.afspraak.split("@").map(Number); return probeer(() => agenda.open({ id, recurring: true, occurrence_start: op })); }
  };
  vak.addEventListener("input", (e) => { if (e.target.id === "werkZoek") { st.zoek = e.target.value; st.blad = 0; teken(); } });
  vak.addEventListener("change", (e) => { if (geld.vinkje(e.target)) return; if (e.target.matches("[data-soort]")) { st.soort = e.target.value; st.blad = 0; teken(); } });

  return {
    ververs: () => (inkoop.bezig() ? undefined : teken()),
    /** #werk, #werk/uren, #werk/klant/<id> of #werk/factuur/<id>, #werk/inkoop en #werk/inkoop/<id>, #werk/geld, #werk/betalen, #werk/btw, #werk/bank en #werk/jaar, #werk/aanleveren/<jaar>-<kwartaal>, #werk/offertes, #werk/herhalen, #werk/bestellingen, #werk/bestelformulieren en #werk/week. */
    async show(pad = "") {
      const [a, id, blok] = pad.split("/"); if (dlg.open) dlg.close();
      st.factuur = a === "factuur" && id ? id : null; st.inkoop = a === "inkoop" && id ? id : null; st.geld = ["betalen", "btw", "bank", "jaar"].includes(a) ? a : null; st.offerte = offertes.hoort(a, id) ? pad : null; st.bestel = bestellingen.hoort(a, id) ? pad : null; if (st.offerte || st.bestel) { st.klant = null; st.deel = "facturen"; st.kant = "verkoop"; return teken(); } if (a === "inkoop" || a === "abonnementen") { st.klant = null; st.deel = "facturen"; st.kant = "inkoop"; await teken(); if (a === "abonnementen") await probeer(inkoop.abonnementen); return; } if (a === "facturen" || st.factuur) st.kant = "verkoop"; if (st.factuur) { st.klant = null; st.deel = "facturen"; return teken(); }
      if (a === "aanleveren") { st.klant = null; st.deel = "facturen"; st.kant = "geld"; await teken(); return probeer(() => geld.aanleveren(id)); } if (a === "geld" || st.geld) { if (st.geld) geld.begin(); st.klant = null; st.deel = "facturen"; st.kant = "geld"; return teken(); } if (a === "facturen" && id) facturen.toon(id);
      if (a === "klant" && id) { if (st.klant !== id) st.blok = "contact"; if (BLOKKEN[blok]) st.blok = blok; st.klant = id; st.deel = "klanten"; } else { st.klant = null; st.deel = DELEN[a] ? a : "overzicht"; }
      await teken(); if (a === "week") await probeer(() => mijnWeek.open());
    },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createWerk };
