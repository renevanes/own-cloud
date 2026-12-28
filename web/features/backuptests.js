import { icoon } from "/shared/iconen.js";
import { vlag } from "/shared/soevereiniteit.js";
import { bytes, tijd } from "/shared/weergave.js";
import { foldSections } from "./fold.js";

/** Back-uptests (src/zekerheid/backuptests.ts): wanneer je cloud zijn back-up testte, met welke uitslag, en alle tests daarvoor. */
const PER_PAGINA = 5;
const nf = (n) => Number(n).toLocaleString("nl-NL");
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", ...(new Date(ms).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
const moment = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? `vandaag om ${tijd(ms)}` : `${dag(ms)} om ${tijd(ms)}`);
const begin = (tekst) => tekst[0].toUpperCase() + tekst.slice(1);
const duur = (ms) => { const m = Math.round(ms / 60_000); return m < 1 ? "minder dan een minuut" : m === 1 ? "1 minuut" : m < 120 ? `${m} minuten` : `${Math.floor(m / 60)} uur en ${m % 60} minuten`; };
const CHIP = { goed: `<span class="sv-merk goed">Gelukt</span>`, leeg: `<span class="sv-merk matig">Leeg</span>`, mis: `<span class="sv-merk slecht">Mislukt</span>` };
const uitkomst = (p) => (!p.ok ? "mis" : p.leeg ? "leeg" : "goed");
const PLEK = "Per opslagplaats", NU = "De test die nu loopt";

