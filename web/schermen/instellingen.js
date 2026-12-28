/** Instellingen: de schermen zelf en hoe je mail verstuurt. */
import { BINNEN, schermVan } from "/shared/binnen.js";
import { formulier as weergaveFormulier, koppel as weergaveKoppel } from "/shared/weergave.js";
import { foldFieldsets, foldSections, phoneScreen } from "../features/fold.js";
import { puntKnoppen } from "../features/gezondheid.js";
import { initAccount, loadAccount } from "./account.js";
import { $, $$, api, msg, phone } from "./basis.js";
import { initUsers, loadUsers } from "./gebruikers.js";
import { healthData, refreshHealthBanner, renderHealth } from "./gezondheid.js";
import { loadGmail } from "./gmail.js";
import { initImport, loadUploads } from "./importeren.js";
import { canOpenApp, isOwner, serversBekend } from "./inloggen.js";
import { features } from "./onderdelen.js";
import { renderPhone } from "./telefoon.js";
import { loadTimeMachine } from "./tijdmachine.js";

export let settings = null;
const RELAYS = {
  none: { hint: "Je server levert mail zelf af. Dat werkt alleen als je aanbieder poort 25 openzet, en na een verhuizing moet het nieuwe IP-adres eerst vertrouwen opbouwen." },
  scaleway: { host: "smtp.tem.scw.cloud", port: 465, secure: true, hint: "Scaleway Transactional Email (Frankrijk). Gebruikersnaam is je project-ID, wachtwoord een API-sleutel. Controleer de servernaam in je Scaleway-console." },
  brevo: { host: "smtp-relay.brevo.com", port: 587, secure: false, spf: "include:spf.brevo.com", hint: "Brevo (Frankrijk). Gebruikersnaam en SMTP-sleutel vind je onder SMTP & API." },
  custom: { hint: "Elke verzenddienst (SMTP) die je vertrouwt." },
};

const gmailFold = { open: "Je Gmail-account" }, mailFold = { open: "Adressen" };
/** Een vast onderdeel (uit index.html) één keer in uitklapblokken zetten; het kopje met id `open` begint open. */
function foldOnce(sec, open) {
  const root = $(`.settings-sec[data-sec="${sec}"]`);
  if (phoneScreen() && !root.dataset.folded) { root.dataset.folded = "1"; foldSections(root, { open: open && $("#" + open).textContent }); }
}

export function showSettings(sec) {
  // Beheer van de cloud (gezondheid, mail-instellingen, Gmail, gebruikers) is alleen voor de eigenaar.
  if (!isOwner() && $(`#settingsNav a[data-sec="${sec}"]`)?.hasAttribute("data-owner") || !features.menu.mag(sec)) sec = "begin";
  if (sec === "werkprive") sec = "omgevingen"; // zo heette het eerst
  // Een blok in een lijst: open die lijst, met dat blok open.
  const blok = BINNEN.has(sec) ? sec : null; sec = schermVan(sec);
  if (!$(`.settings-sec[data-sec="${sec}"]`)) sec = "begin";
  features.menu.zetBlokken(sec); // voor het tekenen: een blok op een verborgen scherm slaat dat over
  // Een ander scherm begint bovenaan, ook als je in het vorige naar beneden schoof.
  if ($(".settings-sec:not([hidden])")?.dataset.sec !== sec) $("#tab-instellingen").scrollTop = 0;
  $$("#settingsNav a").forEach((a) => a.classList.toggle("active", a.dataset.sec === sec));
  $$(".settings-sec").forEach((s) => (s.hidden = s.dataset.sec !== sec));
  // Elk onderdeel heeft bovenaan een weg terug naar waar je vandaan kwam, of naar de lijst waar het in staat.
  features.terug.kop(sec);
  laadSettings();
  if (sec === "begin" || sec === "hulp") features.menu.tel();
  if (sec === "begin") features.gezin.refresh().then(features.menu.bij);
  if (sec === "gezondheid") healthData ? renderHealth() : refreshHealthBanner();
  if (sec === "tijdmachine") loadTimeMachine();
  if (sec === "importeren") { foldOnce(sec, "importUitleg"); loadUploads(); }
  if (sec === "gmail") { foldFieldsets($("#gmailForm"), gmailFold); foldOnce(sec); loadGmail(); }
  if (sec === "mail") foldFieldsets($("#mailForm"), mailFold);
  if (sec === "account") foldOnce(sec);
  if (sec === "telefoon") renderPhone();
  if (sec === "gebruikers") { foldFieldsets($("#userForm")); loadUsers(); }
  if (sec === "account") loadAccount();
  if (sec === "weergave") { const box = $("#weergaveBox"); box.innerHTML = weergaveFormulier({ metTaal: true }); weergaveKoppel(box); }
  const klaar = features.settings(sec, [...BINNEN].filter(([, b]) => b.lijst === sec).map(([id]) => id));
  if (blok) void features.menu.naarBlok(blok, Promise.all([klaar, serversBekend]));
}

