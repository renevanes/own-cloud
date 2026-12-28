/**
 * Namens jou (src/machtigen): iemand laat een ander zijn mail doen of zijn agenda bijhouden. Eén scherm voor allebei: wie er iets namens jou
 * mag, en voor wie jij het doet. In Mail kies je bij Van namens wie je schrijft (mail.js), en staat iemands mail bij de postvakken (postvakken.js).
 */
import { icoon } from "/shared/iconen.js";
import { datumTijd } from "/shared/weergave.js";
import { melding } from "./melding.js";

const DAG = 864e5;
/** Wat iemand mag, in een zin. De sleutel is de mail en dan de agenda, zoals ook in het logboek staat. */
const MAG = { sturen: "mail sturen", lezen: "mail lezen en sturen", agenda: "de agenda bijhouden", "sturen agenda": "mail sturen en de agenda bijhouden", "lezen agenda": "mail lezen en sturen, en de agenda bijhouden" };
export const magZin = (mail, agenda) => MAG[[mail === "nee" ? "" : mail, agenda ? "agenda" : ""].filter(Boolean).join(" ")] ?? "";
/** De regels in het logboek; `a` deed iets, `b` is de ander. */
export const LOG = {
  "namens-bij": (a, b, wat) => `${a} laat ${b} iets namens zich doen: ${MAG[wat] ?? ""}`,
  "namens-weg": (a, b, wat) => (wat === "einde" ? `${b} doet niets meer namens ${a}: de einddatum is voorbij` : wat === "regel" ? `${b} doet niets meer namens ${a}: het mag niet meer in deze cloud` : wat === "eigenaar" ? `${a} trok in wat ${b} namens een ander mocht` : wat === "zelf" ? `${a} stopte met werken namens ${b}` : `${a} laat ${b} niets meer namens zich doen`),
  "namens-mail": (a, b) => `${a} stuurde een mail namens ${b}`,
  "namens-lezen": (a, b) => `${a} las mail van ${b}`,
  "namens-agenda": (a, b) => `${a} werkte de agenda van ${b} bij`,
};
const POST = {
  nee: ["Niets", "Diegene doet niets met je mail."],
  sturen: ["Alleen sturen", "Diegene schrijft vanaf jouw adres, maar ziet je mail niet."],
  lezen: ["Lezen en sturen", "Diegene ziet al je mail, ook codes en links om ergens in te loggen. Voorgoed verwijderen kan alleen jij."],
};

