import { icoon } from "/shared/iconen.js";
import { vlag } from "/shared/soevereiniteit.js";
import { bytes } from "/shared/weergave.js";
import { begin, dag, doelRijen, geld, hoelang, maakDoelvenster, moment, nf, samen, toenZin } from "./backupdoelen.js";
import { foldSections } from "./fold.js";

/** Back-uptests (src/zekerheid/backuptests.ts): de vier vragen (backupdoelen.js), de proef die nu loopt, en alle volledige proeven tot nu toe. */
const PER_PAGINA = 4;
const duur = (ms) => { const m = Math.round(ms / 60_000); return m < 1 ? "minder dan een minuut" : m === 1 ? "1 minuut" : m < 120 ? `${m} minuten` : `${Math.floor(m / 60)} uur en ${m % 60} minuten`; };
const CHIP = { goed: `<span class="sv-merk goed">Gelukt</span>`, leeg: `<span class="sv-merk matig">Leeg</span>`, mis: `<span class="sv-merk slecht">Mislukt</span>` };
const uitkomst = (p) => (!p.ok ? "mis" : p.leeg ? "leeg" : "goed");
const NU = "De proef die nu loopt";
/** De keuzes bij Regels (src/bewaren.ts). */
const BLIJFT = { 0: "Altijd", 92: "Drie maanden", 183: "Een half jaar", 365: "Een jaar" };

