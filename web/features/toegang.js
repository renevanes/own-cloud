/**
 * Voor de eigenaar en wie een rol als controleur heeft: wie waarbij kan in deze cloud, en wat er gebeurde (src/rollen). De
 * eigenaar trekt hier ook iets in. Wat iemand mag staat bij Rechten (rechten.js).
 */
import { icoon } from "/shared/iconen.js";
import { datumTijd } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { LOG as NAMENS, magZin } from "./namens.js";
import { kort } from "./sleutels.js";
import { techniekZin } from "./techniek.js";

const PER_PAGINA = 10;
const WAT = { calendar: "een agenda", album: "een album", file: "een bestand of map", tasklist: "een takenlijst", note: "een notitie", addressbook: "een adresboek", wiki: "een wikiruimte", ontvangen: "een map om iets in te zetten", boeken: "een boekingspagina", vragen: "een vragenlijst", klantpagina: "een klantpagina", bestellen: "een bestelformulier", melden: "een formulier om iets te melden", tekenen: "een stuk om te ondertekenen", geheim: "een geheim", meekijken: "de eigen cloud, om mee te kijken", nabestaande: "gegevens met een nabestaande", prullenbak: "alles in de prullenbak", sleutels: "een sleutel voor een programma", apps: "een app", koppelingen: "een koppeling met een dienst", keuken: "een keukenscherm" };
const NOOD = { rust: "aangewezen als noodhulp", wacht: "vraagt nu om noodhulp", open: "helpt nu met het beheer" };
const ONDERHOUD = { keuze: "wijzigde wat je cloud zelf mag doen", "github-aan": "zette onderhoud vanuit GitHub aan", "github-uit": "zette onderhoud vanuit GitHub uit", ja: "zei ja op een vraag over onderhoud", nee: "zei nee op een vraag over onderhoud" };
const NOOD_DOET = {
  herstart: "de cloud opnieuw starten", "update:run": "de cloud bijwerken", "snapshot:run": "een back-up maken", "drill:run": "een back-up testen",
  "dns:publish": "de adressen van de cloud herstellen", "dkim:generate": "de handtekening op de mail herstellen", "ptr:set": "de namen van de servers herstellen",
};
const DIENST = { boekhouden: "Boekhouden", betalen: "Betalen", videobellen: "Videobellen", bestanden: "Bestanden" };
const GROEP = { "": "Alles", mensen: "Mensen en rollen", delen: "Delen en links", inloggen: "Inloggen en beveiliging", weg: "Verwijderd" };

