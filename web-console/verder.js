/** Je cloud is weg of slaapt, en je kiest zelf waar hij verdergaat (src/console/verder.ts). */
import { $, api, busy, esc, eur, fieldInputs, formMsg, root, time } from "./basis.js";
import { goHash } from "./terug.js";

const keuze = { id: "", anders: false }, land = new Intl.DisplayNames([document.documentElement.lang || "nl"], { type: "region" });
const ZIN = {
  weg: "Geen enkele server geeft antwoord. Duurt een storing maar een paar uur, wacht dan liever. Anders begint je cloud ergens anders met de laatste back-up.",
  half: "Je cloud werkt niet. Er antwoordt nog een server, maar die kan niet alleen verder. Duurt het nog maar kort, wacht dan liever. Anders begint je cloud ergens anders met de laatste back-up.",
  dicht: "Je cloud antwoordt op zijn eigen adres, maar Beheer komt er via dit netwerk niet bij. Probeer een ander netwerk, bijvoorbeeld de mobiele verbinding van je telefoon.",
  slaapt: "Je cloud slaapt. Hij kan ook op een andere plek wakker worden, met alles erop.",
  draait: "Je cloud draait gewoon. Verhuizen doe je in je cloud, bij Profiel.",
  leeg: "In je opslag staat geen back-up, of geen enkele opslag antwoordt. Zonder back-up kan je cloud niet verder.",
};
const kop = (lead, inhoud) => `<section class="center" style="max-width:620px"><h1>Waar gaat je cloud verder?</h1><p class="lead">${lead}</p>${inhoud}</section>`;
const terugKnop = `<button type="button" class="btn quiet" id="back">Terug</button>`;

export async function renderVerder() {
  root.innerHTML = kop("Kijken hoe het met je cloud gaat…", "");
  let r; const weg = () => location.hash !== "#verder"; // wie intussen naar een ander scherm ging, krijgt dit er niet overheen
  try { r = await api("/api/verder"); if (weg()) return; } catch (e) { if (weg()) return; root.innerHTML = kop(esc(e.message), `<div class="actions">${terugKnop}</div>`); $("#back").onclick = () => goHash(""); return; }
  if (["draait", "dicht", "leeg"].includes(r.toestand)) {
    root.innerHTML = kop(ZIN[r.toestand], `<div class="actions">${terugKnop}</div>`); $("#back").onclick = () => goHash(""); return;
  }
  teken(r);
}

function teken(r) {
  const a = r.aanbieders.find((x) => x.id === keuze.id) ?? r.aanbieders[0], stil = r.opslag.filter((s) => !s.ok).map((s) => s.naam), groep = (naam, l) => (l.length ? `<optgroup label="${naam}">${l.map((x) => `<option value="${esc(x.id)}" ${x.id === a.id ? "selected" : ""}>${esc(x.naam)}</option>`).join("")}</optgroup>` : "");
  keuze.id = a.id;
  root.innerHTML = kop(ZIN[r.toestand], `<form class="fields" id="f">
      ${r.gezien ? `<p class="muted" style="margin:0">Laatste teken van je cloud: ${time(r.gezien)}.${stil.length ? ` Geen antwoord van opslag ${esc(stil.join(", "))}.` : ""}</p>` : ""}
      <label>Aanbieder<select name="id">${groep("Sleutel in je kluis", r.aanbieders.filter((x) => x.sleutel))}${groep("Andere aanbieders", r.aanbieders.filter((x) => !x.sleutel))}</select></label>
      ${a.was && r.toestand !== "slaapt" ? `<p class="note warn" style="margin:0">Hier draaide je cloud. Ligt deze aanbieder eruit, kies dan een andere.</p>` : ""}
      ${a.sleutel && !keuze.anders ? `<p style="margin:0">Je sleutel staat in je kluis. <button type="button" class="link" id="anders">Andere sleutel</button></p>`
        : `${a.hulp ? `<p class="muted" style="margin:0">${esc(a.hulp)}</p>` : ""}${fieldInputs(a.velden)}${a.account ? `<p class="muted" style="margin:0">Nog geen account? <a href="${esc(a.account)}" target="_blank" rel="noopener">Naar ${esc(a.naam)}</a></p>` : ""}`}
      <p class="msg" role="status"></p>
      <div class="actions" style="margin:0"><button class="btn primary">Plekken en prijzen bekijken</button>${terugKnop}</div>
    </form>`);
  const f = $("#f");
  $("#back").onclick = () => goHash("");
  f.id.onchange = () => { Object.assign(keuze, { id: f.id.value, anders: false }); teken(r); };
  if ($("#anders")) $("#anders").onclick = () => { keuze.anders = true; teken(r); };
  f.onsubmit = async (e) => {
    e.preventDefault(); formMsg(f, "", true);
    const velden = Object.fromEntries(a.velden.filter((v) => f[v.key]).map((v) => [v.key, f[v.key].value]));
    try { const p = await busy($("button.primary", f), () => api("/api/verder/plekken", { method: "POST", body: { id: a.id, velden } })); Object.assign(a, { sleutel: true }); keuze.anders = false; plek(r, p); } catch (err) { formMsg(f, err.message); }
  };
}

