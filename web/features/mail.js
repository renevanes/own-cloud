import { renderRules } from "./regels.js";
import { createEditor } from "./opmaak.js";
import { createSjablonen } from "./sjablonen.js";
import { regelBijBericht } from "./ondertekening.js";
import { icoon } from "/shared/iconen.js";
import { plat } from "/shared/plat.js";
import { phoneScreen } from "./fold.js";
const $ = (selector) => document.querySelector(selector);
const split = (s) => String(s ?? "").split(",").map((x) => x.trim()).filter(Boolean);
const base64 = (file) => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1]); reader.onerror = reject; reader.readAsDataURL(file); });
const MAX = 25 * 1024 ** 2;
const sizeOf = (a) => Math.floor(a.base64.length * 3 / 4);
const states = { wacht: "Gaat weg zodra er verbinding is", queued: "Wacht op verzending", retry: "Wordt opnieuw geprobeerd", processing: "Wordt verstuurd", sent: "Aangenomen door mailserver", failed: "Mislukt", uncertain: "Ontvangst controleren", pending: "Wacht", sending: "Wordt verstuurd" };
/** Adressen aanvullen terwijl je typt, uit je contacten en de mensen met wie je mailt. */
export function suggestAddresses(input, { api }) {
  const box = document.createElement("ul"); box.className = "aanvullen"; box.id = `aanvullen-${input.name}`; box.hidden = true; box.setAttribute("role", "listbox"); box.setAttribute("aria-label", "Voorstellen");
  const place = input.closest(".aan-rij") ?? input; place.after(box);
  for (const [k, v] of [["role", "combobox"], ["aria-autocomplete", "list"], ["aria-controls", box.id], ["aria-expanded", "false"]]) input.setAttribute(k, v);
  let items = [], at = -1, asked = 0, timer, groepen = null;
  const word = () => input.value.slice(input.value.lastIndexOf(",") + 1).trim();
  const close = () => { asked++; clearTimeout(timer); items = []; at = -1; box.hidden = true; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); };
  function draw() {
    box.replaceChildren(...items.map((a, i) => {
      const m = a.mensen ? [a, a.naam, a.mensen === 1 ? "groep met 1 persoon" : `groep met ${a.mensen} mensen`] : a.naam ? [a, a.naam, a.adressen.length === 1 ? "groep met 1 contact" : `groep met ${a.adressen.length} contacten`] : /^(.*) <(.*)>$/.exec(a), li = document.createElement("li");
      li.id = `${box.id}-${i}`; li.setAttribute("role", "option"); li.setAttribute("aria-selected", String(i === at)); li.dataset.i = i;
      if (!m) { li.textContent = a; return li; }
      const naam = document.createElement("b"), bij = document.createElement("small"); naam.textContent = m[1]; bij.textContent = m[2]; li.append(naam, " ", bij); return li;
    }));
    box.hidden = !items.length; input.setAttribute("aria-expanded", String(!!items.length));
    if (at >= 0) input.setAttribute("aria-activedescendant", `${box.id}-${at}`); else input.removeAttribute("aria-activedescendant");
  }
  function pick(i) {
    const before = input.value.slice(0, input.value.lastIndexOf(",") + 1);
    input.value = `${before ? before + " " : ""}${items[i].naam ? items[i].adressen.join(", ") : items[i]}, `; close(); input.focus();
    input.dispatchEvent(new Event("change", { bubbles: true })); input.form.dispatchEvent(new Event("input"));
  }
  input.addEventListener("input", () => {
    const q = word(); if (q.length < 2) return close();
    clearTimeout(timer); const mine = ++asked;
    timer = setTimeout(async () => {
      groepen ??= api("/api/mail/groepen").catch(() => []);
      const [los, groep] = await Promise.all([api(`/api/mail/addresses?q=${encodeURIComponent(q)}`).catch(() => []), groepen]);
      const rows = [...groep.filter((g) => plat(g.naam).startsWith(plat(q))).slice(0, 2), ...los];
      if (mine !== asked || document.activeElement !== input) return;
      // Een adres dat al af is, vervangt Enter of Tab nooit door een voorstel dat erop lijkt.
      items = rows; at = rows.length && !/^\S+@\S+\.\S{2,}$/.test(q) ? 0 : -1; draw();
    }, 150);
  });
  input.addEventListener("keydown", (e) => {
    if (box.hidden || e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); at = e.key === "ArrowDown" ? (at + 1) % items.length : at <= 0 ? items.length - 1 : at - 1; draw(); }
    else if ((e.key === "Enter" || e.key === "Tab") && at >= 0) { e.preventDefault(); pick(at); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
  });
  input.addEventListener("blur", () => { groepen = null; setTimeout(() => document.activeElement !== input && close(), 150); });
  // Niet de focus kwijtraken bij aantikken: dan zou de lijst al dicht zijn.
  box.addEventListener("pointerdown", (e) => e.preventDefault());
  box.addEventListener("click", (e) => { const li = e.target.closest("[data-i]"); if (li) pick(Number(li.dataset.i)); });
}
export function createMailTools({ api, esc, reload, signature, bedrijf, labels, pickTime, comesBack, melding, postvakken, metTerugknop, nieuwsbrieven, wegwerp, bijlagen, omgevingen, gedrag, nakijken }) {
  const form = $("#composeForm"), dialog = $("#composeDlg");
  for (const name of ["to", "cc", "bcc"]) suggestAddresses(form.elements[name], { api });
  const editor = createEditor(form.elements.text, $("#composeTools")), sjablonen = createSjablonen({ api, esc, editor, melding }), onder = regelBijBericht(form, form.elements.text.nextElementSibling, { esc, haal: bedrijf });
  const fixed = document.createElement("button"); fixed.type = "button"; fixed.className = "ghost"; fixed.innerHTML = `${icoon("vraag")}Vaste antwoorden`; fixed.onclick = sjablonen.show;
  const attach = document.createElement("button"); attach.type = "button"; attach.className = "ghost"; attach.innerHTML = `${icoon("bijlage")}Bijlage`; attach.onclick = () => form.elements.files.click();
  const cloud = document.createElement("button"); cloud.type = "button"; cloud.className = "ghost"; cloud.innerHTML = `${icoon("map")}Uit je cloud`;
  cloud.onclick = () => { const mine = opened; bijlagen().kies((list) => { if (mine === opened && dialog.open) haalOp(list); }); };
  $("#composeTools").prepend(attach, cloud, fixed);
  let fetching = Promise.resolve(), opened = 0;
  let from = 0, van = "", signed = "", draftId, revision, sendKey, savedAttachments = [], lastSaved = "", timer, unsaved = false, zonder = false, saving = Promise.resolve(), naVersturen = null;
  const panel = document.createElement("dialog"); panel.className = "dlg wide-dialog"; panel.id = "mailToolsDialog"; document.body.append(panel);
  const attachmentsLine = document.createElement("p"); attachmentsLine.className = "opstel-bijlagen"; form.elements.files.after(attachmentsLine);
  const summary = () => { attachmentsLine.innerHTML = savedAttachments.map((a, i) => `<span>${icoon("bijlage")}<b>${esc(a.filename)}</b><button type="button" class="ghost icoonknop" data-remove="${i}" title="Verwijderen" aria-label="${esc(a.filename)} verwijderen">${icoon("sluit")}</button></span>`).join(""); };
  attachmentsLine.onclick = (e) => { const b = e.target.closest("[data-remove]"); if (b) { savedAttachments.splice(Number(b.dataset.remove), 1); summary(); form.dispatchEvent(new Event("input")); } };
  // Gekozen bestanden komen meteen in de lijst, zodat je ze ziet, er later nog een bij kunt doen en er een kunt weghalen.
  form.elements.files.onchange = async (e) => {
    const input = e.target, files = [...input.files], mine = opened; if (!files.length) return;
    try {
      const added = await Promise.all(files.map(async (f) => ({ filename: f.name, contentType: f.type, base64: await base64(f) })));
      if (mine !== opened || input.files[0] !== files[0]) return;
      savedAttachments.push(...added); input.value = ""; summary(); form.dispatchEvent(new Event("input"));
    } catch { say("Dit bestand is niet te lezen. Kies het opnieuw."); input.value = ""; }
  };
  const say = (text, ok = false) => { $("#composeError").textContent = text; $("#composeError").classList.toggle("ok", ok); };
  async function contents() {
    const files = [...form.elements.files.files];
    if (files.reduce((n, f) => n + f.size, 0) + savedAttachments.reduce((n, a) => n + sizeOf(a), 0) > MAX) throw new Error("Kies maximaal 25 MB aan bijlagen per bericht.");
    const attachments = [...savedAttachments, ...await Promise.all(files.map(async (f) => ({ filename: f.name, contentType: f.type, base64: await base64(f) })))];
    return { to: split(form.elements.to.value), cc: split(form.elements.cc.value), bcc: split(form.elements.bcc.value), subject: form.elements.subject.value, ...editor.content(),
      replyToId: Number(form.elements.replyToId.value) || undefined, postvak: from === postvakken.eigen() ? undefined : from, van: van || undefined, ...onder.keuze(), attachments };
  }
  function showCopies(on) { for (const name of ["cc", "bcc"]) form.elements[name].hidden = !on; $("#ccOpen").hidden = on; }
  $("#ccOpen").onclick = () => { showCopies(true); form.elements.cc.focus(); };
  /** De bijlagen van een doorgestuurd bericht: ze staan daarna gewoon tussen je eigen bijlagen, en je kunt ze weghalen. */
  async function fetchAttachments(list, current) {
    say("Bijlagen ophalen…", true);
    const missed = []; let room = MAX - savedAttachments.reduce((n, a) => n + sizeOf(a), 0);
    for (const a of list) {
      if (a.size > room) { missed.push(a.filename); continue; }
      let naam = a.filename;
      // Een bewerkte foto komt als een ander soort bestand: de server zegt hoe hij dan heet.
      const blob = await fetch(a.url ?? `/api/mail/attachments/${a.id}`).then((r) => { const n = a.url && /filename\*=UTF-8''([^;]+)/.exec(r.headers.get("Content-Disposition") ?? "")?.[1]; if (n) naam = decodeURIComponent(n); return r.ok && Number(r.headers.get("Content-Length") ?? 0) <= room ? r.blob() : null; }).catch(() => null);
      if (!current()) return;
      if (!blob || blob.size > room) { missed.push(a.filename); continue; }
      const part = { filename: naam, contentType: a.mime || "application/octet-stream", base64: await base64(blob) || "" };
      if (!current()) return;
      room -= blob.size; savedAttachments.push(part); summary(); form.dispatchEvent(new Event("input"));
    }
    if (missed.length) throw new Error(`Niet meegestuurd: ${missed.join(", ")}. Een bericht mag samen 25 MB aan bijlagen hebben. Kies Versturen om het zonder te doen.`);
    say("");
  }
  /** Na elkaar, zodat de grens van 25 MB klopt als je er twee keer iets bij kiest. */
  function haalOp(list) {
    const mine = opened; fetching = fetching.catch(() => {}).then(() => fetchAttachments(list, () => mine === opened && dialog.open));
    fetching.catch((err) => { if (mine === opened) say(err.message); });
  }
  async function saveDraft() {
    unsaved = false;
    try { await storeDraft(); } catch (e) { unsaved = true; throw e; }
  }
  async function storeDraft() {
    const body = await contents(), serialized = JSON.stringify(body);
    if (serialized === lastSaved) return;
    const r = await api(`/api/mail/drafts/${draftId}`, { method: "PUT", body, headers: revision ? { "If-Match": `"draft-${draftId}-${revision}"` } : { "If-None-Match": "*" } });
    revision = r.updated; lastSaved = serialized;
    say(r.queued ? "Concept staat op dit apparaat in de wachtrij." : "Concept bewaard.", true);
  }
  function requestSave() { saving = saving.catch(() => {}).then(saveDraft); return saving; }
  form.addEventListener("input", () => { unsaved = true; clearTimeout(timer); if (navigator.onLine) timer = setTimeout(() => requestSave().catch((e) => say(e.message)), 1500); });
  $("#saveDraft").onclick = () => { clearTimeout(timer); requestSave().catch((e) => say(e.message)); };
  /** Over een ander postvak dan het eigen: dat staat dan in het adres van het verzoek. */
  const inFrom = (path, box) => (box ? postvakken.metPostvak(path, box) : path);
  /** Zet het bericht klaar voor het gekozen moment en sluit het venster. Vindt je cloud er iets in, dan vragen we dat eerst (nakijken.js); gaat het dan niet weg, dan komt er null terug. */
  async function dispatch(body, wanneer) {
    let r; const nagekeken = [];
    while (!r) {
      try { r = await api(inFrom("/api/mail/later", body.postvak), { method: "POST", body: { ...body, sendAt: wanneer(), nagekeken }, headers: { "Idempotency-Key": sendKey } }); }
      catch (err) {
        if (!err.nakijken) throw err;
        sendKey = crypto.randomUUID(); // op de vorige gaf de cloud al antwoord
        const uit = await nakijken().vraag(err.nakijken); if (uit !== "toch") { say(herstel(uit)); return null; }
        nagekeken.push(...err.nakijken.map((p) => p.id));
      }
    }
    await api(`/api/mail/drafts/${draftId}`, { method: "DELETE" }).catch(() => {});
    unsaved = false; dialog.close(); return r;
  }
  /** Zet in het bericht goed wat iemand in dat venster koos. Versturen doe je daarna zelf, dan zie je eerst wat er veranderde. */
  function herstel(uit) {
    const f = form.elements, velden = ["to", "cc", "bcc"];
    if (uit.bcc) { f.bcc.value = [...new Set(velden.flatMap((v) => split(f[v].value)))].join(", "); f.cc.value = ""; f.to.value = van || (postvakken.afzenders().find((b) => b.id === from)?.address ?? postvakken.adres()); showCopies(true); }
    if (uit.naar) for (const v of velden) f[v].value = split(f[v].value).map((a) => ((/<([^>]+)>/.exec(a)?.[1] ?? a).trim().toLowerCase() === uit.van ? uit.naar : a)).join(", ");
    if (uit !== "terug") form.dispatchEvent(new Event("input"));
    return uit.bcc ? "De adressen staan nu in Bcc. Klopt het zo, kies dan Versturen." : uit.naar ? "Het adres is gewijzigd. Klopt het zo, kies dan Versturen." : "Nog niet verstuurd.";
  }
  async function backToDraft(id, box) {
    const d = await api(inFrom(`/api/mail/outbox/${id}/concept`, box), { method: "POST", body: {} });
    panel.close(); await open({ ...d.mail, draftId: d.id, updated: d.updated });
  }
  /** Even na het versturen: staat het er nu, of is er iets mis? */
  async function check(id, box, na) {
    const row = (await api(postvakken.metPostvak("/api/mail/outbox", box ?? postvakken.eigen())).catch(() => [])).find((o) => o.id === id); if (!row) return;
    reload(); $("#mailToolStatus").textContent = `Bericht: ${states[row.status] ?? row.status}. Bekijk Postvak uit voor de status per ontvanger.`;
    if (["failed", "uncertain"].includes(row.status)) melding(`“${row.mail.subject || "Zonder onderwerp"}” is niet goed verstuurd. Kijk bij Postvak uit.`); else na?.();
  }
  async function ready() {
    // Mislukt het ophalen van een bijlage, dan gaat het bericht niet stilletjes zonder weg; nog eens versturen kan wel.
    await fetching.catch((err) => { fetching = Promise.resolve(); throw err; });
    await saving.catch(() => {}); const body = await contents();
    if (!body.to.length) throw new Error("Vul een ontvanger in");
    const wie = await omgevingen().afzender(from, [...body.to, ...(body.cc ?? []), ...(body.bcc ?? [])].map((a) => /<([^>]+)>/.exec(a)?.[1] ?? a));
    if (wie === "stop") throw new Error("Nog niet verstuurd.");
    if (wie !== "goed") { form.elements.from.value = String(wie); await form.elements.from.onchange({ target: form.elements.from }); return contents(); }
    return body;
  }
  $("#sendLater").onclick = async () => {
    clearTimeout(timer);
    try {
      const body = await ready(); let at; if (!gedrag().magWeg(body, true)) return;
      let r; if (await pickTime("Later versturen", "Tot dat moment kun je het bericht nog aanpassen bij Postvak uit.", async (ms) => { at = ms; r = await dispatch(body, () => ms); }) && r) melding(r.wacht ? "Je bericht gaat naar je cloud zodra er verbinding is, en daarna op tijd weg." : `Wordt verstuurd op ${comesBack(at)}.`);
    } catch (error) { say(error.message); }
  };
  form.addEventListener("submit", async (e) => {
    if (e.submitter?.value !== "send") return;
    e.preventDefault(); clearTimeout(timer);
    const button = $("#sendBtn"); button.disabled = true; button.lastElementChild.textContent = "Bezig…";
    try {
      const body = await ready();
      if (!gedrag().magWeg(body)) return;
      const UNDO = gedrag().ongedaan(); // zo lang kun je versturen nog ongedaan maken
      const na = naVersturen, r = await dispatch(body, () => Date.now() + UNDO); if (!r) return;
      // Zonder verbinding blijft hij hier wachten: dan kun je hem altijd nog terughalen.
      if (r.wacht) return melding("Je bericht gaat vanzelf weg zodra er verbinding is.", () => backToDraft(r.outboxId, body.postvak), (UNDO || 10_000) - 500);
      const terug = async () => { await backToDraft(r.outboxId, body.postvak); if (r.gearchiveerd) { await api(inFrom(`/api/mail/messages/${body.replyToId}`, body.postvak), { method: "PATCH", body: { folder: "inbox" } }); reload(); } };
      if (r.gearchiveerd) reload();
      if (UNDO) melding("Bericht verstuurd.", terug, UNDO - 500); else melding("Bericht verstuurd.");
      setTimeout(() => check(r.outboxId, body.postvak, na), UNDO + 1500);
    } catch (error) { say(error.message); }
    finally { button.disabled = false; button.lastElementChild.textContent = "Versturen"; }
  });
  // Sluiten binnen anderhalve seconde na het typen: het laatste stukje alsnog als concept bewaren.
  dialog.addEventListener("close", () => {
    clearTimeout(timer);
    if (unsaved) requestSave().then(() => { $("#mailToolStatus").textContent = "Je bericht staat bij Concepten."; }, (e) => { $("#mailToolStatus").textContent = `Concept niet bewaard: ${e.message}`; });
  });
  // Enter in Aan, Cc of Onderwerp gaat naar het volgende veld; versturen doe je bewust met de knop.
  form.addEventListener("keydown", (e) => {
    const order = ["to", "cc", "bcc", "subject", "text"].filter((name) => name === "text" || !form.elements[name].hidden), i = order.indexOf(e.target.name);
    if (e.key === "Enter" && !e.isComposing && !e.defaultPrevented && i >= 0 && i < order.length - 1) { e.preventDefault(); if (order[i + 1] === "text") editor.focus(); else form.elements[order[i + 1]].focus(); }
  });
  /** Wat er wacht of onderweg is; bij alle postvakken samen ook van de adressen die je deelt. */
  async function outbox() {
    const nu = postvakken.huidig(), ids = nu === "alle" ? [postvakken.eigen(), ...postvakken.kanVersturen().map((b) => b.id)] : [nu];
    // Wat je namens een ander schreef, staat bij je eigen berichten: je kijkt niet altijd in zijn postvak.
    if (nu === "alle" || nu === postvakken.eigen()) ids.push(...postvakken.namens().map((b) => b.id));
    if (nu !== "alle" && ids.length === 1) return api("/api/mail/outbox");
    return (await Promise.all(ids.map(async (id) => (await api(postvakken.metPostvak("/api/mail/outbox", id))).map((o) => ({ ...o, postvak: id }))))).flat();
  }
  const inBox = (rows, id, action) => { const box = rows.find((o) => String(o.id) === id)?.postvak; return box ? postvakken.metPostvak(`/api/mail/outbox/${id}${action}`, box) : `/api/mail/outbox/${id}${action}`; };
  async function render(kind) {
    panel.innerHTML = `<div class="row"><h2 class="grow">${({ drafts: "Concepten", outbox: "Postvak uit", rules: postvakken.meer() ? `Mailregels van ${esc(postvakken.naam(postvakken.doel()))}` : "Mailregels" })[kind]}</h2><button class="ghost" data-close>Sluiten</button></div><div id="mailToolBody">Laden…</div><p class="error" id="mailToolError" role="status"></p>`;
    if (!panel.open) panel.showModal(); panel.querySelector("[data-close]").onclick = () => panel.close();
    const root = panel.querySelector("#mailToolBody");
    try {
      if (kind === "drafts") {
        const rows = await api("/api/mail/drafts");
        root.innerHTML = `<ul class="feature-list">${rows.map((d) => `<li><button class="ghost grow" data-open="${esc(d.id)}">${esc(d.mail.subject || "Zonder onderwerp")}<small>${esc((Array.isArray(d.mail.to) ? d.mail.to : split(d.mail.to)).join(", "))}</small></button><button class="ghost danger" data-delete="${esc(d.id)}">Verwijderen</button></li>`).join("") || "<li>Geen bewaarde concepten.</li>"}</ul>`;
        root.onclick = async (e) => { const b = e.target.closest("button"); if (!b) return;
          try { if (b.dataset.open) { const d = rows.find((r) => r.id === b.dataset.open); panel.close(); open({ ...d.mail, draftId: d.id, updated: d.updated }); }
            if (b.dataset.delete && confirm("Dit concept verwijderen?")) { await api(`/api/mail/drafts/${b.dataset.delete}`, { method: "DELETE" }); render(kind); } }
          catch (err) { panel.querySelector("#mailToolError").textContent = err.message; }
        };
      } else if (kind === "outbox") {
        const rows = await outbox();
        root.innerHTML = `<p>De status geeft aan of de mailserver het bericht heeft aangenomen. Bij een onderbroken verbinding controleer je zelf of een ontvanger het heeft gekregen.</p><ul class="feature-list">${rows.map((o) => `<li class="stack"><b>${esc(o.mail.subject || "Zonder onderwerp")}</b>${postvakken.vanAnder(o.postvak) ? `<small>${esc(`Namens ${postvakken.namens().find((b) => b.id === o.postvak).name}`)}</small>` : ""}<span>${o.sendAt > Date.now() ? `Wordt verstuurd op ${esc(comesBack(o.sendAt))}` : esc(states[o.status] ?? o.status)}</span>${o.deliveries.map((d) => `<div>${esc(d.address)} · ${esc(states[d.status] ?? d.status)} ${d.error ? `<small>${esc(d.error)}</small>` : ""}${d.status === "uncertain" ? `<button class="ghost" data-id="${esc(o.id)}" data-address="${esc(d.address)}" data-delivered="true">Ontvangst bevestigd</button><button class="ghost" data-id="${esc(o.id)}" data-address="${esc(d.address)}" data-delivered="false">Ontvanger heeft niets: opnieuw proberen</button>` : ""}</div>`).join("")}${["retry", "failed"].includes(o.status) ? `<button class="ghost" data-retry="${esc(o.id)}">Niet-bezorgde ontvangers opnieuw proberen</button>` : ""}${o.sendAt > Date.now() || o.status === "wacht" ? `<button class="ghost" data-concept="${esc(o.id)}">Aanpassen of niet versturen</button>` : ""}${["queued", "processing"].includes(o.status) ? "" : `<button class="ghost danger" data-cancel="${esc(o.id)}">${["retry", "wacht"].includes(o.status) ? "Niet meer versturen" : "Uit de lijst halen"}</button>`}</li>`).join("") || "<li>Geen uitgaande berichten.</li>"}</ul><button class="ghost" data-refresh>Vernieuwen</button>`;
        root.onclick = async (e) => { const b = e.target.closest("button"); if (!b) return;
          try { if (b.dataset.concept) return await backToDraft(b.dataset.concept, rows.find((o) => o.id === b.dataset.concept)?.postvak);
            if (b.dataset.cancel) await api(inBox(rows, b.dataset.cancel, ""), { method: "DELETE" });
            if (b.dataset.retry) await api(inBox(rows, b.dataset.retry, "/retry"), { method: "POST", body: {} });
            if (b.dataset.address) { if (b.dataset.delivered === "false" && !confirm("Opnieuw proberen kan een tweede kopie opleveren als het bericht toch ontvangen is. Verdergaan?")) return; await api(inBox(rows, b.dataset.id, "/resolve"), { method: "POST", body: { address: b.dataset.address, delivered: b.dataset.delivered === "true" } }); }
            render(kind);
          } catch (err) { panel.querySelector("#mailToolError").textContent = err.message; }
        };
      } else {
        await renderRules(root, { api, esc, labels, reload });
      }
    } catch (err) { root.textContent = err.message; }
  }
  /** Van welk adres dit bericht gaat; alleen te kiezen als je er meer dan één hebt. */
  function fromChoices(wanted, adres = "") {
    const own = postvakken.eigen(), namens = postvakken.namens(), boxes = [...postvakken.kanVersturen(), ...namens], select = form.elements.from;
    from = boxes.some((b) => b.id === wanted) ? wanted : own;
    select.innerHTML = [{ id: own, address: postvakken.adres(), adressen: postvakken.extra() }, ...boxes].map((b) => [b.address, ...(b.adressen ?? [])].map((a, i) => `<option value="${i ? `${b.id} ${esc(a)}` : b.id}">${esc(namens.includes(b) ? `Namens ${b.name} (${a})` : a)}</option>`).join("")).join("");
    van = [...select.options].some((o) => o.value === `${from} ${adres}`) ? adres : "";
    select.value = van ? `${from} ${van}` : String(from); $("#vanRij").hidden = select.options.length < 2;
  }
  form.elements.from.onchange = async (e) => {
    const [id, adres = ""] = e.target.value.split(" "), chosen = Number(id), zelfde = chosen === from; from = chosen; van = adres;
    if (zelfde) return;
    await onder.kies(chosen);
    if (zonder) return;
    const next = await signature(chosen);
    if (chosen !== from) return;
    // De handtekening gaat mee met het adres, tenzij je hem zelf hebt aangepast.
    if (editor.swap(signed, next)) signed = next;
  };
  async function open(pre = {}) {
    naVersturen = pre.na ?? null;
    fromChoices(pre.postvak ?? (pre.draftId ? postvakken.eigen() : postvakken.doel()), pre.van);
    // Een bewaard concept heeft zijn handtekening al.
    zonder = gedrag().zonderHandtekening(pre);
    const sign = pre.draftId || zonder ? "" : await signature(from);
    await onder.kies(from, pre.draftId ? !!pre.ondertekening : !zonder);
    clearTimeout(timer); unsaved = false; form.reset(); draftId = pre.draftId ?? crypto.randomUUID(); revision = pre.updated; sendKey = crypto.randomUUID(); lastSaved = ""; savedAttachments = pre.attachments ?? [];
    for (const key of ["to", "cc", "bcc", "subject", "replyToId"]) if (pre[key] !== undefined) form.elements[key].value = Array.isArray(pre[key]) ? pre[key].join(", ") : pre[key];
    editor.set((pre.voor ?? "") + sign + (pre.text ?? ""), pre.html); // voor: een voorstel van de assistent (voorstel.js)
    signed = sign; form.elements.from.value = van ? `${from} ${van}` : String(from);
    showCopies(!!(form.elements.cc.value || form.elements.bcc.value));
    summary(); say(""); dialog.showModal(); form.scrollTop = 0;
    if (phoneScreen()) metTerugknop(dialog); // schermvullend, dus de terugknop van de telefoon sluit het
    if (!pre.draftId) form.elements.text.setSelectionRange(0, 0);
    if (split(form.elements.to.value).length) editor.focus(!pre.draftId); else form.elements.to.focus();
    ++opened; fetching = Promise.resolve(); if (pre.forward?.length) haalOp(pre.forward);
    if (pre.voor) form.dispatchEvent(new Event("input")); // meteen een concept: dan ben je het niet kwijt
  }
  const controls = document.createElement("div"); controls.className = "side-tools"; controls.innerHTML = `<button class="ghost" data-kind="drafts">${icoon("schrijf")}Concepten</button><button class="ghost" data-kind="outbox">${icoon("verzonden")}Postvak uit</button><button class="ghost" data-kind="rules">${icoon("regels")}Mailregels</button><button class="ghost" data-kind="nieuws">${icoon("mail")}Nieuwsbrieven</button><button class="ghost" data-kind="wegwerp">${icoon("label")}Wegwerpadressen</button><small id="mailToolStatus" role="status"></small>`; $("#compose").after(controls);
  controls.onclick = (e) => { const kind = e.target.closest("[data-kind]")?.dataset.kind; if (kind === "nieuws") return nieuwsbrieven().open(); if (kind === "wegwerp") return wegwerp().open(); if (kind) render(kind); };
  return { open };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createMailTools({ ...c, reload: c.reloadMail, signature: delen.gemak.signature, bedrijf: delen.gemak.bedrijf, pickTime: delen.gemak.pickTime, comesBack: delen.gemak.comesBack, labels: delen.labels, postvakken: delen.postvakken, omgevingen: () => delen.omgevingen, nakijken: () => delen.nakijken, nieuwsbrieven: () => delen.nieuwsbrieven, wegwerp: () => delen.wegwerp, bijlagen: () => delen.bijlagen, gedrag: () => delen.mailgedrag }) };
