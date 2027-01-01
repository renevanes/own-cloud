import { icoon } from "/shared/iconen.js";
import { periodeKeuze } from "/shared/periodekeuze.js";
import { bronPeriode, inlogVelden, mapNaam, microsoftCode, wachtOpMicrosoft } from "./kopie.js";

/** Waarvoor je deze mailbox wilt gebruiken. `haal` = wat er dan vast is ingevuld bij het ophalen van een ander postvak. */
const DOELEN = {
  nieuw: { icoon: "plus", titel: "Nieuw e-mailadres", sub: "Begin met een schoon postvak" },
  naast: { icoon: "wissel", titel: "Naast je oude mail", sub: "Alles hier lezen, daar verandert niets", haal: { periode: "30d", apart: true } },
  over: { icoon: "verhuis", titel: "Helemaal overstappen", sub: "Alles mee, stap voor stap", haal: { periode: "alles", apart: false } },
  eenkeer: { icoon: "ophalen", titel: "Eén keer ophalen", sub: "Een kopie van nu, daarna stopt het", haal: { periode: "alles", apart: false, once: true } },
  bestand: { icoon: "bestand", titel: "Uit een bestand", sub: "Google, Apple, Thunderbird, Proton" },
  samen: { icoon: "personen", titel: "Samen een postvak", sub: "Eén adres voor meer mensen" },
  klein: { icoon: "zoek", titel: "Eerst klein proberen", sub: "Alleen de inbox van de laatste 30 dagen", haal: { periode: "30d", apart: true, folder: "INBOX" } },
  oud: { icoon: "archief", titel: "Oud postvak bewaren", sub: "Alles veilig hier, dan kan het oude weg", haal: { periode: "alles", apart: true, once: true } },
  gezin: { icoon: "persoon", titel: "Voor een gezinslid", sub: "Hun oude mail in een eigen postvak", haal: { periode: "alles", apart: true, voor: true } },
  doorsturen: { icoon: "doorsturen", titel: "Laten doorsturen", sub: "Je oude adres stuurt nieuwe mail hierheen" },
  domein: { icoon: "wereld", titel: "Je eigen domein", sub: "Je adres houden, alleen de plek verandert" },
  programma: { icoon: "computer", titel: "In een mailprogramma", sub: "Outlook, Thunderbird of Apple Mail" },
};
const EERST = ["nieuw", "naast", "over", "eenkeer", "bestand", "samen"], MEER = ["klein", "oud", "gezin", "doorsturen", "domein", "programma"];
/** Een lid haalt alleen de eigen oude mail op. Extra adressen, een gedeeld postvak, mail van een ander en het domein blijven bij de eigenaar. */
const LID_EERST = ["naast", "over", "eenkeer", "bestand"], LID_MEER = ["klein", "oud", "doorsturen", "programma"], IEDEREEN = [...LID_EERST, ...LID_MEER];

const BESTANDEN = {
  google: ["Google (Gmail)", ['Ga naar <a href="https://takeout.google.com" target="_blank" rel="noopener">takeout.google.com</a> en kies alleen Mail.', "Google mailt je als het klaar is. Download de zip-bestanden."]],
  apple: ["Apple Mail", ["Kies in Mail op je Mac een postbus, en dan Postbus → Exporteer postbus.", "Klik met rechts op de map die je krijgt en kies Comprimeer."]],
  thunderbird: ["Thunderbird", ["Kies Help → Probleemoplossingsinformatie en open de profielmap.", "Sluit Thunderbird en maak een zip van de map Mail of ImapMail."]],
  proton: ["Proton Mail", ['Haal je mail op met het <a href="https://proton.me/nl/support/proton-mail-export-tool" target="_blank" rel="noopener">exportprogramma van Proton</a>.', "Maak een zip van de map die je krijgt. De mail komt hier in je archief."]],
  los: ["Losse berichten (.eml)", ["Bewaar de berichten als .eml. Tuta en de meeste mailprogramma's kunnen dat.", "Zet je ze in mappen in een zip, dan worden de mapnamen labels."]],
  outlook: ["Outlook-bestand (.pst)", ["Een .pst kan je cloud niet lezen.", "Bestaat het postvak nog? Kies dan 'Eén keer ophalen'. Anders open je het in Outlook, voeg je je cloud daar toe als account en sleep je de mail erheen."]],
};
const DOORSTUREN = {
  gmail: ["https://support.google.com/mail/answer/10957?hl=nl", "Zo doe je dat in Gmail"],
  microsoft: ["https://support.microsoft.com/nl-nl/Outlook/mail/turn-automatic-forwarding-on-or-off-in-outlook", "Zo doe je dat in Outlook"],
};