function maak({ api, esc, section, houdBij }) {
  const root = section("backuptests", "Back-uptests"), fold = { open: PLEK };
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "backuptestDlg"; document.body.append(dialog);
  let d = null, toon = PER_PAGINA, tests = [], liep = false;

  /** Wat er op één plek uitkwam, in gewone woorden. */
  function zin(p) {
    if (p.leeg) return "Deze back-up was nog leeg. Er viel niets terug te halen.";
    if (p.reden === "niets") return "Deze back-up was leeg, terwijl er wel gegevens in je cloud staan.";
    if (p.reden === "database") return "De gegevens in deze back-up waren niet te lezen.";
    if (p.reden === "starten") return "Alles kwam terug, maar je cloud startte er niet goed mee.";
    if (p.reden === "leeg") return "Hier stond nog geen volledige back-up.";
    if (p.reden === "achter") return "Deze back-up miste de laatste wijzigingen.";
    if (p.reden === "anders") return "Het terughalen lukte niet.";
    if (p.reden === "bestanden") return `${nf(p.totaal)} bestanden nagekeken. Ontbreekt: ${nf(p.mist)}. Beschadigd: ${nf(p.stuk)}.`;
    return p.goed === null ? "Terughalen lukte." : `${nf(p.goed)} bestanden nagekeken, alles klopt.`;
  }
  const naam = (p) => `${vlag(p.land)} ${esc(p.naam)}`;
  const plekRij = (p) => `<li><span class="grow">${naam(p)}<small>${zin(p)}</small></span>${CHIP[uitkomst(p)]}</li>`;
  /** Het hele verslag van één plek, in het venster. */
  function verslag(p) {
    const i = p.inhoud, regels = [
      p.weg && "Je cloud gebruikt deze opslagplaats niet meer.",
      i && !p.leeg && `Terug te halen: ${nf(i.mails)} mails, ${nf(i.afspraken)} afspraken, ${nf(i.fotos)} foto's en ${nf(i.bestanden)} bestanden.`,
      p.archief && `Niet nagekeken: ${nf(p.archief)} bestanden in het archief van de aanbieder. Die zijn er wel, maar nu niet te lezen.`,
      p.tot && `Bijgewerkt tot ${esc(moment(p.tot))}.`,
      p.duur !== null && (p.bytes ? `De test duurde ${duur(p.duur)}, voor ${bytes(p.bytes)}.` : `De test duurde ${duur(p.duur)}.`),
      p.melding && `Melding: ${esc(p.melding)}`,
    ].filter(Boolean);
    return `<li><span class="grow"><b>${naam(p)}</b><small>${zin(p)}</small>${regels.map((r) => `<small>${r}</small>`).join("")}</span>${CHIP[uitkomst(p)]}</li>`;
  }
  function open(id) {
    const t = tests.find((x) => x.id === id) ?? (d.laatste?.id === id ? d.laatste : null); if (!t) return;
    dialog.innerHTML = `<h3>${{ goed: "Test gelukt", leeg: "Lege test", mis: "Test mislukt" }[t.uit]}</h3><p class="muted">${esc(begin(moment(t.at)))}</p>
      ${t.uit === "leeg" ? `<p>Er stond toen nog niets in je cloud. Deze test bewijst dus niet dat terughalen lukt.</p>` : ""}
      ${t.buiten ? `<p>${t.uit === "goed" ? "Deze test liep buiten je cloud, op een tijdelijke server. Daar kwam je cloud terug uit alleen deze opslagplaats, en hij startte gewoon." : "Deze test liep buiten je cloud, op een tijdelijke server."}${t.verslag ? ` <a href="${esc(t.verslag)}" target="_blank" rel="noopener">Verslag op GitHub</a>` : ""}</p>` : ""}
      ${t.plekken.length ? `<ul class="feature-list">${t.plekken.map(verslag).join("")}</ul>` : `<p>Van deze test is alleen bewaard of hij lukte.</p>`}
      <div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button></div>`;
    dialog.showModal();
  }
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); });

  function volgende() {
    const mislukt = d.laatste?.uit === "mis", straks = d.volgende > Date.now();
    const hoeVaak = d.elkeDagen === 1 ? "Je cloud test elke dag." : `Je cloud test elke ${nf(d.elkeDagen)} dagen.`;
    if (mislukt) return `${straks ? `De volgende poging is ${esc(moment(d.volgende))}.` : "De volgende poging begint binnen een kwartier."} Mislukt die ook, dan wacht je cloud steeds langer. Nu testen kan altijd.`;
    if (d.laatste?.uit === "leeg" && !d.gevuld) return "Zodra er iets in je cloud staat, test hij opnieuw.";
    const wanneer = straks ? `De volgende test is rond ${esc(dag(d.volgende))}.` : "De volgende test begint binnen een kwartier.";
    return `${hoeVaak} ${wanneer} Hoe vaak dat gebeurt, kies je bij <a href="#instellingen/profiel">Profiel</a>.`;
  }
  function stand() {
    const t = d.laatste;
    if (!t) return `<div class="meer-status warn"><i></i><span class="grow"><b>Nog niet getest</b><small>Tot die tijd weet je niet zeker of terughalen lukt.</small></span></div>`;
    const [klas, kop, sub] = { goed: ["ok", "Je back-up werkt", `Getest ${esc(moment(t.at))}`], leeg: ["warn", "Nog niet echt getest", `Bij de test van ${esc(moment(t.at))} was je cloud nog leeg.`], mis: ["fail", "De laatste test mislukte", `Getest ${esc(moment(t.at))}`] }[t.uit];
    return `<button type="button" class="meer-status ${klas}" data-test="${t.id}"><i></i><span class="grow"><b>${kop}</b><small>${sub}</small></span>${icoon("rechts", "chev")}</button>`;
  }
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
      if (p.stand === "straks") return `<li><span class="grow">${naam(p)}<small>Komt hierna</small></span></li>`;
      if (p.stand !== "nu") return `<li><span class="grow">${naam(p)}<small>Klaar</small></span>${CHIP[p.stand]}</li>`;
      const deel = p.van ? Math.floor((100 * p.gedaan) / p.van) : null;
      return `<li><span class="grow">${naam(p)}<small>${p.van === undefined ? "Haalt eerst de database terug, daarna de bestanden." : `${nf(p.gedaan)} van ${nf(p.van)} bestanden nagekeken`}</small>${deel === null ? "" : `<progress class="vg-balk" max="100" value="${deel}" aria-label="Hoe ver de test is"></progress>`}
        ${p.keer > 1 && p.eerder !== undefined ? `<small>${p.eerder ? "Je cloud startte tussendoor opnieuw. Hij ging hier verder waar hij was." : `Hij begon hier opnieuw, want je cloud startte tussendoor opnieuw of wisselde van server. Dit is poging ${nf(p.keer)}.`}</small>` : ""}${w ? "" : `<small>Bezig sinds ${esc(moment(p.begin))}</small>`}</span>${w ? `<span class="sv-merk">Wacht</span>` : deel === null ? `<span class="sv-merk">Bezig</span>` : `<b>${deel}%</b>`}</li>`;
    };
    return `<h3 data-state="${klaar} van ${plekken.length}">${NU}</h3><p>Begonnen ${esc(moment(sinds))}. ${w ? wacht(w) : "De uitslag komt hier vanzelf te staan."}</p><ul class="feature-list">${plekken.map(rij).join("")}</ul>`;
  }
  const testRij = (t) => {
    const mis = t.plekken.filter((p) => !p.ok), aantal = t.plekken.length;
    const sub = t.buiten ? `Buiten je cloud: ${t.plekken.map((p) => esc(p.naam)).join(", ")}` : mis.length ? mis.map((p) => esc(p.naam)).join(", ") : aantal === 1 ? "1 opslagplaats" : aantal ? `${aantal} opslagplaatsen` : "";
    return `<li><button type="button" class="meer-row" data-test="${t.id}"><span class="grow">${esc(begin(moment(t.at)))}<small>${sub}</small></span>${CHIP[t.uit]}${icoon("rechts", "chev")}</button></li>`;
  };
  function telling() {
    const { aantal, mislukt, leeg } = d;
    if (leeg) return mislukt ? `${nf(aantal)} keer getest: ${nf(mislukt)} keer mislukt en ${nf(leeg)} keer leeg.` : `${nf(aantal)} keer getest, nooit mislukt. ${nf(leeg)} keer was je cloud nog leeg.`;
    return mislukt ? `${nf(aantal)} keer getest, waarvan ${nf(mislukt)} keer mislukt.` : `${nf(aantal)} keer getest, nooit mislukt.`;
  }

  function teken(melding = "", fout = false) {
    if (!d.cluster) { root.innerHTML = `<h2>Back-uptests</h2><p>Deze cloud draait op één losse server. Back-ups maken en testen regel je daar zelf.</p><p><a href="#instellingen/gegevens">Je gegevens nu downloaden</a></p>`; return; }
    const t = d.laatste;
    // Begint of eindigt er een test, dan staat meteen open waar het nu om gaat.
    if (!!d.bezig !== liep) { liep = !!d.bezig; fold.open = liep ? NU : PLEK; }
    root.innerHTML = `<h2>Back-uptests</h2>
      ${stand()}
      ${d.bezig ? "" : `<p>${volgende()}</p>`}
      <div class="row" style="margin-bottom:12px"><button type="button" class="${t && t.uit !== "goed" ? "primary" : "ghost"}" data-nu ${d.bezig ? "disabled" : ""}>${d.bezig ? "Bezig met testen" : "Nu testen"}</button></div>
      <p class="form-msg ${fout ? "error" : "ok"}" role="status">${esc(melding)}</p>
      ${d.bezig ? bezig() : ""}
      ${t?.plekken.length ? `<h3 data-state="${t.plekken.filter((p) => uitkomst(p) === "goed").length} van ${t.plekken.length}">${PLEK}</h3><ul class="feature-list">${t.plekken.map(plekRij).join("")}</ul>` : ""}
      ${tests.length ? `<h3 data-state="${nf(d.aantal)}">Alle tests</h3>
        <p class="muted">${telling()}</p>
        <ul class="meer-group">${tests.slice(0, toon).map(testRij).join("")}</ul>${d.aantal > toon ? `<button type="button" class="ghost" data-meer>Meer laten zien</button>` : ""}` : ""}
      <h3>Wat er getest wordt</h3>
      <p>Je cloud haalt alles terug uit elke opslagplaats apart, op een tijdelijke plek. Hij opent de database en kijkt elk bestand na: is het er, en is het precies hetzelfde als toen het werd opgeslagen? Daarna gooit hij die kopie weg. Aan je echte gegevens verandert niets.</p>
      <p>Een test die niets terugvindt, telt nooit als gelukt. Staat er wel iets in je cloud, dan is hij mislukt.</p>
      <p>Mislukt een test, dan probeert je cloud het na 1 uur opnieuw. Mislukt hij weer, dan wacht hij 6 uur, daarna 1 dag, dan 3 dagen, en vanaf dan net zo lang als tussen gewone tests. Elke test haalt alles op, en dat kan verkeer kosten.</p>`;
    foldSections(root, fold);
  }

  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-test], [data-meer], [data-nu]"); if (!b) return;
    if (b.dataset.test) return open(Number(b.dataset.test));
    b.disabled = true;
    try {
      if ("nu" in b.dataset) { await api("/api/health/fix", { method: "POST", body: { action: "drill:run" } }); await haal(); teken("De test is gestart. Met veel foto's kan hij uren duren; je cloud werkt gewoon door."); return kijkMee(); }
      if (tests.length < Math.min(d.aantal, toon + PER_PAGINA)) tests = tests.concat((await api(`/api/backuptests?voor=${tests.at(-1).id}`)).tests);
      toon += PER_PAGINA; teken();
    } catch (err) { teken(err.message, true); }
  });

  /** Het begin van de lijst opnieuw ophalen; wat je al verder terug had opgevraagd blijft staan. */
  async function haal() {
    const n = await api("/api/backuptests"), oudste = n.tests.at(-1)?.at ?? 0, nieuw = new Set(n.tests.map((t) => t.id));
    d = n; tests = n.tests.concat(tests.filter((t) => t.at <= oudste && !nieuw.has(t.id)));
  }
  const kijkMee = houdBij("backuptests", async (knop) => {
    const was = JSON.stringify(d); await haal();
    if (knop || JSON.stringify(d) !== was) teken();
    return !!d.bezig;
  });
  async function laad() {
    toon = PER_PAGINA; if (!d) root.innerHTML = `<h2>Back-uptests</h2><p class="muted">Bezig met laden…</p>`;
    try { await haal(); teken(); } catch (err) { if (!d) root.innerHTML = `<h2>Back-uptests</h2><p class="error">${esc(err.message)}</p>`; }
  }
  return { show: laad };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "backuptests") d.show(); } };
