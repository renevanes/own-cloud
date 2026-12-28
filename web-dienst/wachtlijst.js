/** De wachtlijst: wie klant wil worden, wie je toelaat, en het bericht dat daarbij hoort. */
import { $, busy, confirmDlg, day, esc, formDlg, me, root, toast } from "./basis.js";
import { icoon } from "./iconen.js";
import { counts, renderNav, rerender } from "./navigatie.js";
import { api } from "./sessie.js";

const VOOR = { mezelf: "Voor zichzelf", gezin: "Voor een gezin", zelfstandig: "Voor werk als zelfstandige", bedrijf: "Voor een bedrijf of vereniging" };
const HOE = { beheerd: "Wij beheren", zelf: "Beheert zelf" };
const VIA = { web: "via de site", app: "via de app", beheer: "door jullie toegevoegd" };
const PAD = "/v1/admin/wachtlijst";
const eigenaar = () => me.staff.role === "eigenaar";
const kopieer = async (tekst) => { try { await navigator.clipboard.writeText(tekst); toast("Gekopieerd"); } catch { toast("Kopiëren lukt niet. Selecteer de tekst zelf.", true); } };

/** Wat er met iemand aan de hand is, in één woord. */
const merk = (r) => (r.klant ? `<span class="chip ok">Klant</span>` : r.stand === "toegelaten" ? (r.berichtAt ? `<span class="chip ok">Weet het</span>` : `<span class="chip warn">Nog geen bericht</span>`) : "");

export async function wachtlijst(id) {
  if (id) return inschrijving(id);
  const q = new URLSearchParams(location.hash.split("?")[1] ?? ""), stand = q.get("stand") ?? "wacht";
  const r = await api(`${PAD}?stand=${encodeURIComponent(stand)}&q=${encodeURIComponent(q.get("q") ?? "")}`), n = r.telling;
  counts.wachtlijst = n.wacht;
  renderNav("wachtlijst");
  const tabs = [["wacht", "Wacht"], ["toegelaten", "Toegelaten"], ["afgewezen", "Afgewezen"]];
  const uitleg = r.wie === "iedereen" ? "Iedereen kan al bestellen. De wachtlijst is niet meer nodig."
    : r.wie === "wachtlijst" ? "Wie je toelaat, kan meteen bestellen en betalen. De rest wacht nog."
    : "Bestellen is nog dicht. Je kunt mensen al toelaten; ze kunnen bestellen zodra je het opent voor de wachtlijst.";
  root.innerHTML = `<h1>Wachtlijst</h1><p class="lead">${uitleg}${eigenaar() && r.wie !== "iedereen" ? ` <a class="link" href="#/gereed">Wie mag bestellen</a>` : ""}</p>
    <div class="actions" style="margin-bottom:14px"><button class="btn primary" id="nodig">Iemand uitnodigen</button></div>
    <nav class="tabs" aria-label="Filter">${tabs.map(([k, l]) => `<a href="#/wachtlijst?stand=${k}"${k === r.stand ? ' aria-current="page"' : ""}>${l} ${n[k]}</a>`).join("")}</nav>
    <ul class="list">${r.rijen.map((x) => `<li><a href="#/wachtlijst/${esc(x.id)}"><span class="title">${esc(x.naam)}</span><span class="sub">${esc(x.email)}<br>${HOE[x.hoe]} · ${day(x.sinds)}${x.bundel ? ` · ${esc(x.bundel)}` : ""}</span><span class="end">${merk(x)}</span></a></li>`).join("")
      || `<li class="empty">${r.stand === "wacht" ? "Er wacht niemand." : "Nog niemand."}</li>`}</ul>
    ${r.stand === "wacht" && n.wacht ? `<div class="actions"><button class="btn" id="eersten">De eersten toelaten</button></div>` : ""}
    ${eigenaar() ? instelling(r) : ""}`;
  const e = $("#eersten");
  if (e) e.onclick = async () => {
    const v = await formDlg("Hoeveel mensen laat je toe?", "Wie het langst wacht, is het eerst aan de beurt.", `<label>Aantal<input name="n" type="number" min="1" max="${Math.min(n.wacht, 500)}" value="${Math.min(n.wacht, 5)}" required></label>`, "Toelaten");
    if (v) busy(e, async () => { const u = await api(`${PAD}/toelaten`, { body: { eerste: Number(v.n) } }); toast(u.aantal === 1 ? "1 persoon toegelaten" : `${u.aantal} mensen toegelaten`); rerender(); });
  };
  $("#nodig").onclick = async (ev) => {
    const v = await formDlg("Iemand uitnodigen", "Daarna krijg je het bericht dat je kunt sturen. Vraag eerst of je iemands gegevens mag invullen.", `<label>Naam<input name="naam" required maxlength="100"></label><label>E-mailadres<input name="email" type="email" required maxlength="254"></label>
      <label>Beheer<select name="hoe"><option value="beheerd">${HOE.beheerd}</option><option value="zelf">${HOE.zelf}</option></select></label>
      <label>Taal<select name="taal"><option value="nl">Nederlands</option><option value="en">Engels</option></select></label>
      <label class="check"><input type="checkbox" name="toelaten" checked> Meteen aan de beurt</label>`, "Verder");
    if (v) busy(ev.target, async () => {
      const u = await api(PAD, { body: { ...v, toelaten: !!v.toelaten } });
      if (v.toelaten) location.hash = `#/wachtlijst/${u.id}`; else { toast("Staat op de lijst"); rerender(); }
    });
  };
  const f = $("#inst");
  if (f) f.onsubmit = (ev) => {
    ev.preventDefault();
    busy(ev.submitter, async () => { await api(`${PAD}/instelling`, { method: "PUT", body: { open: f.open.checked, mail: f.mail.checked, maanden: Number(f.maanden.value) } }); toast("Opgeslagen"); rerender(); });
  };
  const k = $("#kopie");
  if (k) k.onclick = () => kopieer(r.url);
}