function plek(r, p, nu = p.plekken[0].id) {
  const x = p.plekken.find((y) => y.id === nu), prijs = (m) => (m.monthly === null ? "prijs onbekend" : `${eur(m.monthly)} per maand`), gewoon = Math.max(0, x.maten.findIndex((m) => m.ram >= 4));
  root.innerHTML = kop(`Je cloud begint bij ${esc(p.naam)} met één server. Meer servers kies je daarna in je cloud, bij Profiel.`, `<form class="fields" id="f">
      <label>Plek<select name="plek">${p.plekken.map((y) => `<option value="${esc(y.id)}" ${y.id === nu ? "selected" : ""}>${esc(y.plaats)}, ${esc(land.of(y.land))}</option>`).join("")}</select></label>
      <fieldset class="radios"><legend>Grootte</legend>${x.maten.map((m, i) => `<label class="check"><input type="radio" name="maat" value="${esc(m.size)}" ${i === gewoon ? "checked" : ""}> <span>${m.schijf ? `${m.ram} GB geheugen, ${m.schijf} GB schijf, ${prijs(m)}` : `${m.ram} GB geheugen, ${prijs(m)}`}</span></label>`).join("")}</fieldset>
      <details class="adv"><summary>Wat er gebeurt</summary><ul>${r.toestand !== "slaapt" ? `<li>Je cloud haalt de laatste back-up terug. Wat daarna nog veranderde, kan weg zijn.</li><li>Komt je oude cloud terug, dan gaat die op slot. Weggooien doe je zelf.</li>` : `<li>Je cloud haalt alles terug uit je opslag.</li>`}<li>Je adres gaat vanzelf mee als je cloud je DNS bijhoudt. Anders zie je straks welk adres je aanpast.</li></ul></details>
      <p class="msg" role="status"></p>
      <div class="actions" style="margin:0"><button class="btn primary">Hier verder</button><button type="button" class="btn quiet" id="back">Terug</button></div>
    </form>`);
  const f = $("#f");
  $("#back").onclick = () => teken(r);
  f.plek.onchange = () => plek(r, p, f.plek.value);
  f.onsubmit = async (e) => {
    e.preventDefault(); formMsg(f, "", true); const m = x.maten.find((y) => y.size === f.maat.value);
    if (!confirm(`Je cloud laten verdergaan bij ${p.naam} in ${x.plaats}?\n\n${m.monthly === null ? "Je betaalt de aanbieder voor een nieuwe server." : `Je betaalt de aanbieder ongeveer ${eur(m.monthly)} per maand voor een nieuwe server.`}`)) return;
    try { await busy($("button.primary", f), () => api("/api/verder", { method: "POST", body: { id: p.id, plek: x.id, maat: m.size } })); goHash(""); } catch (err) { formMsg(f, err.message); }
  };
}
