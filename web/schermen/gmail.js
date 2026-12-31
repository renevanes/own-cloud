/** Gmail koppelen en volgen hoe het ophalen gaat. */
import { icoon } from "/shared/iconen.js";
import { vanDagen } from "/shared/periode.js";
import { periodeKeuze } from "/shared/periodekeuze.js";
import { mapNaam } from "../features/kopie.js";
import { $, $$, api, esc, fmtDate, fmtTime, msg } from "./basis.js";
import { refreshHealthBanner } from "./gezondheid.js";
import { settings, zetSettings } from "./instellingen.js";
import { features } from "./onderdelen.js";

const GMAIL_HINTS = {
  uit: "Eigen Cloud werkt los van Gmail.",
  naast: "Je mail blijft bij Google binnenkomen. Eigen Cloud haalt hem elke minuut op, en jij kiest hoe ver terug. Wat je in Gmail leest, archiveert of een ster geeft, zie je hier ook.",
  vangnet: "Je mail komt bij Eigen Cloud binnen. Elke nieuwe mail gaat ook naar Gmail, zodat je daar altijd terug kunt.",
};
let gmail = null, gmailInit = false, periode = null;

/** De eerste keer ophalen gaat in rondes; ook even tussen twee rondes in is het nog niet klaar. */
const gmailLoopt = (s) => gmail.mode === "naast" && s.initialSync?.total > 0 && s.initialSync.done < s.initialSync.total;

function gcalRow(c = { name: "", url: "" }) {
  const li = document.createElement("div");
  li.className = "cal-row";
  li.innerHTML = `<label>Naam<input name="gcalName" value="${esc(c.name)}" placeholder="Bijvoorbeeld Werk"></label>
    <label>Geheim iCal-adres<input name="gcalUrl" value="${esc(c.url)}" placeholder="Bijv. https://calendar.google.com/…/basic.ics" spellcheck="false"></label>
    <button type="button" class="ghost danger" title="Niet meer volgen" aria-label="Niet meer volgen">${icoon("sluit")}</button>`;
  $("button", li).onclick = () => li.remove();
  $("#gcalRows").append(li);
}

function applyGmailMode() {
  const f = $("#gmailForm"), mode = f.elements.mode.value || "uit";
  $("#gmailModeHint").textContent = GMAIL_HINTS[mode];
  $$("fieldset[data-show]", f).forEach((fs) => (fs.disabled = fs.hidden = !fs.dataset.show.split(" ").includes(mode)));
}

/** De labels uit Gmail; voor de eerste test kennen we alleen het label dat al gekozen is. */
function gmailLabels(labels, chosen) {
  const all = [...new Set([...(chosen ? [chosen] : []), ...labels])];
  $("#gmailForm").elements.scopeLabel.innerHTML = `<option value="">Alle mail</option>` + all.map((l) => `<option value="${esc(l)}"${l === chosen ? " selected" : ""}>${esc(mapNaam(l))}</option>`).join("");
}
const gmailScope = (f, keuze = periode.waarde()) => ({ ...keuze, label: f.elements.scopeLabel.value });
/** Alleen naast Gmail kies je hoe ver terug; anders staat die keuze niet op het scherm. */
const gekozenScope = (f) => (f.elements.mode.value === "naast" ? gmailScope(f) : undefined);
/** Het adres en wachtwoord zoals ze nu op het scherm staan, ook als ze nog niet zijn opgeslagen. */
const inlog = (f) => ({ address: f.elements.address.value, password: f.elements.password.value || undefined });

function fillGmail() {
  const f = $("#gmailForm");
  periode = periodeKeuze($("#gmailPeriode"), {
    periode: gmail.scope.periode ?? vanDagen(gmail.scope.days), eigen: gmail.scope.periode !== undefined, gmail: true, since: gmail.mode === "naast" && gmail.status.counts.imported ? gmail.scope.since : undefined,
    schat: (keuze) => api("/api/gmail/schatting", { method: "POST", body: { ...inlog(f), scope: gmailScope(f, keuze) } }),
  });
  f.elements.scopeLabel.onchange = periode.opnieuw;
  gmailLabels([...f.elements.scopeLabel.options].map((o) => o.value).filter(Boolean), gmail.scope.label);
  f.elements.mode.value = gmail.mode;
  f.elements.address.value = gmail.address;
  f.elements.password.value = "";
  f.elements.password.placeholder = gmail.hasPassword ? "ongewijzigd" : "16 letters, bijv. abcd efgh ijkl mnop";
  f.elements.sendViaGmail.checked = gmail.sendViaGmail;
  f.elements.apart.checked = gmail.apart;
  f.elements.copySent.checked = gmail.copySent;
  f.elements.copyToInbox.checked = gmail.copyToInbox;
  $("#gcalRows").innerHTML = "";
  gmail.calendars.forEach(gcalRow);
  if (!gmail.calendars.length) gcalRow();
  $("#gmailSyncNow").hidden = gmail.mode === "uit";
  applyGmailMode();
  renderGmailStatus();
}

