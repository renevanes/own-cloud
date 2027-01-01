import { icoon } from "/shared/iconen.js";
import { icoonVan } from "/shared/keuzeiconen.js";
import { kopVan } from "/shared/dagkop.js";
import { tijd, weekStart } from "/shared/weergave.js";
import { foldSections, oneOpen, phoneScreen } from "./fold.js";
import { melding } from "./melding.js";
import { createMeldingDetail } from "./meldingdetail.js";
import { schermHoogte } from "/shared/schermhoogte.js";

const ICOON = { mail: "mail", agenda: "agenda", taken: "taken", werk: "bedrijf", gezin: "huis", fotos: "foto", delen: "delen", luisteren: "geluid", persoonlijk: "persoon", chat: "gesprek", cloud: "server" };
/** Op de telefoon staan deze meteen in beeld; de andere onderdelen zitten samen achter één regel. */
const VAAK = ["mail", "agenda", "taken", "fotos", "cloud"];
const BELANG = { stil: "Stil: zonder geluid", gewoon: "Gewoon", dringend: "Dringend: valt extra op" };
const VAN = { iedereen: "Iedereen", contacten: "Alleen mijn contacten", gekozen: "Alleen wie ik hieronder kies" };
const VOORAF = { "": "Geen herinnering", 0: "Bij het begin", 10: "10 minuten vooraf", 30: "Een half uur vooraf", 60: "Een uur vooraf", 1440: "Een dag vooraf" };
const TONEN = { alles: "Alles", ontgrendeld: "Pas na ontgrendelen", niets: "Alleen wat voor melding het is" };
const DAGEN = [[1, "ma"], [2, "di"], [3, "wo"], [4, "do"], [5, "vr"], [6, "za"], [0, "zo"]];
const PUSH_ID = "eigen-push-id";

