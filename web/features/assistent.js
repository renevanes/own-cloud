import { icoon } from "/shared/iconen.js";
import { inCloud as vraagCloud, opToestel } from "/shared/denken.js";
import { bytes } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";
import { zetZwevend, zwevendAan } from "./zwevend.js";
import { opdracht } from "./opdracht.js";
import { onthoudvoorstel } from "./onthoudvoorstel.js";
import { direct, leestTerug, maakPraten, praatDoor, zetDirect, zetDoor, zetTerug } from "./praten.js";
import { wanneer } from "./vandaag.js";
import { wijsAan } from "./wijzen.js";

const NAAM = { telefoon: "Op deze telefoon", cloud: "In je cloud" };
const SOORT = { agenda: ["Agenda", "agenda"], taken: ["Taken", "taken"], mail: ["Mail", "mail"], notities: ["Notities", "notitie"], contacten: ["Contacten", "contacten"], bestanden: ["Bestanden", "map"], fotos: ["Foto's", "foto"], werk: ["Klanten, uren en facturen", "bedrijf"], wiki: ["Wiki", "wiki"], tickets: ["Tickets", "hulp"], apparaten: ["Apparaten", "computer"], papieren: ["Papieren", "archief"] };
const ICOON = (soort) => SOORT[soort]?.[1] ?? "weergave"; // de weg naar een scherm of instelling heeft geen eigen soort
const LENGTE = { kort: "Kort", normaal: "Gewoon", uitgebreid: "Uitgebreid" };
const VOORBEELD = ["Wat staat er vandaag op het programma?", "Wat staat er in mijn nieuwe mail?", "Waar zet ik meldingen uit?", "Zet morgen 15 uur tandarts in mijn agenda"], VOORBEELD_WERK = "Wie moet mij nog betalen?";
const BEWAAR = "assistentPlek";
const KAN_NIET = "De processor van deze server kan geen taalmodel draaien. Op een Raspberry Pi heb je daar een model 5 voor nodig. Op je telefoon kan het wel, in de app.";

/**
 * De eigen AI-assistent (src/assistent). Het model draait op deze telefoon (alleen in de app) of op je eigen server. In beide
 * gevallen zoekt je cloud eerst op wat bij de vraag past. Het gesprek staat alleen in dit scherm en wordt nergens bewaard.
 */
