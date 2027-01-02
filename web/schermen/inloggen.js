/** Inloggen, uitloggen, een uitnodiging, en het opstarten van de app daarna. */
import { afgeslotenTekst, maaktAf, weerIngelogd } from "/shared/afgesloten.js";
import { zetCloudAdres } from "/shared/cloudadres.js";
import { loginWithPasskey, passkeySupported } from "../features/passkey.js";
import { taalVanAccount } from "../features/taal.js";
import { loginMetTelefoon, telefoonWeg } from "../features/telefoon.js";
import { $, $$, api, esc, phone } from "./basis.js";
import { phoneFold, refreshHealthBanner } from "./gezondheid.js";
import { features } from "./onderdelen.js";
import { openEerste } from "./tabs.js";

/** Wie is er ingelogd: { id, name, address, owner }. Alleen de eigenaar beheert servers, domein en gebruikers. */
export let me = null;
export const isOwner = () => !!me?.owner;

// Koppelen met de app: in de browser van een Android-telefoon opent deze knop de app met het adres van deze cloud
// (eigencloud://verbinden). ?koppelen staat in de QR-code van Instellingen → Telefoon.
export const linking = new URLSearchParams(location.search).has("koppelen");
export const canOpenApp = !window.EigenPhone && /Android/i.test(navigator.userAgent);

let snelKijken;
const kijkVersie = async () => {
  if (document.hidden) return;
  const i = await fetch("/api/login/info").then((r) => (r.ok ? r.json() : null)).catch(() => null);
  features.bijwerken.versie(i?.version);
  clearTimeout(snelKijken);
  if (features.bijwerken.cloud(i)) snelKijken = setTimeout(kijkVersie, 5000);
};

