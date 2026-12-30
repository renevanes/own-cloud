import { icoon } from "/shared/iconen.js";
import { keus } from "/shared/deelscherm.js";
import { dingIcoon, dingNaam, kiesBijlage, kiesDing } from "./erbij.js";
import { DUUR, GEVOLG, HAAST, SOORT, TEKEN, UITLEG } from "./woorden.js";

/** Iets melden: eerst waar het over gaat (de keuzes van het loket), dan een kort formulier. */
export function maakMelden(ctx) {
  const { st, esc, zet, ga, vak, probeer, melding } = ctx; let v = {}, klok, beurt = 0;
  const loketten = () => st.stand.loketten, helpt = () => loketten().some((l) => l.mijn), keuze = () => (v.keuze ? st.stand.keuzes.find((k) => k.id === v.keuze) : null);
  const uit = (o) => Object.entries(o).map(([w, t]) => [w, t]);
  function kiezen() {
    const l = loketten(), per = st.loketNieuw && l.some((x) => x.id === st.loketNieuw) ? st.loketNieuw : l[0].id, rijen = st.stand.keuzes.filter((k) => k.loket === per), dit = l.find((x) => x.id === per);
    return `${l.length > 1 ? `<div class="ds-chips" data-geen-icoon>${l.map((x) => `<button type="button" data-doe="opLoket" data-loket="${x.id}" aria-pressed="${x.id === per}">${esc(x.naam)}</button>`).join("")}</div>` : ""}${dit.uitleg ? `<p class="muted tk-uitleg">${esc(dit.uitleg)}</p>` : ""}
      <ul class="file-list tk-keuzes">${rijen.map((k) => `<li><a class="file-row" href="#deel/tickets/nieuw/${k.id}"><span class="tegel">${icoon(TEKEN[k.soort])}</span><span class="grow"><b>${esc(k.naam)}</b>${k.uitleg ? `<small>${esc(k.uitleg)}</small>` : ""}</span>${icoon("rechts", "chev")}</a></li>`).join("")}
      <li><a class="file-row" href="#deel/tickets/nieuw/anders"><span class="tegel">${icoon("schrijf")}</span><span class="grow"><b>Iets anders</b><small>Vertel zelf wat er is</small></span>${icoon("rechts", "chev")}</a></li></ul>`;
  }
  const erbij = () => [...(v.dingen ?? []).map((d, i) => `<span class="tk-ding">${icoon(dingIcoon(d), "klein")}<span>${esc(dingNaam(d))}</span><button type="button" class="ghost icoonknop" data-doe="dingWeg" data-i="${i}" aria-label="Weghalen">${icoon("sluit", "klein")}</button></span>`),
    ...(v.bijlagen ?? []).map((b, i) => `<span class="tk-ding">${icoon("bijlage", "klein")}<span>${esc(b.naam)}</span><button type="button" class="ghost icoonknop" data-doe="bijlageWeg" data-i="${i}" aria-label="Weghalen">${icoon("sluit", "klein")}</button></span>`)].join("");
  /** Hoe snel je iets hoort, bij wat er nu gekozen is. */
  const belofte = () => {
    const p = Math.max(1, Number(v.gevolg) + Number(v.haast) - 2), r = st.stand.reageer[p - 1], k = st.stand.klaar[p - 1], keus_ = keuze(), dienst = st.stand.roept.find((d) => d.loket === (keus_?.loket ?? v.loket));
    if (dienst && v.soort === "storing" && p <= dienst.vanaf && !keus_?.akkoord) return "Het loket is nu dicht. De storingsdienst krijgt meteen een oproep.";
    return r && k ? `Je hoort iets binnen ${DUUR[r]}. We proberen het binnen ${DUUR[k]} op te lossen.` : r ? `Je hoort iets binnen ${DUUR[r]}.` : k ? `We proberen het binnen ${DUUR[k]} op te lossen.` : "";
  };
  function html(deel) {
    if (!deel) { v = {}; if (st.stand.keuzes.length || loketten().length > 1) return kiezen(); deel = "anders"; }
    const k = st.stand.keuzes.find((x) => String(x.id) === deel) ?? null;
    if ((v.keuze ?? null) !== (k?.id ?? null) || v.haast === undefined) Object.assign(v, { keuze: k?.id ?? null, gevolg: v.gevolg ?? k?.gevolg ?? 3, haast: v.haast ?? k?.haast ?? 2, loket: k?.loket ?? v.loket ?? st.loketNieuw ?? loketten()[0].id, soort: k?.soort ?? v.soort ?? "storing", titel: v.titel ?? (k && k.soort !== "storing" ? k.naam : ""), antwoorden: v.antwoorden ?? [] });
    const l = loketten(), dit = l.find((x) => x.id === v.loket) ?? l[0], mag = dit.mijn, soorten = mag ? Object.keys(SOORT) : ["storing", "vraag"];
    // Uit een mail van iemand zonder account: zit je achter dit loket, dan meldt hij het zelf. Zijn naam hoeft dan niet ook nog in de tekst.
    if (mag && v.buiten && v.voor === undefined) { v.voor = "buiten"; const kop = `${v.buiten.naam}:\n`; if (v.tekst?.startsWith(kop)) v.tekst = v.tekst.slice(kop.length); }
    return `<form class="tk-form" id="tkForm" data-geen-icoon>${k ? `<p class="tk-over">${icoon(TEKEN[k.soort])}<span><b>${esc(k.naam)}</b>${k.uitleg ? `<small>${esc(k.uitleg)}</small>` : ""}</span></p>` : `<div class="tk-twee">${keus("soort", "Wat is het?", soorten.map((s) => [s, `${SOORT[s]}: ${UITLEG[s].toLowerCase()}`]), v.soort)}${l.length > 1 ? keus("loket", "Voor wie?", l.map((x) => [x.id, esc(x.naam)]), v.loket) : ""}</div>`}
      <label>In het kort<input name="titel" maxlength="200" required autocomplete="off" placeholder="${v.soort === "storing" ? "Bijvoorbeeld wifi werkt niet" : "Bijvoorbeeld een laptop voor een nieuwe collega"}" value="${esc(v.titel ?? "")}"></label><ul class="tk-tips" hidden></ul>
      ${(k?.vragen ?? []).map((q, i) => `<label>${esc(q)}<input name="antwoord" data-i="${i}" maxlength="2000" autocomplete="off" value="${esc(v.antwoorden[i] ?? "")}"></label>`).join("")}
      <label>Vertel er meer over<textarea name="tekst" rows="4" maxlength="20000" placeholder="${v.soort === "storing" ? "Bijvoorbeeld wat je deed en welke melding je zag" : "Bijvoorbeeld wanneer je het nodig hebt"}">${esc(v.tekst ?? "")}</textarea></label>
      <div class="tk-twee">${keus("gevolg", "Wie heeft er last van?", uit(GEVOLG).reverse().sort((a, b) => b[0] - a[0]), v.gevolg)}${keus("haast", "Hoeveel haast heeft het?", uit(HAAST), v.haast)}</div>
      <div class="tk-erbijrij"><span class="tk-dingen">${erbij()}</span><button type="button" class="ghost" data-doe="bijlage">${icoon("bijlage")}Bestand erbij</button>${st.stand.kiesbaar.length ? `<button type="button" class="ghost" data-doe="gaatOver">${icoon("link")}Waar het over gaat</button>` : ""}</div>
      ${mag ? `<details class="fold tk-meer" data-nofold ${v.voor || v.wie !== undefined ? "open" : ""}><summary>Voor een ander melden of meteen toewijzen</summary><div class="tk-twee">${keus("voor", "Gemeld door", [["", "Mij"], ["buiten", "Iemand zonder account"], ...st.stand.mensen.map((m) => [m.id, esc(m.naam)])], v.voor ?? "")}${keus("wie", "Wie lost het op?", [["", "Nog niemand"], [ctx.me().id, "Ik"]], v.wie ?? "")}</div>${v.voor === "buiten" ? ctx.buiten.velden(v.buiten) : ""}</details>` : ""}
      ${k?.akkoord ? `<p class="muted">${k.akkoord === "eigenaar" ? "De eigenaar van de cloud moet hier eerst akkoord op geven." : "Je leidinggevende moet hier eerst akkoord op geven."}</p>` : ""}
      <p class="error" role="alert"></p><div class="tk-knoppen"><button class="primary">${icoon("verzonden")}Versturen</button><p class="muted tk-belofte">${belofte()}</p></div></form>`;
  }
  const lees = (f) => { const n = (x) => (x?.value ? Number(x.value) : undefined); Object.assign(v, { titel: f.titel.value, tekst: f.tekst.value, gevolg: Number(f.gevolg.value), haast: Number(f.haast.value), ...(f.soort ? { soort: f.soort.value } : {}), ...(f.loket ? { loket: Number(f.loket.value) } : {}), ...(f.voor ? { voor: f.voor.value === "buiten" ? "buiten" : n(f.voor), wie: n(f.wie) } : {}), ...(f.bnaam ? { buiten: { naam: f.bnaam.value, mail: f.bmail.value, telefoon: f.btel.value } } : {}) }); for (const a of vak.querySelectorAll("[name=antwoord]")) v.antwoorden[a.dataset.i] = a.value; };
  const lijstje = () => { vak.querySelector(".tk-dingen").innerHTML = erbij(); };
  function klaar() {
    const form = vak.querySelector("#tkForm"); if (!form) return; const f = form.elements;
    form.oninput = (e) => { lees(f); if (e.target.name === "titel") { clearTimeout(klok); klok = setTimeout(tips, 400); } };
    form.onchange = (e) => { lees(f); if (["soort", "loket", "voor"].includes(e.target.name)) { vak.innerHTML = html(v.keuze ? String(v.keuze) : "anders"); klaar(); vak.querySelector(`[name=${e.target.name}]`)?.focus({ preventScroll: true }); } else vak.querySelector(".tk-belofte").textContent = belofte(); };
    form.onsubmit = async (e) => {
      e.preventDefault(); const knop = form.querySelector(".primary"); if (knop.disabled) return; lees(f); knop.disabled = true;
      try {
        const t = await zet("", "POST", { titel: v.titel, tekst: v.tekst, soort: v.soort, loket: v.loket, keuze: v.keuze, gevolg: v.gevolg, haast: v.haast, antwoorden: Array.from(v.antwoorden, (a) => a ?? ""), dingen: (v.dingen ?? []).map(({ soort, id }) => ({ soort, id: String(id) })), bijlagen: (v.bijlagen ?? []).map(({ soort, id }) => ({ soort, id })), bron: v.bron ?? "", ...(!v.voor || !f.voor ? {} : v.voor === "buiten" ? { buiten: v.buiten } : { voor: v.voor }), ...(v.wie ? { wie: v.wie } : {}) });
        v = {}; melding(`Gemeld als ticket ${t.id}.`); await ctx.vervang(String(t.id));
      } catch (err) { form.querySelector(".error").textContent = err.message; knop.disabled = false; }
    };
    if (v.titel) void tips();
  }
  /** Staat het antwoord er al? Dan hoeft het niet gemeld te worden. */
  async function tips() {
    const mij = ++beurt, el = () => vak.querySelector(".tk-tips"); let items = []; try { if ((v.titel ?? "").trim().length > 3) ({ items } = await zet(`/helpt?${new URLSearchParams({ q: v.titel })}`, "GET")); } catch { /* dan zonder */ }
    if (mij !== beurt || !el()) return; el().hidden = !items.length; el().innerHTML = items.length ? `<li class="muted">Misschien helpt dit al</li>${items.map((x) => `<li><a href="${esc(x.naar)}">${icoon(x.icoon, "klein")}<span>${esc(x.titel)}</span><small>${esc(x.sub)}</small></a></li>`).join("")}` : "";
  }
  return {
    html, klaar, vooraf: (wat) => { v = { dingen: [], bijlagen: [], ...wat }; },
    doe: {
      opLoket: (d) => { st.loketNieuw = Number(d.loket); vak.innerHTML = html(""); },
      bijlage: () => kiesBijlage(ctx, (l) => { v.bijlagen = [...(v.bijlagen ?? []), ...l]; lijstje(); }), bijlageWeg: (d) => { v.bijlagen.splice(Number(d.i), 1); lijstje(); },
      gaatOver: () => kiesDing(ctx, (x) => { v.dingen = [...(v.dingen ?? []).filter((o) => o.soort !== x.soort || String(o.id) !== String(x.id)), x]; lijstje(); }), dingWeg: (d) => { v.dingen.splice(Number(d.i), 1); lijstje(); },
    },
  };
}
