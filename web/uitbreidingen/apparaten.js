import { icoon } from "/shared/iconen.js";
import { deelScherm, keus, leeg } from "/shared/deelscherm.js";
import { schermHoogte } from "/shared/schermhoogte.js";
import { zoekLijst } from "/shared/zoeklijst.js";

export const onderdeel = { maak: createApparaten, stijl: true };
const NUMMER = /^\d{1,15}$/;
const SOORT = { laptop: "Laptop", computer: "Computer", telefoon: "Telefoon", tablet: "Tablet", scherm: "Scherm", printer: "Printer", netwerk: "Netwerk", server: "Server", gereedschap: "Gereedschap", sleutel: "Sleutel of pas", auto: "Auto of fiets", anders: "Iets anders" };
const TEKEN = { laptop: "computer", computer: "computer", telefoon: "telefoon", tablet: "telefoon", scherm: "presentatie", printer: "print", netwerk: "wereld", server: "server", gereedschap: "gereedschap", sleutel: "sleutel", auto: "route", anders: "pakket" };
const STAND = { gebruik: "In gebruik", voorraad: "Op voorraad", reparatie: "In reparatie", weg: "Weg" };
const NAGAAN = [["zoek", "Nog nakijken"], ["ja", "Ja"], ["nee", "Nee"], ["nvt", "Niet nodig"]];
const VOORAF = { 0: "Nooit", 14: "Twee weken van tevoren", 30: "Een maand van tevoren", 60: "Twee maanden van tevoren", 90: "Drie maanden van tevoren" };
const dag = (d) => new Date(typeof d === "string" ? `${d}T12:00:00` : d).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });
const geld = (c) => (c / 100).toLocaleString("nl-NL", { style: "currency", currency: "EUR" });