export function initSettings() {
  initAccount();
  if (isOwner()) initUsers();
  initImport();
}
let geladen;
/** Wat je cloud over je instellingen vertelt. Zonder verbinding lukt dat niet: dan opnieuw als je weer een instelling opent. */
const laadSettings = () => (geladen ??= haalSettings().catch(() => { geladen = undefined; }));
async function haalSettings() {
  settings = await api("/api/settings");
  if (settings.owner) initMailSettings();
  if (!canOpenApp && !phone) $("#appQr").innerHTML = await (await fetch("/api/settings/app-qr")).text();
  if (settings.icalUrl) {
    $("#icalUrl").value = settings.icalUrl;
    $("#icalQr").innerHTML = await (await fetch("/api/settings/ical-qr")).text();
  } else $("#icalUrl").value = "Niet beschikbaar (geen agenda-token ingesteld)";
}

function initMailSettings() {
  const f = $("#mailForm");
  f.elements.mailFrom.value = settings.mailFrom;
  f.elements.alertEmail.value = settings.alertEmail;
  f.elements.spfExtra.value = settings.spfExtra;
  $("#mailGmailNote").hidden = !settings.gmailSend;
  const showOut = () => {
    const { open, perHour, perDay } = settings.mailOut;
    $("#mailOutState").textContent = open ? `Aan. Per gebruiker hooguit ${perHour} ontvangers per uur en ${perDay} per dag.` : "Uit. Mail binnen je cloud werkt gewoon; er gaat niets naar andere adressen, ook geen meldingen.";
    $("#mailOutAsk").hidden = open; $("#mailOutBtn").textContent = open ? "Uitzetten" : "Aanzetten"; $("#mailOutBtn").hidden = false;
  };
  showOut();
  $("#mailOutBtn").onclick = async () => {
    const open = !settings.mailOut.open;
    try {
      const r = await api("/api/security/mail-out", { method: "POST", body: open ? { open, password: $("#mailOutPassword").value, code: $("#mailOutCode").value } : { open } });
      settings.mailOut.open = r.open; $("#mailOutPassword").value = ""; $("#mailOutCode").value = ""; showOut();
      msg($("#mailOutMsg"), r.open ? "Mail naar buiten staat aan." : "Mail naar buiten staat uit.", true);
    } catch (e) { msg($("#mailOutMsg"), e.message); }
  };
  const r = settings.relay;
  const preset = !r ? "none" : r.host === RELAYS.scaleway.host ? "scaleway" : r.host === RELAYS.brevo.host ? "brevo" : "custom";
  f.elements.preset.value = preset;
  if (r) { f.elements.host.value = r.host; f.elements.port.value = r.port; f.elements.user.value = r.user; f.elements.secure.checked = r.secure; }
  const applyPreset = (fill) => {
    const p = f.elements.preset.value, d = RELAYS[p];
    $(".relay-fields").hidden = p === "none";
    $("#relayHint").textContent = d.hint;
    if (fill && d.host) { f.elements.host.value = d.host; f.elements.port.value = d.port; f.elements.secure.checked = d.secure; if (d.spf) f.elements.spfExtra.value = d.spf; }
  };
  applyPreset(false);
  $("#relayPreset").onchange = () => applyPreset(true);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const none = f.elements.preset.value === "none";
    try {
      await api("/api/settings", { method: "PUT", body: {
        mailFrom: f.elements.mailFrom.value, alertEmail: f.elements.alertEmail.value, spfExtra: none ? "" : f.elements.spfExtra.value,
        relay: none ? null : { host: f.elements.host.value, port: Number(f.elements.port.value), user: f.elements.user.value, password: f.elements.password.value || undefined, secure: f.elements.secure.checked },
      } });
      f.elements.password.value = "";
      msg($("#mailMsg"), "Opgeslagen. DNS wordt zo nodig automatisch bijgewerkt.", true);
      refreshHealthBanner(true);
    } catch (err) { msg($("#mailMsg"), err.message, false); }
  };
  $("#testMail").onclick = async () => {
    msg($("#mailMsg"), "Versturen…", true);
    try { const r = await api("/api/settings/test-mail", { method: "POST", body: {} }); msg($("#mailMsg"), `Testbericht verstuurd naar ${r.to}. Kijk of het aankomt (ook in je spammap).`, true); }
    catch (err) { msg($("#mailMsg"), err.message, false); }
  };

  $("#healthRefresh").onclick = async () => { $("#healthRefresh").disabled = true; await refreshHealthBanner(true); $("#healthRefresh").disabled = false; };
  puntKnoppen($("#healthList"), { api, klaar: (tekst) => { $("#healthSummary").textContent = tekst; setTimeout(() => refreshHealthBanner(true), 1500); } });
}
export const zetSettings = (v) => (settings = v);

/** De knoppen op dit scherm; app.js roept dit één keer aan. */
export function startInstellingen() {
  // Elke kopieerknop, ook in vensters buiten Instellingen.
  document.addEventListener("click", (e) => {
    const id = e.target.closest("[data-copy]")?.dataset.copy;
    if (id) { navigator.clipboard?.writeText($("#" + id).value); e.target.textContent = "Gekopieerd"; }
  });
}
