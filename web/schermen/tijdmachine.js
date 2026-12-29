/** Terug naar hoe het eerder was. */
import { melding } from "../features/melding.js";
import { pakMoment } from "../shared/tijdmoment.js";
import { $, $$, api, esc, fmtDate, fmtFull, fmtSize, toInput } from "./basis.js";
import { features } from "./onderdelen.js";

let tmPreview = null;

export async function loadTimeMachine() {
  const info = await api("/api/timemachine");
  const body = $("#tmBody");
  if (!info.available) { body.innerHTML = `<p class="empty-note">${esc(info.reason)}</p>`; return; }
  const klaar = pakMoment(), def = klaar ? Math.ceil(klaar / 1000) * 1000 : Date.now() - 864e5; // van "Bekijken" bij Back-ups
  body.innerHTML = `
    <form class="tm-pick" id="tmForm">
      <label>Hoe zag het eruit op<input type="datetime-local" name="at" step="1" min="${toInput(info.oldest)}" max="${toInput(Date.now())}" value="${toInput(Math.max(def, info.oldest))}" required></label>
      <button class="primary">Bekijken</button>
    </form>
    <div class="chips"><button data-ago="3600000">1 uur geleden</button><button data-ago="86400000">Gisteren</button><button data-ago="604800000">Vorige week</button><button data-ago="2592000000">Vorige maand</button></div>
    <p class="muted"><small>Terug tot ${fmtFull(info.oldest)}.</small></p>
    <div id="tmResult" class="tm-result"></div>`;
  const f = $("#tmForm");
  $(".chips", body).onclick = (e) => { const ago = e.target.dataset.ago; if (ago) { f.elements.at.value = toInput(Math.max(info.oldest, Date.now() - Number(ago))); f.requestSubmit(); } };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const out = $("#tmResult");
    out.innerHTML = `<p class="muted">Back-up van dat moment wordt opgehaald en vergeleken…</p>`;
    try {
      tmPreview = await api("/api/timemachine/preview", { method: "POST", body: { at: new Date(f.elements.at.value).getTime() } });
      renderTm();
    } catch (err) { out.innerHTML = `<p class="form-msg err" role="alert">${esc(err.message)}</p>`; }
  };
  if (klaar) f.requestSubmit();
}

function renderTm() {
  const { items, counts, at, id, restoredTo } = tmPreview, eerder = restoredTo && at - restoredTo > 864e5 ? restoredTo : null, toen = eerder ?? at;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const out = $("#tmResult");
  if (!total) { out.innerHTML = `<p class="empty-note">Op ${fmtFull(toen)} was alles hetzelfde als nu. Er is niets terug te halen.</p>`; return; }
  // Van oudere back-ups kan er één per week of maand over zijn (src/cluster/bewaarschema.ts).
  out.innerHTML = `${eerder ? `<p>De laatste back-up van vóór dat moment is van ${fmtFull(eerder)}.</p>` : ""}<p>Op <b>${fmtFull(toen)}</b> was er dit dat nu ontbreekt of anders is. Kies wat je terug wilt.</p>
    ${items.messages.length ? `<div class="tm-group"><h3>Mails <button type="button" class="ghost" data-all="m">alles</button></h3><ul class="tm-items">${items.messages.map((m) => `<li><label><input type="checkbox" data-m="${m.id}"><span><b>${esc(m.subject)}</b><br><small class="muted">${esc(m.from_name || m.from_addr)} · ${fmtDate(m.date)}</small></span><span class="why">${features.tijdmachine.waarom(m.reason)}</span></label></li>`).join("")}</ul></div>` : ""}
    ${items.events.length ? `<div class="tm-group"><h3>Afspraken <button type="button" class="ghost" data-all="e">alles</button></h3><ul class="tm-items">${items.events.map((e) => `<li><label><input type="checkbox" data-e="${esc(e.uid)}"><span><b>${esc(e.title)}</b><br><small class="muted">${e.all_day ? new Date(e.start).toLocaleDateString("nl-NL", { dateStyle: "medium" }) : fmtFull(e.start)}</small></span><span class="why">${features.tijdmachine.waarom(e.reason)}</span></label></li>`).join("")}</ul></div>` : ""}
    ${items.photos.length ? `<div class="tm-group"><h3>Foto's <button type="button" class="ghost" data-all="p">alles</button></h3><div class="tm-photos">${items.photos.map((p) => `<label title="${esc(p.filename)} · ${features.tijdmachine.waarom(p.reason)}"><input type="checkbox" data-p="${p.id}">${p.has_thumb ? `<img loading="lazy" src="/api/timemachine/${id}/photos/${p.id}/thumb" alt="">` : `<small>${esc(p.filename)}</small>`}</label>`).join("")}</div></div>` : ""}
    ${items.files?.length ? `<div class="tm-group"><h3>Bestanden <button type="button" class="ghost" data-all="b">alles</button></h3><ul class="tm-items">${items.files.map((b) => `<li><label><input type="checkbox" data-b="${b.id}"><span><b>${esc(b.name)}</b><br><small class="muted">${fmtSize(b.size)} · ${fmtDate(b.updated)}</small></span><span class="why">${features.tijdmachine.waarom(b.reason)}</span></label></li>`).join("")}</ul></div>` : ""}
    ${features.tijdmachine.groepen(items)}
    <div class="tm-actions"><button class="primary" id="tmRestore" disabled>Terugzetten</button><span class="muted" id="tmCount"></span></div>`;
  const update = () => {
    const n = $$("input[type=checkbox]:checked", out).length;
    $("#tmRestore").disabled = !n;
    $("#tmRestore").textContent = n ? `${n} terugzetten` : "Terugzetten";
  };
  out.onchange = update;
  out.onclick = async (e) => {
    const all = e.target.dataset.all;
    if (all) { const boxes = $$(`[data-${all}]`, out).filter((x) => x.tagName === "INPUT"); const on = boxes.some((b) => !b.checked); boxes.forEach((b) => (b.checked = on)); update(); }
    if (e.target.id === "tmRestore") {
      e.target.disabled = true; e.target.textContent = "Bezig…";
      const pick = (k) => $$(`input[data-${k}]:checked`, out).map((x) => x.dataset[k]);
      try {
        const r = await api("/api/timemachine/restore", { method: "POST", body: { id, messages: pick("m").map(Number), events: pick("e"), photos: pick("p").map(Number), files: pick("b").map(Number), contacts: pick("c"), notes: pick("n").map(Number), tasks: pick("t").map(Number) } });
        out.innerHTML = `<p class="form-msg ok">${esc(features.tijdmachine.verslag(r.restored))}</p>`;
      } catch (err) { e.target.disabled = false; e.target.textContent = "Opnieuw proberen"; melding(err.message); }
    }
  };
}