/** Apparaten (src/apparaten). Adressen: #deel/apparaten (alles, of van mij voor wie de lijst niet ziet of zelf iets heeft), /mij, /alles, /nieuw, /instellen en #deel/apparaten/<nummer>. */
export function createApparaten(kit) {
  const { root, api, esc, melding, delen, me } = kit, TABS = [["mij", "Van mij"], ["alles", "Alle apparaten"]], st = { sub: "", stand: null, deze: null, filter: "", soort: "", q: "", zichtbaar: false, eerst: null }; let beurt = 0, klok, laatst = "", vouw = {};
  const ds = deelScherm(kit, { id: "apparaten", titel: "Apparaten", delen: TABS, tandwiel: () => (st.stand?.beheert ? ds.ga("instellen") : hoe()) }), { $, vak, dlg, ga } = ds;
  const zet = (url, method = "GET", body) => api(`/api/apparaten${url}`, { method, body });
  $(".ds-tandwiel").insertAdjacentHTML("beforebegin", `<button type="button" class="ghost icoonknop ap-erbij" aria-label="Apparaat erbij" hidden>${icoon("plus")}</button>`); $(".ap-erbij").onclick = () => ga("nieuw");
  const knop = (doe, ic, tekst, klas = "ghost", data = "") => `<button type="button" class="${klas}" data-doe="${doe}" ${data}>${icoon(ic)}${tekst}</button>`;
  const rijKnop = (doe, ic, tekst, klein = "", klas = "") => `<li><button type="button" class="meer-row ${klas}" data-doe="${doe}">${icoon(ic)}<span class="grow">${tekst}${klein ? `<small>${klein}</small>` : ""}</span>${icoon("rechts", "chev")}</button></li>`;
  const heeft = (a) => (a.wie ? (a.wie.id === me().id ? "Jij" : esc(a.wie.naam)) : "");
  const hoe = () => ds.venster(`<h3>Zo werkt Apparaten</h3><ol class="ap-hoe"><li>Hier staat wat jullie hebben, zoals laptops, telefoons, printers en sleutels, en wie wat heeft.</li><li>Is er iets stuk, open dan het apparaat en tik op Er is iets mee. Wie het oplost ziet meteen om welk apparaat het gaat.</li><li>Gaat iemand weg, dan blijft op de lijst staan wat nog terug moet komen.</li><li>Loopt de garantie bijna af, dan krijgt wie de apparaten beheert op tijd bericht.</li></ol><p class="muted">Je ziet zelf alleen wat op jouw naam staat, en wat van iedereen is. Wie storingen oplost ziet de hele lijst, maar niet wat iets kostte.</p>`);

  // ───────── De lijsten ─────────
  function regel(a, mijn) {
    const klein = [mijn ? "" : heeft(a), esc(a.model), mijn || !a.wie ? esc(a.plek) : ""].filter(Boolean).join(" · ");
    const merk = a.terug ? "Moet nog terug" : a.looptAf ? `Garantie tot ${dag(a.garantie)}` : a.stand === "gebruik" || (st.filter === a.stand && !mijn) ? "" : STAND[a.stand];
    return `<li><a class="file-row" href="#deel/apparaten/${a.id}"><span class="tegel">${icoon(TEKEN[a.soort])}</span><span class="grow"><b>${esc(a.naam)}</b><small>${merk ? `<span class="${a.terug || a.looptAf ? "ap-let" : "ap-merk"}">${merk}</span>${klein ? " · " : ""}` : ""}${klein || (merk ? "" : SOORT[a.soort])}</small></span>${icoon("rechts", "chev")}</a></li>`;
  }
  const haal = (o, n) => zet(`?${new URLSearchParams({ ...o, aantal: n, vanaf: ds.blad * n })}`);
  async function metBlad(o, n) { let r = await haal(o, n); if (!r.items.length && ds.blad) { ds.blad = Math.max(0, Math.ceil(r.totaal / n) - 1); r = await haal(o, n); } return r; }
  const lijst = (r, n, mijn) => { const max = Math.max(1, Math.ceil(r.totaal / n)); return `<ul class="file-list">${r.items.map((a) => regel(a, mijn)).join("")}</ul>${max < 2 ? "" : `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${ds.blad ? "" : "disabled"}>Vorige</button><span class="muted">${ds.blad + 1} van ${max}</span><button type="button" class="ghost" data-blad="1" ${ds.blad < max - 1 ? "" : "disabled"}>Volgende</button></div>`}`; };
  async function mijn() {
    const n = ds.past(66, 300), r = await metBlad({ van: "mij" }, n);
    return r.totaal ? `${lijst(r, n, true)}<p class="ap-links"><button type="button" class="link" data-doe="hoe">Hoe werkt dit?</button></p>` : leeg("computer", "Er staat nog geen apparaat op jouw naam.", `<button type="button" class="link" data-doe="hoe">Hoe werkt dit?</button>`);
  }
  const vraag = () => ({ van: "alles", ...(st.filter ? { stand: st.filter } : {}), ...(st.soort ? { soort: st.soort } : {}), ...(st.q ? { q: st.q } : {}) }), past = () => ds.past(66, 390);
  const rest = (r, n) => (r.items.length ? lijst(r, n, false) : leeg(st.q || st.soort ? "zoek" : "goed", st.q || st.soort ? "Niets gevonden." : { "": "Er staat nog niets op de lijst.", let: "Er is niets waar je op moet letten.", voorraad: "Er ligt niets op voorraad.", reparatie: "Er is niets in reparatie.", weg: "Er is nog niets weggedaan.", gebruik: "Er is nog niets in gebruik." }[st.filter]));
  async function alles() {
    const s = st.stand; if (!s.leest) throw new Error("Dit kan alleen wie de apparaten beheert"); if (!s.totaal && !st.filter && !st.q && !st.soort) return begin();
    const n = past(), r = await metBlad(vraag(), n);
    return `<div class="ap-zeef"><input type="search" name="q" value="${esc(st.q)}" placeholder="Zoeken in apparaten" aria-label="Zoeken in apparaten" autocomplete="off"><select name="soort" aria-label="Soort"><option value="">Elke soort</option>${Object.entries(SOORT).map(([w, t]) => `<option value="${w}" ${w === st.soort ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      <div class="ds-chips" data-geen-icoon>${[["", "Alles"], ["let", "Let op"], ["voorraad", "Op voorraad"], ["reparatie", "In reparatie"], ["weg", "Weg"]].map(([w, t]) => `<button type="button" data-zeef="${w}" aria-pressed="${w === st.filter}">${t}</button>`).join("")}</div><div class="ap-rest">${rest(r, n)}</div>`;
  }
  const begin = () => (!st.stand.beheert ? leeg("computer", "Er staat nog niets op de lijst.") : `<div class="ap-begin"><p>Zet hier alles waar iemand voor moet zorgen: laptops, telefoons, schermen, printers, sleutels.</p><ul class="files-acts">${st.stand.overnemen ? rijKnop("overnemen", "wolk", "Overnemen wat je cloud al kent", st.stand.overnemen === 1 ? "1 apparaat staat klaar" : `${st.stand.overnemen} apparaten staan klaar`) : ""}${rijKnop("inlezen", "rekenblad", "Een lijst uit Excel inlezen", "Opgeslagen als csv")}${rijKnop("nieuw", "plus", "Zelf invullen")}</ul></div>`);

  // ───────── Invullen en wijzigen ─────────
  const wieKeus = (a, m = st.stand.mensen) => keus("wie", "Wie heeft het?", [["", "Niemand, het ligt op voorraad"], ["anders", "Iemand zonder account, of een vaste plek"], ...m.map((x) => [x.id, x.id === me().id ? "Ik" : esc(x.naam)])], a.wie ? (a.wie.id ?? "anders") : a.id && a.stand !== "voorraad" ? "anders" : a.id ? "" : "anders");
  const lijstje = (id, l) => `<datalist id="${id}">${l.map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist>`;
  function form(a = {}) {
    const s = st.stand, w = (k) => esc(a[k] ?? ""), meer = a.id && (a.gekocht || a.prijs !== null || a.winkel || a.garantie || a.serie || a.nummer);
    return `<form class="ap-form" id="apForm" data-geen-icoon><div class="ap-twee"><label>Naam<input name="naam" maxlength="100" required autocomplete="off" placeholder="Bijvoorbeeld laptop van Jan" value="${w("naam")}"></label>${keus("soort", "Wat is het?", Object.entries(SOORT), a.soort ?? "laptop")}<label>Merk en model<input name="model" maxlength="100" autocomplete="off" placeholder="Bijvoorbeeld ThinkPad T14" value="${w("model")}"></label></div>
      <div class="ap-twee">${wieKeus(a)}<label data-bij>Bij wie of waar<input name="bij" maxlength="80" list="apBij" autocomplete="off" placeholder="Bijvoorbeeld de balie" value="${a.wie && a.wie.id === null ? esc(a.wie.naam) : ""}"></label><label>Plek<input name="plek" maxlength="80" list="apPlek" autocomplete="off" placeholder="Bijvoorbeeld kantoor boven" value="${w("plek")}"></label></div>${lijstje("apBij", s.bij)}${lijstje("apPlek", s.plekken)}${lijstje("apWinkel", s.winkels)}
      <details class="fold" data-nofold ${meer ? "open" : ""}><summary data-teken="bon">Nummers, aankoop en garantie</summary><div class="ap-twee"><label>Serienummer<input name="serie" maxlength="80" autocomplete="off" value="${w("serie")}"></label><label>Eigen nummer<input name="nummer" maxlength="40" autocomplete="off" placeholder="Bijvoorbeeld LT-014" value="${w("nummer")}"></label><label>Gekocht op<input type="date" name="gekocht" value="${w("gekocht")}"></label><label>Garantie tot en met<input type="date" name="garantie" value="${w("garantie")}"></label><label>Prijs in euro<input name="prijs" inputmode="decimal" autocomplete="off" placeholder="Bijv. 899,00" value="${a.prijs == null ? "" : (a.prijs / 100).toFixed(2).replace(".", ",")}"></label><label>Leverancier<input name="winkel" maxlength="80" list="apWinkel" autocomplete="off" value="${w("winkel")}"></label></div></details>
      <details class="fold" data-nofold><summary data-teken="beveiligd">Beveiliging en notitie</summary><div class="ap-twee">${keus("beveiligd", "Gaat het op slot en is het versleuteld?", NAGAAN, a.beveiligd ?? "zoek")}${keus("updates", "Krijgt het nog updates?", NAGAAN, a.updates ?? "zoek")}</div><label>Notitie<textarea name="notitie" rows="3" maxlength="4000" placeholder="Bijvoorbeeld de oplader ligt in de kast">${w("notitie")}</textarea></label></details>
      <p class="error" role="alert"></p><div class="ap-knoppen"><button class="primary">${icoon("bewaar")}Opslaan</button></div></form>`;
  }
  const centen = (v) => { const s = v.replace(/[€\s]/g, ""); if (!s) return null; const m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:[.,](\d{1,2}))?$/.exec(s); if (!m) throw new Error("Vul de prijs in als 899,00"); return Number(m[1].replace(/\./g, "")) * 100 + Number((m[2] ?? "0").padEnd(2, "0")); };
  function lees(f, a) {
    const wie = f.wie.value, naar = wie === "" ? { user_id: null, bij: "", stand: "voorraad" } : wie === "anders" ? { user_id: null, bij: f.bij.value, ...(!a || a.stand === "voorraad" || a.stand === "weg" ? { stand: "gebruik" } : {}) } : { user_id: Number(wie), bij: "", ...(!a || a.stand === "voorraad" || a.stand === "weg" ? { stand: "gebruik" } : {}) };
    return { naam: f.naam.value, soort: f.soort.value, model: f.model.value, plek: f.plek.value, serie: f.serie.value, nummer: f.nummer.value, gekocht: f.gekocht.value || null, garantie: f.garantie.value || null, prijs: centen(f.prijs.value), winkel: f.winkel.value, beveiligd: f.beveiligd.value, updates: f.updates.value, notitie: f.notitie.value, ...naar };
  }
  function formKlaar() {
    const el = vak.querySelector("#apForm"); if (!el) return; const f = el.elements, a = st.sub === "nieuw" ? null : st.deze, toon = () => { el.querySelector("[data-bij]").hidden = f.wie.value !== "anders"; }; f.wie.onchange = toon; toon();
    el.onsubmit = async (e) => { e.preventDefault(); const k = el.querySelector(".primary"); if (k.disabled) return; k.disabled = true; try { const r = a ? await zet(`/${a.id}`, "PATCH", lees(f, a)) : await zet("", "POST", lees(f)); melding(a ? "Opgeslagen." : "Het apparaat staat op de lijst."); history.replaceState(history.state, "", `#deel/apparaten/${r.id}`); await show(String(r.id)); } catch (err) { el.querySelector(".error").textContent = err.message; k.disabled = false; } };
  }

  // ───────── Eén apparaat ─────────
  const stap = (r) => {
    const door = r.door ? esc(r.door) : "Iemand die weg is", naar = r.naar === null ? "iemand die weg is" : esc(String(r.naar ?? "")), reden = r.reden ? esc(r.reden) : "";
    if (r.veld === "nieuw") return r.naar ? `${door} zet het op de lijst, bij ${naar}` : `${door} zet het op de lijst`; if (r.veld === "wie") return r.naar === "" ? `${door} haalt de naam eraf` : `${door} geeft het aan ${naar}`;
    if (r.veld === "plek") return r.naar ? `${door} zet het op een andere plek: ${naar}` : `${door} haalt de plek weg`;
    const z = { gebruik: `${door} zet het op in gebruik`, voorraad: `${door} legt het op voorraad`, reparatie: `${door} brengt het weg voor reparatie`, weg: `${door} zet het op weg` }[r.naar]; return reden ? `${z}: ${reden}` : z;
  };
  function detail(a) {
    if (a.kort) return `<article class="ap-toon"><h2>${esc(a.naam)}</h2><dl class="ap-feiten"><dt>Soort</dt><dd>${SOORT[a.soort]}</dd>${a.plek ? `<dt>Plek</dt><dd>${esc(a.plek)}</dd>` : ""}</dl>${a.meld ? `<div class="ap-knoppen">${knop("mis", "hulp", "Er is iets mee", "primary")}</div>` : `<p class="muted">Is er iets mee, zeg het dan tegen wie de apparaten beheert.</p>`}</article>`;
    const waar = a.stand === "weg" ? "Dit is weg" : a.stand === "voorraad" ? "Ligt op voorraad" : a.stand === "reparatie" ? "Is in reparatie" : a.wie ? (a.wie.id === me().id ? "Jij hebt dit" : `Is bij ${heeft(a)}`) : "In gebruik", klein = a.terug ? "Diegene is weg. Dit moet nog terugkomen." : a.stand === "reparatie" && a.wie ? `Hoort bij ${heeft(a)}` : esc(a.plek);
    const feiten = [["Soort", SOORT[a.soort]], ["Model", esc(a.model)], ["Serienummer", esc(a.serie)], ["Eigen nummer", esc(a.nummer)], ["Plek", klein === esc(a.plek) ? "" : esc(a.plek)], ["Gekocht", a.gekocht ? dag(a.gekocht) : ""], ["Prijs", a.prijs == null ? "" : geld(a.prijs)], ["Leverancier", esc(a.winkel)], ["Garantie", a.garantie ? (a.voorbij ? `Voorbij sinds ${dag(a.garantie)}` : `Tot en met ${dag(a.garantie)}`) : ""], ["Op slot en versleuteld", a.beveiligd === "zoek" ? "" : NAGAAN.find(([w]) => w === a.beveiligd)[1]], ["Krijgt updates", a.updates === "zoek" ? "" : NAGAAN.find(([w]) => w === a.updates)[1]]].filter(([, w]) => w);
    const acties = !a.mag ? "" : a.stand === "weg" ? knop("terugHalen", "terugdraai", "Toch niet weg") : `${knop("geef", "persoon", a.wie ? "Aan iemand anders geven" : "Aan iemand geven", a.stand === "voorraad" || a.terug ? "primary" : "ghost")}${a.stand === "voorraad" ? "" : knop("voorraad", "pakket", a.terug || a.wie ? "Is terug, op voorraad" : "Op voorraad leggen", a.terug ? "primary" : "ghost")}`;
    return `<article class="ap-toon"><h2>${esc(a.naam)}</h2><section class="ap-stand" ${a.terug || a.looptAf ? "data-let" : ""}><p><b>${waar}</b>${klein ? `<small>${klein}</small>` : ""}${a.looptAf ? `<small>De garantie loopt af op ${dag(a.garantie)}. Laat het nu maken als er iets mee is.</small>` : ""}</p>${acties ? `<div class="ap-knoppen">${acties}</div>` : ""}</section>
      ${a.meld && a.stand !== "weg" ? `<div class="ap-knoppen">${knop("mis", "hulp", "Er is iets mee", a.mag ? "ghost" : "primary")}</div>` : ""}
      ${a.tickets.length ? `<ul class="files-acts">${a.tickets.slice(0, 5).map((t) => `<li><a class="meer-row" href="${esc(t.naar)}">${icoon("hulp")}<span class="grow">${esc(t.titel)}<small>Ticket ${esc(t.id)}</small></span>${icoon("rechts", "chev")}</a></li>`).join("")}</ul>` : ""}
      <details class="fold" data-nofold data-vak="feiten" data-teken="lijst" ${vouw.feiten === false ? "" : "open"}><summary>Gegevens</summary><dl class="ap-feiten">${feiten.map(([k, w]) => `<dt>${k}</dt><dd>${w}</dd>`).join("")}</dl>${a.notitie ? `<p class="ap-notitie">${esc(a.notitie)}</p>` : ""}</details>
      ${a.regels.length ? `<details class="fold" data-nofold data-vak="verloop" data-teken="klok" ${vouw.verloop ? "open" : ""}><summary>Wat ermee gebeurde</summary><ul class="ap-verloop">${a.regels.slice(0, 12).map((r) => `<li><span>${stap(r)}</span><time>${dag(r.tijd)}</time></li>`).join("")}</ul></details>` : ""}
      ${a.mag ? `<details class="fold" data-nofold data-vak="meer" ${vouw.meer ? "open" : ""}><summary>Meer doen</summary><ul class="files-acts">${rijKnop("wijzig", "schrijf", "Gegevens wijzigen")}${a.stand === "weg" ? "" : a.stand === "reparatie" ? rijKnop("klaar", "vink", "Terug van reparatie") : rijKnop("reparatie", "gereedschap", "Wegbrengen voor reparatie")}${rijKnop("etiket", "scan", "Etiket met een code")}${rijKnop("nogeen", "kopieer", "Nog zo een toevoegen")}${a.stand === "weg" ? "" : rijKnop("weg", "uit", "Het is weg", "Verkocht, stuk, gestolen of kwijt")}${rijKnop("wis", "prullenbak", "Van de lijst halen", "", "danger")}</ul></details>` : ""}</article>`;
  }

  // ───────── Voor wie het beheert ─────────
  async function instellen() {
    const s = st.stand; if (!s.beheert) throw new Error("Dit kan alleen wie de apparaten beheert");
    return `<div class="ap-instel"><ul class="files-acts">${rijKnop("overnemen", "wolk", "Overnemen wat je cloud al kent", s.overnemen ? (s.overnemen === 1 ? "1 apparaat staat klaar" : `${s.overnemen} apparaten staan klaar`) : "Alles staat al op de lijst")}${rijKnop("inlezen", "rekenblad", "Een lijst uit Excel inlezen", "Opgeslagen als csv")}<li><a class="meer-row" href="/api/apparaten/lijst.csv" download>${icoon("download")}<span class="grow">De lijst downloaden<small>Om te openen in Excel</small></span></a></li></ul>
      <div class="ap-form">${keus("vooraf", "Bericht als de garantie afloopt", s.keuzes.map((k) => [k, VOORAF[k]]), s.vooraf)}</div><p class="ap-links"><button type="button" class="link" data-doe="hoe">Hoe werkt dit?</button>${me().owner ? `<a href="#instellingen/rechten">Wie mag apparaten beheren</a><a href="#instellingen/regels">Hoe lang blijft staan wat weg is</a>` : ""}</p></div>`;
  }
  async function overnemen() {
    const { items } = await zet("/overnemen"); if (!items.length) return ds.venster(`<h3>Overnemen</h3><p>Alles wat je cloud kent staat al op de lijst.</p>`);
    const f = ds.venster(`<h3>Overnemen wat je cloud al kent</h3><p class="muted">Toestellen waarmee mensen zijn ingelogd, en wat er bij Compliance op de lijst staat. Daarna staat het niet dubbel.</p><div class="ap-kies">${items.map((x) => `<label class="check"><input type="checkbox" name="kies" value="${esc(x.id)}" checked> <span>${esc(x.naam)}${x.wie ? `<small>${esc(x.wie)}</small>` : ""}</span></label>`).join("")}</div>`, async () => { const ids = [...f.querySelectorAll("[name=kies]:checked")].map((i) => i.value); if (!ids.length) throw new Error("Kies minstens één apparaat"); const { aantal } = await zet("/overnemen", "POST", { ids }); melding(aantal === 1 ? "1 apparaat staat op de lijst." : `${aantal} apparaten staan op de lijst.`); }, { knop: "Overnemen", daarna: () => (st.sub === "alles" ? teken() : ga("alles")) });
    zoekLijst(f.querySelector(".ap-kies"), { tekst: "Zoek op naam" });
  }
  async function inlezen() {
    const b = await ds.kiesBestand(".csv,.txt,text/csv,text/plain"); if (!b) return; if (b.size > 3e6) throw new Error("Dit bestand is te groot. Lees het in een paar delen in.");
    const ruw = await b.arrayBuffer(); let tekst; try { tekst = new TextDecoder("utf-8", { fatal: true }).decode(ruw); } catch { tekst = new TextDecoder("windows-1252").decode(ruw); } // Excel op Windows
    if (tekst.startsWith("PK")) throw new Error("Dit is een Excel-bestand. Kies in Excel eerst Opslaan als, en dan csv."); const r = await zet("/inlezen", "POST", { tekst });
    ds.venster(`<h3>${r.aantal === 1 ? "1 apparaat gevonden" : `${r.aantal} apparaten gevonden`}</h3>${r.aantal ? `<ul class="ap-voorbeeld">${r.voorbeeld.map((x) => `<li>${icoon(TEKEN[x.soort], "klein")}<span>${esc(x.naam)}${x.wie ? `<small>${esc(x.wie)}</small>` : ""}</span></li>`).join("")}</ul>${r.aantal > r.voorbeeld.length ? `<p class="muted">${r.aantal - r.voorbeeld.length === 1 ? "En nog 1." : `En nog ${r.aantal - r.voorbeeld.length}.`}</p>` : ""}` : ""}${r.dubbel ? `<p class="muted">${r.dubbel === 1 ? "1 apparaat staat al op de lijst, met hetzelfde serienummer. Dat slaan we over." : `${r.dubbel} apparaten staan al op de lijst, met hetzelfde serienummer. Die slaan we over.`}</p>` : ""}${r.misTotaal ? `<details class="fold" data-nofold><summary data-teken="let-op">${r.misTotaal === 1 ? "1 ding begrijpen we niet" : `${r.misTotaal} dingen begrijpen we niet`}</summary><ul class="ap-mis">${r.mis.map((m) => `<li>Rij ${m.rij}: ${esc(m.tekst)}</li>`).join("")}</ul></details>` : ""}`,
    r.aantal ? async () => { await zet("/inlezen", "POST", { tekst, doe: true }); melding("De lijst is ingelezen."); } : null, { knop: "Op de lijst zetten", daarna: () => (st.sub === "alles" ? teken() : ga("alles")) });
  }
  const patch = async (body, zin) => { await zet(`/${st.deze.id}`, "PATCH", body); if (zin) melding(zin); await teken(); };
  const doe = {
    hoe, overnemen, inlezen, nieuw: () => { st.over = null; ga("nieuw"); }, wijzig: () => ga(`${st.deze.id}/wijzig`), voorraad: () => patch({ stand: "voorraad" }, "Het ligt op voorraad."), klaar: () => patch({ stand: st.deze.wie ? "gebruik" : "voorraad" }, "Het is weer terug."), terugHalen: () => patch({ stand: "voorraad" }, "Het ligt weer op voorraad."),
    geef: () => {
      const a = st.deze, m = st.stand.mensen.filter((x) => x.id !== a.wie?.id), f = ds.venster(`<h3>Wie krijgt het?</h3><div class="ap-kies">${m.map((x) => `<label class="check"><input type="radio" name="wie" value="${x.id}"> <span>${x.id === me().id ? "Ik" : esc(x.naam)}</span></label>`).join("")}<label class="check"><input type="radio" name="wie" value="anders"> <span>Iemand zonder account, of een vaste plek</span></label></div><label data-bij hidden>Bij wie of waar<input name="bij" maxlength="80" autocomplete="off" placeholder="Bijvoorbeeld de balie"></label><p class="muted">Wie het krijgt ziet het bij Van mij.</p>`,
        (e) => { const w = e.wie.value; if (!w) throw new Error("Kies wie het krijgt"); if (w === "anders" && !e.bij.value.trim()) throw new Error("Vul in bij wie of waar"); return zet(`/${a.id}`, "PATCH", { ...(w === "anders" ? { user_id: null, bij: e.bij.value } : { user_id: Number(w) }), ...(a.stand === "voorraad" ? { stand: "gebruik" } : {}) }); }, { knop: "Geven", daarna: teken });
      f.onchange = () => { f.querySelector("[data-bij]").hidden = f.elements.wie.value !== "anders"; }; zoekLijst(f.querySelector(".ap-kies"), { tekst: "Zoek op naam" });
    },
    reparatie: () => ds.venster(`<h3>Wegbrengen voor reparatie</h3><label>Wat is ermee, en waar gaat het heen?<input name="reden" maxlength="300" autocomplete="off" placeholder="Bijvoorbeeld een nieuw scherm"></label>`, (e) => zet(`/${st.deze.id}`, "PATCH", { stand: "reparatie", reden: e.reden.value }), { knop: "In reparatie", daarna: teken }),
    weg: () => ds.venster(`<h3>Is het weg?</h3><label>Wat is ermee gebeurd?<input name="reden" maxlength="300" required autocomplete="off" placeholder="Bijvoorbeeld verkocht"></label><p class="muted">Het blijft te vinden onder Weg. Is een laptop of telefoon kwijt, sluit hem dan ook af bij <a href="#instellingen/toestellen" data-close>Toestellen</a>.</p>`, (e) => zet(`/${st.deze.id}`, "PATCH", { stand: "weg", reden: e.reden.value }), { knop: "Het is weg", daarna: teken }),
    wis: () => ds.venster(`<h3>Van de lijst halen?</h3><p>Ook wat ermee gebeurde gaat weg. Dit kun je niet terugdraaien. Heb je het apparaat niet meer, kies dan liever Het is weg.</p>`, () => zet(`/${st.deze.id}`, "DELETE"), { knop: "Weghalen", daarna: () => ga("alles") }),
    nogeen: () => { const { naam, soort, model, plek, gekocht, garantie, prijs, winkel, beveiligd, updates } = st.deze; st.over = { naam, soort, model, plek, gekocht, garantie, prijs, winkel, beveiligd, updates }; ga("nieuw"); },
    mis: () => delen.tickets.nieuw({ soort: "storing", dingen: [{ soort: "apparaten", id: String(st.deze.id), titel: st.deze.naam }] }),
    etiket: () => {
      const a = st.deze, f = ds.venster(`<h3>Etiket</h3><div class="ap-etiket"><img src="/api/apparaten/${a.id}/qr.svg" alt="Code die dit apparaat opent"><div><b>${esc(a.naam)}</b>${a.nummer ? `<span>${esc(a.nummer)}</span>` : ""}<small>Is er iets mee? Scan de code.</small></div></div><p class="muted">Plak het op het apparaat. Wie de code scant en in jullie cloud kan, meldt meteen dat er iets mee is.</p>${knop("", "print", "Afdrukken")}`);
      f.querySelector("[data-doe]").onclick = () => { document.body.classList.add("ap-print"); addEventListener("afterprint", () => document.body.classList.remove("ap-print"), { once: true }); print(); };
    },
  };

  // ───────── Tekenen ─────────
  async function teken({ stil = false } = {}) {
    const mij = ++beurt, [gekozen, sub] = st.sub.split("/"); let deel = gekozen; const id = NUMMER.test(deel) ? Number(deel) : null, bewerkt = deel === "nieuw" || sub === "wijzig", diep = id !== null || ["nieuw", "instellen"].includes(deel); let html, titel = "Apparaten", mis = false, a = null;
    if (stil && (dlg.open || (bewerkt && vak.querySelector("form")))) return false;
    if (!stil) clearTimeout(klok); // zoeken dat nog moet beginnen houdt het nieuwe scherm anders tegen
    try {
      [st.stand, a] = await Promise.all([zet("/stand"), id === null ? null : zet(`/${id}`)]); if (mij !== beurt) return; const zo = JSON.stringify(a); if (stil && a && zo === laatst) return; laatst = zo; st.deze = a;
      deel ||= st.eerst ??= st.stand.leest && !st.stand.mijn ? "alles" : "mij"; // Het adres blijft zoals het is: je kunt al ergens anders zijn.
      if (bewerkt && !st.stand.beheert) throw new Error("Dit kan alleen wie de apparaten beheert");
      html = deel === "nieuw" ? form(st.over ?? {}) : id !== null ? (sub === "wijzig" ? form(a) : detail(a)) : deel === "instellen" ? await instellen() : deel === "alles" ? await alles() : await mijn(); titel = id !== null ? (sub === "wijzig" ? "Wijzigen" : SOORT[a.soort]) : { nieuw: "Apparaat erbij", instellen: "Instellen" }[deel] ?? titel;
    } catch (e) { mis = true; html = leeg("fout", esc(navigator.onLine ? e.message : "Geen verbinding. Probeer het straks opnieuw.")); }
    if (mij !== beurt) return; ds.kop(diep ? "" : deel, titel, diep); if (!diep && !st.stand?.leest) $(".ds-delen").hidden = true; $(".ap-erbij").hidden = diep || !st.stand?.beheert;
    const plek = stil && deel === "alles" && document.activeElement?.name === "q" ? document.activeElement.selectionStart : null; vak.innerHTML = html; if (plek !== null) { const q = $("[name=q]"); q?.focus({ preventScroll: true }); q?.setSelectionRange(plek, plek); }
    for (const d of vak.querySelectorAll("[data-vak]")) d.ontoggle = () => { vouw[d.dataset.vak] = d.open; }; if (bewerkt && !mis) formKlaar(); if (deel === "nieuw") st.over = null;
  }
  vak.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-doe],[data-blad],[data-zeef]"); if (!b) return; const d = b.dataset; if (d.blad) { ds.blad += Number(d.blad); return teken(); } if (d.zeef !== undefined) { st.filter = d.zeef; ds.blad = 0; return teken(); }
    b.disabled = true; try { await doe[d.doe]?.(d); } catch (err) { melding(err.message); } if (b.isConnected) b.disabled = false;
  });
  const zoek = async () => { const mij = ++beurt, n = past(); ds.blad = 0; try { const r = await haal(vraag(), n), el = $(".ap-rest"); if (mij === beurt && el) el.innerHTML = rest(r, n); } catch (e) { if (mij === beurt) melding(e.message); } };
  vak.addEventListener("input", (e) => { if (e.target.name === "q") { st.q = e.target.value.trim(); clearTimeout(klok); klok = setTimeout(zoek, 250); } });
  vak.addEventListener("change", async (e) => { if (e.target.name === "soort" && e.target.closest(".ap-zeef")) { st.soort = e.target.value; void zoek(); } if (e.target.name === "vooraf") { try { await zet("/instellen", "PUT", { vooraf: Number(e.target.value) }); melding("Opgeslagen."); } catch (err) { melding(err.message); } } });
  async function show(sub = "") { if (sub !== st.sub) { ds.blad = 0; st.deze = null; laatst = ""; vak.innerHTML = ""; } st.sub = sub; st.eerst = null; await teken(); if (NUMMER.test(sub.split("/")[0]) || sub === "nieuw") document.querySelector("#tab-deel").scrollTop = 0; }
  let hoog = schermHoogte(); addEventListener("resize", () => { if (st.zichtbaar && ["", "mij", "alles"].includes(st.sub) && Math.abs(schermHoogte() - hoog) > 40) { hoog = schermHoogte(); teken({ stil: true }); } });
  return { show: (sub) => { st.zichtbaar = true; return show(sub); }, leave: () => { st.zichtbaar = false; }, ververs: () => teken({ stil: true }) };
}
