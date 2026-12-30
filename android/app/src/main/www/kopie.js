// De kopie op deze telefoon bekijken: mail, agenda, contacten, taken, notities en bestanden, zonder cloud. Er is niets te wijzigen.
// Praat met de app via window.EigenKopie (KopieActivity.java); de vragen aan de database staan in kopie-vragen.js.
import { icoon, vulIconen } from "/shared/iconen.js";
import { plat } from "/shared/plat.js";
import { expand } from "/herhaling.js";
import * as V from "/kopie-vragen.js";

const $ = (s) => document.querySelector(s), brug = window.EigenKopie, DAG = 864e5;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const datum = (t, o) => new Date(t).toLocaleDateString("nl-NL", o ?? { day: "numeric", month: "short", year: "numeric" });
const uur = (t) => new Date(t).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
const moment = (t) => `${datum(t, { weekday: "short", day: "numeric", month: "long" })}, ${uur(t)}`;
const nf = (n) => Number(n ?? 0).toLocaleString("nl-NL");
const groot = (b) => (b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} kB` : b < 1e9 ? `${(b / 1e6).toLocaleString("nl-NL", { maximumFractionDigits: 1 })} MB` : `${(b / 1e9).toLocaleString("nl-NL", { maximumFractionDigits: 1 })} GB`);

// ── De app ──
let nr = 0; const wacht = new Map();
window.addEventListener("eigenkopie", (e) => { const w = wacht.get(e.detail.nr); if (!w) return; wacht.delete(e.detail.nr); if (e.detail.fout) w.nee(new Error(e.detail.fout)); else w.ja(e.detail.antwoord); });
const app = (wat, o = {}) => new Promise((ja, nee) => { if (!brug) return nee(new Error("Dit scherm werkt alleen in de app")); wacht.set(++nr, { ja, nee }); brug.stuur(nr, wat, JSON.stringify(o)); });
const vraag = ({ sql, waarden }, max = 5000) => app("vraag", { sql, waarden, max });

// ── Het scherm ──
let open = null, beurt = Promise.resolve();
const st = { vak: 1, map: "inbox", zoek: "", vanaf: 0, maand: 0, waar: null, bzoek: "", bvanaf: 0, czoek: "", fvanaf: 0 };
const NAMEN = { mail: "Mail", agenda: "Agenda", contacten: "Contacten", taken: "Taken", notities: "Notities", bestanden: "Bestanden", fotos: "Foto's" };
const ICONEN = { mail: "mail", agenda: "agenda", contacten: "contacten", taken: "taken", notities: "notitie", bestanden: "bestand", fotos: "foto" };
const MAPPEN = { inbox: "Inbox", archive: "Archief", sent: "Verzonden", drafts: "Concepten", spam: "Spam", trash: "Prullenbak" };
const box = $("#inhoud"), zoekvelden = {}; let typt;
function toon(titel, html) {
  const { id, selectionStart: plek } = document.activeElement, typte = zoekvelden[id] && id;
  $("#titel").textContent = titel; $("#terug").hidden = !location.hash; box.innerHTML = html; vulIconen(box);
  const veld = typte && $(`#${id}`); if (veld) { veld.focus(); veld.setSelectionRange(plek, plek); }
}
const leeg = (tekst) => `<p class="empty">${tekst}</p>`;
const pager = (vanaf, aantal, meer) => (vanaf || meer ? `<div class="pager"><button class="btn small" type="button" data-blad="-1" ${vanaf ? "" : "disabled"}>Vorige</button><span class="muted">${aantal ? `${nf(vanaf + 1)} tot ${nf(vanaf + aantal)}` : ""}</span><button class="btn small" type="button" data-blad="1" ${meer ? "" : "disabled"}>Volgende</button></div>` : "");
function bladeren(zet) { for (const b of box.querySelectorAll("[data-blad]")) b.onclick = () => { zet(Number(b.dataset.blad)); scrollTo(0, 0); void teken(); }; }
/** Zoeken terwijl je typt, zonder dat het toetsenbord dichtgaat. Wat je typt telt meteen: ook als de lijst net opnieuw wordt getekend, raakt er geen letter kwijt. */
function zoekveld(id, waarde, uitleg, zet) {
  zoekvelden[id] = zet;
  return `<input class="kp-zoek" id="${id}" type="search" value="${esc(waarde)}" aria-label="${uitleg}" placeholder="${uitleg}">`;
}
box.addEventListener("input", ({ target: { id, value } }) => {
  if (!zoekvelden[id]) return;
  zoekvelden[id](value); clearTimeout(typt);
  typt = setTimeout(teken, 350);
});

