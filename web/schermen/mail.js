/** Mail: mappen, de lijst en een bericht lezen. */
import { icoon } from "/shared/iconen.js";
import { metToetsen } from "/shared/lijsttoetsen.js";
import { phoneScreen } from "../features/fold.js";
import { melding } from "../features/melding.js";
import { veegbaar } from "../features/vegen.js";
import { loadCalendar } from "./agenda.js";
import { $, $$, api, esc, fmtDate, fmtFull } from "./basis.js";
import { features } from "./onderdelen.js";
import { loaded } from "./tabs.js";

const FOLDERS = { inbox: ["inbox", "Inbox"], sent: ["verzonden", "Verzonden"], archive: ["archief", "Archief"], drafts: ["schrijf", "Concepten"], spam: ["spam", "Spam"], trash: ["prullenbak", "Prullenbak"] };
const folderName = (f) => (FOLDERS[f] ? icoon(FOLDERS[f][0]) + FOLDERS[f][1] : esc(f));
/** Haalt de opmaak ergens iets van internet? Alleen dan valt er iets te laden. */
const VAN_BUITEN = /(?:src|srcset|background)\s*=\s*["']?\s*(?:https?:)?\/\/|url\(\s*["']?\s*(?:https?:)?\/\//i;
/** Rondje met de eerste letter; dezelfde afzender krijgt altijd dezelfde tint. */
export const avatar = (name) => { const t = String(name || "?").replace(/^[^\p{L}\p{N}]+/u, "") || "?"; return `<span class="ava" style="--tint:${[...t].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 360, 7)}" aria-hidden="true">${esc([...t][0].toUpperCase())}</span>`; };
export const mail = { folder: "inbox", label: null, q: "", items: [], current: null };

export async function loadFolders() {
  const postvak = features.postvakken.huidig(), vraag = api("/api/mail/folders"); features.postvakken.ververs(); // ook als je er niet meer bij mag
  const { folders: mappen, labels, snoozed = 0 } = await vraag;
  // Wat je hier zelf schrijft staat achter de knop Concepten bovenaan. Deze map is voor concepten uit een mailprogramma: zonder die staat er maar één Concepten.
  const folders = mappen.filter((f) => f.folder !== "drafts" || f.total || mail.folder === "drafts");
  if (postvak !== features.postvakken.huidig()) return; // intussen een ander postvak gekozen
  $("#folders").innerHTML = folders.map((f) =>
    `<li data-folder="${f.folder}" class="${!mail.label && !mail.q && mail.folder === f.folder ? "active" : ""}">${folderName(f.folder)}<span class="count">${f.unread || ""}</span></li>`).join("") +
    (snoozed || mail.folder === "snoozed" ? `<li data-folder="snoozed" class="${!mail.label && !mail.q && mail.folder === "snoozed" ? "active" : ""}">${icoon("klok")}Later<span class="count">${snoozed || ""}</span></li>` : "") +
    `<li data-starred="1" class="${mail.folder === "starred" ? "active" : ""}">${icoon("ster")}Met ster</li>`;
  // Op de telefoon: dezelfde mappen als kleine icoontjes in een smalle balk links van de lijst.
  const strook = [...folders.map((f) => ({ map: f.folder, teken: FOLDERS[f.folder]?.[0] ?? "label", naam: FOLDERS[f.folder]?.[1] ?? f.folder, aantal: f.unread })),
    ...(snoozed || mail.folder === "snoozed" ? [{ map: "snoozed", teken: "klok", naam: "Later", aantal: snoozed }] : []), { map: "starred", teken: "ster", naam: "Met ster" }];
  $("#mapStrook").innerHTML = strook.map(({ map, teken, naam, aantal }) => {
    const aan = !mail.label && !mail.q && mail.folder === map;
    return `<button type="button" class="ghost" ${map === "starred" ? 'data-starred="1"' : `data-folder="${esc(map)}"`} ${aan ? 'aria-current="true"' : ""} title="${esc(naam)}" aria-label="${esc(naam)}${aantal ? `, ${Number(aantal)}` : ""}">${icoon(teken)}${aantal ? "<i></i>" : ""}</button>`;
  }).join("");
  $("#labels").innerHTML = labels.map((l) => `<li data-label="${esc(l)}" class="${mail.label === l ? "active" : ""}">${icoon("label")}${esc(l)}</li>`).join("") || `<li class="muted">Geen</li>`;
  wijsMap();
}

/** Wijst de map aan waar je in zit, meteen bij de tik; de aantallen komen daarna. */
function wijsMap() {
  for (const el of $$("#folders li, #labels li, #mapStrook button")) {
    const { label, starred, folder } = el.dataset, hier = !mail.q && (label ? label === mail.label : !mail.label && mail.folder === (starred ? "starred" : folder));
    if (el.matches("li")) el.classList.toggle("active", hier); if (hier) el.setAttribute("aria-current", "true"); else el.removeAttribute("aria-current");
  }
}
/** De filters van de lijst die je nu ziet, als adres. */
function mailVraag(limit) {
  const p = new URLSearchParams({ limit: String(limit) });
  if (mail.q) p.set("q", mail.q);
  else if (mail.label) p.set("label", mail.label);
  else if (mail.folder === "starred") p.set("starred", "1");
  else p.set("folder", mail.folder);
  return features.postteam.vraag(p);
}
let mailBeurt = 0, getekend = "";
export async function loadMessages(append = false) {
  const beurt = ++mailBeurt, per = features.mailgedrag.aantal(), p = mailVraag(per);
  if (append && mail.items.length) { p.set("before", mail.items.at(-1).date); p.set("beforeId", mail.items.at(-1).id); }
  const postvak = features.postvakken.huidig(), lijst = `${postvak} ${features.omgevingen.open()?.id ?? ""} ${mailVraag(0)}`; let rows;
  try { rows = await api("/api/mail/messages?" + p); }
  catch (err) {
    // Een andere map die niet komt: de berichten van de vorige map horen daar niet te blijven staan.
    if (beurt === mailBeurt && !append && lijst !== getekend) { mail.items = []; getekend = ""; $("#moreMail").hidden = true; $("#messages").innerHTML = `<li class="muted">${esc(err.message)}</li>`; }
    throw err;
  }
  if (postvak !== features.postvakken.huidig() || beurt !== mailBeurt) return; // intussen een andere map gekozen
  getekend = lijst;
  features.postvakken.onthoud(rows);
  const vanaf = append ? mail.items.length : 0; mail.items = append ? mail.items.concat(rows) : rows;
  $("#moreMail").hidden = rows.length < per;
  drawMessages(vanaf);
}
/** Stil bijwerken: wat je al had geladen en je plek in de lijst blijven. false = er kwam iets tussen, straks nog eens. */
export async function verversMail() {
  const beurt = mailBeurt, oud = mail.items, aantal = Math.min(200, Math.max(features.mailgedrag.aantal(), oud.length)), postvak = features.postvakken.huidig();
  const [rows] = await Promise.all([api("/api/mail/messages?" + mailVraag(aantal)), loadFolders()]);
  if (beurt !== mailBeurt || oud !== mail.items || postvak !== features.postvakken.huidig()) return false;
  features.postvakken.onthoud(rows);
  if (oud.length > aantal && rows.length) mail.items = rows.concat(oud.filter((m) => { const l = rows.at(-1); return m.date < l.date || m.date === l.date && m.id < l.id; })); // verder terug dan de cloud in één keer geeft
  else { mail.items = rows; $("#moreMail").hidden = rows.length < aantal; }
  drawMessages();
}

/** Alle berichten tekenen; met `vanaf` alleen wat er onderaan bij komt. */
export function drawMessages(vanaf = 0) {
  const who = (m) => (mail.folder === "sent" ? JSON.parse(m.to_addrs || "[]").map((a) => a.name || a.address).join(", ") : m.from_name || m.from_addr);
  const nieuw = mail.items.slice(vanaf), koppen = features.mailgedrag.koppen(mail, nieuw, mail.items[vanaf - 1]);
  const html = nieuw.map((m, i) => `
    <li data-id="${m.id}"${koppen[i] ? ` data-kop="${esc(koppen[i])}"` : ""} class="${m.is_read ? "" : "unread"} ${mail.current === m.id ? "active" : ""} ${features.selectie.has(m.id) ? "gekozen" : ""}">
      ${features.selectie.has(m.id) ? `<span class="ava" aria-hidden="true">${icoon("vink")}</span>` : avatar(who(m))}${features.selectie.has(m.id) ? `<span class="sr">Gekozen, </span>` : ""}${m.is_read ? "" : `<span class="sr">Ongelezen, </span>`}<span class="from">${esc(who(m))}</span>
      <span class="date">${m.is_starred ? icoon("ster", "klein vol ster") : ""}${m.attachment_count ? icoon("bijlage", "klein") : ""}${m.snoozed_until ? `${icoon("klok", "klein")}${features.gemak.comesBack(m.snoozed_until)}` : m.returned ? `${icoon("klok", "klein")}Terug` : fmtDate(m.date)}</span>
      <span class="subj">${m.omgeving ? features.omgevingen.stipVan(m.omgeving) : features.omgevingen.stip("postvak", m.postvak)}${features.postvakken.merk(m)}${features.postteam.merk(m)}${esc(m.subject)}</span><span class="snip">${esc(m.snippet)}</span>
    </li>`).join("");
  if (vanaf) $("#messages").insertAdjacentHTML("beforeend", html); else $("#messages").innerHTML = html || `<li class="muted">Geen berichten</li>`;
  if (!mail.items.length) features.mailstart.leeg($("#messages"), mail);
  const inbox = mail.folder === "inbox" && !mail.q && !mail.label; features.selectie.bar(); features.bouwstenen.berichten({ inbox, items: mail.items }); features.opbouw.berichten({ inbox });
}

const VERPLAATST = { archive: "Gearchiveerd.", trash: "Naar de prullenbak.", inbox: "Terug in je inbox." };
/** Verplaatst een bericht en geeft terug hoe je dat ongedaan maakt (ook als het nog zou terugkomen op een later moment). */
async function verplaats(m, naar) {
  const van = m.folder, later = m.snoozed_until, zet = (folder) => api("/api/mail/messages/" + m.id, { method: "PATCH", body: { folder } });
  await zet(naar);
  return async () => { await zet(van); if (later > Date.now()) await api(`/api/mail/messages/${m.id}/snooze`, { method: "POST", body: { until: later } }); };
}
/** De mappen en Vandaag bijwerken; met `lijst` ook de berichten. */
export const mailGewijzigd = (lijst) => { if (loaded.mail) { loadFolders().catch(() => {}); if (lijst) loadMessages().catch(() => {}); } return features.vandaag.refresh(); };
/** Een bericht dat je opzij veegt: het gaat meteen uit de lijst, zonder dat je je plek kwijtraakt. */
async function veeg(m, naar) {
  const lijst = mail.items, plek = lijst.findIndex((x) => x.id === m.id), oud = lijst[plek];
  const uitLijst = plek >= 0 && (naar === "trash" || (!mail.q && !mail.label && mail.folder !== "starred"));
  const terug = () => { if (!oud) return; if (mail.items !== lijst) return loadMessages(); if (uitLijst) lijst.splice(plek, 0, oud); else oud.folder = m.folder; drawMessages(); };
  m = { ...m };
  if (uitLijst) lijst.splice(plek, 1); else if (oud) oud.folder = naar;
  if (oud) drawMessages();
  if (mail.current === m.id && uitLijst) sluitBericht();
  try {
    const undo = await verplaats(m, naar);
    melding(VERPLAATST[naar], async () => { await undo(); await terug(); mailGewijzigd(); });
    await mailGewijzigd(uitLijst && lijst.length < 12 && !$("#moreMail").hidden);
  } catch (err) { melding(err.message); await terug(); await features.vandaag.refresh(); }
}
export function veegMail(m) {
  return {
    rechts: features.mailgedrag.veeg("rechts", m, veeg), links: features.mailgedrag.veeg("links", m, veeg),
  };
}
/** Opende je het bericht met een toets, dan gaat een schermlezer meteen verder bij het onderwerp. Met Escape sta je weer in de lijst. */
function metToets(e) { if (e.detail === 0) naarOnderwerp(); }
function naarOnderwerp() { const kop = $("#reader > h2"); if (!kop) return; kop.tabIndex = -1; kop.focus({ preventScroll: true }); }
/** Het bericht waar je met een toets iets mee doet: waar je in de lijst op staat, en anders wat er open is. */
const bijToets = () => Number(document.activeElement?.closest?.("#messages li[data-id]")?.dataset.id) || mail.current;
/** Het volgende (1) of vorige (-1) bericht openen. */
export async function stapBericht(n) {
  const i = mail.items.findIndex((m) => m.id === bijToets()), m = mail.items[i < 0 ? 0 : i + n]; if (!m) return;
  const lezend = $("#reader").contains(document.activeElement); if ($("#messages").contains(document.activeElement)) berichten.naar(m.id);
  $(`#messages li[data-id="${m.id}"]`)?.scrollIntoView({ block: "nearest" }); await openMessage(m.id); if (lezend) naarOnderwerp();
}
/** Wat de knop `act` boven een bericht doet. Koos je er een paar, dan gaat het om die. */
export async function doeMetToets(act) {
  const gekozen = $(`#selectieBalk:not([hidden]) [data-doe="${act === "delete" ? "trash" : act}"]:not(:disabled)`); if (gekozen) return gekozen.click();
  const id = bijToets(), m = mail.items.find((x) => x.id === id); if (!id) return;
  if (id !== mail.current) { if (m && act === "archive") return veeg(m, "archive"); if (m && act === "delete" && m.folder !== "trash") return veeg(m, "trash"); await openMessage(id); }
  $(`#reader [data-act="${act}"]`)?.click();
}
export const kiesMetToets = () => { const id = bijToets(); if (id) features.selectie.toggle(id); };
export function naarLijst() { if (mail.current) $("#reader [data-act=back]")?.click(); berichten?.naar(mail.current ?? mail.items[0]?.id); }
let leesBeurt = 0, berichten = null;
export function sluitBericht() {
  mail.current = null; leesBeurt++;
  const r = $("#reader"); r.className = "reader empty"; r.innerHTML = `<p class="muted">${icoon("mail")}Selecteer een bericht</p>`;
  $("#tab-mail").classList.remove("reading");
}

export async function openMessage(id, opmaak = false) {
  const beurt = ++leesBeurt, vorige = mail.current, wijsAan = () => $$("#messages li").forEach((li) => { const hier = Number(li.dataset.id) === mail.current; li.classList.toggle("active", hier); if (hier) li.setAttribute("aria-current", "true"); else li.removeAttribute("aria-current"); });
  mail.current = id; wijsAan(); // meteen: bij een trage verbinding zie je dat je tik aankwam
  let m; try { m = Object.assign(await api("/api/mail/messages/" + id), { opmaak }); } catch (err) { if (beurt === leesBeurt) { mail.current = vorige; wijsAan(); } throw err; }
  if (beurt !== leesBeurt) return; // intussen op een ander bericht getikt
  features.postvakken.onthoud([m]);
  $("#tab-mail").classList.add("reading");
  features.mailgedrag.open(m);
  const to = JSON.parse(m.to_addrs || "[]").map((a) => a.name ? `${esc(a.name)} &lt;${esc(a.address)}&gt;` : esc(a.address)).join(", ");
  const r = $("#reader");
  r.classList.remove("empty");
  r.innerHTML = `
    <div class="actions">
      <button class="ghost back" data-act="back">${icoon("links")}Terug</button>
      ${features.mailgedrag.volgorde(`<button class="ghost" data-act="reply">${icoon("antwoord")}Beantwoorden</button>`, m.has_others ? `<button class="ghost" data-act="replyAll" title="Allen beantwoorden" aria-label="Allen beantwoorden">${icoon("allen")}Allen</button>` : "")}
      <button class="ghost" data-act="forward">${icoon("doorsturen")}Doorsturen</button>
      <button class="ghost" data-act="archive" title="Archiveren" aria-label="Archiveren">${icoon("archief")}</button>
      ${m.snoozed_until ? "" : ["inbox", "archive"].includes(m.folder) ? `<button class="ghost" data-act="later" title="Later terugzien" aria-label="Later terugzien">${icoon("klok")}</button>` : ""}
      <button class="ghost" data-act="star" title="Ster" aria-label="${m.is_starred ? "Ster weghalen" : "Ster geven"}">${icoon("ster", m.is_starred ? "vol ster" : "")}</button>
      ${features.mailgedrag.knop(m)}${features.tickets.mailknop(m)}
      ${m.folder === "trash" && features.postvakken.vanAnder(m.postvak) ? "" : `<button class="ghost danger" data-act="delete" title="Verwijderen" aria-label="Verwijderen">${icoon("prullenbak")}${m.folder === "trash" ? "Definitief" : ""}</button>`}
      ${m.folder === "spam" ? `<button class="ghost" data-act="notspam" title="Geen spam" aria-label="Geen spam">${icoon("inbox")}Geen spam</button>` : m.folder === "trash" ? `<button class="ghost" data-act="inbox" title="Naar inbox" aria-label="Naar inbox">${icoon("inbox")}Naar inbox</button>` : m.folder === "inbox" || m.folder === "archive" ? `<button class="ghost" data-act="spam" title="Spam" aria-label="Spam">${icoon("spam")}</button>` : ""}
    </div>
    ${(() => { const d = (() => { try { return JSON.parse(m.security?.details || "[]"); } catch { return []; } })().filter((t) => /^Afzender/.test(t)); return d.length ? `<p class="muted"><small>${esc(d[0])}</small></p>` : ""; })()}
    ${m.snoozed_until ? `<p class="note">Komt terug: ${esc(features.gemak.comesBack(m.snoozed_until))}. <button type="button" class="link" data-act="nu">Nu terug in inbox</button></p>` : ""}
    ${features.spam.regel(m, features.mailgedrag.alsTekst(m))}
    ${features.nieuwsbrieven.regel(m)}
    <h2>${esc(m.subject)}</h2>
    ${features.postteam.plek(m)}
    ${features.mailideeen.plek()}
    <div class="chips labels">${JSON.parse(m.labels || "[]").map((l) => `<button type="button" data-weg="${esc(l)}" aria-label="Label ${esc(l)} weghalen">${icoon("label", "klein")} ${esc(l)} ×</button>`).join("")}<button type="button" data-act="label">+ Label</button>${features.verplaatsen.chip(m)}${features.voorstel.knop(m)}${features.samenvatten.knop()}</div>
    ${features.lezen.kort(m, avatar(m.from_name || m.from_addr), fmtDate(m.date), features.voorstel.klein(m))}
    <div class="meta">${avatar(m.from_name || m.from_addr)}<div><b>${esc(m.from_name || "")}</b> &lt;${esc(m.from_addr)}&gt;<br>Aan: ${to}<br>${fmtFull(m.date)}${features.postvakken.meer() && m.postvak !== features.postvakken.eigen() ? ` in ${esc(features.postvakken.naam(m.postvak))}` : ""}${features.wegwerp.regel(m)}${features.nieuwsbrieven.knop(m)}${features.spam.knop(m)}${features.afdrukken.knop()}</div></div>
    ${m.thread.length > 1 ? `<div class="thread">${m.thread.map((t) => `<div data-id="${t.id}" ${t.id === m.id ? 'class="cur" aria-current="true"' : ""}>${fmtDate(t.date)} · ${esc(t.from_name || t.from_addr)}${t.sent_by ? ` (verstuurd door ${esc(t.sent_by)})` : ""}</div>`).join("")}</div>` : ""}
    ${features.bijlagen.rij(m)}
    <div id="inviteCard">${features.gemak.card(m.invite)}</div>
    ${features.mailgedrag.alsTekst(m) ? `<p class="muted"><small><a href="#" id="metOpmaak">Met opmaak tonen</a></small></p>` : ""}
    ${m.body_html && !features.mailgedrag.alsTekst(m)
      ? `${VAN_BUITEN.test(m.body_html) ? `<p class="muted" id="imgNote"><small>Externe afbeeldingen zijn geblokkeerd. <a href="#" id="loadImgs">Toch laden</a></small></p>` : ""}<iframe sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer"></iframe>`
      : `<pre>${esc(m.body_text)}</pre>`}`;

  features.opbouw.bericht(m); void features.postteam.vul(m); void features.mailideeen.vul(m);
  $("#metOpmaak")?.addEventListener("click", (e) => { e.preventDefault(); openMessage(m.id, true); });
  if (m.body_html && !features.mailgedrag.alsTekst(m)) {
    const frame = $("iframe", r);
    const render = (allowImgs) => {
      const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: ${allowImgs ? "https: http:" : ""}; font-src data:">`;
      frame.srcdoc = `<!doctype html><html><head>${csp}<base target="_blank"><style>body{font-family:system-ui,sans-serif;margin:12px;color:#111}</style></head><body>${features.spam.inhoud(m)}</body></html>`;
      frame.onload = () => { frame.style.height = Math.max(phoneScreen() ? 120 : 400, frame.contentDocument?.body?.scrollHeight + 40 || 600) + "px"; };
    };
    const meteen = features.mailgedrag.toonAfbeeldingen(m); render(meteen); if (meteen) $("#imgNote")?.remove();
    else if ($("#loadImgs")) $("#loadImgs").onclick = (e) => { e.preventDefault(); render(true); $("#imgNote").remove(); };
  }

  if ($(".thread", r)) metToetsen($(".thread", r), "div");
  $$(".thread div", r).forEach((d) => (d.onclick = (e) => openMessage(Number(d.dataset.id)).then(() => metToets(e))));
  $("#inviteCard").onclick = async (e) => {
    const b = e.target.closest("[data-invite]"); if (!b) return;
    const box = $("#inviteCard"); $$("button", box).forEach((x) => (x.disabled = true));
    try {
      const note = await features.gemak.answer(m.id, b.dataset.invite), next = await api("/api/mail/messages/" + m.id);
      if (loaded.agenda) loadCalendar().catch(() => {});
      if (box.isConnected) box.innerHTML = features.gemak.card(next.invite, note);
    } catch (err) { $$("button", box).forEach((x) => (x.disabled = false)); $(".error", box).textContent = err.message; }
  };
  r.onclick = async (e) => {
    if (features.bijlagen.tik(e, m) || features.voorstel.tik(e, m) || features.samenvatten.tik(e, m) || features.afdrukken.tik(e, m, fmtFull)) return;
    if (await features.spam.tik(e, m, () => sluitBericht(), () => openMessage(m.id)) || await features.nieuwsbrieven.tik(e, m, () => sluitBericht(), () => openMessage(m.id)) || await features.wegwerp.tik(e, () => openMessage(m.id))) return;
    const weg = e.target.closest("[data-weg]")?.dataset.weg;
    if (weg !== undefined) { await features.postvakken.bulk([m.id], { removeLabel: weg }); loadFolders(); return openMessage(m.id); }
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    if (act === "label") { if (await features.labels.pick([m.id])) openMessage(m.id); return; }
    if (act === "back" && mail.vanZoeken) { $("#tab-mail").classList.remove("reading"); return history.back(); }
    if (act === "back") { $("#tab-mail").classList.remove("reading"); return; }
    if (act === "reply" || act === "replyAll") return beantwoord(m, act);
    if (act === "forward") return openCompose({ subject: "Fwd: " + m.subject, text: `\n\n---------- Doorgestuurd bericht ----------\nVan: ${m.from_name} <${m.from_addr}>\nDatum: ${fmtFull(m.date)}\nOnderwerp: ${m.subject}\n\n${m.body_text || ""}`, forward: m.attachments, postvak: m.postvak });
    if (act === "star") { await api("/api/mail/messages/" + m.id, { method: "PATCH", body: { is_starred: !m.is_starred } }); return openMessage(m.id); }
    if (act === "ticket") return features.tickets.vanMail(m);
    if (act === "omgeving") return features.verplaatsen.mail([m]);
    if (act === "read") return features.mailgedrag.zetGelezen(m);
    if (act === "later" && !(await features.gemak.snooze(m.id))) return;
    if (act === "nu") await api(`/api/mail/messages/${m.id}/snooze`, { method: "POST", body: { until: null } });
    if (act === "unread") await api("/api/mail/messages/" + m.id, { method: "PATCH", body: { is_read: false } });
    const naar = act === "delete" && m.folder !== "trash" ? "trash" : { archive: "archive", inbox: "inbox" }[act];
    if (naar && naar !== m.folder) { const undo = await verplaats(m, naar); melding(VERPLAATST[naar], async () => { await undo(); mailGewijzigd(true); }); }
    if (act === "spam" || act === "notspam") await api(`/api/mail/messages/${m.id}/spam`, { method: "POST", body: { spam: act === "spam" } });
    if (act === "delete" && m.folder === "trash") { if (!confirm("Definitief verwijderen?")) return; await api("/api/mail/messages/" + m.id, { method: "DELETE" }); }
    const volgende = act === "unread" || mail.vanZoeken ? null : features.mailgedrag.volgende(m.id);
    if (volgende) await openMessage(volgende); else sluitBericht();
    loadMessages(); loadFolders();
  };
  return m;
}

