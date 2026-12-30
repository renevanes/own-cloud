import { icoon } from "/shared/iconen.js";
import { keus, leeg, vink } from "/shared/deelscherm.js";
import { DAGEN } from "./woorden.js";

const uur = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, min = (t) => { const [u, m] = t.split(":").map(Number); return u * 60 + m; };
const moment = (ms) => new Date(ms).toLocaleString("nl-NL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const lokaal = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 6e4).toISOString().slice(0, 16);

/** De storingsdienst (src/tickets/dienst.ts): wie er nu oproepbaar is, de beurten die komen, overnemen, en wat de eigenaar per loket regelt. */
export function maakDienst(ctx) {
  const { st, ds, dlg, zet, esc, me, melding, teken, heet, ga } = ctx; let s = null, i = null, per = 0;
  const knop = (doe, ic, tekst, klas = "ghost", data = "") => `<button type="button" class="${klas}" data-doe="${doe}" ${data}>${icoon(ic)}${tekst}</button>`;
  const ik = (w) => w?.id === me().id, wie = (w) => (w === null ? "Nog niemand" : ik(w) ? "Jij" : heet(w));

  /** Bovenaan Te doen: heb jij nu dienst, of wie wel. */
  const kaart = () => {
    const l = st.stand.dienst; if (!l.length) return ""; const ik_ = l.find((d) => ik(d.wie)), d = ik_ ?? l[0];
    const zin = ik_ ? `Jij hebt storingsdienst tot ${moment(d.tot)}` : d.wie ? `${heet(d.wie)} heeft storingsdienst` : "Niemand heeft nu storingsdienst";
    return `<a class="tk-kaart" href="#deel/tickets/dienst">${icoon("wekker")}<span class="grow">${zin}</span>${icoon("rechts", "chev")}</a>`;
  };

  // ───────── Het scherm ─────────
  const LET = (x) => { const n = esc(x.naam ?? ""), jij = x.wie === me().id; return { veel: jij ? `Jij hebt ${x.n} van de 28 dagen dienst. De wet staat er hooguit 14 toe.` : `${n} heeft ${x.n} van de 28 dagen dienst. De wet staat er hooguit 14 toe.`, vrij: jij ? "Jij hebt te weinig vrij tussen je diensten. De wet vraagt per vier weken twee keer twee dagen achter elkaar zonder werk en zonder dienst." : `${n} heeft te weinig vrij tussen de diensten. De wet vraagt per vier weken twee keer twee dagen achter elkaar zonder werk en zonder dienst.`, nacht: jij ? `Jij kreeg de laatste zestien weken ${x.n} oproepen in de nacht. Vanaf 16 mag je gemiddeld minder uren werken.` : `${n} kreeg de laatste zestien weken ${x.n} oproepen in de nacht. Vanaf 16 mag iemand gemiddeld minder uren werken.` }[x.wat]; };
  const rij = (d, b, nr) => `<li><button type="button" class="file-row" data-doe="beurt" data-nr="${nr}"><span class="tegel">${icoon(b.over === null ? "wekker" : "wissel")}</span><span class="grow"><b>${wie(b.wie)}</b><small>${nr ? `Vanaf ${moment(b.van)}` : `Tot ${moment(b.tot)}`}${b.weg ? ` · <span class="tk-merk">Is er dan niet</span>` : ""}</small></span>${icoon("rechts", "chev")}</button></li>`;
  async function html() {
    s = await zet("/dienst", "GET"); if (!s.diensten.length) return leeg("wekker", "Er is nog geen storingsdienst. Daarmee is er buiten werktijd om de beurt iemand oproepbaar voor storingen met haast.", st.stand.eigenaar ? knop("dienstMaken", "plus", "Storingsdienst maken", "primary") : "");
    if (!s.diensten.some((d) => d.loket === per)) per = (s.diensten.find((d) => ik(d.beurten[0]?.wie)) ?? s.diensten.find((d) => d.mijn) ?? s.diensten[0]).loket;
    const d = s.diensten.find((x) => x.loket === per), nu = d.beurten[0], mijn = ik(nu?.wie), n = Math.min(6, ds.past(62, 500, 6));
    const wanneer = d.wanneer === "altijd" ? "Oproepen komen op elk uur." : d.luistert ? "Het loket is nu dicht, dus oproepen gaan naar de storingsdienst." : "Het loket is nu open. Oproepen komen er pas als het dicht is.";
    return `<div class="tk-dienst">${s.diensten.length > 1 ? `<div class="ds-chips" data-geen-icoon>${s.diensten.map((x) => `<button type="button" data-doe="dienstLoket" data-id="${x.loket}" aria-pressed="${x.loket === per}">${esc(x.naam)}</button>`).join("")}</div>` : ""}
      <section class="tk-stand" ${mijn ? "data-let" : ""}><p><b>${!nu?.wie ? "Niemand heeft nu dienst" : mijn ? `Jij hebt nu dienst, tot ${moment(nu.tot)}` : `${heet(nu.wie)} heeft nu dienst, tot ${moment(nu.tot)}`}</b><small>${wanneer}</small></p>${nu && !mijn && d.mijn ? `<div class="tk-knoppen">${knop("beurt", "hand", "Overnemen", "ghost", `data-nr="0"`)}</div>` : ""}</section>
      ${d.let.length ? `<ul class="tk-let">${d.let.map((x) => `<li>${icoon("let-op", "klein")}<span>${LET(x)}</span></li>`).join("")}</ul>` : ""}
      ${d.mijn ? `<ul class="tk-schakels"><li>${vink("oproep", "Bij een oproep een seintje op mijn telefoon, ook 's nachts", s.telefoon)}${s.telefoon && !s.gaatAf ? `<small class="tk-merk">Je telefoon krijgt nog geen meldingen. <a href="#instellingen/meldingen">Aanzetten</a></small>` : s.telefoon ? "" : "<small>Staat dit uit, dan zie je een oproep alleen als je de app opent.</small>"}</li><li>${vink("beurtagenda", "Mijn beurten in mijn agenda", s.agenda)}</li></ul>` : ""}
      ${d.plannen && d.stil.length ? `<p class="tk-over">${icoon("let-op")}<span>${d.stil.length === 1 ? `${esc(d.stil[0])} krijgt bij een oproep nog geen seintje op de telefoon.` : `Deze mensen krijgen bij een oproep nog geen seintje op de telefoon: ${esc(d.stil.join(", "))}.`}<small>Dat zet iedereen zelf aan, op dit scherm.</small></span></p>` : ""}
      <details class="fold" data-nofold data-teken="agenda" open><summary>Wie er wanneer dienst heeft</summary><ul class="file-list">${d.beurten.slice(0, n).map((b, nr) => rij(d, b, nr)).join("")}</ul></details>
      ${d.oproepen.length ? `<details class="fold" data-nofold data-teken="bel"><summary>Laatste oproepen</summary><ul class="file-list">${d.oproepen.map((o) => `<li><a class="file-row" href="#deel/tickets/${o.ticket}"><span class="tegel">${icoon("bel")}</span><span class="grow"><b>${esc(o.titel)}</b><small>${moment(o.tijd)} · ${o.wie ? `${wie(o.wie)}` : "Nog van niemand"}</small></span></a></li>`).join("")}</ul></details>` : ""}
      <p class="tk-links"><button type="button" class="link" data-doe="dienstHoe">Hoe werkt dit?</button>${st.stand.eigenaar ? `<button type="button" class="link" data-doe="dienstMaken">Storingsdienst instellen</button>` : ""}</p></div>`;
  }
  function klaar() {
    for (const [naam, veld] of [["oproep", "telefoon"], ["beurtagenda", "agenda"]]) { const el = ctx.vak.querySelector(`[name=${naam}]`); if (el) el.onchange = async () => { el.disabled = true; try { await zet("/dienst/ik", "PUT", { [veld]: el.checked }); if (veld === "telefoon" && el.checked) melding("Je krijgt nu een seintje op je telefoon bij een oproep."); } catch (e) { melding(e.message); } await teken(); }; }
  }
  /** Eén beurt: overnemen, aan iemand anders geven, een deel ervan, of toch weer volgens het rooster. */
  function beurt(d) {
    const x = s.diensten.find((y) => y.loket === per), b = x.beurten[Number(d.nr)], mag = x.plannen ? x.mensen : x.mensen.filter(ik), over = b.over !== null && (x.plannen || ik(b.wie));
    const kop = `<h3>${wie(b.wie)}</h3><p>${`Van ${moment(b.van)} tot ${moment(b.tot)}`}</p>${b.weg ? `<p class="tk-over">${icoon("let-op")}<span>${ik(b.wie) ? "Jij bent er dan niet." : `${heet(b.wie)} is er dan niet.`} ${x.plannen ? "Kies hieronder wie het overneemt." : "Vraag een collega om het over te nemen."}</span></p>` : ""}`;
    const kan = mag.filter((m) => m.id !== b.wie?.id); if (!kan.length && !over) return ds.venster(`${kop}<p class="muted">${ik(b.wie) ? "Kun je niet, vraag dan een collega. Die opent dit scherm en neemt je beurt over." : "Overnemen kan iedereen die achter dit loket zit."}</p>`);
    const form = ds.venster(`${kop}${kan.length ? `${x.plannen ? keus("wie", "Wie neemt het over?", kan.map((m) => [m.id, ik(m) ? "Ik" : esc(m.naam ?? "")]), kan.find(ik)?.id ?? kan[0].id) : ""}<div class="tk-twee tk-breed"><label>Van<input type="datetime-local" name="van" required value="${lokaal(Math.max(b.van, Date.now()))}"></label><label>Tot<input type="datetime-local" name="tot" required value="${lokaal(b.tot)}"></label></div><p class="muted">Wie de dienst had of krijgt, krijgt bericht.</p>` : ""}${over ? knop("beurtTerug", "terugdraai", "Toch volgens het rooster", "ghost", `data-id="${b.over}"`) : ""}`,
      kan.length ? (f) => zet(`/loketten/${x.loket}/dienst/over`, "POST", { van: new Date(f.van.value).getTime(), tot: new Date(f.tot.value).getTime(), ...(f.wie ? { wie: Number(f.wie.value) } : {}) }) : null, { knop: x.plannen ? "Geven" : "Ik neem het over", daarna: teken });
    const t = form.querySelector("[data-doe=beurtTerug]"); if (t) t.onclick = async () => { t.disabled = true; try { await zet(`/dienst/over/${b.over}`, "DELETE"); dlg.close(); await teken(); } catch (e) { t.disabled = false; dlg.querySelector(".error").textContent = e.message; } };
  }
  const hoe = () => ds.venster(`<h3>Zo werkt de storingsdienst</h3><ol class="tk-hoe"><li>Om de beurt is iemand oproepbaar. Komt er een storing met haast binnen als het loket dicht is, dan krijgt die persoon meteen een oproep.</li><li>Een oproep stopt zodra iemand op Ik pak het op tikt, in het ticket.</li><li>Pakt niemand het op, dan gaat de oproep naar de volgende op de lijst, en als laatste naar iedereen achter het loket.</li><li>Kun je niet, dan neemt een collega je beurt over, of een deel ervan.</li></ol>
    <p class="muted">Op je telefoon gebeurt er alleen iets als je dat zelf aanzet. We letten op wat de wet over oproepdiensten zegt: hooguit 14 dagen per vier weken, en genoeg vrije dagen ertussen. We houden niets tegen, want in een cao kan iets anders staan. <a href="https://www.rijksoverheid.nl/vraag-en-antwoord/werktijden/welke-regels-gelden-bij-oproepdiensten-consignatie" target="_blank" rel="noopener">De regels bij de overheid</a></p>`);

  // ───────── Voor de eigenaar: per loket ─────────
  const kort = (l) => (!l.aan ? "Uit" : l.elke === "dag" ? `Elke dag een ander, ${l.mensen.length === 1 ? "1 persoon" : `${l.mensen.length} mensen`}` : `Elke week een ander, ${l.mensen.length === 1 ? "1 persoon" : `${l.mensen.length} mensen`}`);
  async function blok() {
    i = await zet("/dienst/instellen", "GET"); if (i.dicht) return `<p class="muted tk-uitleg">${esc(i.dicht)}</p>`;
    return `<p class="muted tk-uitleg">Buiten werktijd is er om de beurt iemand oproepbaar voor storingen met haast.</p><ul class="files-acts">${i.loketten.map((l) => `<li><button type="button" class="meer-row" data-doe="dienst" data-id="${l.loket}">${icoon(l.aan ? "wekker" : "klok")}<span class="grow">${esc(l.naam)}<small>${kort(l)}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>${i.loketten.some((l) => l.aan) ? `<a class="btn ghost" href="#deel/tickets/dienst">${icoon("agenda")}Wie er wanneer dienst heeft</a>` : ""}`;
  }
  function stel(d) {
    const l = i.loketten.find((x) => String(x.loket) === d.id), naam = new Map(l.kan.map((m) => [m.id, m.naam ?? ""])), lijst = l.mensen.filter((w) => naam.has(w));
    const rijen = () => lijst.map((w, n) => `<li><span class="grow">${n ? "" : `<small>Heeft nu dienst</small>`}${esc(naam.get(w))}</span>${n ? `<button type="button" class="ghost icoonknop" data-op="${n}" aria-label="${esc(naam.get(w))} eerder">${icoon("omhoog", "klein")}</button>` : ""}<button type="button" class="ghost icoonknop" data-uit="${n}" aria-label="${esc(naam.get(w))} weghalen">${icoon("sluit", "klein")}</button></li>`).join("");
    const over = () => `<option value="">Iemand erbij</option>${l.kan.filter((m) => !lijst.includes(m.id)).map((m) => `<option value="${m.id}">${esc(m.naam ?? "")}</option>`).join("")}`;
    const form = ds.venster(`<h3>${esc(l.naam)}: storingsdienst</h3>${vink("aan", "Er is om de beurt iemand oproepbaar", l.aan)}
      <div class="tk-wie"><h4 data-teken="personen">Wie er om de beurt dienst heeft</h4><ol class="tk-volg"></ol><select name="erbij" aria-label="Iemand erbij"></select></div>
      <div class="tk-twee" data-geen-icoon>${keus("elke", "Wisselen", [["week", "Elke week"], ["dag", "Elke dag"]], l.elke)}<label data-week>Op<select name="dag">${DAGEN.map((n, x) => `<option value="${x + 1}" ${l.dag === x + 1 ? "selected" : ""}>${n}</option>`).join("")}</select></label><label>Om<input type="time" name="tijd" required value="${uur(l.tijd)}"></label></div>
      <details class="fold" data-nofold><summary data-teken="bel">Wanneer iemand een oproep krijgt</summary>${keus("vanaf", "Bij een storing met voorrang", [["1", "Direct"], ["2", "Hoog of direct"], ["3", "Gewoon of hoger"]], l.vanaf)}${keus("wanneer", "Op welke uren?", [["buiten", "Als het loket dicht is"], ["altijd", "Altijd, ook onder werktijd"]], l.wanneer)}${keus("verder", "Pakt niemand het op, dan de volgende", [["5", "Na 5 minuten"], ["10", "Na 10 minuten"], ["15", "Na 15 minuten"], ["30", "Na 30 minuten"], ["60", "Na een uur"], ["0", "Nooit"]], l.verder)}${vink("buiten", "Ook bij storingen van klanten en anderen zonder account", l.buiten)}<p class="muted">Wanneer het loket open is, staat bij Afgesproken tijden.</p></details>`,
    (f) => zet(`/loketten/${l.loket}/dienst`, "PUT", { aan: f.aan.checked, mensen: lijst, elke: f.elke.value, dag: Number(f.dag.value), tijd: min(f.tijd.value), wanneer: f.wanneer.value, vanaf: Number(f.vanaf.value), verder: Number(f.verder.value), buiten: f.buiten.checked }), { daarna: async () => { melding(form.elements.aan.checked ? "De storingsdienst staat aan." : "De storingsdienst staat uit."); await teken(); } });
    const ol = form.querySelector(".tk-volg"), e = form.elements, toon = () => { ol.innerHTML = rijen(); ol.hidden = !lijst.length; e.erbij.innerHTML = over(); e.erbij.hidden = lijst.length === l.kan.length; form.querySelector("[data-week]").hidden = e.elke.value === "dag"; };
    form.addEventListener("click", (ev) => { const b = ev.target.closest("[data-op],[data-uit]"); if (!b) return; if (b.dataset.op) { const n = Number(b.dataset.op); lijst.splice(n - 1, 2, lijst[n], lijst[n - 1]); } else lijst.splice(Number(b.dataset.uit), 1); toon(); });
    e.elke.onchange = toon; e.erbij.onchange = () => { if (!e.erbij.value) return; lijst.push(Number(e.erbij.value)); if (!l.aan && lijst.length === 1) e.aan.checked = true; toon(); }; toon();
  }
  return { html, klaar, kaart, blok, doe: { beurt, dienst: stel, dienstHoe: hoe, dienstLoket: (d) => { per = Number(d.id); return teken(); }, dienstMaken: async () => { await blok(); if (i.dicht) return melding(i.dicht); const l = s.diensten.length ? per : i.loketten.length === 1 ? i.loketten[0].loket : 0; return l ? stel({ id: String(l) }) : ga("instellen/dienst"); } } };
}