async function slot() {
  const { kopieen } = await app("stand");
  if (!kopieen.length) return toon("Kopie op deze telefoon", `${leeg("Er staat nog geen kopie op deze telefoon.")}<p>Je zet hem aan in je cloud, bij Instellingen, Telefoon.</p>`);
  toon("Kopie op deze telefoon", `<p class="lead">Alles om in te kijken, ook als je cloud weg is. Wijzigen kan hier niet.</p>${kopieen.map((k, i) => `
    <form class="block" data-kopie="${i}"><h2>${esc(k.naam)}</h2>
      <p class="state">${k.bewaard ? (k.bytes ? `Eerdere kopie (${groot(k.bytes)}), blijft staan tot ${datum(k.tot, { day: "numeric", month: "long" })}` : `Eerdere kopie, blijft staan tot ${datum(k.tot, { day: "numeric", month: "long" })}`) : k.info.heel ? `Compleet tot ${moment(k.info.heel)}` : `Nog niet alles is opgehaald: ${nf(k.info.bestanden)} van ${nf(k.info.totaal)} bestanden`}</p>
      ${k.tijden.length > 1 ? `<label>Welke kopie<select name="tijd">${k.tijden.map((t) => `<option value="${t}">${moment(t)}</option>`).join("")}</select></label>` : ""}
      ${k.sleutel ? `<div class="actions"><button class="btn primary" name="slot">Openen</button></div>` : ""}
      <details ${k.sleutel ? "" : "open"}><summary>Openen met je herstelsleutel</summary>
        <label>Herstelsleutel<input name="sleutel" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Bijv. 8 groepen van 8 tekens"></label>
        <div class="actions"><button class="btn" name="met" type="button">Openen met de sleutel</button></div></details>
      ${k.bewaard ? `<div class="actions"><button class="btn small" name="weg" type="button">Nu weghalen</button></div>` : ""}
      <p class="msg" role="alert"></p></form>`).join("")}`);
  for (const f of box.querySelectorAll("[data-kopie]")) {
    const k = kopieen[Number(f.dataset.kopie)], msg = f.querySelector(".msg");
    const doe = async (sleutel) => {
      msg.className = "msg"; msg.textContent = "Bezig met openen. Bij een grote cloud duurt dat even."; for (const b of f.querySelectorAll("button")) b.disabled = true;
      try { open = await app("open", { cloud: k.nr, bewaard: k.bewaard, naam: k.naam, tijd: Number(f.elements.tijd?.value ?? k.tijden[0]), sleutel }); Object.assign(st, { vak: 1, map: "inbox", zoek: "", vanaf: 0, waar: null }); $("#stand").textContent = `Stand van ${moment(open.tijd)}`; await teken(); }
      catch (e) { msg.className = "msg error"; msg.textContent = e.message; for (const b of f.querySelectorAll("button")) b.disabled = false; }
    };
    f.onsubmit = (e) => { e.preventDefault(); void doe(f.elements.sleutel.value && !k.sleutel ? f.elements.sleutel.value : ""); };
    // Pas bij de tweede tik: weg is weg.
    if (k.bewaard) f.elements.weg.onclick = async (e) => {
      if (!e.target.dataset.zeker) { e.target.dataset.zeker = "ja"; e.target.textContent = "Echt weghalen? Tik nog een keer"; return; }
      await app("weg", { bewaard: k.bewaard }); await slot();
    };
    f.elements.met.onclick = () => (f.elements.sleutel.value.trim() ? doe(f.elements.sleutel.value) : f.elements.sleutel.focus());
  }
}

