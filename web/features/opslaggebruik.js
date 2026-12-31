/**
 * Opslag: waar de ruimte aan opgaat, per server en in je hele cloud, en wat er weg kan (src/opslag). Wat je weggooit bij Grootste eerst
 * en Dubbele bestanden gaat naar de prullenbak; alleen Opruimen wist definitief, en vraagt dat altijd eerst.
 * #instellingen/opslaggebruik/<server> opent het bij die server, zoals vanuit Gezondheid.
 */
import { onderdeelLink } from "/shared/onderdeellink.js";
import { bytes, tijd } from "/shared/weergave.js";
import { foldSections, phoneScreen } from "./fold.js";
import { maakGroeivoorstel } from "./groeivoorstel.js";
import { maakKrimpvoorstel } from "./krimpvoorstel.js";

const NAAM = {
  mail: ["Mail", "Berichten met hun bijlagen"], postvakken: ["Extra postvakken", "Mail in de andere postvakken waar je in kunt"], fotos: ["Foto's", ""], videos: ["Video's", ""], bestanden: ["Bestanden", ""], versies: ["Oude versies van bestanden", ""], kluis: ["Kluis", ""], appbackups: ["Back-ups van andere apps", "Ook wat ze de laatste 30 dagen opruimden"],
  import: ["Overstappen", "Opgestuurde bestanden die nog verwerkt worden"], weg: ["Prullenbak en spam", "Kun je hieronder legen"],
  database: ["Database", "Tekst van je mail, agenda, taken, contacten en de zoekindex"], app: ["De applicatie zelf", "Eigen Cloud met alles voor video, pdf en tekstherkenning"],
  assistent: ["Assistent", "Het taalmodel op je server"], virus: ["Virusscanner", "Met de lijst van bekende virussen"], tijdelijk: ["Tijdelijk", "Werkruimte en voorbeelden van foto's, ruimt zichzelf op"], resten: ["Resten", "Hoort nergens meer bij, kan weg"], oud: ["Oude databases", "Bewaard na een overname"],
  overig: ["Overig", "Kleine dingen die je cloud zelf bijhoudt"], systeem: ["Systeem van de server", "Berekend: wat er overblijft. Linux, eerdere versies van de app en logboeken"],
};
/** Op de schijf van een server heet het soms net anders: daar is het van iedereen samen. */
const OP_SERVER = {
  mail: ["Mail", "Hele berichten, met wat erbij zit"], bijlagen: ["Bijlagen bij mail", "Ook los bewaard, opent sneller"], versies: ["Oude versies van bestanden", "Van iedereen samen"], weg: ["Prullenbak en spam", "Van iedereen samen"],
};
const OPRUIMEN = {
  mailprullenbak: ["Prullenbak van je mail", "Wil je de prullenbak van je mail definitief legen?"], spam: ["Spam", "Wil je alle spam definitief wissen?"],
  fotoprullenbak: ["Prullenbak van je foto's", "Wil je de foto's en video's in de prullenbak definitief wissen?"], bestandenprullenbak: ["Prullenbak van Bestanden", "Wil je de prullenbak van Bestanden definitief legen?"],
  bestandsversies: ["Oude versies van bestanden", "Wil je alle oude versies van je bestanden wissen? Je bestanden zelf blijven staan."],
  resten: ["Resten op de server", "Dit zijn bestanden van mail en foto's die al gewist zijn. Wil je ze van de server halen?"],
  oud: ["Oude databases", "Deze zijn bewaard toen een andere server het overnam, langer dan een maand geleden. Wil je ze wissen?"],
};
/** Dingen die je zelf even naloopt: de knop brengt je naar de lijst of het scherm waar je ze ziet. */
const NALOPEN = {
  mail: "Mail van 5 MB of meer", videos: "Video's van 100 MB of meer", bestanden: "Bestanden van 100 MB of meer",
};
const LAAT_ZIEN = { "": "Alles", mail: "Mail", videos: "Video's", bestanden: "Bestanden" };
const SOORT = { mail: "Mail", fotos: "Foto of video", bestanden: "Bestand" };
const getal = (n) => Number(n).toLocaleString("nl-NL");
const deel = (n, van) => { const p = van > 0 ? (n / van) * 100 : 0; return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`; };
const WAAR = "Waar het aan opgaat", PER_KEER = 6, GROOTSTE = 3, KRAP = 0.2;

export function createOpslaggebruik({ api, esc, section, openers, melding, reloadMail, photosChanged, houdBij }) {
  const root = section("opslaggebruik", "Opslag"), fold = { open: WAAR };
  let o = null, groot = null, dubbel = null, toon = PER_KEER, beurt = 0, soort = "", meer = false;
  /** De schijf van elke server; null zolang we die nog niet weten. `gekozen` is de server waar je naar kijkt. */
  let cloud = null, gekozen = null, fout = "";
  const groei = maakGroeivoorstel({ api, esc, teken: () => { if (groei.nieuw() && !doel() && fold.open === WAAR) fold.open = null; if (o) teken(); } }); // het voorstel gaat voor: anders wordt het scherm te lang
  const krimp = maakKrimpvoorstel({ api, esc, teken: () => { if (o) teken(); } });
  const $ = (s) => root.querySelector(s), doel = () => { try { return decodeURIComponent(location.hash.split("/")[2] ?? "") || null; } catch { return null; } };

  /** Eén regel per onderdeel: naam, hoeveel, welk deel, en een balk die dat deel laat zien. Op de telefoon klappen de kleine onderdelen dicht. */
  function balken(delen, namen = NAAM) {
    const totaal = delen.reduce((n, d) => n + d.bytes, 0), rij = [...delen].sort((a, b) => b.bytes - a.bytes), klein = phoneScreen() && rij.length > GROOTSTE + 1 ? rij.splice(GROOTSTE) : [];
    const lijst = (l) => `<ul class="opslag-delen">${l.map((d) => {
      const [naam, uitleg] = namen[d.id] ?? NAAM[d.id] ?? [d.naam ?? d.id, ""];
      return `<li><p><span class="grow">${esc(naam)}${uitleg ? `<small>${uitleg}</small>` : ""}</span><b>${bytes(d.bytes)}</b><span class="deel">${deel(d.bytes, totaal)}</span></p><div class="kosten-meter" aria-hidden="true"><i style="width:${(d.bytes / totaal) * 100}%"></i></div></li>`;
    }).join("")}</ul>`;
    return `${lijst(rij)}${klein.length ? `<details class="opslag-klein"><summary data-teken="puntjes">Nog ${klein.length} kleinere, samen ${bytes(klein.reduce((n, d) => n + d.bytes, 0))}</summary>${lijst(klein)}</details>` : ""}`;
  }
  const meter = (in_, van, naam) => { const pct = van ? (in_ / van) * 100 : 0; return `<div class="kosten-meter ${pct >= 90 ? "over" : pct >= 80 ? "bijna" : ""}" role="meter" aria-label="${esc(naam)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><i style="width:${Math.min(100, pct)}%"></i></div>`; };
  const meerServers = () => (cloud?.servers.length ?? 0) > 1;
  const nu = () => cloud?.servers.find((s) => s.id === gekozen) ?? cloud?.servers.find((s) => s.hier) ?? null;
  function kop() {
    // Op de telefoon staat alleen de gekozen server voor zodra het er meer dan twee zijn: anders duwen ze de rest van het scherm weg.
    const lijst = (l, naam) => `<ul class="meer-group opslag-servers" aria-label="${naam}">${l.map((s) => {
      const r = s.ruimte;
      return `<li><button type="button" class="meer-row" data-server="${esc(s.id)}" aria-pressed="${s === nu()}"><span class="grow"><b>${esc(s.naam)}</b>${r ? meter(r.totaal - r.vrij, r.totaal, `In gebruik op ${s.naam}`) : ""}<small>${r ? `${bytes(r.vrij)} vrij van ${bytes(r.totaal)}` : "Antwoordt nu niet"}</small></span>${r ? `<span class="deel">${deel(r.totaal - r.vrij, r.totaal)}</span>` : ""}</button></li>`;
    }).join("")}</ul>`;
    if (meerServers()) {
      const ander = cloud.servers.filter((s) => s !== nu()); if (!phoneScreen() || ander.length < 2) return lijst(cloud.servers, "Je servers");
      return `${lijst([nu()], "Gekozen server")}<details class="opslag-klein"><summary data-teken="server">Je andere ${ander.length} servers</summary>${lijst(ander, "Je andere servers")}</details>`;
    }
    const s = nu()?.ruimte ?? o.schijf, [in_, van] = s ? [s.totaal - s.vrij, s.totaal] : [o.telt, o.limiet];
    const vrij = s ? s.vrij : Math.max(0, van - in_);
    return `<div class="kosten-kop"><p><b>${bytes(in_)}</b> in gebruik</p>${van ? `${meter(in_, van, "In gebruik")}<p class="muted">${deel(in_, van)} van ${bytes(van)}, nog ${bytes(vrij)} vrij</p>` : ""}</div>`;
  }

  /** Wacht er iets op ruimte (src/opslag/wachtruimte.ts)? */
  function wacht() {
    const w = cloud?.wacht; if (!w) return "";
    const waar = meerServers() ? `Op <a href="${onderdeelLink(w.server)}">${esc(w.naam)}</a> is bijna geen ruimte meer.` : "Er is bijna geen ruimte meer.";
    return `<p class="note groei" data-nofold data-wacht>${waar} ${w.wat === "nieuw" ? "Foto's en bestanden wachten nu, ook nieuwe." : "Oude mail, imports en bestanden van andere diensten wachten nu."} Nieuwe mail komt gewoon binnen. Is er weer ruimte, dan gaat het vanzelf verder.</p>`;
  }

  /** Waar de schijf van de gekozen server vol mee staat. */
  function opServer() {
    if (o.cluster && !cloud) return fout ? `<p class="error" role="alert">${esc(fout)}</p>` : `<p class="muted">Bezig met laden…</p>`;
    const s = nu(), link = meerServers() ? `<a href="${onderdeelLink(s.id)}">${esc(s.naam)}</a>` : "", op = link ? `<p>${link}</p>` : "", stand = s?.stand, schijf = s?.hier || !s ? o.schijf : stand?.schijf;
    if (s && !s.hier && !stand) return `${op}<p class="note">${s.stil ? "Deze server antwoordt nu niet. Kijk later nog eens." : "Deze server heeft nog een oudere versie. Waar zijn ruimte aan opgaat zie je zodra hij is bijgewerkt."}</p>`;
    if (!schijf) return `${op}<p class="note">Je cloud meet deze server nu voor het eerst. Dat gaat rustig aan, dus het kan even duren.</p>`;
    const g = stand?.groei, wanneer = new Date(schijf.gemeten).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
    return `${g ? `<p>Het hardst gegroeid in ${g.dagen === 1 ? "één dag" : `${g.dagen} dagen`}: <b>${esc((OP_SERVER[g.id] ?? NAAM[g.id] ?? [g.id])[0])}</b>, ${bytes(g.bytes)} erbij.</p>` : ""}${balken(schijf.delen, OP_SERVER)}
      <p class="muted">${link ? `${link}. ` : ""}Gemeten op ${wanneer} om ${tijd(schijf.gemeten)}.${stand?.bezig ? " Je cloud meet nu opnieuw." : ""}${schijf.gespaard >= 1e6 ? ` Je cloud pakt oude mail en documenten vanzelf in. Dat scheelt nu ${bytes(schijf.gespaard)}.` : ""}</p>`;
  }
  /** Alles bij elkaar: de servers, en wat er in de opslag bij je aanbieders staat. */
  function heleCloud() {
    if (!o.cluster || !cloud) return "";
    const rij = (naam, wat) => `<li><span class="grow">${naam}</span><b class="kosten-bedrag">${wat}</b></li>`, link = (x) => `<a href="${onderdeelLink(x.id)}">${esc(x.naam)}</a>`, alle = cloud.servers.length;
    const bekend = cloud.servers.filter((s) => s.ruimte), samen = bytes(bekend.reduce((n, s) => n + s.ruimte.totaal - s.ruimte.vrij, 0));
    return `<h3>Je hele cloud</h3><ul class="feature-list">${alle === 1 ? rij(link(cloud.servers[0]), samen) : rij(bekend.length < alle ? `Op ${bekend.length} van je ${alle} servers` : `Op je ${alle} servers samen`, samen)}${cloud.opslag.map((s) => rij(link(s), s.bytes === null ? "Nog niet geteld" : bytes(s.bytes))).join("")}</ul>
      <p class="muted">${meerServers() ? "Elke server heeft een eigen kopie van je gegevens. " : ""}${cloud.opslag.length ? "Bij je opslag tellen de bestanden mee, en niet de back-ups van de database." : ""} Wat snel moet zijn en wat goedkoper mag, kies je bij <a href="#instellingen/opslagsoorten">Opslag en kosten</a>.</p>`;
  }

  /** Alles wat ruimte kan opleveren, het meeste eerst: wat je hier leegt, en wat je ergens anders naloopt. */
  function kansen() {
    const servers = cloud?.servers ?? [], per = (wat) => servers.map((s) => ({ naam: s.naam, ...wat(s) })).filter((x) => x.bytes > 0), som = (l, k) => l.reduce((n, x) => n + x[k], 0);
    const waar = (l) => (meerServers() ? l.map((x) => `${x.naam}: ${bytes(x.bytes)}`).join(", ") : "");
    const los = { resten: per((s) => (s.hier ? o.schijf : s.stand?.schijf)?.delen.find((d) => d.id === "resten") ?? { bytes: 0, aantal: 0 }), oud: per((s) => (s.hier ? null : s.stand?.oud) ?? (s.hier ? o.opruimen.find((x) => x.id === "oud") : null) ?? { bytes: 0, aantal: 0 }) };
    const l = o.opruimen.map((x) => { const p = los[x.id]; return { naam: OPRUIMEN[x.id][0], bytes: p?.length ? som(p, "bytes") : x.bytes, aantal: p?.length ? som(p, "aantal") : x.aantal, uitleg: p ? waar(p) : "", vast: !!p, wis: true, knop: `<button type="button" class="ghost" data-wis="${x.id}" aria-label="Legen: ${OPRUIMEN[x.id][0]}">Legen</button>` }; });
    for (const x of o.groot ?? []) l.push({ naam: NALOPEN[x.id], bytes: x.bytes, aantal: x.aantal, uitleg: "", knop: `<button type="button" class="ghost" data-nalopen="${x.id}" aria-label="Bekijken: ${NALOPEN[x.id]}">Bekijken</button>` });
    const naar = (naam, href, bytes, aantal, uitleg) => { if (bytes > 0) l.push({ naam, bytes, aantal, uitleg, knop: `<a class="btn ghost" href="${href}" aria-label="Bekijken: ${naam}">Bekijken</a>` }); };
    const apps = o.delen.find((d) => d.id === "appbackups"); naar("Back-ups van andere apps", "#instellingen/appbackups", apps?.bytes, apps?.aantal, "");
    if (o.schijf) naar("Taalmodel van de assistent", "#instellingen/assistent", o.schijf.delen.find((d) => d.id === "assistent")?.bytes, 0, "Zet je hem uit, dan werkt de assistent niet meer");
    // Alleen als er meer dan één opslagplaats is: anders was de server de enige andere plek.
    const lang = (cloud?.opslag.length ?? 0) > 1 ? per((s) => (s.hier ? o.schijf : s.stand?.schijf)?.lang ?? { bytes: 0, aantal: 0 }) : [];
    naar("Grote oude bestanden", "#instellingen/opslagsoorten", som(lang, "bytes"), Math.max(0, ...lang.map((x) => x.aantal)), "Kan ook alleen in je opslag staan");
    if (o.anderen > 0) l.push({ naam: "Prullenbak en spam van anderen", bytes: o.anderen, aantal: 0, uitleg: "Dat legen ze zelf", knop: "" });
    return l.filter((x) => x.bytes > 0).sort((a, b) => b.bytes - a.bytes);
  }
  function opruimen() {
    const l = kansen(), zien = meer ? l : l.slice(0, phoneScreen() ? GROOTSTE : PER_KEER), leeg = nu()?.stand?.schijf?.leeg ?? o.schijf?.leeg ?? 0;
    const terug = o.cluster ? `In je back-ups blijft het nog een tijd bewaard. Met de <a href="#instellingen/tijdmachine">Tijdmachine</a> haal je het dan terug.` : "";
    return `${l.length ? `<ul class="feature-list">${zien.map((x) => `<li><span class="grow">${esc(x.naam)}<small>${x.vast ? "" : "Ongeveer "}${bytes(x.bytes)}${x.aantal ? `, ${x.aantal === 1 ? "1 item" : `${getal(x.aantal)} items`}` : ""}</small>${x.uitleg ? `<small>${esc(x.uitleg)}</small>` : ""}</span>${x.knop}</li>`).join("")}</ul>${l.length > zien.length ? `<button type="button" class="ghost" data-meerkansen>Meer laten zien</button>` : ""}` : `<p class="muted">Er valt nu niets op te ruimen.</p>`}
      ${o.schijf ? `<details class="opslag-klein"><summary data-teken="klok">Ruimte vrij op de schijf</summary><ul class="opslag-uitleg"><li>Grote dingen die je weggooit gaan eerst naar de prullenbak. De ruimte komt pas vrij als je die leegt.</li>${meerServers() ? "<li>Wis je iets, dan is het op één server meteen weg. Op de andere komt de ruimte vrij als je daarna ook de resten leegt.</li>" : ""}<li>De database wordt niet kleiner als je mail wist. Je cloud gebruikt de lege plek voor nieuwe mail.${leeg >= 1e6 ? ` Nu is daar ${bytes(leeg)} van over.` : ""}</li>${terug ? `<li>${terug}</li>` : ""}</ul></details>` : terug ? `<p class="muted">${terug}</p>` : ""}`;
  }
  function dubbelen() {
    if (!o.dubbel.aantal) return `<p class="muted">Je hebt geen dubbele bestanden.</p>`;
    if (!dubbel) return `<p class="muted">Bezig met laden…</p>`;
    const plek = (x) => `${esc(x.naam)}${x.in ? ` in ${esc(x.in)}` : ""}`;
    return `<p>Dezelfde inhoud staat ${o.dubbel.aantal === 1 ? "één keer" : `${getal(o.dubbel.aantal)} keer`} te veel. Eén exemplaar blijft altijd staan, de rest gaat naar de prullenbak.</p>
      <button type="button" class="primary" data-dubbel="">Alle dubbele weggooien</button>
      <ul class="feature-list">${dubbel.slice(0, PER_KEER).map((g) => `<li><span class="grow">${esc(g.houd.naam)}<small>Blijft: ${plek(g.houd)}</small><small>Weg: ${g.weg.slice(0, 3).map(plek).join(", ")}${g.aantal > 3 ? ` en nog ${g.aantal - 3}` : ""}</small></span><b class="kosten-bedrag">${bytes(g.bytes)}</b><button type="button" class="ghost" data-dubbel="${g.sha256}">Weggooien</button></li>`).join("")}</ul>
      <p class="muted">Op de server staat dezelfde inhoud maar één keer. Weggooien geeft dus vooral overzicht en ruimte in je limiet.</p>`;
  }
  function grootste() {
    const kies = `<label>Laat zien<select data-soort>${Object.entries(LAAT_ZIEN).map(([w, naam]) => `<option value="${w}"${w === soort ? " selected" : ""}>${naam}</option>`).join("")}</select></label>`;
    if (!groot) return `${kies}<p class="muted">Bezig met laden…</p>`;
    if (!groot.length) return `${soort ? kies : ""}<p class="muted">${soort ? "Hier staat niets groots bij." : "Je hebt nog niets bewaard."}</p>`;
    return `${kies}<ul class="feature-list">${groot.slice(0, toon).map((x, i) => `<li><button type="button" class="link grow" data-open="${i}"><b>${esc(x.naam || "(geen onderwerp)")}</b><small>${SOORT[x.soort]}${x.van ? `, ${esc(x.van)}` : x.in ? `, ${esc(x.in)}` : ""}, ${new Date(x.datum).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" })}</small></button><b class="kosten-bedrag">${bytes(x.bytes)}</b><button type="button" class="ghost" data-weg="${i}" aria-label="Weggooien: ${esc(x.naam)}">Weggooien</button></li>`).join("")}</ul>${groot.length > toon ? `<button type="button" class="ghost" data-meer>Meer laten zien</button>` : ""}`;
  }

  function teken() {
    const som = o.delen.reduce((n, d) => n + d.bytes, 0), eigen = () => (o.delen.length ? balken(o.delen) : `<p class="muted">Je hebt nog niets bewaard.</p>`), kan = kansen().reduce((n, x) => n + (x.wis ? x.bytes : 0), 0);
    root.innerHTML = `<h2>Opslag</h2>${kop()}${wacht()}${groei.html() || krimp.html()}
      <h3>Waar het aan opgaat</h3>${o.schijf ? opServer() : eigen()}
      <h3 data-state="${bytes(kan)}">Opruimen</h3>${opruimen()}
      <h3 data-state="${bytes(o.dubbel.bytes)}">Dubbele bestanden</h3>${dubbelen()}
      <h3>Grootste eerst</h3>${grootste()}
      ${o.schijf ? `<h3 data-state="${bytes(som)}">Wat jij bewaart</h3>${eigen()}` : ""}
      ${heleCloud()}
      ${o.mensen?.length ? `<h3>Per persoon</h3>${balken(o.mensen)}<p class="muted">Een limiet stel je in bij <a href="#instellingen/gebruikers">Gebruikers</a>.</p>` : ""}`;
    foldSections(root, fold);
  }

  root.addEventListener("click", async (e) => {
    const k = e.target.closest("button"); if (!k) return;
    const { wis, dubbel: sha, open, weg, server, nalopen } = k.dataset;
    try {
      if (k.dataset.groei) return await groei.tik(k.dataset.groei);
      if (k.dataset.krimp) return await krimp.tik(k.dataset.krimp);
      if (k.hasAttribute("data-meer")) { toon += 12; return teken(); }
      if (k.hasAttribute("data-meerkansen")) { meer = true; return teken(); }
      if (server !== undefined) { gekozen = server; fold.open = WAAR; teken(); root.querySelector(`[data-server="${CSS.escape(server)}"]`)?.focus(); return; }
      if (nalopen) { fold.open = "Grootste eerst"; await kiesSoort(nalopen); $("[data-soort]")?.scrollIntoView({ block: "center" }); return; }
      if (open !== undefined) return await openen(groot[open]);
      if (wis) {
        if (!confirm(`${OPRUIMEN[wis][1]}\n\nDit kun je hier niet ongedaan maken.`)) return;
        k.disabled = true; const r = await api("/api/opslag/opruimen", { method: "POST", body: { wat: wis } });
        await laad(true); melding(meerServers() && (wis === "resten" || wis === "oud") ? `Opgeruimd: ${bytes(r.bytes)}. Je andere servers volgen binnen een paar minuten.` : `Opgeruimd: ${bytes(r.bytes)}.`);
        if (wis === "fotoprullenbak") photosChanged(); else if (wis === "mailprullenbak" || wis === "spam") reloadMail();
      } else if (sha !== undefined) {
        k.disabled = true; const r = await api("/api/opslag/dubbel", { method: "POST", body: sha ? { sha256: sha } : {} });
        await laad(); melding(r.aantal === 1 ? "Eén dubbel bestand ligt in de prullenbak." : `${getal(r.aantal)} dubbele bestanden liggen in de prullenbak.`);
      } else if (weg !== undefined) { k.disabled = true; await weggooien(groot[weg]); }
    } catch (err) { k.disabled = false; melding(err.message); }
  });
  root.addEventListener("change", (e) => { if (e.target.matches("[data-soort]")) void kiesSoort(e.target.value).then(() => $("[data-soort]")?.focus()).catch((err) => melding(err.message)); });
  const haalGroot = () => api(`/api/opslag/groot${soort ? `?soort=${soort}` : ""}`);
  async function kiesSoort(s) { soort = s; toon = PER_KEER; groot = null; teken(); const r = await haalGroot(); if (soort === s) { groot = r.items; teken(); } }
  async function openen(x) {
    if (x.soort === "fotos") return openers.fotos(x, groot.filter((y) => y.soort === "fotos"));
    return openers[x.soort](x.soort === "bestanden" ? await api(`/api/bestanden/${x.id}`) : x);
  }
  async function weggooien(x) {
    const url = { mail: `/api/mail/messages/${x.id}`, fotos: `/api/photos/${x.id}`, bestanden: `/api/bestanden/${x.id}` }[x.soort], bij = () => { if (x.soort === "mail") reloadMail(); if (x.soort === "fotos") photosChanged(); return laad(); };
    await api(url, { method: "DELETE" }); await bij();
    melding("Ligt in de prullenbak.", async () => {
      await (x.soort === "mail" ? api(url, { method: "PATCH", body: { folder: x.folder } }) : api(`${url}/${x.soort === "fotos" ? "restore" : "terugzetten"}`, { method: "POST" }));
      await bij();
    });
  }

  /** Gaat apart: een server die niet antwoordt houdt de rest van het scherm niet op. Geeft of er nog ergens gemeten wordt. */
  async function haalServers(vers = false) {
    if (!o?.schijf) return false;
    const mijn = beurt;
    try { const r = await api(`/api/opslag/servers${vers ? "?vers=1" : ""}`); if (mijn !== beurt) return false; cloud = r; fout = ""; } catch (err) { if (mijn !== beurt) return false; fout = err.message; }
    // Zonder keuze: de server met naar verhouding de minste ruimte, want die loopt het eerst vol.
    const deelVrij = (s) => (s.ruimte ? s.ruimte.vrij / s.ruimte.totaal : 1), krap = cloud && [...cloud.servers].sort((a, b) => deelVrij(a) - deelVrij(b))[0];
    if (cloud && !cloud.servers.some((s) => s.id === gekozen)) gekozen = krap && deelVrij(krap) < KRAP ? krap.id : null;
    teken();
    return !!cloud?.servers.some((s) => s.stand?.bezig);
  }
  async function laad(vers = false) {
    const mijn = ++beurt;
    try {
      const nieuw = await api(`/api/opslag${vers ? "?vers=1" : ""}`); if (mijn !== beurt) return;
      o = nieuw; teken();
      void haalServers(vers); if (o.cluster && o.schijf) { void groei.haal(); void krimp.haal(); }
      const [g, d] = await Promise.all([haalGroot(), o.dubbel.aantal ? api("/api/opslag/dubbel") : { groepen: [] }]); if (mijn !== beurt) return;
      groot = g.items; dubbel = d.groepen; teken();
    } catch (err) { if (mijn === beurt) root.innerHTML = `<h2>Opslag</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  houdBij("opslaggebruik", (knop) => (knop ? laad(true) : !!cloud?.servers.some((s) => s.stand?.bezig) && haalServers())); // meten kost werk: alleen als je erom vraagt
  return { show: (naam) => { if (naam !== "opslaggebruik") return; toon = PER_KEER; meer = false; soort = ""; gekozen = doel(); if (gekozen) fold.open = WAAR; if (!o) root.innerHTML = `<h2>Opslag</h2><p class="muted">Bezig met meten…</p>`; laad(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createOpslaggebruik, instellingen: (d, naam) => d.show(naam) };