/** Alleen voor de eigenaar: staat het formulier open, gaat er mail uit, en hoelang blijft iemand staan. */
function instelling(r) {
  const i = r.instelling, mist = [[r.eisen.bedrijf, "Je bedrijfsnaam bij de gegevens van je Dienst", ""], [r.eisen.contact, "Een e-mailadres voor vragen", "huisstijl"], [r.eisen.privacy, "Een privacyverklaring waar de wachtlijst in staat", "voorwaarden"]].filter(([ok]) => !ok);
  return `<h2>Instellingen van de wachtlijst</h2><form class="panel fields" id="inst">
    ${mist.length ? `<div class="note warn">Dit is nodig voordat je kunt openen: ${mist.map(([, t, p]) => (p ? `<a class="link" href="#/${p}">${t}</a>` : t)).join(", ")}.</div>` : ""}
    <label class="check"><input type="checkbox" name="open"${i.open ? " checked" : ""}${mist.length && !i.open ? " disabled" : ""}> Mensen kunnen zich inschrijven</label>
    ${r.open ? `<div class="row"><a class="link mono" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url)}</a><button type="button" class="btn small" id="kopie">Kopiëren</button></div>` : ""}
    <label class="check"><input type="checkbox" name="mail"${i.mail ? " checked" : ""}${r.mailKan || i.mail ? "" : " disabled"}> De Dienst mailt zelf</label>
    <p class="hint">${r.mailKan ? "Aan: wie zich inschrijft, bevestigt zijn adres met een mail, en wie je toelaat krijgt vanzelf bericht. Uit: er gaat geen mail en je stuurt het bericht zelf." : "Je Dienst kan nog geen mail versturen. Tot die tijd stuur je het bericht zelf."}</p>
    <label>Hoe lang iemand op de lijst blijft <small>(maanden)</small><input name="maanden" type="number" min="1" max="24" required value="${i.maanden}"></label>
    <p class="hint">Die tijd staat ook in het voorbeeld van je privacyverklaring. Wijzig je hem, publiceer die dan opnieuw.</p>
    <div class="row"><button class="btn primary">Opslaan</button></div></form>`;
}