export function createAssistent({ api, esc, section, vandaag, openers, gedrag }) {
  const $ = (s, el = document) => el.querySelector(s), tab = $("#tab-assistent"), gesprek = $("#aiGesprek"), form = $("#aiForm"), veld = form.elements.vraag, plekKeuze = $("#aiPlek");
  const root = section("assistent", "Assistent"), fold = { open: null }, app = typeof window.EigenPhone?.aiInfo === "function" ? window.EigenPhone : null;
  const st = { cloud: null, fout: "", beurten: [], bezig: null };

  // ───────── Waar kan hij nadenken? ─────────
  const telefoon = () => { try { return JSON.parse(app?.aiInfo() ?? "null"); } catch { return null; } };
  const telModel = (t = telefoon()) => t?.kan ? t.modellen.find((m) => m.id === t.gekozen && m.stand === "klaar") ?? t.modellen.find((m) => m.stand === "klaar") : null;
  const cloudKlaar = () => st.cloud?.cloud.stand === "klaar" || !!st.cloud?.cloud.gebruikt;
  /** Is er een nieuwer model dan wat er nu antwoordt, en is dat nog niet gekozen? */
  const opvolger = (lijst, m) => lijst?.find((x) => x.id === m?.opvolger && (x.stand ?? "uit") === "uit");
  function nieuwer() {
    const t = telefoon(), c = st.cloud, oud = c?.eigenaar && c.cloud.stand === "klaar" && c.modellen.find((x) => x.id === c.cloud.model.id);
    return [["telefoon", opvolger(t?.modellen, telModel(t))], ["cloud", opvolger(c?.modellen, oud)]].filter(([, m]) => m)
      .map(([waar, m]) => `<div class="ai-kaart"><p><b>${waar === "cloud" ? "Nieuwer model voor je cloud" : "Nieuwer model voor deze telefoon"}</b><br><small class="muted">${esc(m.versie)}. Je huidige model blijft werken tot het nieuwe klaarstaat.</small></p><div class="row-actions"><button type="button" class="ghost" data-haal="${waar}" data-model="${esc(m.id)}">Ophalen (${bytes(m.grootte)})</button></div></div>`).join("");
  }
  const plekken = () => [...(telModel() ? ["telefoon"] : []), ...(cloudKlaar() ? ["cloud"] : [])];
  /** Jouw keuze; anders de telefoon als daar een model staat, want die hoeft niets te delen met je mail en is meestal sneller. */
  const plek = () => { const p = plekken(), wil = localStorage.getItem(BEWAAR); return p.includes(wil) ? wil : p[0] ?? null; };

  async function laad() { try { st.cloud = await api("/api/assistent"); st.fout = ""; } catch (e) { st.fout = e.status === 404 ? "Je servers worden nog bijgewerkt. De assistent kan daarna." : e.message; } }
  const bezigMetOphalen = () => st.cloud?.cloud.stand === "ophalen" || telefoon()?.modellen?.some((m) => ["ophalen", "controle", "wacht"].includes(m.stand)) || praten.ophalen();

  const praten = maakPraten({ form, veld, esc, telefoon, cloud: () => st.cloud, haal: (waar, id) => haal(waar, id), vraag: (t) => vraag(t, true) });

  // ───────── Tekenen ─────────
  const voortgang = (naam, deel, tekst) => `<div class="ai-kaart"><p><b>${esc(naam)}</b><br><small class="muted">${esc(tekst)}</small></p><div class="ai-balk"><i style="width:${Math.round((deel || 0) * 100)}%"></i></div></div>`;
  const telTekst = (m) => (m.stand === "wacht" ? "Wacht op wifi" : m.stand === "controle" ? "Wordt gecontroleerd" : `Wordt opgehaald, ${Math.floor((m.deel || 0) * 100)}%`);
  const cloudTekst = (c) => (c.controle ? "Wordt gecontroleerd" : `Wordt opgehaald, ${Math.floor((c.deel || 0) * 100)}%`);

  function begin() {
    const t = telefoon(), c = st.cloud;
    if (plek()) return `<div class="ai-begin">${icoon("assistent")}<h3>Waar kan ik mee helpen?</h3><p class="muted">Alles blijft op je eigen server en telefoon. Een eigen model vergist zich soms: tik op een bron om het na te kijken.</p>${[...VOORBEELD.slice(0, st.cloud?.werk ? 3 : 4), ...(st.cloud?.werk ? [VOORBEELD_WERK] : [])].map((v) => `<button type="button" class="voorbeeld" data-vraag="${esc(v)}">${esc(v)}</button>`).join("")}${nieuwer()}</div>`;
    const m = t?.kan && t.modellen.find((x) => x.id === t.aanrader), s = c?.eigenaar && c.modellen.find((x) => x.id === c.aanrader), loopt = [
      ...(t?.modellen ?? []).filter((x) => ["ophalen", "controle", "wacht"].includes(x.stand)).map((x) => voortgang(NAAM.telefoon, x.deel, telTekst(x))),
      ...(c?.cloud.stand === "ophalen" ? [voortgang(NAAM.cloud, c.cloud.deel, cloudTekst(c.cloud))] : [])];
    const mis = [t?.modellen?.find((x) => x.stand === "fout")?.fout, c?.cloud.fout, st.fout].filter(Boolean);
    const knoppen = loopt.length ? "" : [m ? `<button type="button" class="primary" data-haal="telefoon">Op deze telefoon zetten (${bytes(m.grootte)})</button>` : "", s ? `<button type="button" class="${m ? "ghost" : "primary"}" data-haal="cloud">In je cloud zetten (${bytes(s.grootte)})</button>` : ""].join("");
    return `<div class="ai-begin">${icoon("assistent")}<h3>Je eigen assistent</h3>
      <p class="muted">Stel vragen over je mail, agenda, bestanden en foto's, of over hoe de app werkt. Het taalmodel draait op je eigen server of telefoon. Je vragen gaan naar geen enkele AI-dienst.</p>
      ${loopt.join("")}${mis.map((x) => `<p class="error" role="alert">${esc(x)}</p>`).join("")}${knoppen ? `<div class="row-actions">${knoppen}</div>` : loopt.length ? "" : c && !mis.length ? `<p>${c.eigenaar && c.cloud.kan === false ? KAN_NIET : c.eigenaar ? "Deze server heeft te weinig geheugen voor een taalmodel. Op je telefoon kan het wel, in de app." : "De eigenaar van deze cloud kan de assistent aanzetten."}</p>` : ""}</div>`;
  }

  /** Vet en opsommingen, verder gewone tekst: geen links of plaatjes, ook niet als die in een mail stonden. */
  const opmaak = (t) => esc(t.trim()).replace(/^#+ +/gm, "").replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/^( *)[*-] +/gm, "$1• ");
  function beurt(b, i) {
    if (b.kaart) return `<div class="ai-ik">${esc(b.vraag)}</div>${kaart(b, i)}`;
    const wacht = b === st.bezig && (!b.antwoord || tussen(b)) ? `<span class="muted">${b.stap ?? "Even zoeken…"}</span>` : "";
    const bron = b !== st.bezig && b.bronnen?.length ? `<div class="ai-bronnen">${b.bronnen.map((r, n) => `<button type="button" data-bron="${i}:${n}">${icoon(ICOON(r.soort))}<span>${esc(r.titel)}</span></button>`).join("")}</div>` : "";
    return `<div class="ai-ik">${esc(b.vraag)}</div><div class="ai-hij"><div class="tekst">${wacht}${b === st.bezig && tussen(b) ? "" : opmaak(b.antwoord ?? "")}</div>${b.fout ? `<p class="error" role="alert">${esc(b.fout)}</p>` : ""}${b.let ? `<small>${esc(b.let)}</small>` : ""}${b !== st.bezig && b.antwoord ? acties(b, i) : ""}${bron}${b !== st.bezig ? voorstel(b, i) : ""}</div>`;
  }
  const acties = (b, i) => `<div class="ai-acties">${praten.kanLezen() ? `<button type="button" class="ghost icoonknop" data-lees="${i}" aria-label="${praten.leest(b) ? "Stoppen met voorlezen" : "Voorlezen"}">${icoon(praten.leest(b) ? "stop" : "voorlezen")}</button>` : ""}<button type="button" class="ghost icoonknop" data-kopie="${i}" aria-label="Antwoord kopiëren">${icoon("kopieer")}</button><button type="button" class="ghost icoonknop" data-bewaar="${i}" aria-label="Bewaren als notitie">${icoon("notitie")}</button></div>`;
  /** Vertelde je iets blijvends over jezelf? Hij bewaart het pas na een tik op Onthouden. */
  const voorstel = (b, i) => (!b.voorstel ? "" : b.onthouden ? `<small>${esc(b.onthouden)}</small>`
    : `<div class="ai-kaart"><p><b>Zal ik dit onthouden?</b><br>${esc(b.voorstel)}</p><div class="row-actions"><button type="button" class="primary" data-onthoud="${i}">Onthouden</button><button type="button" class="ghost" data-laat="${i}">Nee</button></div></div>`);
  function kaart(b, i) {
    const p = b.kaart, onthoud = p.soort === "onthoud", notitie = p.soort === "notitie" || onthoud, w = notitie ? "" : wanneer(p);
    if (b.gedaan) return `<div class="ai-hij">${esc(b.gedaan)}</div>`;
    return `<div class="ai-kaart"><p><b>${onthoud ? "Dit onthoudt de assistent" : notitie ? "Notitie" : p.soort === "taak" ? "Taak" : "Afspraak"}${w ? `: ${esc(w)}` : ""}</b><br>${esc(notitie ? p.tekst : p.titel)}</p>
      <div class="row-actions"><button type="button" class="primary" data-doe="${i}">${onthoud ? "Onthouden" : "Toevoegen"}</button>${onthoud ? `<button type="button" class="ghost" data-notitie="${i}">Als notitie</button>` : notitie ? "" : `<button type="button" class="ghost" data-pas="${i}">Aanpassen</button>`}<button type="button" class="ghost" data-toch="${i}">Toch een vraag</button></div></div>`;
  }
  function teken(naarOnder = true) {
    const p = plekken(), nu = plek();
    form.hidden = !nu && !st.beurten.length; $("#aiNieuw").hidden = !st.beurten.length;
    plekKeuze.hidden = p.length < 2; plekKeuze.innerHTML = p.map((x) => `<option value="${x}" ${x === nu ? "selected" : ""}>${NAAM[x]}</option>`).join("");
    gesprek.innerHTML = st.beurten.length ? st.beurten.map(beurt).join("") : begin();
    if (naarOnder && st.beurten.length) gesprek.scrollTop = gesprek.scrollHeight;
    praten.teken();
  }
  function knop() { const b = $("#aiKnop"), stop = !!st.bezig, hoort = praten.bezig(); b.disabled = hoort && !praten.luistert(); b.innerHTML = icoon(hoort ? "vink" : stop ? "stop" : "verzonden"); b.setAttribute("aria-label", hoort ? "Klaar met praten" : stop ? "Stoppen" : "Vraag stellen"); }
  praten.bijKnop(knop);
  /** Tijdens het antwoorden alleen de laatste tekst bijwerken; meelopen zolang je zelf niet omhoog hebt geschoven. */
  function groei() {
    const el = gesprek.querySelector(".ai-hij:last-child .tekst"); if (!el || !st.bezig) return;
    const onder = gesprek.scrollHeight - gesprek.scrollTop - gesprek.clientHeight < 80;
    el.innerHTML = st.bezig.antwoord && !tussen(st.bezig) ? opmaak(st.bezig.antwoord) : `<span class="muted">${st.bezig.stap}</span>`;
    if (onder) gesprek.scrollTop = gesprek.scrollHeight;
  }

  // ───────── Een vraag stellen ─────────
  const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
  /** Een samenvatting van één stuk. Is het te lang om in één keer te lezen, dan eerst per deel de hoofdpunten en daar één verhaal van. */
  async function vatSamen(b, waar) {
    const punten = [], stel = (extra) => (waar === "telefoon" ? opTelefoon : inCloud)(b, { vraag: b.vraag, tz: tz(), over: { ...b.over, ...extra } });
    for (let d = 0; d < (b.delen ?? 1); d++) {
      b.antwoord = ""; b.deel = d; await stel({ deel: d });
      if (b.gestopt || b !== st.bezig || !(b.delen > 1)) return;
      if (b.antwoord.trim()) punten.push(b.antwoord.trim().slice(0, 2000));
    }
    b.antwoord = ""; b.deel = null; b.stap = "Samenvatting maken…"; groei(); if (punten.length) await stel({ punten });
    if (b.ingekort) b.let = "Dit is erg lang. De samenvatting gaat over het eerste deel.";
  }
  /** Een antwoord dat alleen een tussenstap is, komt niet op het scherm. */
  const tussen = (b) => b.delen > 1 && b.deel != null;
  const eerder = (b) => st.beurten.slice(0, st.beurten.indexOf(b)).filter((x) => x.antwoord && !x.kaart).slice(-3).flatMap((x) => [{ rol: "ik", tekst: x.vraag }, { rol: "assistent", tekst: x.antwoord.slice(0, 4000) }]);

  /** Wat er onder een vraag binnenkomt: eerst waar het vandaan komt, dan de tekst. */
  const stukje = (b) => (o) => {
    if (o.bronnen) { b.bronnen = o.bronnen; b.delen = o.delen; b.ingekort = o.ingekort; b.stap = tussen(b) ? `Deel ${b.deel + 1} van ${b.delen} lezen…` : o.wachtend ? "Wacht op een andere vraag…" : "Aan het lezen…"; }
    if (o.t) b.antwoord = (b.antwoord ?? "") + o.t;
    groei();
  };
  async function inCloud(b, vraag) { b.stop = new AbortController(); await vraagCloud(vraag, b.stop.signal, stukje(b)); }

  async function opTelefoon(b, vraag) {
    let v;
    try { v = await api("/api/assistent/vraag", { method: "POST", body: vraag }); }
    catch (e) {
      if ((e.status && e.status !== 503) || vraag.over) throw e;
      // Zonder verbinding kan hij nog wel praten en schrijven, alleen niet bij je gegevens.
      b.let = "Zonder verbinding met je cloud: dit antwoord gebruikt je gegevens niet.";
      v = { bronnen: [], max: 450, temp: 0.3, berichten: [{ role: "system", content: `Je bent de assistent van Eigen Cloud. Antwoord in het Nederlands, kort en duidelijk. Je kunt nu niet bij de agenda, mail of andere gegevens van de gebruiker; zeg dat als ernaar gevraagd wordt. Verzin niets. Vandaag is het ${new Date().toLocaleDateString("nl-NL", { dateStyle: "full" })}.` },
        ...vraag.gesprek.map((g) => ({ role: g.rol === "ik" ? "user" : "assistant", content: g.tekst.slice(0, 1200) })), { role: "user", content: vraag.vraag }] };
    }
    if (b !== st.bezig) return;
    const bij = stukje(b); bij(v); b.stop = new AbortController(); await opToestel(app, v, b.stop.signal, bij);
  }

  /** Iets laten schrijven, buiten het gesprek om: een antwoord op een mail (voorstel.js) of een tekst van Compliance (`soort`). Geeft { tekst, bron, voor, na, vast }, of null als je stopte. */
  let schrijft = null;
  async function schrijf(klaar, { bij, rem }, soort = "klaar") {
    if (!st.cloud) await laad();
    const waar = plek(), uit = { tekst: "" }, vraag = { vraag: "antwoord", [soort]: klaar }, stuk = ({ t, ...rest }) => { Object.assign(uit, rest); if (t) uit.tekst += t; bij(uit); };
    // Een antwoord met één tik is meestal een vaste zin (`vast`): die is er meteen, en daar hoeft geen model voor te draaien.
    const v = waar === "cloud" && (klaar.eigen || klaar.sjabloon) ? null : await api("/api/assistent/vraag", { method: "POST", body: vraag }); if (rem.signal.aborted) return null;
    if (v?.vast) { stuk(v); stuk({ t: v.vast }); return uit; }
    if (!waar) throw new Error("Hiervoor heeft de assistent een taalmodel nodig. Dat zet je aan bij Instellingen, Assistent.");
    if (st.bezig) stop(); schrijft?.abort(); schrijft = rem;
    try {
      if (waar === "cloud") await vraagCloud(vraag, rem.signal, stuk);
      else { stuk(v); if (uit.bron !== undefined) await opToestel(app, v, rem.signal, stuk); }
      if (uit.bron === undefined) throw new Error("Je servers worden nog bijgewerkt. De assistent kan dit daarna.");
      return uit;
    } finally { if (schrijft === rem) schrijft = null; }
  }

  async function beantwoord(b) {
    const waar = plek(); if (!waar) return;
    schrijft?.abort(); st.bezig = b; b.stap = "Even zoeken…"; teken();
    try {
      if (b.over) await vatSamen(b, waar); else await (waar === "telefoon" ? opTelefoon : inCloud)(b, { vraag: b.vraag, tz: tz(), gesprek: eerder(b) });
      if (tussen(b)) b.antwoord = ""; // onderweg gestopt: hoofdpunten van een deel zijn nog geen samenvatting
      if (!b.antwoord && !b.gestopt) b.fout = "Er kwam geen antwoord. Probeer het anders te vragen.";
    } catch (e) { if (tussen(b)) b.antwoord = ""; if (!b.gestopt) b.fout = e.message; }
    if (st.bezig === b) st.bezig = null;
    if (b.gestopt) b.let = "Gestopt.";
    if (b.antwoord && !b.over && st.cloud?.mijn.onthoud) b.voorstel = onthoudvoorstel(b.vraag, [...st.cloud.mijn.onthoud, st.cloud.mijn.over, ...geweigerd]);
    teken();
    if (b.gesproken && b.antwoord && !b.gestopt && (leestTerug() || praatDoor()) && zichtbaar()) praten.lees(b, () => teken(false), () => { if (praatDoor() && zichtbaar() && !st.bezig && !document.hidden) praten.verder(); });
  }
  /** Wat je in dit gesprek niet wilde laten onthouden; dat vraagt hij niet nog eens. */
  const geweigerd = [];
  async function onthoud(tekst) {
    if (!st.cloud) await laad(); if (!st.cloud) throw new Error(st.fout);
    st.cloud.mijn = await api("/api/assistent/mijn", { method: "PUT", body: { onthoud: [...(st.cloud.mijn.onthoud ?? []), tekst].slice(-40) } });
    return "Dat onthoud ik. Je vindt het terug bij Instellingen, Assistent.";
  }
  function stop() { const b = st.bezig; if (!b) return; b.gestopt = true; b.stop?.abort(); if (!b.stop) { st.bezig = null; b.let = "Gestopt."; teken(); } }
  function vraag(tekst, gesproken = false) {
    tekst = tekst.trim(); if (!tekst || st.bezig) return;
    veld.value = ""; hoogte(); praten.stil();
    const b = { vraag: tekst, gesproken, kaart: opdracht(tekst) };
    st.beurten.push(b);
    if (b.kaart) teken(); else beantwoord(b);
  }

  const hoogte = () => { veld.style.height = "auto"; veld.style.height = `${Math.min(132, veld.scrollHeight + 2)}px`; };
  veld.oninput = hoogte;
  veld.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } };
  form.onsubmit = (e) => { e.preventDefault(); if (praten.bezig()) praten.verstuur(); else if (st.bezig) stop(); else vraag(veld.value); };
  plekKeuze.onchange = () => localStorage.setItem(BEWAAR, plekKeuze.value);
  $("#aiNieuw").onclick = () => { stop(); praten.weg(); praten.stil(); st.beurten = []; st.bezig = null; teken(); veld.focus(); };
  gesprek.onclick = async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const d = b.dataset, nr = Number(d.doe ?? d.pas ?? d.toch ?? d.notitie), item = st.beurten[nr];
    try {
      if (d.vraag) vraag(d.vraag);
      else if (d.haal) await haal(d.haal, d.model);
      else if (d.bron) { const [i, n] = d.bron.split(":"), r = st.beurten[i].bronnen[n]; await verlaat(); if (openers[r.soort]) await openers[r.soort](r, [r]); else if (r.naar) await wijsAan(r); }
      else if (d.lees) praten.lees(st.beurten[d.lees], () => teken(false));
      else if (d.kopie) { await navigator.clipboard.writeText(st.beurten[d.kopie].antwoord.trim()); melding("Gekopieerd."); }
      else if (d.bewaar) { const x = st.beurten[d.bewaar], n = await api("/api/notities", { method: "POST", body: { titel: x.vraag.slice(0, 120), tekst: x.antwoord.trim() } }); melding("Notitie erbij.", () => api(`/api/notities/${n.id}`, { method: "DELETE" })); }
      else if (d.onthoud) { const x = st.beurten[d.onthoud]; b.disabled = true; x.onthouden = await onthoud(x.voorstel); teken(false); }
      else if (d.laat) { const x = st.beurten[d.laat]; geweigerd.push(x.voorstel); x.voorstel = null; teken(false); }
      else if (d.toch) { item.kaart = null; st.beurten.splice(nr, 1); st.beurten.push(item); await beantwoord(item); }
      else if (d.pas) await vandaag.aanpassen(item.kaart, () => { item.gedaan = "Opgeslagen."; teken(); });
      else if (d.notitie) { item.kaart.soort = "notitie"; teken(); }
      else if (d.doe && item.kaart.soort === "onthoud") {
        b.disabled = true; item.gedaan = await onthoud(item.kaart.tekst); teken();
      }
      else if (d.doe) {
        b.disabled = true;
        if (item.kaart.soort === "notitie") { const n = await api("/api/notities", { method: "POST", body: { titel: "", tekst: item.kaart.tekst } }); melding("Notitie erbij.", () => api(`/api/notities/${n.id}`, { method: "DELETE" })); }
        else await vandaag.voegToe(item.kaart);
        item.gedaan = item.kaart.soort === "notitie" ? "Het staat in je notities." : item.kaart.soort === "taak" ? "Het staat bij je taken." : "Het staat in je agenda."; teken();
      }
    } catch (err) { b.disabled = false; melding(err.message); }
  };

  // ───────── Aanzetten en instellen ─────────
  let verlaat = async () => {};
  async function haal(waar, id) {
    if (waar === "telefoon") app.aiOphalen(id ?? telefoon().aanrader);
    else { await api(waar === "cloudspraak" ? "/api/assistent/spraakmodel" : "/api/assistent/model", { method: "PUT", body: { model: id ?? st.cloud.aanrader } }); await laad(); }
    ververs();
  }
  const inBeeld = () => !root.hidden && !$("#tab-instellingen").hidden;
  /** Staat het gesprek in beeld, op de eigen pagina of zwevend (zwevend.js)? */
  const zichtbaar = () => gesprek.getClientRects().length > 0;
  function ververs() { if (zichtbaar() && !st.bezig) teken(false); if (inBeeld()) tekenInstellingen(); volg(); }
  let timer;
  /** Zolang er iets wordt opgehaald: elke paar seconden kijken hoe ver het is. */
  function volg() { clearTimeout(timer); if (!bezigMetOphalen() || (!zichtbaar() && !inBeeld())) return; timer = setTimeout(async () => { await laad(); ververs(); }, 2500); }
  window.addEventListener("eigenphone", (e) => { if (e.detail?.type === "aiModel") ververs(); });

  /** Een model met een opvolger verdwijnt uit de lijst, behalve als je het nog hebt of koos. */
  const teKiezen = (lijst, gekozen) => lijst.filter((m) => !m.opvolger || m.id === gekozen || (m.stand ?? "uit") !== "uit");
  /** `tijdelijk`: het vorige model, dat antwoordt tot het nieuwe klaarstaat. */
  function modelRegel(m, waar, gekozen) {
    const actief = m.stand === "klaar", loopt = ["ophalen", "controle", "wacht"].includes(m.stand);
    const doen = loopt ? `<button type="button" class="ghost" data-weg="${waar}:${m.id}">Stoppen</button>` : m.tijdelijk ? `<button type="button" class="ghost" data-kies="${waar}:${m.id}">Toch dit model houden</button>` : actief ? `${gekozen ? "" : `<button type="button" class="primary" data-kies="${waar}:${m.id}">Gebruiken</button>`}<button type="button" class="ghost danger" data-weg="${waar}:${m.id}">Verwijderen</button>`
      : m.past ? `<button type="button" class="ghost" data-kies="${waar}:${m.id}">${m.stand === "fout" ? "Opnieuw proberen" : `Ophalen (${bytes(m.grootte)})`}</button>` : "";
    return `<div class="ai-model"><p><b>${esc(m.naam)}</b> <span class="muted">${esc(m.versie)}${m.tijdelijk ? ", in gebruik tot het nieuwe klaarstaat" : gekozen && actief ? ", in gebruik" : m.aanrader ? ", past het best" : ""}</span><br><small class="muted">${esc(!m.past && !actief ? "Te groot voor het geheugen." : m.uitleg)}</small></p>
      ${loopt ? `<div class="ai-balk"><i style="width:${Math.round((m.deel || 0) * 100)}%"></i></div><small class="muted">${esc(waar === "telefoon" ? telTekst(m) : cloudTekst(m))}</small>` : ""}${m.fout ? `<p class="error" role="alert">${esc(m.fout)}</p>` : ""}${doen ? `<div class="row-actions">${doen}</div>` : ""}</div>`;
  }
  function pratenBlok() {
    const m = praten.modellen(), rij = (waar) => ([x, gekozen]) => modelRegel(x, waar, gekozen); if (!m.telefoon.length && !m.cloud.length && !praten.kan()) return "";
    return `<h3 data-state="${praten.kan() ? "Aan" : "Uit"}">Praten</h3><div><p class="muted">Tik op de microfoon en stel je vraag. Wat je zegt blijft op je telefoon of je eigen server en wordt niet bewaard.</p>
      ${m.telefoon.length ? `<h4>Verstaan op deze telefoon</h4>${m.telefoon.map(rij("telefoon")).join("")}` : ""}${m.cloud.length ? `<h4>Verstaan in je cloud</h4>${m.cloud.map(rij("cloudspraak")).join("")}<p class="muted"><small>Gesprekken uitschrijven gebruikt hetzelfde model.</small></p>` : ""}
      <label class="switch"><input type="checkbox" id="aiDirect" ${direct() ? "checked" : ""}><span><b>Vraag meteen versturen</b><small>Uit: je leest eerst na wat hij verstond.</small></span></label>
      ${praten.kanLezen() ? `<label class="switch"><input type="checkbox" id="aiTerug" ${leestTerug() ? "checked" : ""}><span><b>Antwoord voorlezen als je de vraag insprak</b></span></label>
      <label class="switch"><input type="checkbox" id="aiDoor" ${praatDoor() ? "checked" : ""}><span><b>Doorpraten</b><small>Na het voorlezen luistert hij meteen weer. Zeg stop, of zeg niets, en het gesprek is klaar.</small></span></label>` : ""}</div>`;
  }
  function tekenInstellingen() {
    const c = st.cloud, t = telefoon();
    if (!c) { root.innerHTML = `<h2>Assistent</h2><p class="error" role="alert">${esc(st.fout)}</p>`; return; }
    const over = root.querySelector("textarea[name=over]")?.value ?? c.mijn.over, stijl = root.querySelector("textarea[name=stijl]")?.value ?? c.mijn.stijl ?? "", aan = (s) => c.mijn.soorten.includes(s), soorten = Object.entries(SOORT).filter(([s]) => s === "werk" ? c.werk : !["wiki", "tickets", "apparaten", "papieren"].includes(s) || c.extra?.includes(s));
    root.innerHTML = `<h2>Assistent</h2><p class="muted">Je eigen AI. Vragen en antwoorden gaan naar geen enkele AI-dienst en worden niet bewaard.</p>
      ${t ? `<h3 data-state="${telModel(t) ? "Aan" : "Uit"}">Op deze telefoon</h3>${t.kan ? `<div>${teKiezen(t.modellen, t.gekozen).map((m) => modelRegel({ ...m, aanrader: m.id === t.aanrader }, "telefoon", m.id === t.gekozen)).join("")}
        <label class="switch"><input type="checkbox" id="aiWifi" ${t.wifi ? "checked" : ""}><span><b>Alleen via wifi ophalen</b></span></label></div>` : `<p>${esc(t.reden)}</p>`}` : ""}
      ${c.eigenaar ? `<h3 data-state="${cloudKlaar() ? "Aan" : "Uit"}">In je cloud</h3><div>${c.cloud.kan === false ? `<p>${KAN_NIET}</p>` : teKiezen(c.modellen.map((m) => ({ ...m, ...(m.id === c.cloud.model?.id ? c.cloud : m.id === c.cloud.gebruikt?.id ? { stand: "klaar", tijdelijk: true } : { stand: "uit" }) })), c.cloud.model?.id).map((m) => modelRegel({ ...m, aanrader: m.id === c.aanrader }, "cloud", m.id === c.cloud.model?.id)).join("") + `<p class="muted"><small>Je server heeft ${(c.geheugen / 1024).toFixed(1).replace(".", ",")} GB geheugen. Kies je een ander model, dan blijft het oude werken tot het nieuwe klaarstaat. Iedereen in je cloud kan het gebruiken, met alleen de eigen gegevens.</small></p>`}</div>` : ""}
      ${pratenBlok()}
      <h3 data-state="${soorten.filter(([s]) => aan(s)).length}/${soorten.length}">Wat hij mag lezen</h3><div class="phone-block">${soorten.map(([s, [naam]]) => `<label class="switch"><input type="checkbox" data-soort="${s}" ${aan(s) ? "checked" : ""}><span><b>${naam}</b></span></label>`).join("")}</div>
      <h3 data-state="${LENGTE[c.mijn.lengte]}">Hoe hij antwoordt</h3><form class="form narrow-form" id="aiMijn"><div class="seg">${Object.entries(LENGTE).map(([k, n]) => `<label><input type="radio" name="lengte" value="${k}" ${k === c.mijn.lengte ? "checked" : ""}> ${n}</label>`).join("")}</div>
        <label>Over jou<textarea name="over" rows="3" maxlength="500" placeholder="Bijvoorbeeld: ik woon in Utrecht en heb twee kinderen.">${esc(over)}</textarea><small>Dit weet hij dan bij elke vraag.</small></label><button class="primary">Opslaan</button></form>
      <h3 data-state="${gedrag().is("ochtend", "nee") && gedrag().is("antwoord", "nee") ? "Uit" : "Aan"}">Wat hij klaarzet</h3><div id="aiKlaar"></div><form class="form narrow-form" id="aiStijl"><label>Hoe jij schrijft<textarea name="stijl" rows="2" maxlength="500" placeholder="Bijvoorbeeld: kort en vrolijk, zonder moeilijke woorden.">${esc(stijl)}</textarea><small>Daar houdt hij rekening mee in een voorstel. De aanhef en de groet neemt hij over van je vorige mail aan diezelfde persoon.</small></label><button class="primary">Opslaan</button></form>
      ${c.mijn.onthoud ? `<h3 data-state="${c.mijn.onthoud.length || "Niets"}">Wat hij onthoudt</h3><div>${c.mijn.onthoud.length ? `<ul class="feature-list">${c.mijn.onthoud.map((x, i) => `<li><span class="grow">${esc(x)}</span><button type="button" class="ghost" data-vergeet="${i}" aria-label="Vergeten: ${esc(x)}">Vergeten</button></li>`).join("")}</ul>` : ""}<p class="muted">Zeg in een gesprek bijvoorbeeld: Onthoud dat ik geen vlees eet.</p></div>` : ""}`;
    root.insertAdjacentHTML("beforeend", `<h3 data-state="${zwevendAan() ? "Aan" : "Uit"}">Zwevend icoon</h3><div class="phone-block"><label class="switch"><input type="checkbox" id="aiZwevend" ${zwevendAan() ? "checked" : ""}><span><b>Icoon op elk scherm</b><small>Naast de knop rechtsboven ook een icoon onderin je scherm. Geldt voor dit apparaat.</small></span></label></div>`);
    root.querySelector("#aiKlaar").replaceWith(gedrag().vak); gedrag().toon();
    foldSections(root, fold);
    if (root.querySelector("#aiDirect")) root.querySelector("#aiDirect").onchange = (e) => zetDirect(e.target.checked);
    if (root.querySelector("#aiTerug")) root.querySelector("#aiTerug").onchange = (e) => zetTerug(e.target.checked);
    if (root.querySelector("#aiDoor")) root.querySelector("#aiDoor").onchange = (e) => zetDoor(e.target.checked);
    root.querySelector("#aiZwevend").onchange = (e) => { zetZwevend(e.target.checked); const v = e.target.closest("details")?.querySelector(".fold-state"); if (v) v.textContent = e.target.checked ? "Aan" : "Uit"; };
    if (root.querySelector("#aiWifi")) root.querySelector("#aiWifi").onchange = (e) => app.aiWifi(e.target.checked);
    const bewaar = async (body) => { st.cloud.mijn = await api("/api/assistent/mijn", { method: "PUT", body }); };
    root.querySelector("#aiMijn").onsubmit = async (e) => { e.preventDefault(); const f = e.target.elements; try { await bewaar({ lengte: f.lengte.value, over: f.over.value }); melding("Opgeslagen."); tekenInstellingen(); } catch (err) { melding(err.message); } };
    root.querySelector("#aiStijl").onsubmit = async (e) => { e.preventDefault(); try { await bewaar({ stijl: e.target.elements.stijl.value }); melding("Opgeslagen."); } catch (err) { melding(err.message); } };
    root.querySelectorAll("[data-soort]").forEach((el) => { el.onchange = async () => { try { await bewaar({ soorten: [...[...root.querySelectorAll("[data-soort]:checked")].map((x) => x.dataset.soort), ...c.mijn.soorten.filter((s) => !soorten.some(([naam]) => naam === s))] }); } catch (err) { el.checked = !el.checked; melding(err.message); } }; });
  }
  root.addEventListener("click", async (e) => {
    const v = e.target.closest("[data-vergeet]");
    if (v) { v.disabled = true; try { st.cloud.mijn = await api("/api/assistent/mijn", { method: "PUT", body: { onthoud: st.cloud.mijn.onthoud.filter((_, i) => i !== Number(v.dataset.vergeet)) } }); } catch (err) { melding(err.message); } tekenInstellingen(); return; }
    const b = e.target.closest("[data-kies], [data-weg]"); if (!b) return;
    const [waar, id] = (b.dataset.kies ?? b.dataset.weg).split(":"); b.disabled = true;
    try {
      if (b.dataset.kies) await haal(waar, id);
      else if (waar === "telefoon") app.aiWeg(id);
      else if (waar === "cloudspraak") { await api("/api/assistent/spraakmodel", { method: "PUT", body: { model: null } }); await laad(); }
      else { const terug = st.cloud.cloud.gebruikt?.id; await api("/api/assistent/model", { method: "PUT", body: { model: terug && terug !== id ? terug : null } }); await laad(); }
    } catch (err) { melding(err.message); }
    ververs();
  });

  return {
    /** Als eigen pagina. */
    async show() { document.dispatchEvent(new Event("assistentpagina")); await this.toon(); },
    /** Zet het gesprek in een ander vak op het scherm, of (zonder vak) terug op zijn eigen pagina. */
    verplaats(vak = tab) { praten.weg(); const y = gesprek.scrollTop; vak.append(...(vak === tab ? gesprek.parentElement : tab).childNodes); gesprek.scrollTop = y; },
    /** Wat er eerst moet gebeuren als een antwoord je naar een ander scherm brengt. */
    bijVerlaten(f) { verlaat = f; },
    async toon() { teken(); await laad(); if (!st.bezig) teken(false); volg(); if (plek() && matchMedia("(hover: hover)").matches) veld.focus(); },
    /** Met één tik een mail, notitie of gesprek laten samenvatten (samenvatten.js). */
    samenvat(over, tekst) { if (!plek()) return; if (st.bezig) stop(); const b = { vraag: tekst, over }; st.beurten.push(b); beantwoord(b); },
    schrijf,
    /** Is hij al met iets bezig? Wat niet dringend is, onderbreekt dat niet. */
    druk: () => !!st.bezig || !!schrijft,
    /** Is er een model dat nu kan schrijven? */
    async kan() { if (!st.cloud) await laad(); return !!plek(); },
    /** Welk model antwoordt er nu (motor/modellen.json)? Leeg als er geen is. */
    async model() { if (!st.cloud) await laad(); const c = st.cloud?.cloud; return plek() === "telefoon" ? telModel().id : plek() ? (c.gebruikt ?? c.model)?.id ?? "" : ""; },
    async settings(name) { if (name !== "assistent") return; await laad(); tekenInstellingen(); volg(); },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createAssistent({ ...c, vandaag: delen.vandaag, gedrag: () => delen.assistentgedrag }), instellingen: (d, naam) => d.settings(naam) };