/** Uitloggen is bezig, en daarna ververst de bladzijde. Hoort een vraag op de achtergrond intussen al "niet ingelogd", dan komt het inlogscherm nog niet: wat je daar typt zou zo weer weg zijn. */
let vertrekt = false;
export async function showLogin() {
  if (vertrekt) { $("#app").hidden = true; return; }
  // Wat de pagina alvast vroeg (VOORUIT in src/webschil.ts) is van vóór het inloggen: ophalen en weggooien, anders krijgt de app dat straks alsnog als antwoord.
  for (const l of $$('link[rel="preload"][as="fetch"]')) { l.remove(); fetch(l.href).catch(() => {}); }
  $("#loginApp").hidden = !(linking && canOpenApp);
  $("#loginKeuzes").hidden = !window.EigenPhone; // in de app: terug naar de keuzes van het startscherm
  $("#app").hidden = true; $("#invite").hidden = true; $("#login").hidden = false; features.voorkant.toon();
  const dicht = afgeslotenTekst(); if (dicht) { $("#loginDicht").textContent = dicht; $("#loginDicht").hidden = false; }
  // Meer dan één gebruiker in deze cloud: ook om het adres vragen. Anders zoals altijd alleen het wachtwoord.
  const info = await fetch("/api/login/info").then((r) => r.json()).catch(() => ({ multiUser: false }));
  features.bijwerken.versie(info.version);
  $("#passkeyLogin").hidden = !passkeySupported();
  $("#telefoonLogin").hidden = !info.telefoon || !!window.EigenPhone; // in de app zelf heb je geen ander scherm
  features.inloggen.login(info, boot); features.computer.login();
  $("#loginUser").hidden = !info.multiUser;
  $("#loginUser").required = info.multiUser;
  (info.multiUser && !$("#loginUser").value ? $("#loginUser") : $("#password")).focus();
  // In de app: met het bewaarde wachtwoord logt de app zelf opnieuw in (daarna herlaadt de pagina).
  if (!phoneSignInTried && (phoneSignInTried = true) && window.EigenPhone?.signIn?.()) $("#loginError").textContent = "Bezig met inloggen…";
}
let phoneSignInTried = false;
/** De cloud antwoordt niet en er staat hier niets bewaard: dat zeggen, en vanzelf opnieuw proberen. Een wachtwoord vragen helpt dan niet. */
let straksWeer;
function cloudWeg() {
  phoneSignInTried = true; if ($("#app").hidden) { $("#login").hidden = false; features.voorkant.toon(); }
  $("#loginError").textContent = "Je cloud is nu niet bereikbaar. De app probeert het vanzelf opnieuw.";
  clearTimeout(straksWeer); straksWeer = setTimeout(() => { phoneSignInTried = false; $("#loginError").textContent = ""; boot(); }, 10_000);
}
export let booted = false;
/** De app is al te zien, maar boot() moet het eerste scherm nog openen. Ga je intussen ergens heen, dan opent hij dat: anders tekent hij het zo nog eens, over wat je net typte heen. */
export let opentZo = false;
/** Klaar zodra bekend is of deze cloud op meer servers kan draaien: pas dan staat vast welke schermen erbij horen. */
export let serversBekend = Promise.resolve();
/** Is je cloud net even weg (hij werkt zichzelf bij), dan vragen we het straks nog eens. */
const zoekServers = () => api("/api/cluster/status").then((c) => { if (c.enabled) { $('[data-tab="nodes"]').hidden = false; features.menu.bij(); } }).catch(() => { setTimeout(zoekServers, 10_000); });
export async function boot() {
  if (maaktAf()) return;
  clearTimeout(straksWeer); // logde je intussen zelf in, dan zou de app straks onder je handen opnieuw laden
  let r;
  try { r = await api("/api/me"); me = r.user; zetCloudAdres(me.cloudAdres); features.bijwerken.versie(r.version); kijkVersie(); } catch (err) { return err.status === undefined || err.status >= 502 ? cloudWeg() : showLogin(); }
  if (await taalVanAccount(r.taal)) return;
  features.indeling.zet(r.indeling); features.achterfoto.zet(me.achterfoto); features.thema.zet(me.thema); features.agendagedrag.start(); features.opbouw.bij();
  // Het beginscherm staat in het adres voordat de app zichtbaar is; ga je meteen ergens heen, dan loopt dat niet door elkaar.
  if (!location.hash && !r.tweedeStap?.nu && !me.gast) history.replaceState(null, "", "#" + (linking && canOpenApp ? "instellingen/telefoon" : features.indeling.start()));
  $("#login").hidden = true; $("#invite").hidden = true; $("#app").hidden = false; weerIngelogd();
  if (r.tweedeStap?.nu) return features.eisen.eerst();
  if (me.gast) return features.gasten.scherm();
  features.boot();
  document.documentElement.classList.toggle("not-owner", !isOwner());
  $$("[data-owner]").forEach((el) => (el.hidden = !isOwner()));
  $("#logout").title = `Uitloggen (${me.address})`;
  if (booted) { location.reload(); return; } // andere gebruiker: alles opnieuw laden
  booted = true; features.verversen.begin();
  opentZo = true;
  try { await Promise.all([features.postvakken.load(), features.omgevingen.laad()]); } finally { opentZo = false; }
  features.postvakken.teken();
  if (isOwner()) serversBekend = zoekServers();
  openEerste(location.hash.slice(1) || (linking && canOpenApp ? "instellingen/telefoon" : features.indeling.start()));
  features.inloggen.ingelogd(); features.computer.ingelogd();
  if (isOwner()) {
    refreshHealthBanner();
    setInterval(refreshHealthBanner, 5 * 60_000);
  }
}

