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
const chip = (ok) => (ok ? `<span class="sv-merk goed">Gelukt</span>` : `<span class="sv-merk slecht">Mislukt</span>`);

function maak({ api, esc, section, houdBij }) {
  const root = section("backuptests", "Back-uptests"), fold = { open: "Per opslagplaats" };
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "backuptestDlg"; document.body.append(dialog);
  let d = null, toon = PER_PAGINA, tests = [];

  /** Wat er op één plek uitkwam, in gewone woorden. */
  function zin(p) {
    if (p.reden === "leeg") return "Hier stond nog geen volledige back-up.";
    if (p.reden === "achter") return "Deze back-up miste de laatste wijzigingen.";
    if (p.reden === "anders") return "Het terughalen lukte niet.";
    if (p.reden === "bestanden") return `${nf(p.totaal)} bestanden nagekeken. Ontbreekt: ${nf(p.mist)}. Beschadigd: ${nf(p.stuk)}.`;
    return p.goed === null ? "Terughalen lukte." : `${nf(p.goed)} bestanden nagekeken, alles klopt.`;
  }
  const naam = (p) => `${vlag(p.land)} ${esc(p.naam)}`;
  const plekRij = (p) => `<li><span class="grow">${naam(p)}<small>${zin(p)}</small></span>${chip(p.ok)}</li>`;
  /** Het hele verslag van één plek, in het venster. */
  function verslag(p) {
    const i = p.inhoud, regels = [
      i && `Terug te halen: ${nf(i.mails)} mails, ${nf(i.afspraken)} afspraken, ${nf(i.fotos)} foto's en ${nf(i.bestanden)} bestanden.`,
      p.archief && `Niet nagekeken: ${nf(p.archief)} bestanden in het archief van de aanbieder. Die zijn er wel, maar nu niet te lezen.`,
      p.tot && `Bijgewerkt tot ${esc(moment(p.tot))}.`,
      p.duur !== null && (p.bytes ? `De test duurde ${duur(p.duur)}, voor ${bytes(p.bytes)}.` : `De test duurde ${duur(p.duur)}.`),
      p.melding && `Melding: ${esc(p.melding)}`,
    ].filter(Boolean);
    return `<li><span class="grow"><b>${naam(p)}</b><small>${zin(p)}</small>${regels.map((r) => `<small>${r}</small>`).join("")}</span>${chip(p.ok)}</li>`;
  }
  function open(id) {
    const t = tests.find((x) => x.id === id); if (!t) return;
    dialog.innerHTML = `<h3>${t.ok ? "Test gelukt" : "Test mislukt"}</h3><p class="muted">${esc(begin(moment(t.at)))}</p>
      ${t.plekken.length ? `<ul class="feature-list">${t.plekken.map(verslag).join("")}</ul>` : `<p>Van deze test is alleen bewaard of hij lukte.</p>`}
      <div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button></div>`;
    dialog.showModal();
  }
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); });

  function volgende() {
    const mislukt = tests[0] && !tests[0].ok, straks = d.volgende > Date.now();
    const hoeVaak = d.elkeDagen === 1 ? "Je cloud test elke dag." : `Je cloud test elke ${nf(d.elkeDagen)} dagen.`;
    if (d.bezig) return `Er loopt nu een test, sinds ${esc(moment(d.bezig))}. De uitslag komt hier vanzelf te staan.`;
    if (mislukt) return `${straks ? `De volgende poging is ${esc(moment(d.volgende))}.` : "De volgende poging begint binnen een kwartier."} Mislukt die ook, dan wacht je cloud steeds langer. Nu testen kan altijd.`;
    const wanneer = straks ? `De volgende test is rond ${esc(dag(d.volgende))}.` : "De volgende test begint binnen een kwartier.";
    return `${hoeVaak} ${wanneer} Hoe vaak dat gebeurt, kies je bij <a href="#instellingen/profiel">Profiel</a>.`;
  }
  function stand() {
    const t = tests[0];
    if (!t) return `<div class="meer-status warn"><i></i><span class="grow"><b>Nog niet getest</b><small>Tot die tijd weet je niet zeker of terughalen lukt.</small></span></div>`;
    return `<button type="button" class="meer-status ${t.ok ? "ok" : "fail"}" data-test="${t.id}"><i></i><span class="grow"><b>${t.ok ? "Je back-up werkt" : "De laatste test mislukte"}</b><small>Getest ${esc(moment(t.at))}</small></span>${icoon("rechts", "chev")}</button>`;
  }
  const testRij = (t) => {
    const mis = t.plekken.filter((p) => !p.ok), aantal = t.plekken.length;
    const sub = mis.length ? mis.map((p) => esc(p.naam)).join(", ") : aantal === 1 ? "1 opslagplaats" : aantal ? `${aantal} opslagplaatsen` : "";
    return `<li><button type="button" class="meer-row" data-test="${t.id}"><span class="grow">${esc(begin(moment(t.at)))}<small>${sub}</small></span>${chip(t.ok)}${icoon("rechts", "chev")}</button></li>`;
  };

  function teken(melding = "", fout = false) {
    if (!d.cluster) { root.innerHTML = `<h2>Back-uptests</h2><p>Deze cloud draait op één losse server. Back-ups maken en testen regel je daar zelf.</p><p><a href="#instellingen/gegevens">Je gegevens nu downloaden</a></p>`; return; }
    const t = tests[0];
    root.innerHTML = `<h2>Back-uptests</h2>
      ${stand()}
      <p>${volgende()}</p>
      <div class="row" style="margin-bottom:12px"><button type="button" class="${t && !t.ok ? "primary" : "ghost"}" data-nu ${d.bezig ? "disabled" : ""}>${d.bezig ? "Bezig met testen" : "Nu testen"}</button></div>
      <p class="form-msg ${fout ? "error" : "ok"}" role="status">${esc(melding)}</p>
      ${t?.plekken.length ? `<h3 data-state="${t.plekken.filter((p) => p.ok).length} van ${t.plekken.length}">Per opslagplaats</h3><ul class="feature-list">${t.plekken.map(plekRij).join("")}</ul>` : ""}
      ${tests.length ? `<h3 data-state="${nf(d.aantal)}">Alle tests</h3>
        <p class="muted">${d.mislukt ? `${nf(d.aantal)} keer getest, waarvan ${nf(d.mislukt)} keer mislukt.` : `${nf(d.aantal)} keer getest, nooit mislukt.`}</p>
        <ul class="meer-group">${tests.slice(0, toon).map(testRij).join("")}</ul>${d.aantal > toon ? `<button type="button" class="ghost" data-meer>Meer laten zien</button>` : ""}` : ""}
      <h3>Wat er getest wordt</h3>
      <p>Je cloud haalt alles terug uit elke opslagplaats apart, op een tijdelijke plek. Hij opent de database en kijkt elk bestand na: is het er, en is het precies hetzelfde als toen het werd opgeslagen? Daarna gooit hij die kopie weg. Aan je echte gegevens verandert niets.</p>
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
    const n = await api("/api/backuptests"), oudste = n.tests.at(-1)?.id ?? 0;
    d = n; tests = n.tests.concat(tests.filter((t) => t.id < oudste));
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
