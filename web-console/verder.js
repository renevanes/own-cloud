/** Je cloud is weg of slaapt, en je kiest zelf waar hij verdergaat (src/console/verder.ts). */
import { $, api, busy, esc, eur, fieldInputs, formMsg, root, time } from "./basis.js";
import { klaarzetten } from "./nieuwesleutels.js";
import { goHash } from "./terug.js";

/** `wanneer`: het gekozen moment, zoals het in het veld staat; leeg = de laatste back-up. `inbraak`: er is iemand binnen geweest. `nieuw`: dan met nieuwe sleutels. */
const keuze = { id: "", anders: false, wanneer: "", eerder: false, inbraak: false, nieuw: true }, land = new Intl.DisplayNames([document.documentElement.lang || "nl"], { type: "region" });
const ZIN = {
  weg: "Geen enkele server geeft antwoord. Duurt een storing maar een paar uur, wacht dan liever. Anders begint je cloud ergens anders met de laatste back-up.",
  half: "Je cloud werkt niet. Er antwoordt nog een server, maar die kan niet alleen verder. Duurt het nog maar kort, wacht dan liever. Anders begint je cloud ergens anders met de laatste back-up.",
  dicht: "Je cloud antwoordt op zijn eigen adres, maar Beheer komt er via dit netwerk niet bij. Probeer een ander netwerk, bijvoorbeeld de mobiele verbinding van je telefoon.",
  slaapt: "Je cloud slaapt. Hij kan ook op een andere plek wakker worden, met alles erop.",
  draait: "Je cloud draait gewoon. Verhuizen doe je in je cloud, bij Profiel.",
  inbraak: "Zet je servers eerst uit bij je aanbieder. Je cloud begint dan ergens anders, met een back-up van voor de inbraak.",
  leeg: "In je opslag staat geen back-up, of geen enkele opslag antwoordt. Zonder back-up kan je cloud niet verder.",
};
const kop = (lead, inhoud) => `<section class="center" style="max-width:620px"><h1>Waar gaat je cloud verder?</h1><p class="lead">${lead}</p>${inhoud}</section>`;
/** Een moment dat Beheer al vond (nakijken.js): dan meteen verder als na een inbraak, met die tijd al ingevuld. */
let tip = null;
export const vanVoor = (ms) => { tip = ms; goHash("verder"); };
const inVeld = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const terugKnop = `<button type="button" class="btn quiet" id="back">Terug</button>`;

export async function renderVerder() {
  root.innerHTML = kop("Kijken hoe het met je cloud gaat…", "");
  let r; const weg = () => location.hash !== "#verder"; // wie intussen naar een ander scherm ging, krijgt dit er niet overheen
  try { r = await api("/api/verder"); if (weg()) return; } catch (e) { if (weg()) return; root.innerHTML = kop(esc(e.message), `<div class="actions">${terugKnop}</div>`); $("#back").onclick = () => goHash(""); return; }
  Object.assign(keuze, { inbraak: false, eerder: false, wanneer: "", nieuw: !!r.nieuw });
  const van = tip; tip = null;
  if (van && r.toestand !== "leeg" && r.aanbieders.length) { keuze.wanneer = inVeld(van); return ingebroken(r); }
  if (["draait", "dicht", "leeg"].includes(r.toestand)) {
    const kan = r.toestand !== "leeg" && r.aanbieders.length > 0;
    root.innerHTML = kop(ZIN[r.toestand], `<div class="actions">${terugKnop}${kan ? `<button type="button" class="btn quiet" id="inbraak">Er is ingebroken in mijn cloud</button>` : ""}</div>`); $("#back").onclick = () => goHash("");
    if (kan) $("#inbraak").onclick = () => ingebroken(r);
    return;
  }
  teken(r);
}
const ingebroken = (r) => { Object.assign(keuze, { inbraak: true, eerder: true }); teken(r); };
/** De inbreker kent wat je cloud kende. Alles nieuw duurt langer, want eerst komt er een nieuwe opslag. */
const sleutelKeuze = (r) => (r.nieuw ? `<fieldset class="radios"><legend>Sleutels</legend><label class="check"><input type="radio" name="sleutels" value="nieuw" ${keuze.nieuw ? "checked" : ""}> <span>Alles nieuw, dat is het veiligst</span></label>
        <label class="check"><input type="radio" name="sleutels" value="" ${keuze.nieuw ? "" : "checked"}> <span>Dezelfde houden, dan ben je er sneller weer</span></label></fieldset>${keuze.nieuw ? "" : `<p class="note warn" style="margin:0">Wie in je cloud was kent deze sleutels. Vervang ze daarna meteen bij je aanbieders en je opslag.</p>`}`
  : `<p class="note warn" style="margin:0">Je cloud houdt nu dezelfde sleutels, en die kent de inbreker. Met een nieuw herstelblad kan hij nieuwe krijgen. <a href="#nieuwblad">Nieuw blad</a></p>`);