/** Het opstelvenster met een antwoord; `voor` is tekst die er al boven staat. */
export async function beantwoord(m, act, voor) {
  const wie = await api(`/api/mail/messages/${m.id}/recipients`).catch((err) => { if (act === "replyAll") melding(err.message); return act === "reply" ? { reply: [m.from_addr] } : null; });
  if (!wie) return;
  return openCompose({ ...(act === "reply" ? { to: wie.reply } : wie.all), voor, subject: /^re:/i.test(m.subject) ? m.subject : "Re: " + m.subject, text: features.mailgedrag.is("citaat", "nee") ? "" : `\n\nOp ${fmtFull(m.date)} schreef ${m.from_name || m.from_addr}:\n` + (m.body_text || "").split("\n").map((l) => "> " + l).join("\n"), replyToId: m.id, postvak: m.postvak, van: features.postvakken.binnenOp(m) });
}

function openCompose(pre = {}) { return features.mail.open(pre); }

export const sluitMappen = () => $(".side").classList.remove("open");
export function initMail() {
  const menu = document.createElement("button");
  menu.className = "ghost back icoonknop"; menu.type = "button"; menu.innerHTML = icoon("meer"); menu.setAttribute("aria-label", "Mappen");
  const side = $(".side"), achter = document.createElement("div"); achter.className = "side-achter"; side.after(achter);
  const klapIn = sluitMappen;
  // Op de telefoon heeft het menu drie standen: verborgen, een smalle balk met icoontjes, en helemaal open. Verborgen of smal blijft onthouden.
  const tab = $("#tab-mail"), verberg = (dicht) => { tab.classList.toggle("strook-dicht", dicht); try { localStorage.setItem("mail-menu", dicht ? "dicht" : "smal"); } catch { /* zonder opslag onthouden we het niet */ } };
  try { tab.classList.toggle("strook-dicht", localStorage.getItem("mail-menu") === "dicht"); } catch { /* dan gewoon smal */ }
  menu.onclick = () => { if (tab.classList.contains("strook-dicht")) verberg(false); else side.classList.toggle("open"); };
  $("#strookDicht").onclick = () => { verberg(true); menu.focus(); };
  // Een tik op de open ruimte, naast het menu of in het lege deel ervan, klapt het menu in.
  achter.onclick = klapIn; side.onclick = (e) => { if (e.target === side) klapIn(); };
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("dialog[open]")) klapIn(); });
  $("#mailSearch").style.display = "flex"; $("#mailSearch").prepend(menu);

  $("#folders").onclick = $("#labels").onclick = $("#mapStrook").onclick = (e) => {
    const li = e.target.closest("li, button"); if (!li) return;
    mail.q = ""; $("#mailQ").value = "";
    mail.label = li.dataset.label ?? null;
    mail.folder = li.dataset.starred ? "starred" : li.dataset.folder ?? mail.folder;
    klapIn(); wijsMap();
    loadFolders(); loadMessages();
  };
  // Tik op het rondje om te kiezen; is er iets gekozen, dan kiest een tik op de rest van de regel ook.
  $("#messages").onclick = (e) => { const li = e.target.closest("li[data-id]"); if (!li) return; const id = Number(li.dataset.id); if (features.selectie.on() || e.target.closest(".ava")) features.selectie.toggle(id); else openMessage(id).then(() => metToets(e)); };
  berichten = metToetsen($("#messages"), "li[data-id]"); for (const l of ["#folders", "#labels"]) metToetsen($(l), "li:not(.muted)", { sleutel: (el) => el.dataset.label ?? el.dataset.folder ?? "ster" });
  $("#kiesMail").onclick = () => features.selectie.start();
  $("#labelsBeheer").onclick = () => features.labels.manage();
  veegbaar($("#messages"), "li[data-id]", (li) => { const m = mail.items.find((x) => x.id === Number(li.dataset.id)); return m && veegMail(m); });
  $("#mailSearch").onsubmit = (e) => { e.preventDefault(); mail.q = $("#mailQ").value.trim(); loadFolders(); loadMessages(); };
  $("#moreMail").onclick = () => loadMessages(true);
  $("#composeFab").onclick = () => openCompose();
  $("#compose").onclick = () => { klapIn(); openCompose(); };
  features.gemak.start(); features.mailgedrag.start();
  loadFolders(); loadMessages();
}