export async function showInvite(code) {
  $("#app").hidden = true; $("#login").hidden = true; $("#invite").hidden = false; features.voorkant.toon();
  const f = $("#inviteForm");
  let who;
  try { who = await api("/api/invite/" + encodeURIComponent(code)); }
  catch (err) {
    $("#inviteWho").textContent = err.message;
    [...f.elements].forEach((el) => { if (el.tagName !== "BUTTON") el.hidden = true; });
    f.querySelector("small").hidden = true;
    f.querySelector("button").textContent = "Naar inloggen";
    f.onsubmit = (e) => { e.preventDefault(); history.replaceState(null, "", "/"); showLogin(); };
    return;
  }
  $("#inviteWho").innerHTML = `Hallo ${esc(who.name)}. Je mailadres is <b>${esc(who.address)}</b>. Kies een wachtwoord om in te loggen.`;
  $("#inviteAddress").value = who.address;
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (f.elements.password.value !== f.elements.again.value) { $("#inviteError").textContent = "De twee wachtwoorden zijn niet gelijk"; return; }
    try {
      await api("/api/invite/" + encodeURIComponent(code), { method: "POST", body: { password: f.elements.password.value } });
      history.replaceState(null, "", "/");
      boot();
    } catch (err) { $("#inviteError").textContent = err.message; }
  };
  f.elements.password.focus();
}

/** De knoppen op dit scherm; app.js roept dit één keer aan. */
export function startInloggen() {
  $$("[data-openapp]").forEach((a) => { a.href = "eigencloud://verbinden?cloud=" + encodeURIComponent(location.origin); });
  $("#appHere").hidden = !canOpenApp;
  $("#appScan").hidden = canOpenApp;
  $("#appQr").hidden = canOpenApp;
  setInterval(kijkVersie, 60_000);
  document.addEventListener("visibilitychange", kijkVersie);
  // Een tik op de versie: bij Updates staat wat elke server en je app hebben. Is dat er niet, dan in de app het blok App.
  $$("button[data-versies]").forEach((b) => (b.onclick = () => {
    if (isOwner() && !$('[data-tab="nodes"]').hidden) { location.hash = "instellingen/voortgang"; return; }
    if (phone) { phoneFold.open = "App"; location.hash = "instellingen/telefoon"; return; }
    location.hash = isOwner() ? "instellingen/gezondheid" : "instellingen";
  }));
  window.addEventListener("eigenphone", (e) => { if (e.detail?.type === "signIn" && !e.detail.ok) $("#loginError").textContent = ""; });
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = { password: $("#password").value, code: $("#loginCode").value };
    if (!$("#loginUser").hidden && $("#loginUser").value.trim()) body.user = $("#loginUser").value.trim();
    try {
      await api("/api/login", { method: "POST", body }); $("#password").value = ""; $("#loginError").textContent = "";
      await boot();
      window.EigenPhone?.loggedIn?.(body.user ?? "", body.password, isOwner()); // de app onthoudt het om later zelf in te loggen
    }
    catch (err) { $("#loginError").textContent = err.message; if (err.mfaRequired) { $("#loginFactor").hidden = false; $("#loginCode").focus(); } }
  });
  $("#passkeyLogin").onclick = async () => {
    $("#loginError").textContent = "";
    try { await loginWithPasskey(); $("#password").value = ""; boot(); }
    catch (err) { $("#loginError").textContent = err.message; }
  };
  $("#telefoonLogin").onclick = async () => {
    const knop = $("#telefoonLogin"), veld = $("#loginUser");
    if (!veld.hidden && !veld.value.trim()) { veld.reportValidity(); return; }
    $("#loginError").textContent = ""; knop.disabled = true;
    try { if (await loginMetTelefoon($("#telefoonVraag"), veld.hidden ? "" : veld.value.trim())) { $("#password").value = ""; boot(); } }
    catch (err) { $("#loginError").textContent = err.message; }
    finally { knop.disabled = false; }
  };
  $("#logout").onclick = async () => {
    if (vertrekt) return;
    if (navigator.serviceWorker?.controller && await features.offline.wacht() && !confirm("Er staan nog wijzigingen op dit apparaat die niet in je cloud staan. Als je uitlogt zijn ze weg. Toch uitloggen?")) return;
    vertrekt = true;
    try { await telefoonWeg(api); window.EigenPhone?.loggedOut?.(); await features.zoeken.vergeet(); await features.clearOffline(); await api("/api/logout", { method: "POST" }); }
    catch (err) { vertrekt = false; if ($("#app").hidden) showLogin(); throw err; }
    if (booted) return location.reload();
    vertrekt = false; showLogin();
  };
}