function teken(r) {
  const a = r.aanbieders.find((x) => x.id === keuze.id) ?? r.aanbieders[0], stil = r.opslag.filter((s) => !s.ok).map((s) => s.naam), groep = (naam, l) => (l.length ? `<optgroup label="${naam}">${l.map((x) => `<option value="${esc(x.id)}" ${x.id === a.id ? "selected" : ""}>${esc(x.naam)}</option>`).join("")}</optgroup>` : "");
  keuze.id = a.id; const nieuw = keuze.inbraak && keuze.nieuw, heeft = nieuw ? a.vers : a.sleutel;
  root.innerHTML = kop(ZIN[keuze.inbraak ? "inbraak" : r.toestand], `<form class="fields" id="f">
      ${r.gezien ? `<p class="muted" style="margin:0">Laatste teken van je cloud: ${time(r.gezien)}.${stil.length ? ` Geen antwoord van opslag ${esc(stil.join(", "))}.` : ""}</p>` : ""}
      ${keuze.inbraak ? sleutelKeuze(r) : ""}
      <label>Aanbieder<select name="id">${groep("Sleutel in je kluis", r.aanbieders.filter((x) => x.sleutel))}${groep("Andere aanbieders", r.aanbieders.filter((x) => !x.sleutel))}</select></label>
      ${a.was && r.toestand !== "slaapt" && !keuze.inbraak ? `<p class="note warn" style="margin:0">Hier draaide je cloud. Ligt deze aanbieder eruit, kies dan een andere.</p>` : ""}
      ${a.geenNieuweData ? `<p class="note" style="margin:0">${esc(a.geenNieuweData)}</p>` : ""}${a.geenNieuwePlek ? `<p class="note" style="margin:0">${esc(a.geenNieuwePlek)}</p>` : ""}
      ${nieuw && !heeft ? `<p class="muted" style="margin:0">Maak een nieuwe sleutel bij ${esc(a.naam)} en trek de oude daar in.</p>` : ""}
      ${heeft && !keuze.anders ? `<p style="margin:0">Je sleutel staat in je kluis. <button type="button" class="link" id="anders">Andere sleutel</button></p>`
        : `${a.hulp ? `<p class="muted" style="margin:0">${esc(a.hulp)}</p>` : ""}${fieldInputs(a.velden)}${a.account ? `<p class="muted" style="margin:0">Nog geen account? <a href="${esc(a.account)}" target="_blank" rel="noopener">Naar ${esc(a.naam)}</a></p>` : ""}`}
      <p class="msg" role="status"></p>
      <div class="actions" style="margin:0"><button class="btn primary">Plekken en prijzen bekijken</button>${terugKnop}</div>
      ${keuze.inbraak || r.toestand === "slaapt" ? "" : `<button type="button" class="link" id="inbraak">Er is ingebroken in mijn cloud</button>`}
    </form>`);
  const f = $("#f");
  $("#back").onclick = () => (keuze.inbraak ? renderVerder() : goHash(""));
  f.id.onchange = () => { Object.assign(keuze, { id: f.id.value, anders: false }); teken(r); };
  if ($("#anders")) $("#anders").onclick = () => { keuze.anders = true; teken(r); };
  if ($("#inbraak")) $("#inbraak").onclick = () => ingebroken(r);
  f.querySelectorAll("[name=sleutels]").forEach((x) => { x.onchange = () => { Object.assign(keuze, { nieuw: !!x.value, anders: false }); teken(r); }; });
  f.onsubmit = async (e) => {
    e.preventDefault(); formMsg(f, "", true);
    const velden = Object.fromEntries(a.velden.filter((v) => f[v.key]).map((v) => [v.key, f[v.key].value]));
    try { const p = await busy($("button.primary", f), () => api("/api/verder/plekken", { method: "POST", body: { id: a.id, velden, ...(keuze.inbraak ? { inbraak: true, nieuw } : {}) } })); Object.assign(a, nieuw ? { vers: true } : { sleutel: true }); keuze.anders = false; plek(r, p); } catch (err) { formMsg(f, err.message); }
  };
}