async function inschrijving(id) {
  const r = await api(`${PAD}/${encodeURIComponent(id)}`), x = r.rij, wacht = x.stand === "wacht", toe = x.stand === "toegelaten";
  const feit = (k, v) => (v ? `<dt>${k}</dt><dd>${v}</dd>` : "");
  root.innerHTML = `<p><a class="link" href="#/wachtlijst?stand=${x.stand}">${icoon("links", "klein")} Wachtlijst</a></p><h1>${esc(x.naam)}</h1>
    <div class="panel"><dl class="facts">${feit("E-mail", esc(x.email))}${feit("Adres klopt", x.bevestigd ? "Bevestigd" : "Nog niet bevestigd")}${feit("Beheer", `${HOE[x.hoe]}${x.klant ? "" : ` · <a class="link" role="button" href="#/wachtlijst/${esc(x.id)}" id="hoe">Wijzigen</a>`}`)}${feit("Waarvoor", VOOR[x.voor])}${feit("Pakket", esc(x.bundel))}${feit("Ingeschreven", `${day(x.sinds)}, ${VIA[x.via]}`)}${toe ? feit("Toegelaten", day(x.besluitAt)) : ""}${toe ? feit("Bericht", x.berichtAt ? day(x.berichtAt) : "Nog niet verstuurd") : ""}${x.klant ? feit("Klant", "Heeft besteld") : ""}</dl>
    ${x.tekst ? `<p style="white-space:pre-wrap;margin:0">${esc(x.tekst)}</p>` : ""}</div>
    <div class="actions">${toe ? "" : `<button class="btn primary" data-doe="toelaten">Toelaten</button>`}${wacht ? `<button class="btn" data-doe="afwijzen">Afwijzen</button>` : `<button class="btn" data-doe="terug">Terug op de lijst</button>`}<button class="btn danger" data-doe="weg">Wissen</button></div>
    ${toe ? `<h2>Bericht dat je aan de beurt bent</h2><div class="panel fields"><p class="hint">${!r.kanBestellen ? "Bestellen is nog dicht. Stuur dit pas als je het hebt geopend voor de wachtlijst." : r.mailGaat ? "De Dienst stuurt dit vanzelf." : "De Dienst mailt niet. Stuur dit zelf en geef dan aan dat het gedaan is."}</p>
      <textarea id="tekst" readonly rows="3" aria-label="Tekst">${esc(r.bericht.tekst)}</textarea>
      <div class="row"><button class="btn small" id="kopie">Kopiëren</button><a class="btn small" href="mailto:${encodeURIComponent(x.email)}?subject=${encodeURIComponent(r.bericht.onderwerp)}&body=${encodeURIComponent(r.bericht.tekst)}">Openen in je mail</a>
      ${r.mailGaat && r.kanBestellen ? `<button class="btn" id="mail">${x.berichtAt ? "Nog een keer mailen" : "Nu mailen"}</button>` : ""}${x.berichtAt ? "" : `<button class="btn primary" id="gedaan">Ik heb het verstuurd</button>`}</div></div>` : ""}`;
  const pad = `${PAD}/${encodeURIComponent(id)}`, terug = () => { location.hash = `#/wachtlijst?stand=${x.stand}`; };
  const doe = {
    toelaten: async (b) => { await busy(b, async () => { await api(`${PAD}/toelaten`, { body: { ids: [id] } }); toast("Toegelaten"); rerender(); }); },
    afwijzen: async (b) => { if (await confirmDlg("Deze persoon afwijzen?", "Er gaat geen bericht uit. Na 30 dagen worden de gegevens gewist.", "Afwijzen")) await busy(b, async () => { await api(`${pad}/afwijzen`, { body: {} }); terug(); }); },
    terug: async (b) => { await busy(b, async () => { await api(`${pad}/terug`, { body: {} }); toast("Staat weer op de lijst"); rerender(); }); },
    weg: async (b) => { if (await confirmDlg("Deze inschrijving wissen?", x.klant ? "De bestelling en de cloud blijven gewoon bestaan." : "De gegevens zijn dan echt weg. Inschrijven kan daarna opnieuw.", "Wissen", true)) await busy(b, async () => { await api(pad, { method: "DELETE" }); toast("Gewist"); terug(); }); },
  };
  root.querySelectorAll("[data-doe]").forEach((b) => { b.onclick = () => doe[b.dataset.doe](b); });
  const h = $("#hoe");
  if (h) h.onclick = (e) => { e.preventDefault(); busy(null, async () => { await api(`${pad}/hoe`, { method: "PUT", body: { hoe: x.hoe === "beheerd" ? "zelf" : "beheerd" } }); toast("Opgeslagen"); rerender(); }); };
  const bericht = (b, body, klaar) => { if (b) b.onclick = () => busy(b, async () => { await api(`${pad}/bericht`, { body }); toast(klaar); rerender(); }); };
  bericht($("#gedaan"), { zelf: true }, "Genoteerd"); bericht($("#mail"), {}, "Gemaild");
  const k = $("#kopie");
  if (k) k.onclick = () => kopieer(r.bericht.tekst);
}