export function createToegang({ api, esc, me, section }) {
  const wie = section("toegang", "Wie heeft toegang"), log = section("logboek", "Logboek van de cloud"), mij = section("mijnlog", "Voor jou geregeld"), fold = { open: "Mensen" };
  const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
  const wat = (soort) => WAT[soort] ?? "iets";

  // ───────── Wie waarbij kan ─────────

  const rij = (naam, klein, knop = "") => `<li><span class="grow">${esc(naam)}${klein ? `<small>${esc(klein)}</small>` : ""}</span>${knop}</li>`;
  const intrek = (d, soort, id, naam) => (d.beheer ? `<button type="button" class="ghost danger" data-soort="${esc(soort)}" data-weg="${esc(id)}" aria-label="${esc(naam)}: intrekken">Intrekken</button>` : "");
  function persoon(p) {
    const rol = p.eigenaar ? "Eigenaar" : p.rolNaam, stand = { invited: "uitgenodigd", disabled: "uitgeschakeld" }[p.status];
    return rij(p.naam, [p.tot ? `${rol} tot en met ${dag(p.tot)}` : rol, stand, NOOD[p.noodhulp], p.postvakken.length && `ook in postvak ${p.postvakken.join(", ")}`, p.groepen.length && `in groep ${p.groepen.join(", ")}`].filter(Boolean).join(" · "));
  }
  function teken(d, tekst = "") {
    wie.innerHTML = `<h2>Wie heeft toegang</h2><p class="muted">Je ziet hier dat er iets gedeeld wordt, niet wat erin staat.</p><p class="form-msg ok" role="status">${esc(tekst)}</p>
      <h3 data-state="${d.mensen.length}">Mensen</h3><ul class="feature-list">${d.mensen.map(persoon).join("")}</ul>${d.beheer ? '<p class="muted">Wat iemand mag kies je bij <a href="#instellingen/rechten">Rechten</a>.</p>' : ""}
      ${d.groepen.length ? `<h3 data-state="${d.groepen.length}">Groepen</h3><ul class="feature-list">${d.groepen.map((g) => rij(g.naam, [g.leden.join(", "), g.heeft.length && `samen: ${g.heeft.map(wat).join(", ")}`, g.adres && "eigen postvak"].filter(Boolean).join(" · "))).join("")}</ul>` : ""}
      <h3 data-state="${d.delen.length}">Met elkaar gedeeld</h3>${d.delen.length ? `<ul class="feature-list">${d.delen.map((s) => { const zin = `${s.van} deelt ${wat(s.soort)} met ${s.met}`; return rij(zin, [s.open ? "nog niet aangenomen" : s.wijzigen ? "mag wijzigen" : "alleen bekijken", s.tot && `tot en met ${dag(s.tot)}`].filter(Boolean).join(" · "), intrek(d, "delen", s.id, zin)); }).join("")}</ul>` : "<p>Niemand deelt iets met een ander.</p>"}
      <h3 data-state="${d.links.length}">Links naar buiten</h3>${d.linksAan ? "" : '<p class="muted">Delen met een link staat nu uit, dus deze links werken niet.</p>'}${d.links.length ? `<ul class="feature-list">${d.links.map((l) => { const zin = `${l.van} deelt ${wat(l.soort)}`; return rij(zin, l.tot ? `tot en met ${dag(l.tot)}` : "tot iemand hem uitzet", intrek(d, l.soort, l.id, zin)); }).join("")}</ul>` : "<p>Er zijn geen links.</p>"}
      <h3 data-state="${d.sleutels.length}">Programma's met een sleutel</h3>${d.sleutels.length ? `<ul class="feature-list">${d.sleutels.map((s) => { const zin = `${s.naam}, van ${s.van}`; return rij(zin, [kort(s.rechten), s.tot && `tot en met ${dag(s.tot)}`].filter(Boolean).join(" · "), intrek(d, "sleutels", s.id, zin)); }).join("")}</ul>` : '<p class="muted">Geen enkel programma heeft een sleutel.</p>'}
      ${d.koppelingen?.length ? `<h3 data-state="${d.koppelingen.length}">Koppelingen met diensten</h3><ul class="feature-list">${d.koppelingen.map((k) => { const zin = `${k.naam}, van ${k.van}`; return rij(zin, [DIENST[k.soort], k.gedeeld && "voor iedereen in je cloud", !k.werkt && "werkt niet meer"].filter(Boolean).join(" · "), intrek(d, "koppelingen", k.id, zin)); }).join("")}</ul>` : ""}
      ${d.apps.length ? `<h3 data-state="${d.apps.length}">Apps van anderen</h3><ul class="feature-list">${d.apps.map((u) => { const zin = `${u.naam}, van ${u.van}`; return rij(zin, kort(u.rechten), intrek(d, "apps", u.id, zin)); }).join("")}</ul>` : ""}
      ${d.namens?.length ? `<h3 data-state="${d.namens.length}">Namens een ander</h3><ul class="feature-list">${d.namens.map((n) => { const zin = `${n.met} werkt namens ${n.van}`; return rij(zin, [magZin(n.mail, n.agenda), n.tot && `tot en met ${dag(n.tot)}`].filter(Boolean).join(" · "), intrek(d, "namens", n.id, zin)); }).join("")}</ul>` : ""}
      ${d.meekijken?.length ? `<h3 data-state="${d.meekijken.length}">Meekijken</h3><ul class="feature-list">${d.meekijken.map((m) => { const zin = m.wie ? `${m.wie} kijkt mee bij ${m.van}` : `${m.van} laat iemand meekijken`; return rij(zin, `tot ${datumTijd(m.tot)}`, intrek(d, "meekijken", m.id, zin)); }).join("")}</ul>` : ""}`;
    if (d.gasten?.length) wie.insertAdjacentHTML("beforeend", `<h3 data-state="${d.gasten.length}">Gasten van buiten</h3><p class="muted">Zij zien alleen wat met hen gedeeld is.${d.beheer ? ' Weghalen doe je bij <a href="#instellingen/gasten">Gasten</a>.' : ""}</p>
      <ul class="feature-list">${d.gasten.map((g) => rij(g.naam, [g.email, g.verlopen ? "toegang voorbij" : g.tot ? `tot en met ${dag(g.tot)}` : "zonder einddatum", g.gesprekken && (g.gesprekken === 1 ? "praat mee in 1 gesprek" : `praat mee in ${g.gesprekken} gesprekken`), g.door && `uitgenodigd door ${g.door}`].filter(Boolean).join(" · "))).join("")}</ul>`);
    if (d.clouds?.length) wie.insertAdjacentHTML("beforeend", `<h3 data-state="${d.clouds.length}">Mensen in andere clouds</h3><p class="muted">Zij krijgen alleen wat hierboven met hen gedeeld is.</p><ul class="feature-list">${d.clouds.map((m) => { const zin = `${m.naam} (${m.host})`; return rij(zin, m.gestopt ? "heeft de verbinding verbroken" : `kent ${m.van}`, intrek(d, "clouds", m.id, zin)); }).join("")}</ul>`);
    if (d.programmas?.length) wie.insertAdjacentHTML("beforeend", `<h3 data-state="${d.programmas.length}">Andere programma's</h3><p class="muted">Hier loggen mensen in met hun account van deze cloud. Het programma krijgt alleen hun naam, adres en groepen.</p><ul class="feature-list">${d.programmas.map((p) => rij(p.naam)).join("")}</ul>${d.beheer ? '<p class="muted">Intrekken doe je bij <a href="#instellingen/inloggen">Inloggen</a>.</p>' : ""}`);
    foldSections(wie, fold);
    wie.onclick = async (e) => {
      const b = e.target.closest("[data-weg]"); if (!b) return;
      if (!confirm(b.dataset.soort === "clouds" ? "De verbinding met deze persoon verbreken? Alles wat over en weer gedeeld is, stopt meteen." : b.dataset.soort === "koppelingen" ? "Deze koppeling intrekken? De sleutel wordt gewist en alles wat ermee werkt, stopt." : "Dit intrekken? De ander kan er dan meteen niet meer bij. Wie het deelde, krijgt een bericht.")) return;
      b.disabled = true;
      try { await api(`/api/toegang/${b.dataset.soort}/${encodeURIComponent(b.dataset.weg)}`, { method: "DELETE" }); await toegang("Ingetrokken."); }
      catch (err) { b.disabled = false; wie.querySelector('[role="status"]').textContent = err.message; }
    };
  }
  async function toegang(tekst) {
    try { teken(await api("/api/toegang"), tekst); } catch (err) { wie.innerHTML = `<h2>Wie heeft toegang</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }

  // ───────── Logboek ─────────

  /** Eén zin per regel. */
  function zin(r) {
    const a = r.wie || "Iemand", b = r.over || r.detail || "iemand", w = wat(r.detail);
    switch (r.soort) {
      case "persoon-bij": return `${a} voegde ${b} toe`;
      case "persoon-uit": return `${a} schakelde ${b} uit`;
      case "persoon-aan": return `${a} zette ${b} weer aan`;
      case "persoon-weg": return `${a} verwijderde ${r.detail || b} met alle gegevens`;
      case "wachtwoord-nieuw": return `${a} gaf ${b} een nieuw wachtwoord of een nieuwe link`;
      case "toestel-dicht": return `${a} sloot een toestel van ${b} af`;
      case "rol": return r.detail === "lid" ? `${a} haalde de rol van ${b} weg` : r.detail === "betaler" ? `${a} maakte ${b} betaler` : r.detail === "administratie" ? `${a} gaf ${b} de rol Administratie` : r.detail === "controleur" ? `${a} maakte ${b} controleur` : `${a} gaf ${b} de rol ${r.detail}`;
      case "recht-ja": return r.over ? `${a} gaf ${b} een recht: ${r.detail}` : `${a} gaf iedereen een recht: ${r.detail}`;
      case "recht-nee": return r.over ? `${a} haalde bij ${b} een recht weg: ${r.detail}` : `${a} haalde bij iedereen een recht weg: ${r.detail}`;
      case "recht-weg": return `${a} zette wat ${b} mag terug naar de rol`;
      case "rolsoort-bij": return `${a} maakte de rol ${r.detail}`;
      case "rolsoort": return `${a} paste de rol ${r.detail} aan`;
      case "rolsoort-weg": return `${a} verwijderde de rol ${r.detail}`;
      case "postvak-bij": return `${a} maakte postvak ${b}`;
      case "postvak-leden": return `${a} wijzigde wie in postvak ${b} mag`;
      case "postvak-weg": return `${a} verwijderde postvak ${r.detail || b}`;
      case "domein-bij": return `${a} voegde het domein ${r.detail} toe`;
      case "domein-weg": return `${a} haalde het domein ${r.detail} weg`;
      case "adres-bij": return `${a} gaf ${b} het adres ${r.detail}`;
      case "adres-weg": return `${a} haalde het adres ${r.detail} weg`;
      case "overzet-begin": return `${a} gaf de cloud toegang tot een bedrijf bij Microsoft 365, om het over te zetten`;
      case "overzet": return `${a} laat de mail en bestanden van ${r.detail} overzetten naar ${b}`;
      case "overzet-klaar": return `De toegang tot ${r.detail || "het bedrijf"} bij Microsoft 365 is weer weg`;
      case "regel": return r.over ? `${a} wijzigde een regel van de groep ${b}` : `${a} wijzigde een regel van de cloud`;
      case "overdracht-vraag": return `${a} vroeg ${b} om gegevens over te dragen`;
      case "overgedragen": return `${a} sloot het account van ${r.detail} en droeg de gegevens over aan ${b}`;
      case "gast-bij": return `${a} nodigde ${b} uit als gast`;
      case "gast-weg": return `${a} haalde de gast ${r.detail || b} weg`;
      case "cloud-bij": return `${a} maakte kennis met ${r.detail || b} in een andere cloud`;
      case "cloud-weg": return `${a} verbrak de verbinding met ${r.detail || b}`;
      case "inlog-bij": return `${a} zette inloggen met ${r.detail} aan`;
      case "inlog-weg": return `${a} zette inloggen met ${r.detail} uit`;
      case "programma-bij": return `${a} liet het programma ${r.detail} toe om hier in te loggen`;
      case "programma-weg": return `${a} haalde het programma ${r.detail} weg`;
      case "groep-bij": return `${a} maakte de groep ${b}`;
      case "groep-post": return r.detail === "iedereen" ? `${a} zette het mailadres van de groep ${b} open voor mail van buiten` : `${a} wijzigde de mail van de groep ${b}`;
      case "groep-leden": return `${a} wijzigde wie in de groep ${b} zit`;
      case "groep-weg": return `${a} verwijderde de groep ${r.detail || b}`;
      case "deelt": return `${a} deelt ${w} met ${b}`;
      case "doet-mee": return `${a} doet mee met ${w} van ${b}`;
      case "deelt-niet": return `${a} deelt ${w} niet meer met ${b}`;
      case "link-bij": return `${a} maakte een link naar ${w}`;
      case "link-weg": return `${a} trok de link naar ${w} in`;
      case "app-bij": return `${a} voegde app ${r.detail} toe`;
      case "app-weg": return `${a} haalde app ${r.detail} weg`;
      case "sleutel-bij": return `${a} gaf programma ${r.detail} een sleutel`;
      case "sleutel-weg": return `${a} trok de sleutel van programma ${r.detail} in`;
      case "noodhulp-bij": return `${a} koos ${b} als noodhulp`;
      case "noodhulp-weg": return `${a} haalde ${b} weg als noodhulp`;
      case "noodhulp-vraagt": return `${a} vroeg om het beheer over te nemen`;
      case "noodhulp-ja": return `${a} liet ${b} bij het beheer`;
      case "noodhulp-open": return `${a} kan bij het beheer, want de eigenaar reageerde niet`;
      case "noodhulp-stop": return `${a} stopte de noodhulp`;
      case "techniek-doet": return techniekZin(a, r.detail);
      case "techniek-grens": return `${a} wijzigde wat het technisch beheer extra mag kosten`;
      case "techniek-kluis": return r.detail === "aan" ? `${a} zette een eigen kluis voor het technisch beheer aan` : `${a} zette de eigen kluis voor het technisch beheer uit`;
      case "noodhulp-doet": return `${a} liet als noodhulp ${NOOD_DOET[r.detail] ?? "iets herstellen"}`;
      case "onderhoud": return `${a} ${ONDERHOUD[r.detail] ?? ONDERHOUD.keuze}`;
      case "webtaak-bij": return `${a} maakte een webtaak op ${r.detail}`;
      case "webtaak-weg": return `${a} haalde een webtaak op ${r.detail} weg`;
      case "webtaak-liep": return `De webtaak van ${a} op ${r.detail} liep`;
      case "koppeling-bij": return `${a} koppelde ${r.detail}`;
      case "koppeling-weg": return `${a} haalde de koppeling met ${r.detail} weg`;
      case "ingetrokken": return r.wie === r.over ? `${a} stopte met delen: ${w}` : `${a} trok in wat ${b} deelde: ${w}`;
      case "dienst-regels": return "Je aanbieder wijzigde de regels of het pakket van deze cloud";
      case "meekijk-open": return `${a} laat iemand meekijken`;
      case "meekijk-begin": return `${a} begon met meekijken bij ${b}`;
      case "meekijk-stop": return r.wie === r.over ? `${a} stopte het meekijken` : `${a} was klaar met meekijken bij ${b}`;
      case "nabestaande-vraagt": return `${a} vraagt toegang als nabestaande van ${b}`;
      case "keuken-bij": return `${a} koppelde een keukenscherm aan ${b}`;
      case "nabestaande-binnen": return `${a} opende als nabestaande de gegevens van ${b}`;
      case "eigenaar-vraag": return `${a} vroeg ${b} om de cloud over te nemen`;
      case "eigenaar": return `${a} droeg de cloud over aan ${b}`;
      case "slot-eraf": return `${a} haalde een bestand van het slot van de virusscanner`;
      case "slot-erop": return `${a} zette een bestand weer op slot bij de virusscanner`;
      case "logboek-mee": return `${a} sloeg het logboek op als lijst`;
      case "label-bij": return `${a} zette het label Vertrouwelijk op een bestand of map`;
      case "label-weg": return `${a} haalde het label Vertrouwelijk van een bestand of map`;
      case "compliance-dossier": return `${a} maakte een dossier voor een controle`;
      case "weg": return `${a} verwijderde ${w}`;
      case "termijn-bij": return r.over ? `${a} koos een bewaartermijn bij ${b}` : `${a} koos een bewaartermijn`;
      case "termijn-losser": return r.over ? `${a} maakte een bewaartermijn van ${b} korter of haalde hem weg` : `${a} maakte een bewaartermijn korter of haalde hem weg`;
      case "termijn-op": return r.wie ? `${a} ruimde op wat over zijn bewaartermijn heen was: ${r.detail}` : `Je cloud ruimde op wat over zijn bewaartermijn heen was: ${r.detail}`;
      case "vast-bij": return `${a} zette iets vast tot en met ${r.detail}`;
      case "vast-weg": return `${a} liet iets los dat vastlag tot en met ${r.detail}`;
      case "backup-schema": return `${a} wijzigde hoe lang back-ups blijven`;
      case "backup-bij": return `${a} vroeg om de losse back-up ${r.detail}`;
      case "backup-weg": return `${a} haalde de losse back-up ${r.detail} weg`;
      case "veilig-nieuw": return `${a} logde in op een nieuw apparaat of een nieuwe plek`;
      case "veilig-mislukt": return `Inloggen als ${a} mislukte`;
      case "veilig-geblokkeerd": return `Een bezoeker is geblokkeerd na pogingen bij ${a}`;
      case "veilig-wachtwoord": return `${a} wijzigde het wachtwoord`;
      case "veilig-tweestap-aan": return `${a} zette de tweede inlogstap aan`;
      case "veilig-tweestap-uit": return `${a} zette de tweede inlogstap uit`;
      case "veilig-mail-open": return `${a} zette mail naar buiten open`;
      case "veilig-mail-dicht": return `${a} zette mail naar buiten dicht`;
      case "veilig-links-open": return `${a} zette delen met een link aan`;
      case "veilig-links-dicht": return `${a} zette delen met een link uit`;
      case "veilig-sleutel-bekeken": return `${a} bekeek de herstelsleutel van de cloud`;
      case "veilig-beheer-code": return `${a} maakte een code om de cloud in Beheer te zetten`;
      case "veilig-beheer-bij": return `${a} haalde de cloud op in Beheer op een telefoon of computer`;
      case "veilig-server-bij": return `${a} maakte een opdracht om een eigen server toe te voegen`;
      case "veilig-kastje-bij": return `${r.detail} meldde zich aan bij de cloud`;
      case "veilig-kastje-rol": return `${a} liet ${r.detail} een kopie van de cloud bewaren`;
      case "veilig-kastje-weg": return `${a} haalde ${r.detail} weg uit de cloud`;
      case "veilig-scheids-bij": return `${a} liet de telefoon ${r.detail} meebeslissen als een server uitvalt`;
      case "veilig-scheids-weg": return `${a} haalde de telefoon ${r.detail} weg bij het meebeslissen`;
      case "veilig-opslagstem-aan": return `${a} liet je eigen opslag meebeslissen als een server uitvalt`;
      case "veilig-opslagstem-uit": return `${a} liet je eigen opslag niet meer meebeslissen`;
      case "veilig-server-herstart": return `${a} startte de server ${r.detail} opnieuw`;
      case "veilig-server-groter": return `${a} maakte de server ${r.detail} groter`;
      case "veilig-server-kleiner": return `${a} maakte de server ${r.detail} kleiner`;
      case "veilig-resten-weg": return `${a} haalde ${r.detail} weg bij een aanbieder, omdat niets het meer gebruikte`;
      case "veilig-cloud-bij": return `${a} vulde een sleutel van een aanbieder in`;
      case "veilig-cloud-weg": return `${a} haalde een sleutel van een aanbieder weg`;
      case "namens-bij": case "namens-weg": case "namens-mail": case "namens-lezen": case "namens-agenda": return NAMENS[r.soort](a, b, r.detail);
      default: return `${a} deed iets wat deze versie nog niet kent`;
    }
  }
  let groep = "", aantal = PER_PAGINA, laatste = 0;
  async function logboek() {
    const deze = ++laatste;
    try {
      const d = await api(`/api/logboek?aantal=${aantal}${groep ? `&groep=${groep}` : ""}`);
      if (deze !== laatste) return;
      log.innerHTML = `<h2>Logboek van de cloud</h2><p class="muted">Wat er in je cloud gebeurde. Wat iemand bewaart of deelt, staat er niet in.</p>
        <label class="narrow-form">Laat zien<select id="logGroep">${Object.entries(GROEP).map(([k, n]) => `<option value="${k}" ${k === groep ? "selected" : ""}>${n}</option>`).join("")}</select></label>
        ${d.regels.length ? `<ul class="feature-list">${d.regels.map((r) => rij(zin(r), [datumTijd(r.at), r.soort.startsWith("veilig-") && r.detail, r.aantal > 1 && `${r.aantal} keer`].filter(Boolean).join(" · "))).join("")}</ul>` : "<p>Er is nog niets gebeurd.</p>"}
        ${d.meer ? '<button type="button" class="ghost" id="logMeer">Meer laten zien</button>' : ""}
        <p><a class="link" href="/api/logboek.csv" download="logboek.csv">Opslaan als lijst</a></p>`;
      log.querySelector("#logGroep").onchange = (e) => { groep = e.target.value; aantal = PER_PAGINA; logboek(); };
      const meer = log.querySelector("#logMeer"); if (meer) meer.onclick = () => { meer.disabled = true; aantal = Math.min(1000, aantal + 25); logboek(); };
    } catch (err) { if (deze === laatste) log.innerHTML = `<h2>Logboek van de cloud</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }

  /** Alleen regels over jou, voor wie het hele logboek niet mag lezen. */
  async function mijnlog(n = PER_PAGINA) {
    try {
      const d = await api(`/api/logboek/mij?aantal=${n}`);
      mij.innerHTML = `<h2>Voor jou geregeld</h2><p class="muted">Je rol, je groepen, en wat er met je gedeeld of ingetrokken is.</p>
        ${d.regels.length ? `<ul class="feature-list">${d.regels.map((r) => rij(zin(r), datumTijd(r.at))).join("")}</ul>` : "<p>Er is nog niets gebeurd.</p>"}${d.meer ? '<button type="button" class="ghost">Meer laten zien</button>' : ""}`;
      const meer = mij.querySelector("button"); if (meer) meer.onclick = () => { meer.disabled = true; mijnlog(Math.min(1000, n + 25)); };
    } catch (err) { mij.innerHTML = `<h2>Voor jou geregeld</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }

  return {
    /** Naast een naam: de rol, als het geen gewoon lid is. */
    pil: (u) => (u.owner || !u.rol || u.rol === "lid" ? "" : `<span class="pill">${esc(u.rolNaam)}</span>`),
    show: (naam) => { if (naam === "mijnlog") return mijnlog(); if (!me()?.logboek) return; if (naam === "toegang") toegang(); else if (naam === "logboek") { aantal = PER_PAGINA; logboek(); } },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createToegang, instellingen: (d, naam) => d.show(naam) };