async function thuis() {
  const [n] = await vraag(V.aantallen());
  toon("Kopie op deze telefoon", `<div class="kp-tegels">${Object.keys(NAMEN).filter((k) => k !== "fotos" || n.fotos).map((k) => `<a class="choice" href="#${k}"><span class="tegel">${icoon(ICONEN[k])}</span><b>${NAMEN[k]}</b><span class="muted">${nf(n[k])}</span></a>`).join("")}</div>
    <p class="muted"><small>Je Kluis en Wachtwoordkluis zitten ook in de kopie, maar gaan alleen open in een cloud, met het wachtwoord van je kluis.</small></p>
    <div class="actions"><button class="btn" id="dicht" type="button">Kopie sluiten</button></div>`);
  $("#dicht").onclick = async () => { await app("dicht"); open = null; $("#stand").textContent = ""; await teken(); };
}

const wie = (m) => (m.map === "sent" || m.map === "drafts" ? adressen(m.to_addrs) : m.from_name || m.from_addr) || "Onbekend";
function adressen(s) { try { const l = JSON.parse(s || "[]"); return l.map((x) => (typeof x === "string" ? x : x.name || x.address || "")).filter(Boolean).join(", "); } catch { return s || ""; } }
/** Eén blad mail. Zoekt iemand, dan halen we ruimer op en kijken we hier of het woord er echt in staat, ook met accenten. */
async function mailblad() {
  if (!st.zoek.trim()) { const l = await vraag(V.mails({ ...st, zoek: "", aantal: V.BLAD + 1 })); return { l: l.slice(0, V.BLAD), meer: l.length > V.BLAD }; }
  const uit = []; const stuk = 300;
  for (let v = 0; uit.length <= st.vanaf + V.BLAD && v < 300_000; v += stuk) {
    const l = await vraag(V.mails({ vak: st.vak, zoek: st.zoek, vanaf: v, aantal: stuk }));
    uit.push(...l.filter((m) => V.past(st.zoek, m.subject, m.from_name, m.from_addr, adressen(m.to_addrs))));
    if (l.length < stuk) break;
  }
  return { l: uit.slice(st.vanaf, st.vanaf + V.BLAD), meer: uit.length > st.vanaf + V.BLAD };
}
async function mail() {
  const [vakken, mappen, { l, meer }] = [await vraag(V.vakken()), await vraag(V.mappen(st.vak)), await mailblad()];
  const namen = mappen.map((m) => m.map).filter((m) => MAPPEN[m]).sort((a, b) => Object.keys(MAPPEN).indexOf(a) - Object.keys(MAPPEN).indexOf(b)); if (!namen.includes(st.map)) namen.unshift(st.map);
  toon("Mail", `${zoekveld("mzoek", st.zoek, "Zoek op afzender of onderwerp", (v) => { st.zoek = v; st.vanaf = 0; })}
    <div class="kp-keuze">${vakken.length ? `<select id="vak" aria-label="Postvak"><option value="1">Je eigen mail</option>${vakken.map((v) => `<option value="${v.id}" ${v.id === st.vak ? "selected" : ""}>${esc(v.naam)}</option>`).join("")}</select>` : ""}
      ${st.zoek.trim() ? "" : `<select id="map" aria-label="Map">${namen.map((m) => `<option value="${m}" ${m === st.map ? "selected" : ""}>${MAPPEN[m]}</option>`).join("")}</select>`}</div>
    ${l.map((m) => `<a class="kp-rij${m.is_read ? "" : " nieuw"}" href="#mail/${m.id}"><span><b class="een">${esc(wie(m))}</b><time>${datum(m.date)}</time></span><span class="een">${esc(m.subject || "(geen onderwerp)")}</span><small class="een">${esc(m.snippet)}</small></a>`).join("") || leeg(st.zoek.trim() ? "Niets gevonden." : "Hier staat geen mail.")}
    ${pager(st.vanaf, l.length, meer)}`);
  const kies = (id, zet) => { const el = $(id); if (el) el.onchange = () => { zet(el.value); st.vanaf = 0; void teken(); }; };
  kies("#vak", (v) => { st.vak = Number(v); st.map = "inbox"; }); kies("#map", (v) => { st.map = v; });
  bladeren((d) => { st.vanaf = Math.max(0, st.vanaf + d * V.BLAD); });
}
async function bericht(id) {
  const [m] = await vraag(V.mail(id)); if (!m) return toon("Mail", leeg("Deze mail staat niet in de kopie."));
  const b = await vraag(V.bijlagen(id));
  toon(m.subject || "(geen onderwerp)", `<div class="kp-kop"><p><b>${esc(m.from_name || m.from_addr)}</b> ${m.from_name ? `<small class="muted">${esc(m.from_addr)}</small>` : ""}</p><p class="muted"><small>Aan ${esc(adressen(m.to_addrs))}${adressen(m.cc_addrs) ? `, kopie aan ${esc(adressen(m.cc_addrs))}` : ""}</small></p><p class="muted"><small>${moment(m.date)}</small></p></div>
    ${bestandsknoppen(b)}${m.html?.trim() ? `<iframe class="kp-mail" title="De mail" sandbox="allow-popups allow-popups-to-escape-sandbox"></iframe>` : `<div class="kp-tekst">${esc(m.tekst || "Deze mail is leeg.")}</div>`}<p class="msg" role="alert"></p>`);
  // Zonder scripts en zonder iets van buiten: plaatjes die de afzender op internet zette, blijven weg.
  const f = box.querySelector("iframe");
  if (f) f.srcdoc = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><base target="_blank"><style>body{font:16px/1.5 sans-serif;margin:12px;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style>${m.html}`;
  koppelBestanden(b);
}
const bestandsknoppen = (l) => l.map((x, i) => `<button class="kp-rij" type="button" data-bestand="${i}"><span><b>${esc(x.naam || "bestand")}</b><time>${groot(x.size ?? 0)}</time></span></button>`).join("");
function koppelBestanden(l) {
  for (const b of box.querySelectorAll("[data-bestand]")) b.onclick = async () => {
    const x = l[Number(b.dataset.bestand)], msg = box.querySelector(".msg"); msg.textContent = "Bezig met openen…"; b.disabled = true;
    try { await app("bestand", { pad: x.pad, naam: x.naam, mime: x.mime }); msg.textContent = ""; } catch (e) { msg.textContent = e.message; }
    b.disabled = false;
  };
}

const begin = (n) => { const d = new Date(open.tijd); return new Date(d.getFullYear(), d.getMonth() + n, n ? 1 : d.getDate()); };
async function agenda() {
  // De eerste keer vanaf de dag van de kopie, daarna per maand.
  const van = begin(st.maand).getTime(), tot = new Date(new Date(van).getFullYear(), new Date(van).getMonth() + 1, 1).getTime();
  const rijen = await vraag(V.afspraken(van - DAG, tot + DAG)), dag = (t, heel) => (heel ? new Date(t).toISOString().slice(0, 10) : new Date(t - new Date(t).getTimezoneOffset() * 6e4).toISOString().slice(0, 10));
  const l = rijen.flatMap((e) => { try { return expand(e, van, tot); } catch { return []; } }).sort((a, b) => a.occurrence_start - b.occurrence_start || b.all_day - a.all_day);
  let vorige = "";
  toon("Agenda", `<div class="pager"><button class="btn small" type="button" data-blad="-1">Eerder</button><b>${datum(van, { month: "long", year: "numeric" })}</b><button class="btn small" type="button" data-blad="1">Later</button></div>
    ${l.map((e) => { const d = dag(e.occurrence_start, e.all_day), kop = d === vorige ? "" : `<p class="kp-dag">${datum(e.occurrence_start, { weekday: "long", day: "numeric", month: "long", ...(e.all_day ? { timeZone: "UTC" } : {}) })}</p>`; vorige = d;
      return `${kop}<details class="kp-rij"><summary><b>${esc(e.title)}</b> <time>${e.all_day ? "hele dag" : `${uur(e.occurrence_start)} tot ${uur(e.occurrence_end)}`}</time></summary><small>${esc(e.agenda)}${e.location ? `, ${esc(e.location)}` : ""}</small>${e.description ? `<div class="kp-tekst">${esc(e.description)}</div>` : ""}</details>`; }).join("") || leeg("Geen afspraken in deze maand.")}`);
  bladeren((d) => { st.maand += d; });
}

async function contacten() {
  const alles = await vraag(V.contacten(), 20000), l = st.czoek.trim() ? alles.filter((c) => V.past(st.czoek, c.naam, c.email, c.telefoon)) : alles;
  toon("Contacten", `${zoekveld("czoek", st.czoek, "Zoek op naam, mailadres of nummer", (v) => { st.czoek = v; })}${l.slice(0, 200).map((c) => `<a class="kp-rij" href="#contacten/${encodeURIComponent(c.id)}"><b>${esc(c.naam || c.email || "Zonder naam")}</b><small class="een">${esc([c.telefoon, c.email].filter(Boolean).join(", "))}</small></a>`).join("") || leeg(st.czoek ? "Niets gevonden." : "Er staan geen contacten in de kopie.")}${l.length > 200 ? `<p class="muted">En nog ${nf(l.length - 200)}. Zoek op naam om verder te kijken.</p>` : ""}`);
}
const VELDEN = { TEL: "Telefoon", EMAIL: "E-mail", ADR: "Adres", ORG: "Bedrijf", TITLE: "Functie", BDAY: "Verjaardag", NOTE: "Notitie", URL: "Website" };
async function contact(id) {
  const [c] = await vraag(V.contact(id)); if (!c) return toon("Contacten", leeg("Dit contact staat niet in de kopie."));
  const regels = (c.vcard ?? "").replace(/\r?\n[ \t]/g, "").split(/\r?\n/).flatMap((r) => { const m = /^(?:[\w-]+\.)?([A-Za-z]+)(?:;[^:]*)?:(.*)$/.exec(r); return m && VELDEN[m[1].toUpperCase()] && m[2].replace(/;/g, "").trim() ? [[m[1].toUpperCase(), m[2].split(/(?<!\\);/).map((x) => x.replace(/\\n/gi, "\n").replace(/\\(.)/g, "$1").trim()).filter(Boolean).join(", ")]] : []; });
  const link = (k, w) => (k === "TEL" ? `<a href="tel:${esc(w.replace(/^tel:/, "").replace(/[^\d+]/g, ""))}">${esc(w.replace(/^tel:/, ""))}</a>` : k === "EMAIL" ? `<a href="mailto:${esc(w)}">${esc(w)}</a>` : esc(w));
  toon(c.naam || "Contact", `<dl class="facts">${regels.map(([k, w]) => `<dt>${VELDEN[k]}</dt><dd class="kp-tekst">${link(k, w)}</dd>`).join("")}</dl>`);
}

async function taken() {
  const l = await vraag(V.taken()); let vorige = null;
  toon("Taken", l.map((t) => { const d = t.dag ? datum(`${t.dag}T12:00:00`, { weekday: "long", day: "numeric", month: "long" }) : "Zonder datum", kop = d === vorige ? "" : `<p class="kp-dag">${d}</p>`; vorige = d; return `${kop}<div class="kp-rij"><b>${esc(t.titel)}</b>${t.lijst ? `<small>${esc(t.lijst)}</small>` : ""}${t.notitie ? `<small class="kp-tekst">${esc(t.notitie)}</small>` : ""}</div>`; }).join("") || leeg("Er zijn geen open taken."));
}
async function notities() {
  const l = await vraag(V.notities());
  toon("Notities", l.map((n) => `<a class="kp-rij" href="#notities/${n.id}"><span><b class="een">${esc(n.titel || n.begin.split("\n")[0] || "Notitie")}</b><time>${datum(n.gewijzigd)}</time></span><small class="een">${esc(n.begin)}</small></a>`).join("") || leeg("Er staan geen notities in de kopie."));
}
async function notitie(id) { const [n] = await vraag(V.notitie(id)); toon(n?.titel || "Notitie", n ? `<div class="kp-tekst">${esc(n.tekst)}</div>` : leeg("Deze notitie staat niet in de kopie.")); }

async function bestanden(id) {
  const map = id ? Number(id) : null; if (map !== st.waar) { st.waar = map; st.bvanaf = 0; st.bzoek = ""; }
  const zoekt = st.bzoek.trim(), [hier] = map ? await vraag(V.map(map)) : [];
  let l = await vraag(V.bestanden({ map, zoek: zoekt, vanaf: zoekt ? 0 : st.bvanaf, aantal: zoekt ? 2000 : V.BLAD + 1 })); if (zoekt) l = l.filter((x) => V.past(zoekt, x.naam));
  const meer = !zoekt && l.length > V.BLAD; l = l.slice(0, zoekt ? 200 : V.BLAD);
  const rij = (x, i) => (x.is_map ? `<a class="kp-rij" href="#bestanden/${x.id}"><span><b>${icoon("map")} ${esc(x.naam)}</b></span></a>` : `<button class="kp-rij" type="button" data-bestand="${i}"><span><b>${esc(x.naam)}</b><time>${groot(x.size)}</time></span><small>${datum(x.gewijzigd)}</small></button>`);
  toon(hier?.naam ?? "Bestanden", `${zoekveld("bzoek", st.bzoek, "Zoek op naam", (v) => { st.bzoek = v; })}<p class="msg" role="alert"></p>${l.map(rij).join("") || leeg(zoekt ? "Niets gevonden." : "Deze map is leeg.")}${zoekt ? "" : pager(st.bvanaf, l.length, meer)}`);
  koppelBestanden(l); bladeren((d) => { st.bvanaf = Math.max(0, st.bvanaf + d * V.BLAD); });
}

async function fotos() {
  const l = await vraag(V.fotos(st.fvanaf, 61)), meer = l.length > 60, beeld = (p) => `/kopie/beeld?pad=${encodeURIComponent(p)}`;
  toon("Foto's", `<p class="msg" role="alert"></p><div class="grid">${l.slice(0, 60).map((f, i) => `<button type="button" data-bestand="${i}" class="${f.film ? "vid" : ""}" aria-label="${esc(f.naam)}">${f.klein ? `<img loading="lazy" alt="" src="${esc(beeld(f.klein))}">` : ""}</button>`).join("")}</div>${pager(st.fvanaf, Math.min(60, l.length), meer)}`);
  for (const i of box.querySelectorAll("img")) i.onerror = () => i.remove(); // foto's zitten niet in elke kopie
  koppelBestanden(l); bladeren((d) => { st.fvanaf = Math.max(0, st.fvanaf + d * 60); });
}

const SCHERMEN = { mail: [mail, bericht], agenda: [agenda], contacten: [contacten, contact], taken: [taken], notities: [notities, notitie], bestanden: [bestanden, bestanden], fotos: [fotos] };
/** Eén tegelijk: anders kan een scherm dat traag werd opgehaald over het nieuwste heen komen. */
const teken = () => (beurt = beurt.then(tekenNu));
async function tekenNu() {
  const [naam, id] = location.hash.slice(1).split("/");
  try {
    if (!open) { if (location.hash) history.replaceState(null, "", "/kopie.html"); await slot(); }
    else { const s = SCHERMEN[naam]; await (s ? (id && s[1] ? s[1](naam === "contacten" ? decodeURIComponent(id) : Number(id)) : s[0]()) : thuis()); }
  } catch (e) { toon($("#titel").textContent, `<p class="msg error" role="alert">${esc(e.message)}</p>`); }
}
window.addEventListener("hashchange", () => { scrollTo(0, 0); void teken(); });
$("#terug").onclick = () => history.back();
vulIconen();
void teken();