/** Meldingen van alle onderdelen (src/meldingen): de lijst achter de bel, en per soort instellen waar, hoe en wanneer. */
export function createMeldingen({ api, esc, section, openers, message }) {
  const $ = (s, el = document) => el.querySelector(s), tab = $("#tab-meldingen"), list = $("#meldingList"), pager = $("#meldingPager");
  const app = window.EigenPhone ?? null, tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
  const st = { items: [], total: 0, page: 0 };

  // ───────── De bel ─────────
  function toonAantal(n) {
    for (const el of document.querySelectorAll("[data-meldingen]")) { el.hidden = !n; el.textContent = n > 99 ? "99+" : n; }
    $("#belKnop").setAttribute("aria-label", n ? `Meldingen, ${n} nieuw` : "Meldingen");
    $("#meldingGelezen").hidden = !n;
  }
  async function aantal() { if (document.hidden || $("#app").hidden) return; try { toonAantal((await api("/api/meldingen/aantal")).nieuw); } catch { /* straks weer */ } }
  setInterval(aantal, 60_000); document.addEventListener("visibilitychange", aantal);
  navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data?.type === "melding") { aantal(); if (!tab.hidden) load(); } });

  // ───────── De lijst ─────────
  const perPage = () => (phoneScreen() ? Math.min(12, Math.max(4, Math.floor((schermHoogte() - 300) / 62))) : 25);
  const wanneer = (ms) => { const d = new Date(ms), nu = new Date(); return d.toDateString() === nu.toDateString() ? tijd(ms) : `${d.toLocaleDateString("nl-NL", { day: "numeric", month: "short" })} ${tijd(ms)}`; };
  async function load() {
    let r;
    try { r = await api(`/api/meldingen?aantal=${perPage()}&vanaf=${st.page * perPage()}`); }
    catch (err) { list.innerHTML = `<li class="files-empty">${esc(err.message)}</li>`; pager.hidden = true; return; }
    if (!r.items.length && st.page) { st.page--; return load(); }
    st.items = r.items; st.total = r.totaal; toonAantal(r.nieuw);
    let last = ""; const kop = (m) => { const k = kopVan(m.gemaakt, weekStart()), uit = k === last ? "" : `<li class="lijst-kop">${esc(k)}</li>`; last = k; return uit; };
    list.innerHTML = r.items.map((m, i) => `${kop(m)}<li class="${m.nieuw ? "nieuw" : ""}"><button type="button" class="file-row" data-open="${i}"><span class="tegel">${icoon(ICOON[m.onderdeel] ?? "bel")}</span><span class="grow"><b>${esc(m.titel)}</b><small>${last === "Gisteren" ? tijd(m.gemaakt) : wanneer(m.gemaakt)}${m.tekst ? ` · ${esc(m.tekst)}` : ""}</small></span></button><button type="button" class="ghost icoonknop" data-stel="${i}" aria-label="Dit soort meldingen instellen">${icoon("weergave")}</button></li>`).join("")
      || `<li class="files-empty">${icoon("bel")}Geen meldingen.</li>`;
    const pages = Math.ceil(st.total / perPage());
    pager.hidden = pages < 2; $("span", pager).textContent = `${st.page + 1} van ${pages}`;
    $('[data-blad="-1"]', pager).disabled = !st.page; $('[data-blad="1"]', pager).disabled = st.page >= pages - 1;
  }
  list.onclick = async (e) => {
    const open = e.target.closest("[data-open]"), stel = e.target.closest("[data-stel]");
    try {
      if (open) await openen(st.items[open.dataset.open].id);
      else if (stel) await stelIn(st.items[stel.dataset.stel].soort);
    } catch (err) { melding(err.message); }
  };
  pager.onclick = (e) => { const b = e.target.closest("[data-blad]"); if (b) { st.page += Number(b.dataset.blad); load(); } };
  $("#meldingGelezen").onclick = async () => { try { await api("/api/meldingen/gelezen", { method: "POST", body: {} }); await load(); } catch (err) { melding(err.message); } };

  /** Brengt je naar waar een melding over gaat. */
  async function naar(link) {
    const [deel, id, extra] = link.split("/");
    if (deel === "mail" && id) return openers.mail({ id: Number(id) });
    if (deel === "agenda" && id) return openers.agenda({ id: Number(id), datum: Number(extra) || Date.now() });
    if (deel === "fotos" && id === "toen") {
      location.hash = "fotos";
      const fotos = await api("/api/meldingen/toen?dag=" + encodeURIComponent(extra));
      if (fotos.length) openers.fotos(fotos[0], fotos); else melding("Deze foto's zijn er niet meer.");
      return;
    }
    if (link === "meldingen") return load();
    if (deel === "meldingen") return openen(Number(id));
    location.hash = link;
  }
  const venster = createMeldingDetail({ api, esc, wanneer, icoonVan: (deel) => ICOON[deel] ?? "bel", naar: (link) => naar(link), stelIn: (soort) => stelIn(soort) });
  /** Gaat hij over één ding, dan open je dat meteen. Anders zie je eerst wat er is, waar het vandaan komt en wat je kunt doen. */
  async function openen(id) {
    const { link, soort, detail } = await api(`/api/meldingen/${id}/open`, { method: "POST", body: {} });
    aantal();
    if (!detail) return naar(link);
    if (!tab.hidden) load();
    await venster(soort, detail);
  }
  /** #meldingen toont de lijst; #meldingen/<id> of #meldingen/<link> (een tik op een melding van je toestel) opent meteen waar hij over gaat. */
  async function show(sub) {
    st.page = 0;
    if (!sub) return load();
    history.replaceState(null, "", "#meldingen");
    try { await (/^\d+$/.test(sub) ? openen(Number(sub)) : naar(sub)); } catch (err) { await load(); melding(err.message); }
  }

  // ───────── Instellen ─────────
  const root = section("meldingen", "Meldingen"), fold = { open: null }, onder = { open: null };
  let inst = null, hier = null;
  /** Bewaart meteen en laat de telefoon zijn wekkers opnieuw zetten. */
  async function bewaar(body, path = "instellingen", method = "PUT") {
    inst = await api("/api/meldingen/" + path, { method, body: method === "PUT" ? { ...body, tz: tz() } : body });
    app?.meldingenChanged?.();
    return inst;
  }
  const probeer = (doe) => async (e) => { try { await doe(e); } catch (err) { melding(err.message); } finally { render(); } };
  const waar = (k) => [k.telefoon && "telefoon", k.computer && "computer", k.lijst && "lijst"].filter(Boolean).join(", ").replace(/^./, (c) => c.toUpperCase()) || "Uit";
  const schakel = (naam, aan, label, sub = "") => `<label class="switch"><input type="checkbox" name="${naam}" ${aan ? "checked" : ""}><span><b>${label}</b>${sub ? `<small>${sub}</small>` : ""}</span></label>`;
  const opties = (o, nu) => Object.entries(o).map(([k, l]) => `<option value="${k}" ${k === String(nu ?? "") ? "selected" : ""}>${l}</option>`).join("");

  async function renderAll() {
    try { [inst, hier] = await Promise.all([api("/api/meldingen/instellingen"), dezeBrowser()]); } catch (err) { root.textContent = err.message; return; }
    render();
  }
  function render() {
    if (!inst) return;
    const pauze = inst.pauze > Date.now(), s = inst.stil;
    const soortenVan = (id) => inst.soorten.filter((x) => x.onderdeel === id);
    const hoeveel = (van) => { const n = van.filter((x) => x.keuze.telefoon || x.keuze.computer).length; return !n ? "Uit" : n === van.length ? "Aan" : `${n} van ${van.length} aan`; };
    const delen = Object.entries(inst.onderdelen).filter(([id]) => soortenVan(id).length), rest = phoneScreen() ? delen.filter(([id]) => !VAAK.includes(id)) : [];
    const deel = ([id, naam]) => {
      const van = soortenVan(id), binnen = rest.some(([r]) => r === id);
      return `${binnen ? `<details class="fold fold-onder" data-fold="${esc(naam)}"><summary>${esc(naam)}<span class="fold-state">${hoeveel(van)}</span></summary>` : `<h3 data-state="${hoeveel(van)}">${esc(naam)}</h3>`}<ul class="file-list soorten">${van.map((x) => `<li><button type="button" class="file-row" data-soort="${x.id}">${icoon(icoonVan(x.naam) ?? icoonVan(naam) ?? "bel", "kk")}<span class="grow"><b>${esc(x.naam)}</b><small>${waar(x.keuze)}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>${binnen ? "</details>" : ""}`;
    };
    root.innerHTML = `<h2>Meldingen</h2>${inst.blocked ? `<p class="note">${esc(inst.blocked)}</p>` : ""}
      ${schakel("aan", inst.aan, "Meldingen ontvangen", "Uit betekent: niets op je telefoons en computers. Achter de bel zie je alles nog wel.")}
      ${!inst.aan ? "" : pauze ? `<div class="melding-pauze"><span class="grow">Stil tot ${wanneer(inst.pauze)}</span><button type="button" class="ghost" data-pauze="0">Weer aan</button></div>`
      : `<div class="melding-pauze">${icoon("maan", "kk")}<span class="grow">Even stil</span><button type="button" class="ghost" data-pauze="uur">1 uur</button><button type="button" class="ghost" data-pauze="morgen">Tot morgen</button></div>`}
      ${delen.filter((d) => !rest.includes(d)).map(deel).join("")}
      ${rest.length ? `<h3 data-state="${hoeveel(rest.flatMap(([id]) => soortenVan(id)))}">Andere onderdelen</h3>${rest.map(deel).join("")}` : ""}
      <h3 data-state="${s.aan ? `${s.van} tot ${s.tot}` : "Uit"}">Stille uren</h3>
      <div class="stille-uren">${inst.stilVast ? `<p class="note">Vastgezet door de eigenaar of de beheerder van de groep.</p>` : ""}<fieldset class="kaal" ${inst.stilVast ? "disabled" : ""}>${schakel("stil", s.aan, "Stil in deze uren", "Wat dan binnenkomt, krijg je daarna in één bericht. Herinneringen gaan door, tenzij je dat bij de soort uitzet.")}
        <div class="row"><label>Van<input type="time" name="van" value="${s.van}" required></label><label>Tot<input type="time" name="tot" value="${s.tot}" required></label></div>
        <div class="dagen" role="group" aria-label="Op welke dagen">${DAGEN.map(([d, n]) => `<button type="button" class="ghost" data-dag="${d}" aria-pressed="${s.dagen.includes(d)}">${n}</button>`).join("")}</div></fieldset></div>
      <h3 data-state="${TONEN[inst.tonen]}">Wat er op je scherm staat</h3>
      <label>Inhoud van een melding<select name="tonen">${opties(TONEN, inst.tonen)}</select>${inst.tonen === "ontgrendeld" ? "<small>Werkt als je telefoon gevoelige inhoud op het vergrendelscherm verbergt. Dat stel je in bij de meldingen van je telefoon.</small>" : ""}</label>
      ${app ? "" : `<h3 data-state="${hier?.aan ? "Aan" : "Uit"}">Deze computer</h3>${browserBlok()}`}
      ${apparaten()}
      <p data-nofold class="row-actions">${app ? `<a class="btn ghost" href="#instellingen/telefoon">Deze telefoon</a>` : ""}<button type="button" class="ghost" data-standaard>Alles terug naar standaard</button></p>`;
    foldSections(root, fold); oneOpen([...root.querySelectorAll(".fold-onder")], onder);
  }
  root.addEventListener("change", (e) => {
    const { name, checked, value } = e.target;
    if (name === "aan") probeer(() => bewaar({ aan: checked }))();
    else if (name === "stil") probeer(() => bewaar({ stil: { aan: checked } }))();
    else if (["van", "tot"].includes(name)) {
      // Niet opnieuw tekenen: dan zou je tijdens het typen van een tijd het veld kwijtraken.
      if (value) bewaar({ stil: { [name]: value, aan: true } }).then(() => { root.querySelector("[name=stil]").checked = true; const v = e.target.closest("details")?.querySelector(".fold-state"); if (v) v.textContent = `${inst.stil.van} tot ${inst.stil.tot}`; }, (err) => melding(err.message));
    }
    else if (name === "tonen") probeer(() => bewaar({ tonen: value }))();
    else if (name === "hier") probeer(() => (checked ? aanzetten() : uitzetten()))();
  });
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const d = b.dataset;
    if (d.soort) instellen(d.soort);
    else if (d.pauze) probeer(() => bewaar({ pauze: d.pauze === "0" ? 0 : d.pauze === "uur" ? Date.now() + 3600e3 : new Date(new Date().setHours(32, 0, 0, 0)).getTime() }))();
    else if (d.dag) { const n = Number(d.dag), dagen = inst.stil.dagen; probeer(() => bewaar({ stil: { dagen: dagen.includes(n) ? dagen.filter((x) => x !== n) : [...dagen, n] } }))(); }
    else if (d.weg) probeer(async () => { await api("/api/push/subscriptions/" + d.weg, { method: "DELETE" }); hier = await dezeBrowser(); })();
    else if ("standaard" in d && confirm("Alles over meldingen terugzetten naar de standaard?")) probeer(async () => { await bewaar({}, "standaard", "POST"); melding("Alles staat weer op de standaard."); })();
  });

  // ───────── Eén soort ─────────
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "meldingDlg"; document.body.append(dialog);
  dialog.addEventListener("close", () => { if (!root.hidden) render(); });
  const adressen = (t) => t.split(/[\s,;]+/).filter(Boolean);

  const telefoonAgenda = () => { try { return !!JSON.parse(app.info()).calendar.on; } catch { return false; } };

  const stelIn = async (soort) => { inst = await api("/api/meldingen/instellingen"); await instellen(soort); };
  async function instellen(id) {
    const s = inst.soorten.find((x) => x.id === id); if (!s) return;
    const k = s.keuze, heeft = (o) => s.opties.includes(o);
    const agendas = heeft("agendasUit") ? await api("/api/calendars").catch(() => []) : [];
    const afzenders = (naam, label, plek) => `<label>${label}<textarea name="${naam}" rows="2" placeholder="${plek}" autocapitalize="off" spellcheck="false">${esc(k[naam].join("\n"))}</textarea></label>`;
    dialog.innerHTML = `<form><h3>${esc(s.naam)}</h3><p class="muted">${esc(s.uitleg)}</p>
      ${id === "agenda.herinnering" && telefoonAgenda() ? `<p class="note">Je agenda staat ook in de agenda-app van deze telefoon. Bij een afspraak met een eigen herinnering herinnert die app je.</p>` : ""}
      ${schakel("telefoon", k.telefoon, "Op je telefoon")}${schakel("computer", k.computer, "Op je computer")}${schakel("lijst", k.lijst, "In de lijst achter de bel")}
      <label>Hoe<select name="belang">${opties(BELANG, k.belang)}</select></label>
      ${schakel("altijd", k.altijd, "Ook in stille uren")}
      ${heeft("tijd") ? `<label>Hoe laat<input type="time" name="tijd" value="${k.tijd}" required></label>` : ""}
      ${heeft("vooraf") ? `<label>Afspraak zonder eigen herinnering<select name="vooraf">${opties(k.vooraf === null || k.vooraf in VOORAF ? VOORAF : { ...VOORAF, [k.vooraf]: `${k.vooraf} minuten vooraf` }, k.vooraf)}</select></label>` : ""}
      ${agendas.length > 1 ? `<details class="fold"><summary>Welke agenda's</summary>${agendas.map((a) => `<label class="check"><input type="checkbox" data-agenda="${a.id}" ${k.agendasUit.includes(a.id) ? "" : "checked"}> ${esc(a.name)}</label>`).join("")}</details>` : ""}
      ${heeft("van") ? `<label>Van wie<select name="van">${opties(VAN, k.van)}</select></label>` : ""}
      ${heeft("belangrijk") ? `<details class="fold" ${k.van === "gekozen" ? "open" : ""}><summary>Bepaalde afzenders</summary>${afzenders("belangrijk", "Altijd een melding van", "Bijvoorbeeld oma@voorbeeld.nl of @school.nl")}${afzenders("nooit", "Nooit een melding van", "Bijvoorbeeld nieuws@winkel.nl")}</details>` : ""}
      <p class="error" role="alert"></p>
      <div class="row"><button type="button" class="ghost" data-proef>Proef sturen</button>${app?.meldingGeluid ? '<button type="button" class="ghost" data-geluid>Geluid</button>' : ""}<span class="grow"></span><button class="primary">Klaar</button></div>
      ${s.anders ? '<button type="button" class="link" data-terug>Terug naar standaard</button>' : ""}</form>`;
    const form = $("form", dialog), fout = $(".error", form);
    let bezig = Promise.resolve();
    /** Elke keuze is meteen bewaard; twee snelle wijzigingen gaan netjes na elkaar. */
    const zet = (body) => (bezig = bezig.then(() => bewaar({ soort: { id, ...body } })).then(() => { fout.textContent = ""; return true; }, (err) => { fout.textContent = err.message; return false; }));
    form.onchange = (e) => {
      const el = e.target;
      if (el.dataset.agenda) return zet({ agendasUit: [...form.querySelectorAll("[data-agenda]:not(:checked)")].map((x) => Number(x.dataset.agenda)) });
      if (!el.name || !el.checkValidity()) return;
      if (el.name === "van" && el.value === "gekozen") $("details", form).open = true;
      zet({ [el.name]: el.type === "checkbox" ? el.checked : el.tagName === "TEXTAREA" ? adressen(el.value) : el.name === "vooraf" ? (el.value === "" ? null : Number(el.value)) : el.value });
    };
    form.onsubmit = async (e) => { e.preventDefault(); if (await bezig !== false) dialog.close(); };
    $("[data-proef]", form).onclick = async (e) => {
      const knop = e.currentTarget; knop.disabled = true;
      try {
        await bezig;
        const r = await api("/api/meldingen/proef", { method: "POST", body: { id } });
        app?.meldingenChanged?.();
        fout.textContent = !r.telefoon && !r.computers ? "Zet meldingen eerst aan op een computer, bij Deze computer." : "";
        if (!fout.textContent) knop.textContent = "Verstuurd";
      } catch (err) { fout.textContent = err.message; }
      setTimeout(() => { knop.disabled = false; knop.textContent = "Proef sturen"; }, 3000);
    };
    $("[data-geluid]", form)?.addEventListener("click", () => app.meldingGeluid(id, inst.soorten.find((x) => x.id === id).keuze.belang, s.naam));
    $("[data-terug]", form)?.addEventListener("click", async () => { try { await bezig; await bewaar({ id }, "standaard", "POST"); dialog.close(); } catch (err) { fout.textContent = err.message; } });
    if (!dialog.open) dialog.showModal();
  }

  // ───────── Meldingen op deze computer (via de browser) ─────────
  const kan = () => !app && "PushManager" in window && "Notification" in window && !!navigator.serviceWorker;
  async function dezeBrowser() {
    const push = await api("/api/push");
    const sub = kan() ? await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() : null, id = localStorage.getItem(PUSH_ID);
    return { apparaten: push.devices, blocked: push.blocked, id, aan: !!sub && Notification.permission === "granted" && push.devices.some((d) => d.id === id) };
  }
  function browserBlok() {
    if (!kan()) return `<p class="muted">Deze browser kan geen meldingen tonen.</p>`;
    if (Notification.permission === "denied") return `<p class="note">Je browser blokkeert meldingen van je cloud. Sta ze toe via het slotje naast het adres.</p>`;
    return schakel("hier", hier?.aan, "Meldingen op deze computer", "Ook als je cloud niet open staat. Er gaat alleen een versleuteld seintje via de maker van je browser, zonder inhoud.");
  }
  function apparaten() {
    const rijen = (hier?.apparaten ?? []).filter((d) => d.id !== hier.id || !hier.aan);
    return rijen.length ? `<h3 data-state="${rijen.length}">Andere apparaten</h3><ul class="file-list soorten">${rijen.map((d) => `<li><span class="file-row"><span class="tegel">${icoon(d.soort === "computer" ? "weergave" : "telefoon")}</span><span class="grow"><b>${esc(d.label)}</b><small>${d.lastOk ? `Laatste melding ${wanneer(d.lastOk)}` : "Nog geen melding gehad"}</small></span></span><button type="button" class="ghost icoonknop" data-weg="${esc(d.id)}" aria-label="${esc(d.label)} afmelden">${icoon("prullenbak")}</button></li>`).join("")}</ul>` : "";
  }
  const naamBrowser = () => {
    const u = navigator.userAgent, b = /Edg\//.test(u) ? "Edge" : /Firefox\//.test(u) ? "Firefox" : /Chrome\//.test(u) ? "Chrome" : /Safari\//.test(u) ? "Safari" : "Browser";
    const o = /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : /Mac/.test(u) ? "Mac" : /CrOS/.test(u) ? "Chromebook" : /Linux/.test(u) ? "Linux" : "";
    return o ? `${b} op ${o}` : b;
  };
  async function aanzetten() {
    if ((await Notification.requestPermission()) !== "granted") throw new Error("Je browser geeft geen toestemming voor meldingen.");
    const reg = await navigator.serviceWorker.ready, sleutel = Uint8Array.from(atob(inst.vapid.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    let sub = await reg.pushManager.getSubscription();
    // Van een andere cloud, of van voor een nieuwe sleutel: opnieuw aanmelden.
    const oud = sub?.options.applicationServerKey; if (sub && (!oud || String(new Uint8Array(oud)) !== String(sleutel))) { await sub.unsubscribe(); sub = null; }
    try { sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: sleutel }); }
    catch { throw new Error("Aanmelden bij de maker van je browser lukte niet. Probeer het later opnieuw."); }
    const { endpoint, keys } = sub.toJSON();
    try {
      const { laatste } = await api("/api/meldingen/computer");
      const { id } = await api("/api/push/subscriptions", { method: "POST", body: { endpoint, p256dh: keys.p256dh, auth: keys.auth, label: naamBrowser(), soort: "browser" } });
      await message("push-aan", { push: { id, na: laatste } }); localStorage.setItem(PUSH_ID, id);
    } catch (err) { await sub.unsubscribe(); throw err; }
    hier = await dezeBrowser();
  }
  async function uitzetten() {
    const id = localStorage.getItem(PUSH_ID);
    await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe();
    if (id) await api("/api/push/subscriptions/" + id, { method: "DELETE" }).catch((err) => { if (err.status !== 404) throw err; });
    await message("push-aan", { push: null }); localStorage.removeItem(PUSH_ID);
    hier = await dezeBrowser();
  }

  return { show, aantal, ververs: load, settings: (name) => (name === "meldingen" ? renderAll() : undefined) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createMeldingen({ ...c, message: delen.offline.message }), instellingen: (d, naam) => d.settings(naam) };