function plek(r, p, nu = p.plekken[0].id) {
  const x = p.plekken.find((y) => y.id === nu), prijs = (m) => (m.monthly === null ? "prijs onbekend" : `${eur(m.monthly)} per maand`), gewoon = Math.max(0, x.maten.findIndex((m) => m.ram >= 4 && !m.traag));
  root.innerHTML = kop(`Je cloud begint bij ${esc(p.naam)} met één server. Meer servers kies je daarna in je cloud, bij Profiel.`, `<form class="fields" id="f">
      <label>Plek<select name="plek">${p.plekken.map((y) => `<option value="${esc(y.id)}" ${y.id === nu ? "selected" : ""}>${esc(y.plaats)}, ${esc(land.of(y.land))}</option>`).join("")}</select></label>
      <fieldset class="radios"><legend>Grootte</legend>${x.maten.map((m, i) => `<label class="check"><input type="radio" name="maat" value="${esc(m.size)}" ${i === gewoon ? "checked" : ""}> <span>${m.schijf ? `${m.ram} GB geheugen, ${m.schijf} GB schijf, ${prijs(m)}` : `${m.ram} GB geheugen, ${prijs(m)}`}${m.traag ? `<small class="muted">De schijf is langzamer. Openen en zoeken duurt iets langer.</small>` : ""}</span></label>`).join("")}</fieldset>
      ${keuze.inbraak ? "" : `<label>Welke back-up<select name="welke"><option value="">De laatste</option><option value="eerder" ${keuze.eerder ? "selected" : ""}>Van voor een moment dat ik kies</option></select></label>`}
      <label id="wanneer" ${keuze.eerder ? "" : "hidden"}>Van voor<input type="datetime-local" name="wanneer" value="${esc(keuze.wanneer)}"><small class="muted">Kies een moment voordat er iets misging, liever iets te vroeg dan te laat.${keuze.inbraak && !keuze.wanneer ? ` Weet je niet wanneer? <a href="#nakijken">Kijk je back-ups na</a>.` : ""}</small></label>
      <details class="adv"><summary>Wat er gebeurt</summary><ul>${keuze.eerder ? `<li>Je cloud wordt zoals hij toen was. Wat daarna in je opslag kwam telt niet mee, maar blijft er wel staan.</li><li>Komt je oude cloud terug, dan gaat die op slot. Weggooien doe je zelf.</li>` : r.toestand !== "slaapt" ? `<li>Je cloud haalt de laatste back-up terug. Wat daarna nog veranderde, kan weg zijn.</li><li>Komt je oude cloud terug, dan gaat die op slot. Weggooien doe je zelf.</li>` : `<li>Je cloud haalt alles terug uit je opslag.</li>`}<li>Je adres gaat vanzelf mee als je cloud je DNS bijhoudt. Anders zie je straks welk adres je aanpast.</li></ul></details>
      <p class="msg" role="status"></p>
      <div class="actions" style="margin:0"><button class="btn primary">Hier verder</button><button type="button" class="btn quiet" id="back">Terug</button></div>
    </form>`);
  const f = $("#f");
  $("#back").onclick = () => teken(r);
  const nuOnthouden = () => { keuze.wanneer = f.wanneer.value; };
  f.plek.onchange = () => { nuOnthouden(); plek(r, p, f.plek.value); };
  if (f.welke) f.welke.onchange = () => { nuOnthouden(); keuze.eerder = f.welke.value === "eerder"; plek(r, p, x.id); };
  f.onsubmit = async (e) => {
    e.preventDefault(); formMsg(f, "", true); const m = x.maten.find((y) => y.size === f.maat.value);
    let moment, van = "";
    if (keuze.eerder) {
      nuOnthouden(); moment = new Date(keuze.wanneer).getTime();
      if (!moment) return formMsg(f, "Kies eerst een datum en een tijd.");
      try {
        const b = await busy($("button.primary", f), () => api("/api/verder/moment", { method: "POST", body: { moment } }));
        if (!b.tot) return formMsg(f, b.oudste ? `Van voor dat moment is er geen volledige back-up. De oudste is van ${time(b.oudste)}.` : "In je opslag staat geen volledige back-up.");
        van = `Je krijgt alles tot en met ${time(b.tot)}. Wat daarna kwam staat er niet in.${b.stil.length ? ` Geen antwoord van opslag ${b.stil.join(", ")}.` : ""}\n\n`;
      } catch (err) { return formMsg(f, err.message); }
    }
    const start = async (knop, nieuw) => {
      if (!confirm(`Je cloud laten verdergaan bij ${p.naam} in ${x.plaats}?\n\n${van}${m.monthly === null ? "Je betaalt de aanbieder voor een nieuwe server." : `Je betaalt de aanbieder ongeveer ${eur(m.monthly)} per maand voor een nieuwe server.`}`)) return;
      await busy(knop, () => api("/api/verder", { method: "POST", body: { id: p.id, plek: x.id, maat: m.size, ...(moment ? { moment, ...(keuze.inbraak ? { inbraak: true } : {}) } : {}), ...(nieuw ? { nieuw } : {}) } })); goHash("");
    };
    try { await (keuze.inbraak && keuze.nieuw ? klaarzetten(() => plek(r, p, x.id), (wachtwoord, knop) => start(knop, { wachtwoord })) : start($("button.primary", f))); } catch (err) { formMsg(f, err.message); }
  };
}