function renderGmailStatus() {
  const el = $("#gmailStatus"), s = gmail.status;
  el.hidden = gmail.mode === "uit";
  if (el.hidden) return;
  const when = (ms) => (ms ? (new Date(ms).toDateString() === new Date().toDateString() ? fmtTime(ms) : fmtDate(ms) + " " + fmtTime(ms)) : "nog niet");
  const init = gmailLoopt(s) ? s.initialSync : null;
  const nf = (n) => Number(n).toLocaleString("nl-NL");
  const state = s.running ? "Bezig…" : !s.lastRun ? "Wacht op de eerste ronde" : s.error ? "Laatste ronde ging niet goed" : init ? "Bezig…" : "Alles bijgewerkt";
  el.className = "gmail-status" + (s.error && !s.running ? " has-error" : "");
  el.innerHTML = `<div class="phase">${esc(state)}</div>
    <div class="counters">
      ${gmail.mode === "naast"
        ? `<div><b>${nf(s.counts.imported)}</b>mails opgehaald${s.counts.failed ? ` · ${nf(s.counts.failed)} niet leesbaar` : ""}</div><div><b>${nf(s.counts.calendars)}</b>agenda${s.counts.calendars === 1 ? "" : "'s"} gevolgd${s.counts.events ? ` · ${nf(s.counts.events)} afspraken` : ""}</div>`
        : `<div><b>${nf(s.counts.copied)}</b>mails naar Gmail gekopieerd</div>`}
      <div><b>${esc(when(s.lastOk))}</b>laatst gelukt</div>
    </div>
    ${init ? `<div class="initial"><span>Eerste keer ophalen: ${nf(init.done)} van ${nf(init.total)} berichten</span><span class="bar"><i style="width:${Math.floor((init.done / init.total) * 100)}%"></i></span><small class="muted">De nieuwste mail komt eerst. Dit gaat door, ook als je deze pagina sluit.</small></div>` : ""}
    ${gmail.mode === "naast" ? '<a href="#instellingen/overzetten">Wat mist er nog?</a>' : ""}
    ${s.error ? `<p class="form-msg err" role="alert">${esc(s.error)}</p>` : ""}`;
}

export async function loadGmail() {
  if (!gmailInit) initGmail();
  try { gmail = await api("/api/gmail"); } catch { return; }
  fillGmail();
  if (!settings) zetSettings(await api("/api/settings").catch(() => null));
  $("#gmailIcal").value = settings?.icalUrl ?? "Niet beschikbaar (geen agenda-token ingesteld)";
}

function initGmail() {
  gmailInit = true;
  const f = $("#gmailForm");
  $("#gmailMode").onchange = applyGmailMode;
  $("#gcalAdd").onclick = () => { gcalRow(); $$("#gcalRows input[name=gcalName]").at(-1).focus(); };
  $("#gmailTest").onclick = async () => {
    const out = $("#gmailTestMsg");
    msg(out, "Verbinden met Gmail…", true);
    try {
      const r = await api("/api/gmail/test", { method: "POST", body: { ...inlog(f), scope: gekozenScope(f) } });
      gmailLabels(r.labels, f.elements.scopeLabel.value);
      msg(out, `Gelukt. In Gmail staan ${r.total.toLocaleString("nl-NL")} berichten.${f.elements.mode.value === "naast" && r.inScope < r.total ? ` Met je keuze hieronder kopieer je er ${r.inScope.toLocaleString("nl-NL")}.` : ""}`, true);
    } catch (err) { msg(out, err.message, false); }
  };
  $("#gmailSyncNow").onclick = async () => {
    try { gmail.status = (await api("/api/gmail/sync", { method: "POST", body: {} })).status; gmail.status.running = true; renderGmailStatus(); }
    catch (err) { msg($("#gmailMsg"), err.message, false); }
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const calendars = $$("#gcalRows .cal-row").map((r) => ({ name: $("[name=gcalName]", r).value, url: $("[name=gcalUrl]", r).value })).filter((c) => c.name || c.url);
    try {
      gmail = await api("/api/gmail", { method: "PUT", body: {
        mode: f.elements.mode.value, address: f.elements.address.value, password: f.elements.password.value || undefined,
        sendViaGmail: f.elements.sendViaGmail.checked, copySent: f.elements.copySent.checked, copyToInbox: f.elements.copyToInbox.checked, calendars, scope: gekozenScope(f), apart: f.elements.apart.checked,
      } });
      fillGmail();
      features.postvakken.load();
      msg($("#gmailMsg"), gmail.mode === "uit" ? "Opgeslagen. De koppeling staat uit." : "Opgeslagen. De eerste ronde begint meteen.", true);
      zetSettings(await api("/api/settings").catch(() => settings));
      if (settings) $("#mailGmailNote").hidden = !settings.gmailSend;
      refreshHealthBanner(true);
    } catch (err) { msg($("#gmailMsg"), err.message, false); }
  };
}

/** De knoppen op dit scherm; app.js roept dit één keer aan. */
export function startGmail() {
  features.verversen.houdBij("gmail", async () => {
    if (!gmail || gmail.mode === "uit") return false;
    gmail.status = (await api("/api/gmail")).status; renderGmailStatus();
    return gmail.status.running || gmailLoopt(gmail.status);
  });
}