/**
 * Beginnen met mail: de keuzes in een lege inbox en bij Instellingen, elk met een korte wizard, en het verhuisplan voor wie
 * helemaal overstapt. Het werk zelf doen de gewone onderdelen (mail kopiëren, Gmail, postvakken, importeren).
 */
export function createMailstart({ api, me, esc, section, metTerugknop, reloadMail, postvakken, houdBij }) {
  const root = section("mailstart", "Mail starten of verhuizen"), dlg = document.createElement("dialog");
  dlg.className = "dlg mailstart-dlg"; dlg.id = "mailstartDlg"; document.body.append(dlg);
  let info = null, lijst = null, tekenLeeg = null, getekend = "", timer = null, beurt = 0; // beurt: elk nieuw scherm in de wizard maakt lopend werk van het vorige ongeldig
  const nf = (n) => Number(n).toLocaleString("nl-NL"), mails = (n) => `${nf(n)} ${n === 1 ? "mail" : "mails"}`;
  const haalOp = async () => (info = await api("/api/mail-start"));

  // ───────── De keuzes ─────────
  const mag = (ids) => ids.filter((d) => info.owner || IEDEREEN.includes(d));
  const tegel = (d) => `<button type="button" class="start-tegel" data-doel="${d}">${icoon(DOELEN[d].icoon)}<b>${esc(DOELEN[d].titel)}</b><small>${esc(DOELEN[d].sub)}</small></button>`;
  const tegels = (ids) => `<div class="start-tegels">${ids.map(tegel).join("")}</div><button type="button" class="ghost start-meer" data-doel="meer">Meer manieren</button>`;
  const keuzes = () => (info.owner ? tegels(EERST) : info.providers ? tegels(LID_EERST)
    : `<div class="start-tegels">${mag([...EERST, ...MEER]).map(tegel).join("")}</div><p class="muted">Staat je mail nu ergens anders? Dat kan zodra alle servers van deze cloud zijn bijgewerkt.</p>`);
  const stand = (s) => (s.error ? s.error : s.finished ? `Klaar, ${mails(s.imported)} opgehaald` : !s.on ? "Verbonden, nog niet begonnen" : s.complete ? `Bij, ${mails(s.imported)} opgehaald` : s.imported ? `Bezig, ${mails(s.imported)} opgehaald` : "Het ophalen begint zo");
  const rij = (s) => `<li><button type="button" class="meer-row" data-bron="${esc(s.id)}">${icoon(s.plan ? "verhuis" : "mail")}<span class="grow">${esc(s.address)}<small>${esc(stand(s))}</small></span>${s.plan ? '<span class="val">Verhuisplan</span>' : ""}${icoon("rechts", "chev")}</button></li>`;
  const bronnen = () => (info.sources.length ? `<ul class="meer-group">${info.sources.map(rij).join("")}</ul>` : "");
  function klik(e) {
    const b = e.target.closest("[data-doel], [data-bron]"); if (!b) return;
    if (b.dataset.doel) return info ? begin(b.dataset.doel) : void eerst(() => begin(b.dataset.doel)).catch((x) => { root.textContent = x.message; });
    const s = info.sources.find((x) => x.id === b.dataset.bron);
    if (s.plan) open(() => plan(s.id)); else location.hash = s.id === "gmail" ? "instellingen/gmail" : "instellingen/mailkopie";
  }

  /** In een lege inbox: is er nog nergens mail, dan staan hier de keuzes. Een opgeruimde inbox blijft gewoon leeg. */
  async function leeg(ul, mail) {
    const hoort = () => mail.folder === "inbox" && !mail.q && !mail.label && !mail.items.length;
    if (!hoort()) return;
    lijst = ul;
    const teken = () => {
      if (!info?.empty) return;
      const bezig = info.sources.some((s) => s.on || s.finished);
      ul.innerHTML = `<li class="mailstart"><h2>${bezig ? "Je mail komt eraan" : "Waar wil je mee beginnen?"}</h2>${bezig ? `<p class="muted">Dit gaat vanzelf door, ook als je de app sluit.</p>${bronnen()}<button type="button" class="ghost start-meer" data-doel="alles">Nog iets toevoegen</button>` : keuzes()}</li>`;
      ul.firstElementChild.onclick = klik;
    };
    tekenLeeg = () => { if (hoort()) teken(); };
    teken();
    try { await haalOp(); } catch { return; } // een oudere server of geen verbinding
    if (hoort()) teken();
  }
  function render() {
    getekend = JSON.stringify(info);
    root.innerHTML = `<h2>Mail starten of verhuizen</h2>${bronnen()}${keuzes()}`;
    root.onclick = klik;
  }

  // Zolang er mail wordt opgehaald, loopt het getal mee: op het scherm bij Instellingen en in de lege inbox.
  const loopt = () => info.sources.some((s) => s.on && !s.complete && !s.error);
  houdBij("mailstart", async () => { await haalOp(); if (JSON.stringify(info) !== getekend) render(); return loopt(); });
  houdBij(() => !dlg.open && info?.sources.length && !document.querySelector("#tab-mail").hidden && !!lijst?.querySelector(".mailstart"), async () => {
    await haalOp(); if (info.empty) tekenLeeg(); else reloadMail(); return loopt();
  });

  // ───────── Het venster ─────────
  const kop = (titel) => `<div class="row"><h2 class="grow">${esc(titel)}</h2><button type="button" class="ghost" data-sluit>Sluiten</button></div>`;
  /** Een nieuw scherm in het venster. Geeft terug of dat scherm er nog staat. */
  function scherm(titel, html) {
    clearInterval(timer); const mijn = ++beurt;
    dlg.innerHTML = kop(titel) + html;
    return () => dlg.open && mijn === beurt;
  }
  const open = (toon) => { toon(); if (!dlg.open) { dlg.showModal(); metTerugknop(dlg); } };
  dlg.addEventListener("close", () => {
    clearInterval(timer); beurt++; dlg.innerHTML = ""; // ook een ingetypt wachtwoord
    haalOp().then(() => { if (!root.hidden) render(); if (lijst?.querySelector(".mailstart")) reloadMail(); }).catch(() => {});
  });
  /** Ergens anders heen: eerst het venster dicht (dat zet de terugknop recht), dan pas door. */
  function naar(hash, daarna) {
    addEventListener("popstate", () => setTimeout(() => { location.hash = hash; if (daarna) setTimeout(daarna, 50); }), { once: true });
    dlg.close();
  }
  dlg.addEventListener("click", (e) => {
    const b = e.target.closest("[data-sluit], [data-naar], [data-doel]"); if (!b) return;
    if (b.dataset.doel) begin(b.dataset.doel); else if (b.dataset.naar) { e.preventDefault(); naar(b.dataset.naar); } else dlg.close();
  });
  /** Eén opdracht tegelijk; een fout komt onder het formulier. */
  async function doe(werk) {
    const fout = dlg.querySelector(".error"), knoppen = [...dlg.querySelectorAll("form button")];
    fout.textContent = ""; knoppen.forEach((b) => (b.disabled = true));
    try { await werk(); } catch (e) { fout.textContent = e.message; } finally { knoppen.forEach((b) => (b.disabled = false)); }
  }
  const knoppen = (tekst) => `<p class="error" role="alert"></p><div class="row-actions"><button class="primary">${esc(tekst)}</button></div>`;
  const gaNaar = (hash, tekst) => `<div class="row-actions"><button type="button" class="primary" data-naar="${hash}">${esc(tekst)}</button></div>`;
  const adresRegel = () => `<div class="copyline"><input id="startAdres" readonly value="${esc(info.address)}" aria-label="Je adres"><button type="button" class="ghost" data-copy="startAdres">Kopiëren</button></div>`;
  /** Zolang mail van buiten hier niet aankomt, hoort dat erbij te staan. */
  async function meldBereik(staat) {
    const b = await api("/api/mail-start/bereik").catch(() => null), p = dlg.querySelector("[data-bereik]");
    if (staat() && p && b && !b.in) { p.className = "note"; p.innerHTML = `Mail van buiten komt hier nu nog niet aan. ${info.owner ? 'Wat daarvoor nodig is, staat bij <a href="#instellingen/gezondheid" data-naar="instellingen/gezondheid">Gezondheid</a>.' : "De eigenaar van deze cloud regelt dat."}`; }
  }

  function begin(doel) {
    const d = DOELEN[doel];
    if (doel === "meer" || doel === "alles") return open(() => scherm(doel === "meer" ? "Meer manieren" : "Mail erbij", `<div class="start-tegels">${mag(doel === "meer" ? MEER : [...EERST, ...MEER]).map(tegel).join("")}</div>`));
    if (d.haal) return open(() => vraagAdres(doel));
    if (doel === "programma") { if (dlg.open) naar("instellingen/mailprogramma"); else location.hash = "instellingen/mailprogramma"; return; }
    open({ nieuw, samen, bestand: () => bestand("google"), doorsturen, domein }[doel]);
  }

  // ───────── Zonder iets op te halen ─────────
  const nieuwPostvak = () => naar("instellingen/postvakken", () => postvakken.nieuw());
  function nieuw() {
    const staat = scherm("Nieuw e-mailadres", `<p>Dit adres heb je al:</p>${adresRegel()}<p data-bereik></p><p class="muted">Wil je er nog een, bijvoorbeeld voor je werk of een vereniging?</p>
      <div class="row-actions"><button type="button" class="primary" data-maak>Nog een adres maken</button></div>`);
    dlg.querySelector("[data-maak]").onclick = nieuwPostvak; meldBereik(staat);
  }
  async function samen() {
    const staat = scherm("Samen een postvak", '<p class="muted">Even kijken…</p>'), d = await api("/api/postvakken").catch((e) => ({ fout: e.message }));
    if (!staat()) return;
    const alleen = d.people?.length < 2;
    scherm("Samen een postvak", d.fout ? `<p class="error" role="alert">${esc(d.fout)}</p>` : `<p>Eén adres dat jullie allemaal lezen en beantwoorden, zoals familie@${esc(d.domain)}. Ieder houdt daarnaast zijn eigen mail.</p>
      ${alleen ? `<p class="note">Je bent nu de enige in deze cloud. Nodig eerst iemand uit.</p>${gaNaar("instellingen/gebruikers", "Iemand uitnodigen")}` : '<div class="row-actions"><button type="button" class="primary" data-maak>Postvak maken</button></div>'}`);
    const b = dlg.querySelector("[data-maak]"); if (b) b.onclick = nieuwPostvak;
  }
  function bestand(soort) {
    const [, stappen] = BESTANDEN[soort];
    scherm("Uit een bestand", `<label>Waar komt je mail vandaan<select name="soort">${Object.entries(BESTANDEN).map(([k, [naam]]) => `<option value="${k}" ${k === soort ? "selected" : ""}>${esc(naam)}</option>`).join("")}</select></label>
      <ol class="howto">${stappen.map((s) => `<li>${s}</li>`).join("")}</ol>${soort === "outlook" ? "" : `<p class="muted">Wat hier al staat, wordt overgeslagen.</p>${gaNaar("instellingen/importeren", "Bestanden kiezen")}`}`);
    dlg.querySelector("select").onchange = (e) => bestand(e.target.value);
  }
  function doorsturen() {
    const staat = scherm("Laten doorsturen", `<p data-bereik></p><ol class="howto"><li>Kopieer je adres hier:${adresRegel()}</li>
      <li>Stel bij je oude mail in dat nieuwe berichten daarheen gaan. ${Object.values(DOORSTUREN).map(([url, t]) => `<a href="${url}" target="_blank" rel="noopener">${t}</a>`).join(" · ")}</li><li>Vaak krijg je hier eerst een bericht om dat te bevestigen.</li></ol>
      <p class="muted">Je oude mail komt niet mee.${info.providers ? " Kies daarvoor 'Eén keer ophalen'." : ""}</p>${info.providers ? '<div class="row-actions"><button type="button" class="ghost" data-doel="eenkeer">Eén keer ophalen</button></div>' : ""}`);
    meldBereik(staat);
  }
  function domein() {
    const staat = scherm("Je eigen domein", `<p>Met een eigen domein houd je je adres. Deze cloud gebruikt nu ${esc(info.domain)}.</p><ol class="howto"><li>Haal eerst je oude mail op. Dat kan terwijl alles nog bij je oude aanbieder binnenkomt.</li>
      <li>Maak hier dezelfde adressen aan.</li><li>Laat als laatste je domein naar deze cloud wijzen. Pas dan komt nieuwe mail hier.</li></ol><p data-bereik></p><div class="row-actions"><button type="button" class="primary" data-doel="over">Oude mail ophalen</button></div>`);
    meldBereik(staat);
  }

  // ───────── Een ander postvak ophalen ─────────
  function vraagAdres(doel, adres = "") {
    scherm(DOELEN[doel].titel, `<form><label>${doel === "gezin" ? "Hun oude e-mailadres" : "Je oude e-mailadres"}<input name="address" type="email" required value="${esc(adres)}" placeholder="Bijvoorbeeld jij@voorbeeld.nl" autocomplete="email"></label>
      <p class="muted">Wij zoeken op waar het staat. Er verandert daar niets.</p>${knoppen("Verder")}</form>`);
    const f = dlg.querySelector("form"); f.onsubmit = (e) => { e.preventDefault(); doe(async () => {
      const address = f.elements.address.value.trim().toLowerCase(), staat = beurt, gevonden = await api("/api/mail-start/zoek", { method: "POST", body: { address } });
      if (staat !== beurt) return;
      if (gevonden.file) dicht(gevonden.file); else inloggen({ doel, address, provider: gevonden.provider, host: gevonden.host });
    }); };
    f.elements.address.focus();
  }
  function dicht(naam) {
    scherm(naam, `<p>${esc(naam)} laat geen andere programma's bij je mail. Met een bestand kan het wel.</p><div class="row-actions"><button type="button" class="primary">Laat zien hoe</button></div>`);
    dlg.querySelector(".primary").onclick = () => bestand(naam === "Proton" ? "proton" : "los");
  }
  /** Je eerste Gmail gaat via de Gmail-koppeling: die kan ook je Google-agenda volgen en later als vangnet dienen. */
  const viaGmail = (w) => info.owner && w.provider === "gmail" && info.gmailFree && ["naast", "over", "klein"].includes(w.doel);
  function inloggen(w) {
    const p = info.providers.find((x) => x.id === w.provider), microsoft = p.login === "microsoft";
    scherm("Inloggen", `<form autocomplete="off"><p>${esc(w.address)}</p><label>Aanbieder<select name="provider">${info.providers.map((x) => `<option value="${x.id}" ${x === p ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
      ${inlogVelden(p, { esc, microsoftReady: info.microsoftReady, host: w.host })}${knoppen(microsoft ? "Inloggen bij Microsoft" : "Verbinden")}</form>`);
    const form = dlg.querySelector("form"), f = form.elements;
    f.provider.onchange = () => inloggen({ ...w, provider: f.provider.value });
    form.onsubmit = (e) => { e.preventDefault(); doe(async () => {
      const staat = beurt, door = (x) => { if (staat === beurt) kiezen({ ...w, ...x }); };
      if (microsoft) return codeVragen(w, await api("/api/mail-kopie/microsoft", { method: "POST", body: { address: w.address, appId: f.appId?.value || undefined } }));
      const password = f.password.value;
      if (viaGmail(w)) { const r = await api("/api/gmail/test", { method: "POST", body: { address: w.address, password, scope: { days: 30, label: "" } } }); return door({ gmail: password, folders: r.labels }); }
      const d = await api("/api/mail-kopie", { method: "POST", body: { provider: p.id, address: w.address, password, host: f.host?.value || undefined } });
      door({ id: d.added, folders: d.sources.find((s) => s.id === d.added).folders });
    }); };
  }
  async function codeVragen(w, login) {
    if (!dlg.open) return;
    const staat = scherm("Log in bij Microsoft", `${microsoftCode(login, esc)}<p class="error" role="alert"></p><div class="row-actions"><a class="btn primary" href="${esc(login.url)}" target="_blank" rel="noopener">Microsoft openen</a></div>`);
    try { const d = await wachtOpMicrosoft(api, login, staat); if (d) kiezen({ ...w, id: d.added, folders: d.sources.find((s) => s.id === d.added).folders }); }
    catch (e) { dlg.querySelector(".error").textContent = e.message; }
  }

  async function kiezen(w) {
    const { haal } = DOELEN[w.doel], staat = scherm("Wat neem je mee?", '<p class="muted">Verbonden.</p>');
    const mensen = haal.voor ? ((await api("/api/postvakken").catch(() => null))?.people ?? []) : [];
    if (!staat()) return;
    const map = w.folders.find((x) => x.toUpperCase() === haal.folder) ?? "", keuze = (naam, opties, nu) => `<div class="seg">${opties.map(([v, t]) => `<label><input type="radio" name="${naam}" value="${v}" ${v === nu ? "checked" : ""}> ${t}</label>`).join("")}</div>`;
    scherm("Wat neem je mee?", `<form><div data-periode></div>
      ${haal.voor ? `<label>Voor wie<select name="wie">${mensen.map((m) => `<option value="${m.id}" ${m === mensen[1] ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select></label><small>Alleen deze persoon kan het lezen.${mensen.length < 2 ? " Nodig je gezinslid eerst uit bij Gebruikers; je kunt het postvak ook later delen." : ""}</small>`
        : info.owner ? `<fieldset><legend>Waar komt het</legend>${keuze("apart", [["", "Bij mijn mail"], ["1", "In een eigen postvak"]], haal.apart ? "1" : "")}</fieldset>` : ""}
      <details ${map ? "open" : ""}><summary>Alleen één map</summary><label>Map<select name="folder"><option value="">Alle mappen</option>${w.folders.map((x) => `<option value="${esc(x)}" ${x === map ? "selected" : ""}>${esc(mapNaam(x))}</option>`).join("")}</select></label></details>
      ${haal.once ? '<p class="muted">Zodra alles binnen is, stopt het en wordt je wachtwoord gewist.</p>' : ""}${knoppen("Begin met ophalen")}</form>`);
    const form = dlg.querySelector("form"), f = form.elements, plek = form.querySelector("[data-periode]"), eigen = !!info.eigenPeriode, folder = () => f.folder.value;
    const periode = w.gmail ? periodeKeuze(plek, { periode: haal.periode, eigen, gmail: true, schat: (k) => api("/api/gmail/schatting", { method: "POST", body: { address: w.address, password: w.gmail, scope: { ...k, label: folder() } } }) })
      : bronPeriode(plek, { id: w.id, periode: haal.periode }, { api, folder, eigen, nieuw: true });
    f.folder.addEventListener("change", periode.opnieuw);
    form.onsubmit = (e) => { e.preventDefault(); doe(async () => {
      const k = periode.waarde(), apart = info.owner && (haal.voor || f.apart?.value === "1"), map = folder(), id = w.gmail ? "gmail" : w.id;
      if (w.gmail) await api("/api/gmail", { method: "PUT", body: { mode: "naast", address: w.address, password: w.gmail, scope: { ...k, label: map }, apart } });
      else await api(`/api/mail-kopie/${id}`, { method: "PATCH", body: { on: true, ...k, folder: map, once: !!haal.once, ...(info.owner ? { apart } : {}), ...(haal.voor ? { members: [Number(f.wie.value)] } : {}) } });
      await postvakken.load();
      if (w.doel === "over") { info = await api(`/api/mail-start/plan/${id}`, { method: "PUT", body: { done: [] } }); plan(id); } else bezig(id);
    }); };
  }

  /** Ververst het venster zolang het open staat. */
  const volg = (staat, teken) => { timer = setInterval(async () => { try { await haalOp(); } catch { return; } if (staat()) teken(); }, 3000); };
  async function bezig(id) {
    const staat = scherm("Gelukt", `<p data-stand role="status"></p><p class="muted">Je kunt dit sluiten. Het gaat vanzelf door.</p>${gaNaar("mail", "Naar je mail")}`);
    const teken = () => { const s = info.sources.find((x) => x.id === id); if (s) dlg.querySelector("[data-stand]").textContent = `${stand(s)}.`; };
    await haalOp().catch(() => {}); if (!staat()) return;
    teken(); volg(staat, teken);
  }

  // ───────── Het verhuisplan ─────────
  /** Wat er nog moet gebeuren. `af` volgt uit hoe het ervoor staat; een stap met `zelf` vink je zelf af. */
  function stappen(s, bereik) {
    const zelfdeAdres = s.address.split("@")[1] === info.domain, [url, uitleg] = DOORSTUREN[s.provider] ?? [];
    const zelf = (id) => ({ zelf: id, af: s.plan.includes(id) });
    return [
      { titel: "Oude mail ophalen", tekst: stand(s), af: s.complete || !!s.finished },
      { titel: "Mail van buiten ontvangen", tekst: bereik?.in ? `${info.domain} wijst naar je cloud.` : info.owner ? (zelfdeAdres ? "Doe dit als laatste, dan gaat er niets verloren." : "Dit staat nog dicht.") : "De eigenaar van deze cloud regelt dat.", naar: info.owner ? "instellingen/gezondheid" : undefined, af: !!bereik?.in },
      { titel: "Mail naar buiten sturen", tekst: bereik?.out ? "Dit staat open." : info.owner ? "Dit staat nog dicht." : "De eigenaar van deze cloud regelt dat.", naar: info.owner ? "instellingen/mail" : undefined, af: !!bereik?.out },
      ...(zelfdeAdres ? [] : [
        { titel: "Oude adres laten doorsturen", tekst: bereik?.in ? `Naar ${info.address}.` : "Kan pas als mail van buiten hier aankomt.", dicht: !bereik?.in, url: bereik?.in && url, uitleg, ...zelf("doorsturen") },
        { titel: "Je nieuwe adres doorgeven", tekst: "Bank, overheid, werk, webwinkels en familie.", ...zelf("adressen") },
      ]),
      { titel: "Oude postvak loslaten", tekst: "Als er een paar weken niets belangrijks meer binnenkomt.", ...zelf("klaar") },
    ];
  }
  async function plan(id) {
    const staat = scherm("Je verhuisplan", '<p class="muted" data-kop></p><ol class="start-plan"></ol><p class="error" role="alert"></p><div class="row-actions"><button type="button" class="ghost" data-stop>Plan weghalen</button></div>');
    let bereik = null;
    const teken = () => {
      const s = info.sources.find((x) => x.id === id); if (!s?.plan) return dlg.close();
      const alle = stappen(s, bereik), eerste = alle.find((x) => !x.af);
      dlg.querySelector("[data-kop]").textContent = `${s.address}, ${alle.filter((x) => x.af).length} van ${alle.length} klaar`;
      dlg.querySelector(".start-plan").innerHTML = alle.map((x) => `<li class="${x.af ? "af" : x === eerste ? "nu" : ""}">
        ${x.zelf ? `<input type="checkbox" data-stap="${x.zelf}" aria-label="${esc(x.titel)}" ${x.af ? "checked" : ""} ${x.dicht && !x.af ? "disabled" : ""}>` : `<span class="glyph">${x.af ? icoon("vink", "klein") : ""}</span>`}
        <span><b>${esc(x.titel)}</b><small>${esc(x.tekst)}${x.url ? ` <a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.uitleg)}</a>` : ""}${x.naar && !x.af ? ` <a href="#${x.naar}" data-naar="${x.naar}">Bekijken</a>` : ""}</small></span></li>`).join("");
    };
    const bewaar = async (werk) => { dlg.querySelector(".error").textContent = ""; try { info = await werk(); } catch (e) { if (staat()) dlg.querySelector(".error").textContent = e.message; } if (staat()) teken(); };
    dlg.querySelector(".start-plan").onchange = (e) => {
      const nu = info.sources.find((x) => x.id === id).plan, stap = e.target.dataset.stap;
      bewaar(() => api(`/api/mail-start/plan/${id}`, { method: "PUT", body: { done: e.target.checked ? [...nu, stap] : nu.filter((x) => x !== stap) } }));
    };
    dlg.querySelector("[data-stop]").onclick = () => bewaar(() => api(`/api/mail-start/plan/${id}`, { method: "DELETE" }));
    teken(); if (!staat()) return;
    bereik = await api("/api/mail-start/bereik").catch(() => null); if (!staat()) return;
    teken(); volg(staat, teken);
  }

  /** Vanuit Wat mist er nog? (overzetten.js). */
  const eerst = (daarna) => haalOp().then(daarna);
  return { leeg, erbij: () => eerst(() => begin("alles")), verhuisplan: (id) => eerst(() => open(() => plan(id))), show: async (naam) => {
    if (naam !== "mailstart") return;
    if (!info) { info = { owner: !!me()?.owner, sources: [], ...(me()?.owner ? {} : { providers: [] }) }; render(); info = null; } // de tegels meteen: anders springt wat eronder staat straks omlaag
    try { await haalOp(); render(); } catch (e) { root.textContent = e.message; }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createMailstart({ ...c, postvakken: delen.postvakken }), instellingen: (d, naam) => d.show(naam) };
