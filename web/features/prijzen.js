import { icoon } from "/shared/iconen.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";
import { eur as bedrag } from "./profielschuiven.js";
import { allesBij } from "/shared/onderdeellink.js";

/**
 * Prijzen: de eigen prijslijst van je cloud. Wat je nu gebruikt en wat dat kost, alle formaten per plek, wat er veranderde en hoe vaak je
 * cloud het nakijkt. De lijst zelf houdt de server bij (src/cluster/prijzen.ts); dit scherm vraagt niets aan een aanbieder.
 */
const HOE_VAAK = { 6: "Elke 6 uur", 24: "Elke dag", 168: "Elke week" };
const LAAG = { gewoon: "100 GB opslag (Snel)", zuinig: "100 GB opslag (Goedkoop)", archief: "100 GB opslag (Archief)", verkeer: "100 GB verkeer uit je opslag", ophalen: "100 GB uit het archief halen" };
const moment = (ts) => new Date(ts).toLocaleString("nl-NL", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const dag = (ts) => new Date(ts).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
const BLAD = 8;
/** Het teken en het bedrag blijven op dezelfde regel staan. */
const eur = (b) => bedrag(b).replace(" ", "\u00a0");

function maak({ api, esc, section, me, houdBij }) {
  const root = section("prijzen", "Prijzen"), pad = "/api/cluster/prijzen", fold = { open: "Je servers" };
  let d = null;

  const regel = (naam, sub, rechts) => `<li><span class="grow">${naam}${sub ? `<small>${sub}</small>` : ""}</span><b class="kosten-bedrag">${rechts}</b></li>`;
  const onbekend = (b) => (b === null ? "Onbekend" : eur(b));

  const opslagTekst = (o) => (o.stap ? `Per ${o.stap.gb} GB per maand` : o.zuinig !== null && o.archief !== null ? `Per 100 GB per maand. Goedkoop ${eur(o.zuinig)}, archief ${eur(o.archief)}.` : "Per 100 GB per maand");

  /** Wat je nu gebruikt: je servers of je opslag, met wat dat per maand kost. */
  const gebruikt = (rijen, uitleg) => (rijen.length ? `<ul class="feature-list">${rijen.join("")}</ul>${uitleg}` : `<p class="muted">Je cloud gebruikt nog niets bij een aanbieder die we kennen.</p>`);
  const servers = () => d.aanbieders.flatMap((a) => a.servers.map((s) => regel(`<a href="${esc(allesBij(a.id))}">${esc(`${a.naam}, ${s.plek}`)}</a>`, `Server ${esc(s.size)}, per maand`, onbekend(s.bedrag))));
  const opslag = () => d.aanbieders.flatMap((a) => a.opslag.map((o) => regel(esc(o.plek ? `${a.naam}, ${o.plek}` : a.naam), opslagTekst(o), o.stap ? eur(o.stap.price) : onbekend(o.gewoon))));
  const perAanbieder = () => {
    const l = d.aanbieders.filter((a) => a.plekken.length);
    return l.length ? `<ul class="meer-group">${l.map((a) => `<li><button type="button" class="meer-row" data-aanbieder="${esc(a.id)}">${icoon("wolk")}<span class="grow">${esc(a.naam)}<small>${a.plekken[0].vanaf === null ? "Deze aanbieder geeft geen prijzen in euro's" : `Server vanaf ${eur(a.plekken[0].vanaf)} per maand, in ${esc(a.plekken[0].plek)}`}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>
      <p class="muted">Dit zijn de aanbieders waar je cloud een sleutel van heeft. Een andere voeg je toe bij <a href="#instellingen/clouds">Aanbieders</a>.</p>` : `<p class="muted">Je cloud heeft nog geen prijzen opgehaald. Tik op Nu nakijken.</p>`;
  };
  const anders = () => (d.wijzigingen.length ? `<ul class="feature-list">${d.wijzigingen.slice(0, 10).map((w) => regel(esc(`${w.naam}, ${w.plek}`), w.soort === "servers" ? `Server ${esc(w.wat)}, sinds ${dag(w.at)}. Was ${eur(w.oud)}.` : `${LAAG[w.wat]}, sinds ${dag(w.at)}. Was ${eur(w.oud)}.`, eur(w.nieuw))).join("")}</ul>` : `<p class="muted">Sinds je cloud dit bijhoudt is er geen prijs veranderd.</p>`);

  function teken() {
    if (!d.enabled) { root.innerHTML = `<h2>Prijzen</h2><p class="muted">${d.beheerd ? "Je aanbieder regelt waar je cloud draait. Wat je betaalt staat bij Abonnement." : "Deze cloud draait op een eigen server. Er zijn geen prijzen om bij te houden."}</p>`; return; }
    root.innerHTML = `<h2>Prijzen</h2><p class="muted" data-nofold>${d.nagekeken ? `Nagekeken op ${moment(d.nagekeken)}.` : "Je cloud haalt de prijzen voor het eerst op."}</p>
      ${d.mis.length ? `<p class="note" data-nofold>Bij ${d.mis.map(esc).join(" en ")} lukte nakijken niet. Je cloud probeert het elk uur opnieuw. Tot dan gelden de laatste prijzen.</p>` : ""}
      <button type="button" class="ghost pf-knop" data-nu data-nofold>${icoon("ververs")}Nu nakijken</button>
      <h3>Je servers</h3>${gebruikt(servers(), `<p class="muted">Een server is met zijn vaste adres en een gewone schijf.</p>`)}
      <h3>Je opslag</h3>${gebruikt(opslag(), "")}
      <h3>Alle prijzen</h3>${perAanbieder()}
      <h3 data-state="${d.wijzigingen.length || ""}">Wat er veranderde</h3>${anders()}
      <h3 data-state="${HOE_VAAK[d.uren]}">Hoe vaak nakijken</h3><label class="narrow-form">Je cloud kijkt vanzelf naar nieuwe prijzen<select name="uren">${d.keuzes.map((u) => `<option value="${u}" ${u === d.uren ? "selected" : ""}>${HOE_VAAK[u]}</option>`).join("")}</select></label>
        <p class="muted">Verandert de prijs van iets wat je gebruikt, dan staat het bij je meldingen. Voor je cloud een server koopt, kijkt hij de prijs altijd nog eens na.</p>
      <p class="muted" data-nofold>Alle prijzen zijn zonder btw. Wat je echt betaalt staat bij <a href="#instellingen/kosten">Kosten</a>.</p>`;
    foldSections(root, fold);
    const nu = root.querySelector("[data-nu]");
    nu.onclick = async () => { nu.disabled = true; nu.lastChild.textContent = "Bezig met nakijken…"; try { d = await api(`${pad}/nu`, { method: "POST", body: {} }); teken(); melding(d.mis.length ? "Niet alles lukte. Je ziet bovenaan bij wie." : "De prijzen zijn nagekeken."); } catch (e) { melding(e.message); teken(); } };
    root.querySelector("select[name=uren]").onchange = async (e) => { try { await api(pad, { method: "PUT", body: { uren: Number(e.target.value) } }); await laad(); melding("Opgeslagen."); } catch (err) { melding(err.message); teken(); } };
    root.querySelectorAll("[data-aanbieder]").forEach((b) => { b.onclick = () => open(d.aanbieders.find((a) => a.id === b.dataset.aanbieder)); });
  }

  /** Alle formaten bij één aanbieder, per plek, de goedkoopste eerst. */
  function open(a) {
    const dlg = document.createElement("dialog"); dlg.className = "dlg files-dlg clouds-dlg"; document.body.append(dlg); dlg.onclose = () => dlg.remove();
    const hier = a.servers[0]?.plek;
    dlg.innerHTML = `<h3>${esc(a.naam)}</h3><label>Plek<select>${a.plekken.map((p) => `<option value="${esc(p.id)}" ${p.plek === hier ? "selected" : ""}>${esc(p.plek)}${p.vanaf === null ? "" : `, vanaf ${eur(p.vanaf)}`}</option>`).join("")}</select></label><div data-lijst><p class="muted">Bezig met laden…</p></div>
      <p class="muted">Per maand, met een vast adres en een gewone schijf, zonder btw.</p><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Sluiten</button></div>`;
    const kies = dlg.querySelector("select"), vak = dlg.querySelector("[data-lijst]"), nu = new Set(a.servers.map((s) => `${s.plek}/${s.size}`));
    let blad = 1;
    const toon = (l) => {
      const plek = a.plekken.find((p) => p.id === kies.value)?.plek;
      vak.innerHTML = `<ul class="feature-list">${l.slice(0, blad * BLAD).map((f) => regel(`${f.cpus} vCPU, ${f.ram} GB geheugen${nu.has(`${plek}/${f.size}`) ? " (van jou)" : ""}`, `${esc(f.size)}${f.schijf ? `, schijf van ${f.schijf} GB` : ""}`, onbekend(f.bedrag))).join("")}</ul>${l.length > blad * BLAD ? `<button type="button" class="ghost" data-meer>Meer formaten</button>` : ""}`;
      const meer = vak.querySelector("[data-meer]"); if (meer) meer.onclick = () => { blad++; toon(l); };
    };
    const haal = async () => {
      blad = 1;
      try { const r = await api(`${pad}/${encodeURIComponent(a.id)}/${encodeURIComponent(kies.value)}`); toon(r.formaten.sort((x, y) => (x.bedrag ?? Infinity) - (y.bedrag ?? Infinity))); } catch (e) { vak.innerHTML = ""; dlg.querySelector(".error").textContent = e.message; }
    };
    kies.onchange = haal; dlg.querySelector("[data-dicht]").onclick = () => dlg.close(); dlg.showModal(); void haal();
  }

  async function laad() { d = await api(pad); teken(); }
  async function render() {
    if (!me()?.owner) { root.innerHTML = `<h2>Prijzen</h2><p class="muted">Dit ziet alleen de eigenaar van deze cloud.</p>`; return; }
    if (!d) root.innerHTML = `<h2>Prijzen</h2><p class="muted">Bezig met laden…</p>`;
    try { await laad(); } catch (e) { root.innerHTML = `<h2>Prijzen</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  // De allereerste keer haalt de cloud de lijst op de achtergrond op: dan vult het scherm zich vanzelf.
  houdBij("prijzen", async (knop) => {
    if (!me()?.owner || !d?.enabled || !knop && d.nagekeken) return false;
    await laad();
    return !d.nagekeken;
  });
  return { show: (naam) => (naam === "prijzen" ? render() : undefined) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => d.show(naam) };