function maak({ api, esc, section, houdBij }) {
  const root = section("backuptests", "Back-uptests"), fold = { open: null };
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "backuptestDlg"; document.body.append(dialog);
  let d = null, toon = PER_PAGINA, tests = [], liep = false, proef = 0;

  /** Wat er op één plek uitkwam, in gewone woorden. */
  function zin(p) {
    if (p.leeg) return "Deze back-up was nog leeg. Er viel niets terug te halen.";
    if (p.reden === "niets") return "Deze back-up was leeg, terwijl er wel gegevens in je cloud staan.";
    if (p.reden === "database") return "De gegevens in deze back-up waren niet te lezen.";
    if (p.reden === "starten") return "Alles kwam terug, maar je cloud startte er niet goed mee.";
    if (p.reden === "server") return "De tijdelijke server werkte niet goed. Je back-up is deze keer niet getest.";
    if (p.reden === "reserve") return "Alles kwam terug, maar een reserve erbij zetten lukte niet.";
    if (p.reden === "overname") return "Alles kwam terug, maar de reserve nam het niet goed over.";
    if (p.reden === "tijd") return "De oefening duurde te lang en is gestopt.";
    if (p.reden === "leeg") return "Hier stond nog geen volledige back-up.";
    if (p.reden === "achter") return "Deze back-up miste de laatste wijzigingen.";
    if (p.reden === "anders") return "Het terughalen lukte niet.";
    if (p.reden === "bestanden") return `${nf(p.totaal)} bestanden nagekeken. Ontbreekt: ${nf(p.mist)}. Beschadigd: ${nf(p.stuk)}.${p.stil ? ` Geen antwoord: ${nf(p.stil)}.` : ""}`;
    return p.goed === null ? "Terughalen lukte." : `${nf(p.goed)} bestanden nagekeken, alles klopt.`;
  }
  const naam = (p) => `${vlag(p.land)} ${esc(p.naam)}`;
  /** Het hele verslag van één plek, in het venster. */
  function verslag(p) {
    const i = p.inhoud, n = p.nagekeken, regels = [
      n && (n.mis || n.stil ? `Je cloud keek ze daarna zelf nog eens na. Nog niet goed: ${nf(n.mis + n.stil)}.` : "Je cloud keek ze daarna zelf nog eens na. Nu staat alles goed in deze back-up."),
      n?.hersteld && `Opnieuw neergezet: ${nf(n.hersteld)}.`,
      p.weg && "Je cloud gebruikt deze opslagplaats niet meer.",
      i && !p.leeg && `Terug te halen: ${nf(i.mails)} mails, ${nf(i.afspraken)} afspraken, ${nf(i.fotos)} foto's en ${nf(i.bestanden)} bestanden.`,
      p.archief && `Niet nagekeken: ${nf(p.archief)} bestanden in het archief van de aanbieder. Die zijn er wel, maar nu niet te lezen.`,
      p.tot && `Bijgewerkt tot ${esc(moment(p.tot))}.`,
      p.duur !== null && (p.bytes ? `De test duurde ${duur(p.duur)}, voor ${bytes(p.bytes)}.` : `De test duurde ${duur(p.duur)}.`),
      p.melding && `Melding: ${esc(p.melding)}`,
    ].filter(Boolean);
    return `<li><span class="grow"><b>${naam(p)}</b><small>${zin(p)}</small>${regels.map((r) => `<small>${r}</small>`).join("")}</span>${CHIP[uitkomst(p)]}</li>`;
  }
  /** Bij een oefening zonder je servers: hoe lang elk deel duurde. */
  function oefening({ plek, server, terug, reserve, stil, kosten }) {
    const regels = [server && `De eerste server was er na ${hoelang(server)}.`, terug && `Je cloud was terug na ${hoelang(terug)}, vanaf het begin.`, reserve && `De reserve had alles na ${hoelang(reserve)}.`,
      stil && `De eerste server viel uit. Na ${hoelang(stil)} kon je cloud weer alles opslaan, op de reserve.`, kosten !== null && `Het kostte ongeveer ${geld(kosten)}.`].filter(Boolean);
    return `<p>Een oefening zonder je eigen servers${plek ? `, in ${esc(plek)}` : ""}.</p>${regels.length ? `<ul>${regels.map((r) => `<li>${r}</li>`).join("")}</ul>` : ""}`;
  }
  function open(id) {
    const t = tests.find((x) => x.id === id); if (!t) return;
    dialog.innerHTML = `<h3>${{ goed: "Proef gelukt", leeg: "Lege proef", mis: "Proef mislukt" }[t.uit]}</h3><p class="muted">${esc(begin(moment(t.at)))}${t.toen ? `. ${esc(toenZin(t.toen))}` : ""}</p>
      ${t.uit === "leeg" ? `<p>Er stond toen nog niets in je cloud. Deze test bewijst dus niet dat terughalen lukt.</p>` : ""}
      ${t.oefening ? oefening(t.oefening) : t.buiten ? `<p>${t.uit === "goed" ? "Deze proef liep buiten je cloud, op een tijdelijke server. Daar kwam je cloud terug uit alleen deze opslagplaats, en hij startte gewoon." : "Deze proef liep buiten je cloud, op een tijdelijke server."}${t.verslag ? ` <a href="${esc(t.verslag)}" target="_blank" rel="noopener">Verslag op GitHub</a>` : ""}</p>` : ""}
      ${t.plekken.length ? `<ul class="feature-list">${t.plekken.map(verslag).join("")}</ul>` : `<p>Van deze test is alleen bewaard of hij lukte.</p>`}
      <div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button></div>`;
    dialog.showModal();
  }
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); });

  /** Waarom een lopende test nu even niets doet. */
  function wacht({ om, tot }) {
    if (om === "stil") return `${tot ? `Je hebt hem stilgezet tot ${esc(moment(tot))}.` : "Je hebt hem stilgezet."} Verder laten gaan kan bij <a href="#instellingen/achtergrond">Op de achtergrond</a>.`;
    if (om === "rem") return `Je cloud stopte onverwacht tijdens deze test. Hij gaat ${esc(moment(tot))} vanzelf verder. Eerder kan bij <a href="#instellingen/achtergrond">Op de achtergrond</a>.`;
    return om === "vol" ? "Hij wacht tot er weer ruimte op de schijf is." : "Hij wacht op zijn beurt: je cloud is nog met iets anders bezig.";
  }
  /** De test die nu loopt: elke opslagplaats, en hoe ver hij is. */
  function bezig() {
    const { sinds, plekken, wacht: w } = d.bezig, klaar = plekken.filter((p) => !["nu", "straks"].includes(p.stand)).length;
    const rij = (p) => {
      if (p.stand === "straks") return `<li><span class="grow">${naam(p)}</span><span class="sv-merk">Komt hierna</span></li>`;
      if (p.stand !== "nu") return `<li><span class="grow">${naam(p)}</span>${CHIP[p.stand]}</li>`;
      const deel = p.van ? Math.floor((100 * p.gedaan) / p.van) : null;
      return `<li><span class="grow">${naam(p)}<small>${p.van === undefined ? "Haalt eerst de database terug, daarna de bestanden." : `${nf(p.gedaan)} van ${nf(p.van)} bestanden nagekeken`}</small>${deel === null ? "" : `<progress class="vg-balk" max="100" value="${deel}" aria-label="Hoe ver de test is"></progress>`}
        ${p.keer > 1 && p.eerder !== undefined ? `<small>${p.eerder ? "Je cloud startte tussendoor opnieuw. Hij ging hier verder waar hij was." : `Hij begon hier opnieuw, want je cloud startte tussendoor opnieuw of wisselde van server. Dit is poging ${nf(p.keer)}.`}</small>` : ""}${w ? "" : `<small>Bezig sinds ${esc(moment(p.begin))}</small>`}</span>${w ? `<span class="sv-merk">Wacht</span>` : deel === null ? `<span class="sv-merk">Bezig</span>` : `<b>${deel}%</b>`}</li>`;
    };
    return `<h3 data-state="${klaar} van ${plekken.length}">${NU}</h3><p>${w ? wacht(w) : `Begonnen ${esc(moment(sinds))}.`}</p><ul class="feature-list">${plekken.map(rij).join("")}</ul>`;
  }
  /** Hoe lang back-ups blijven, en wat er bij een andere keuze weg zou gaan. Kiezen zelf gaat bij Regels. */
  function bewaren() {
    const { dagen, plekken } = d.bewaren ?? {}; if (!plekken?.length) return "";
    const kijk = proef || dagen || 92, eerst = (p) => p.sinds + kijk * 864e5;
    const wat = (p) => { const w = p.weg[kijk]; return w.volledig || w.los ? `Er gaat dan ${bytes(w.bytes)} weg, waaronder ${w.volledig === 1 ? "1 volledige back-up" : `${nf(w.volledig)} volledige back-ups`}.` : eerst(p) > Date.now() ? `Er gaat nu nog niets weg. Dat begint rond ${dag(eerst(p))}.` : "Er gaat nu niets weg."; };
    return `<h3 data-state="${BLIJFT[dagen]}">Hoe lang back-ups blijven</h3>
      <p>${dagen ? `Je kunt ${BLIJFT[dagen].toLowerCase()} lang naar elk moment terug. Van daarvoor blijft er één back-up per maand.` : "Je cloud bewaart nu elke back-up voor altijd. Er komt elke dag een volledige kopie van je gegevens bij."} Foto's, mail en bestanden gaan nooit weg uit je back-up.</p>
      <label>Kijk wat er weg zou gaan bij<select data-proef>${Object.entries(BLIJFT).filter(([n]) => n > 0).map(([n, t]) => `<option value="${n}" ${Number(n) === kijk ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <ul class="feature-list" data-bewaren>${plekken.map((p) => `<li><span class="grow"><b>${naam(p)}</b><small>${p.volledig === 1 ? "1 volledige back-up" : `${nf(p.volledig)} volledige back-ups`} sinds ${dag(p.sinds)}, met alle wijzigingen samen ${bytes(p.bytes)}.</small><small>${wat(p)}</small>${p.dicht ? "<small>Je cloud mag hier zelf niets wissen. Zo kan een inbreker je back-up niet weggooien. Uitdunnen gaat hier alleen met jouw eigen sleutel van de aanbieder.</small>" : ""}</span></li>`).join("")}</ul>
      <p><a href="#instellingen/afspraken">Kiezen doe je bij Regels</a></p>`;
  }
  const testRij = (t) => {
    const mis = t.plekken.filter((p) => !p.ok), aantal = t.plekken.length;
    const sub = t.oefening ? `Oefening zonder je servers: ${t.plekken.map((p) => esc(p.naam)).join(", ")}` : t.buiten ? `Buiten je cloud: ${t.plekken.map((p) => esc(p.naam)).join(", ")}` : mis.length ? mis.map((p) => esc(p.naam)).join(", ") : aantal === 1 ? "1 opslagplaats" : aantal ? `${aantal} opslagplaatsen` : "";
    return `<li><button type="button" class="meer-row" data-test="${t.id}"><span class="grow">${esc(begin(moment(t.at)))}<small>${sub}</small></span>${CHIP[t.uit]}${icoon("rechts", "chev")}</button></li>`;
  };
  function telling() {
    const { aantal, mislukt, leeg } = d;
    if (leeg) return mislukt ? `${nf(aantal)} keer getest: ${nf(mislukt)} keer mislukt en ${nf(leeg)} keer leeg.` : `${nf(aantal)} keer getest, nooit mislukt. ${nf(leeg)} keer was je cloud nog leeg.`;
    return mislukt ? `${nf(aantal)} keer getest, waarvan ${nf(mislukt)} keer mislukt.` : `${nf(aantal)} keer getest, nooit mislukt.`;
  }

  function teken(melding = "", fout = false) {
    if (!d.cluster) { root.innerHTML = `<h2>Back-uptests</h2><p>Deze cloud draait op één losse server. Back-ups maken en testen regel je daar zelf.</p><p><a href="#instellingen/gegevens">Je gegevens nu downloaden</a></p>`; return; }
    // Begint of eindigt er een volledige proef, dan staat meteen open waar het nu om gaat.
    if (!!d.bezig !== liep) { liep = !!d.bezig; fold.open = liep ? NU : null; }
    const [klas, kop, sub] = samen(d.doelen);
    root.innerHTML = `<h2>Back-uptests</h2>
      <div class="meer-status ${klas}"><i></i><span class="grow"><b>${kop}</b><small>${sub}</small></span></div>
      ${doelRijen(d.doelen, esc)}
      <p class="form-msg ${fout ? "error" : "ok"}" role="status">${esc(melding)}</p>
      ${d.bezig ? bezig() : ""}
      ${tests.length ? `<h3 data-state="${nf(d.aantal)}">Volledige proeven</h3>
        <p class="muted">${telling()}</p>
        <ul class="meer-group">${tests.slice(0, toon).map(testRij).join("")}</ul>${d.aantal > toon ? `<button type="button" class="ghost" data-meer>Meer laten zien</button>` : ""}` : ""}
      ${bewaren()}
      <h3>Hoe het werkt</h3>
      <ul>
        <li>Je cloud test de opslagplaatsen die je nu hebt. Een nieuwe is meteen aan de beurt, en telt pas als bewezen na een volledige proef.</li>
        <li>Een opslagplaats gaat pas weg als je cloud bewezen terug te halen is uit een die blijft.</li>
        <li>Hoe vaak alles gebeurt, volgt je <a href="#instellingen/profiel">profiel</a>. Per vraag kun je iets anders kiezen.</li>
        <li>Een update wacht nooit op een test. Begint er een, dan stopt de test en gaat hij daarna verder. Bij elke uitslag staat met welke versie er getest is.</li>
        <li>Gaat het mis, dan volgt een nieuwe poging na 1 uur, 6 uur, 1 dag en 3 dagen.</li>
      </ul>`;
    foldSections(root, fold);
  }

  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-test], [data-meer], [data-doel]"); if (!b) return;
    if (b.dataset.doel) return venster.open(d.doelen.find((x) => x.id === b.dataset.doel));
    if (b.dataset.test) return open(Number(b.dataset.test));
    b.disabled = true;
    try {
      if (tests.length < Math.min(d.aantal, toon + PER_PAGINA)) tests = tests.concat((await api(`/api/backuptests?voor=${tests.at(-1).id}`)).tests);
      toon += PER_PAGINA; teken();
    } catch (err) { teken(err.message, true); }
  });

  root.addEventListener("change", (e) => { if (e.target.matches("[data-proef]")) { proef = Number(e.target.value); teken(); root.querySelector("[data-proef]").focus(); } });

  /** Het begin van de lijst opnieuw ophalen; wat je al verder terug had opgevraagd blijft staan. */
  async function haal() {
    const n = await api("/api/backuptests"), oudste = n.tests.at(-1)?.at ?? 0, nieuw = new Set(n.tests.map((t) => t.id));
    d = n; tests = n.tests.concat(tests.filter((t) => t.at <= oudste && !nieuw.has(t.id)));
  }
  const kijkMee = houdBij("backuptests", async (knop) => {
    const was = JSON.stringify(d); await haal();
    const anders = knop || JSON.stringify(d) !== was;
    if (anders) teken();
    if (d.cluster && (anders || d.doelen.some((x) => x.id === "ramp" && x.bezig))) venster.bij(d.doelen); // de stappen van een oefening staan alleen in het venster
    return !!d.bezig || !!d.doelen?.some((x) => x.bezig);
  });
  const venster = maakDoelvenster({ api, esc, kijkMee, haal: async () => { await haal(); teken(); return d.doelen; } });
  async function laad() {
    toon = PER_PAGINA; if (!d) root.innerHTML = `<h2>Back-uptests</h2><p class="muted">Bezig met laden…</p>`;
    try { await haal(); teken(); } catch (err) { if (!d) root.innerHTML = `<h2>Back-uptests</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  return { show: laad };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "backuptests") d.show(); } };