function maak({ api, esc, me, section, reloadShared }, delen) {
  const root = section("namens", "Namens jou"), dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "namensDlg"; document.body.append(dialog);
  let data = null;
  const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" }), datum = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const kop = (titel) => `<div class="row"><h3 class="grow">${esc(titel)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>`, fout = '<p class="error" role="alert"></p>';
  const klein = (m) => [magZin(m.mail, m.agendas.length > 0), m.tot && `tot en met ${dag(m.tot)}`].filter(Boolean).join(" · ");
  const rij = (soort, m) => `<li><button type="button" class="meer-row" data-${soort}="${m.id}">${icoon("persoon")}<span class="grow">${esc(m.naam)}<small>${esc(klein(m))}</small></span>${icoon("rechts", "chev")}</button></li>`;
  dialog.onclick = (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); };
  const open = (html) => { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); };

  function neem(d) {
    data = d; const uit = d.reden ?? (d.kan ? null : "Dit staat uit in jouw cloud, of het kan niet met jouw account.");
    root.innerHTML = `<h2>Namens jou</h2><p class="muted">Laat iemand die je vertrouwt je mail doen of je agenda bijhouden. Je stopt het wanneer je wilt.</p>
      ${d.mijn.length ? `<ul class="meer-group">${d.mijn.map((m) => rij("wie", m)).join("")}</ul>` : ""}
      ${uit ? `<p class="muted">${esc(uit)}</p>` : d.mensen.length ? '<div class="row-actions"><button type="button" class="primary" data-nieuw>Iemand kiezen</button></div>' : d.mijn.length ? "" : '<p class="muted">Er is nog niemand anders in je cloud.</p>'}
      ${d.voor.length ? `<h3>Wat jij voor een ander doet</h3><ul class="meer-group">${d.voor.map((m) => rij("voor", m)).join("")}</ul>` : ""}
      ${d.log.length ? `<details><summary>Wat er namens jou gebeurde</summary><ul class="feature-list">${d.log.map((r) => `<li><span class="grow">${esc(LOG[r.soort](r.wie || "Iemand", me().name, r.detail))}<small>${esc(datumTijd(r.at))}</small></span></li>`).join("")}</ul></details>` : ""}`;
  }
  /** Bewaart en werkt ook Mail en Agenda bij: daar staat wat je voor een ander doet. */
  async function doe(knop, werk, tekst) {
    knop.disabled = true;
    try { neem(await werk()); dialog.close(); melding(tekst); void delen.postvakken.load(); void reloadShared(); } catch (err) { knop.disabled = false; dialog.querySelector(".error").textContent = err.message; }
  }
  const stop = (m, voor) => (e) => { if (confirm(voor ? `Wil je niets meer namens ${m.naam} doen?` : `${m.naam} kan dan meteen nergens meer bij. Doorgaan?`)) void doe(e.currentTarget, () => api(`/api/namens/${voor ? "voor/" : ""}${m.id}`, { method: "DELETE" }), "Gestopt."); };

  /** Wat iemand namens jou mag. Zonder `m` kies je eerst wie. */
  function formulier(m) {
    const nu = m ?? { mail: "sturen", zichtbaar: true, agendas: [], tot: null }, ik = me().name;
    open(`${kop(m ? m.naam : "Wie mag iets namens jou?")}<form>${m ? "" : `<label>Wie<select name="wie">${data.mensen.map((x) => `<option value="${x.id}">${esc(x.naam)}</option>`).join("")}</select></label>`}
      <label>Met je mail<select name="mail">${Object.entries(POST).map(([k, [n]]) => `<option value="${k}" ${k === nu.mail ? "selected" : ""}>${n}</option>`).join("")}</select><small data-uitleg></small></label>
      <label class="check" data-zie><input type="checkbox" name="zichtbaar" ${nu.zichtbaar ? "checked" : ""}><span>De ontvanger ziet wie het stuurde<small class="muted" style="display:block" data-als></small></span></label>
      ${data.agendas.length ? `<fieldset class="postvak-leden"><legend>Afspraken maken en gasten uitnodigen in</legend>${data.agendas.map((a) => `<label class="check"><input type="checkbox" name="agenda" value="${a.id}" ${nu.agendas.some((x) => x.id === a.id) ? "checked" : ""}> ${esc(a.naam)}</label>`).join("")}</fieldset>` : ""}
      <label>Tot en met (leeg is tot je stopt)<input name="tot" type="date" min="${datum(Date.now())}" value="${nu.tot ? datum(nu.tot) : ""}"></label>
      ${fout}<div class="row">${m ? '<button type="button" class="ghost danger" data-stop>Stoppen</button>' : ""}<span class="grow"></span><button class="primary">${m ? "Opslaan" : "Toestaan"}</button></div></form>`);
    const form = dialog.querySelector("form"), f = form.elements;
    const pas = () => {
      const wie = m?.naam ?? f.wie.selectedOptions[0].textContent; form.querySelector("[data-uitleg]").textContent = POST[f.mail.value][1];
      form.querySelector("[data-als]").textContent = f.zichtbaar.checked ? `Er staat: ${wie} namens ${ik}` : `Er staat alleen: ${ik}`;
    };
    form.onchange = pas; pas();
    if (m) form.querySelector("[data-stop]").onclick = stop(m, false);
    form.onsubmit = (e) => {
      e.preventDefault(); const wie = m?.id ?? f.wie.value;
      // Tot en met: de hele dag telt nog mee.
      const body = { mail: f.mail.value, zichtbaar: f.zichtbaar.checked, agendas: [...form.querySelectorAll("[name=agenda]:checked")].map((v) => Number(v.value)), tot: f.tot.value ? new Date(`${f.tot.value}T00:00`).getTime() + DAG - 1 : null };
      void doe(form.querySelector("button.primary"), () => api(`/api/namens/${wie}`, { method: "PUT", body }), m ? "Opgeslagen." : "Klaar. Diegene ziet het bij meldingen.");
    };
  }

  /** Wat jij namens een ander mag, met de weg erheen. */
  function voor(m) {
    const act = (id, beeld, naam) => `<li><button type="button" class="meer-row" data-act="${id}">${icoon(beeld)}<span class="grow">${esc(naam)}</span>${icoon("rechts", "chev")}</button></li>`;
    open(`${kop(`Namens ${m.naam}`)}<p class="muted">Je mag ${esc(klein(m))}. ${m.mail === "nee" ? "" : m.zichtbaar ? "De ontvanger ziet dat jij het stuurde." : "De ontvanger ziet niet dat jij het stuurde."} Wat je doet staat in het logboek.</p>
      <ul class="files-acts">${m.mail === "lezen" ? act("lees", "mail", `Mail van ${m.naam}`) : ""}${m.mail === "nee" ? "" : act("schrijf", "schrijf", `Schrijven namens ${m.naam}`)}${m.agendas.length ? act("agenda", "agenda", "Agenda openen") : ""}</ul>${fout}<div class="row"><span class="grow"></span><button type="button" class="ghost danger" data-stop>Niet meer doen</button></div>`);
    dialog.querySelector("ul").onclick = async (e) => {
      const a = e.target.closest("[data-act]")?.dataset.act; if (!a) return;
      dialog.close(); await delen.postvakken.load();
      if (a === "agenda") location.hash = "agenda"; else if (a === "lees") delen.postvakken.open(m.id); else delen.mail.open({ postvak: m.id });
    };
    dialog.querySelector("[data-stop]").onclick = stop(m, true);
  }
  root.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if ("nieuw" in b.dataset) formulier(); else if (b.dataset.wie) formulier(data.mijn.find((m) => m.id === Number(b.dataset.wie))); else if (b.dataset.voor) voor(data.voor.find((m) => m.id === Number(b.dataset.voor)));
  };
  return { async show() { try { neem(await api("/api/namens")); } catch (err) { root.innerHTML = `<h2>Namens jou</h2><p class="error" role="alert">${esc(err.message)}</p>`; } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "namens") d.show(); } };
