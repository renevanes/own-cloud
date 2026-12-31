/** Instellingen → Telefoon: wat alleen in de Android-app kan. */
import { houdtTegen, weigering, weigerZin } from "/shared/updateweigering.js";
import { foldSections, phoneScreen } from "../features/fold.js";
import { $, api, esc, phone } from "./basis.js";
import { phoneFold } from "./gezondheid.js";
import { canOpenApp, linking, me } from "./inloggen.js";
import { features } from "./onderdelen.js";

let phoneUpdateMsg = "";
let phoneAskScope = false, phoneWas = "", meldenGeweigerd = false;

const when = (ms) => {
  if (!ms) return "nog niet";
  const d = new Date(ms), today = new Date().toDateString();
  const hm = d.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === today ? `vandaag ${hm}` : `${d.toLocaleDateString("nl-NL", { day: "numeric", month: "short" })} ${hm}`;
};

export function renderPhone() {
  if (!phone) {
    const web = $("#phoneWeb");
    if (phoneScreen() && !web.dataset.folded) { web.dataset.folded = "1"; foldSections(web, { open: web.querySelector(linking && canOpenApp ? "#appVerbinden" : "h3").textContent }); }
    api("/app/update.json").then((u) => { $("#apkLine").hidden = false; $("#apkNone").hidden = true; $("#apkVersion").textContent = `versie ${u.version}`; }).catch(() => {});
    return;
  }
  $("#phoneWeb").hidden = true;
  const box = $("#phoneApp");
  box.hidden = false;
  let i;
  try { phoneWas = phone.info(); i = JSON.parse(phoneWas); } catch { return; }
  if (!i) return;
  // Nam de telefoon de nieuwe versie niet aan, dan staat hier waarom (shared/updateweigering.js).
  const niet = i.updates.status.available ? weigering(i.updates.status) : null, updateFout = phoneUpdateMsg || (niet ? weigerZin(niet, i.updates.status.available) : i.updates.status.error);
  // Aan is pas aan als Android het ook toestaat; anders lijkt het of er meldingen komen.
  const meldt = i.notify.all && i.notify.permitted !== false;
  const b = i.backup, sw = (flag, on, label, sub = "") =>
    `<label class="switch"><input type="checkbox" data-flag="${flag}" ${on ? "checked" : ""}><span><b>${label}</b>${sub ? `<small>${sub}</small>` : ""}</span></label>`;
  // Wat op de telefoon zelf staat, los van je cloud, opent hier en nergens anders (OnPhoneActivity.java).
  const hier = (adres, naam, wat) => (typeof phone.openOnPhone !== "function" ? "" : `<div class="phone-hier"><p class="muted"><small>${wat}</small></p><div class="row-actions"><button class="ghost" data-hier="${adres}">${naam}</button></div></div>`);
  // Alleen wat je moet weten: niet dat hij later verder gaat of net pas aan staat.
  const stuck = b.state === "verbinding weg" ? "Je cloud was even niet bereikbaar; de app probeert het straks weer"
    : b.state === "Je cloud heeft geen ruimte meer" ? "Je cloud heeft geen ruimte meer. Je foto's wachten op deze telefoon en gaan vanzelf verder als er weer ruimte is" : /^Log opnieuw/.test(b.state ?? "") ? b.stateText ?? b.state : "";
  const backupLine = !b.photos ? "" : b.blocker ? `<p class="phone-state warn">${esc(b.blocker)}${b.pending > 0 ? ` · nog ${b.pending} te gaan` : ""}</p>`
    : `<p class="phone-state${stuck ? " warn" : ""}">${stuck ? `${esc(stuck)} · ` : ""}${b.pending > 0 ? `Nog ${b.pending} te gaan · ` : b.failed ? "" : "Alles staat erin · "}laatste back-up ${when(b.last)}${b.failed ? ` · ${b.failed} ${b.failed === 1 ? "bestand kon" : "bestanden konden"} niet mee` : ""}</p>`;
  // De app zet "let" ook in "error", voor een cloud van voor 30-12-2026.
  const contactFout = i.contacts?.error && i.contacts.error !== i.contacts.let ? i.contacts.error : "";
  box.innerHTML = `
    ${features.wissel.uitleg()}
    ${i.backgroundLogin ? "" : `<p class="note">Log hier één keer in en sluit de app niet af met uitloggen: dan kan de app op de achtergrond je foto's, agenda en mail bijwerken.</p>`}
    ${i.backgroundLogin && i.sync?.error ? `<p class="phone-state warn">${esc(i.sync.error)}</p>` : ""}
    <div class="phone-block">
      <h3>Foto's en video's</h3>
      ${phoneAskScope ? `<div class="phone-ask"><p>Wat moet er naar je cloud?</p>
        <div class="row-actions"><button class="primary" data-scope="all">Alles, ook wat er al op staat</button><button class="ghost" data-scope="now">Alleen nieuwe foto's</button></div></div>`
      : sw("backupPhotos", b.photos, "Automatisch in je cloud zetten", "Nieuwe foto's gaan binnen een paar minuten naar je cloud. Dubbele worden overgeslagen.")}
      ${b.photos ? `<div class="phone-sub">
        ${sw("backupVideos", b.videos, "Ook video's")}
        ${sw("backupWifiOnly", b.wifiOnly, "Alleen via wifi")}
        ${sw("backupChargingOnly", b.chargingOnly, "Alleen tijdens opladen")}
        ${backupLine}
        <div class="row-actions"><button class="ghost" id="phoneSync">Nu bijwerken</button></div></div>` : ""}
      ${hier("#fotos", "Foto's op deze telefoon", "Mappen kiezen, ruimte vrijmaken en foto's uit Google halen.")}
      <p class="muted"><small>Je kunt ook vanuit de galerij of een andere app <b>Delen → Eigen Cloud</b> kiezen. Met <b>Bestanden in Eigen Cloud</b> gaat elk soort bestand naar Bestanden.</small></p>
    </div>
    <div class="phone-block">
      <h3>Agenda</h3>
      ${features.telefoonagenda.blok(i.calendarIn, sw, when)}
      ${sw("calendar", i.calendar.on, "In de agenda-app van je telefoon", "In twee richtingen: wat je in de agenda-app maakt, wijzigt of verwijdert in de agenda Eigen Cloud, staat binnen een kwartier ook in je cloud. Een herhalende afspraak wijzig je hier.")}
      ${i.calendar.on ? `<p class="phone-state${i.calendar.error ? " warn" : ""}">${i.calendar.error ? esc(i.calendar.error) : `${i.calendar.count} afspraken · bijgewerkt ${when(i.calendar.last)}`}</p>` : ""}
      ${hier("#agenda", "Agenda op deze telefoon", "Je Google-agenda los van je cloud, en een reservekopie ervan.")}
    </div>
    ${i.contacts ? `<div class="phone-block">
      <h3>Contacten</h3>
      ${features.telefooncontacten.blok(i.contactsIn, sw, when)}
      ${sw("contacts", i.contacts.on, "In de contacten-app van je telefoon", "In twee richtingen, onder het account Eigen Cloud: wat je daar maakt, wijzigt of verwijdert, staat binnen een kwartier ook in je cloud. Naam, foto, mailadressen, nummers, adressen, verjaardag, bedrijf en notitie gaan mee.")}
      ${i.contacts.on ? `<p class="phone-state${contactFout ? " warn" : ""}">${contactFout ? esc(contactFout) : `${i.contacts.count} contacten · bijgewerkt ${when(i.contacts.last)}`}</p>${i.contacts.let ? `<p class="phone-state warn">${esc(i.contacts.let)}</p>` : ""}` : ""}
    </div>` : ""}
    ${typeof phone.widget === "function" ? `<div class="phone-block">
      <h3>Widgets</h3>
      <p>Je agenda en taken op het beginscherm van je telefoon. Taken vink je daar meteen af.</p>
      <div class="row-actions"><button class="ghost" data-widget="agenda">Agenda erbij</button><button class="ghost" data-widget="taken">Taken erbij</button>${typeof phone.klok === "function" && me?.onderdelen?.includes("werk") ? '<button class="ghost" data-widget="klok">Stopwatch erbij</button>' : ""}</div>
    </div>` : ""}
    <div class="phone-block">
      <h3>Meldingen</h3>
      ${i.notify.all === undefined ? `${sw("notifyMail", i.notify.mail, "Nieuwe mail")}
      ${i.notify.tasks === undefined ? "" : sw("notifyTasks", i.notify.tasks, "Herinneringen van taken")}
      ${sw("notifyHealth", i.notify.health, "Als er iets mis is met je cloud")}` : `${sw("notify", meldt, "Meldingen op deze telefoon")}
      <div class="row-actions"><a class="btn ghost" href="#instellingen/meldingen">Kiezen waarvan en wanneer</a></div>`}
      ${!i.notify.permitted && (i.notify.all === undefined ? i.notify.mail || i.notify.health || i.notify.tasks : meldenGeweigerd) ? `<p class="phone-state warn">Meldingen staan uit voor deze app in de instellingen van je telefoon.</p>` : ""}
      ${i.push ? `${sw("push", i.push.on, "Direct melden", i.push.available ? `Via ${esc(i.push.distributor)}: nieuwe mail en andere meldingen binnen een paar seconden in plaats van na een kwartier. Er gaat alleen een versleuteld seintje mee, geen inhoud.` : "Installeer eerst een app voor directe meldingen, zoals ntfy (via F-Droid). Kies daarin bij voorkeur een server in Europa.")}
      ${i.push.on ? `<p class="phone-state${i.push.state && !i.push.connected ? " warn" : ""}">${esc(i.push.connected ? "Verbonden: je cloud meldt alles direct." : i.push.state || "Bezig met aanmelden…")}</p>` : ""}` : ""}
      <p class="muted"><small>${i.push?.on && i.push.connected ? "Daarnaast kijkt de app elk kwartier zelf, voor het geval een seintje niet aankomt." : "Zonder Google-diensten kijkt de app zelf elk kwartier, en meteen als je hem opent. Een melding kan dus tot een kwartier later komen."}</small></p>
    </div>
    ${me?.owner ? features.telefoonkopie.blok(i.kopie, when) : ""}
    ${features.appslot.blok(i.slot)}
    ${features.zelfcontrole.blok()}
    <div class="phone-block">
      <h3>App</h3>
      <p>Versie van de app: <b>${esc(i.version)}</b>${features.bijwerken.nu() ? `<br>Versie van je cloud: <b>${esc(features.bijwerken.nu())}</b>` : ""}${me?.owner && !$('[data-tab="nodes"]').hidden ? `<br><a href="#instellingen/voortgang">Versie van elke server bekijken</a>` : ""}</p>
      ${i.updates.status.available ? `<p><b>Versie ${esc(i.updates.status.available)} van de app is beschikbaar</b></p>` : ""}
      ${sw("updates", i.updates.on, "Automatisch bijwerken", "De app kijkt elk kwartier, en meteen als je hem opent. Meldingen hoeven hiervoor niet aan.")}
      ${i.updates.on ? `<div class="phone-sub">
        ${sw("autoInstall", i.updates.status.auto, "Zelf installeren via wifi", "Zonder tik vanaf Android 12, na de eerste keer. Gebruik je de app, dan wacht hij tot je klaar bent.")}
        ${i.updates.status.auto && i.updates.status.mobiel !== undefined ? sw("update.mobiel", i.updates.status.mobiel, "Ook via mobiele data", "Ongeveer 10 MB per versie. In het buitenland alleen via wifi.") : ""}
        ${i.updates.status.auto && !i.updates.status.canInstall ? `<p class="phone-state warn">Android moet Eigen Cloud nog toestaan om updates te installeren.</p>
          <div class="row-actions"><button class="primary" id="phoneAllow">Toestaan</button></div>` : ""}
      </div>` : ""}
      ${i.updates.status.checked ? `<p class="phone-state">Laatst gekeken: ${when(i.updates.status.checked)}</p>` : ""}
      <div class="row-actions">${i.updates.status.available ? `<button class="primary" id="phoneInstall">Nu bijwerken</button>` : `<button class="ghost" id="phoneCheck">Zoeken naar nieuwe versie</button>`}${i.updates.status.available ? features.watnieuw.knop(i.version, i.updates.status.available, "app", "Wat verandert er") : ""}<a class="btn ghost" id="phoneNews" href="#instellingen/watnieuw">Wat is er nieuw</a></div>
      ${updateFout ? `<p class="phone-state${phoneUpdateMsg ? "" : " warn"}">${esc(updateFout)}${houdtTegen(niet) ? ` <button type="button" class="link" id="phoneWatNu">Wat nu?</button>` : ""}</p>` : ""}
      <p><button class="link danger" id="phoneForget">Deze telefoon loskoppelen</button>${typeof phone.resetApp === "function" ? ` · <a href="https://appassets.androidplatform.net/start.html#over">Over deze app en opnieuw instellen</a>` : ""}</p>
    </div>`;
  if (phoneScreen()) {
    // Elk onderdeel (foto's, agenda, contacten …) een uitklapblok, met rechts of het aan staat.
    const stand = { "Foto's en video's": b.photos, Agenda: i.calendar.on || i.calendarIn?.on, Contacten: i.contacts?.on || i.contactsIn?.on, Meldingen: i.notify.all === undefined ? i.notify.mail || i.notify.health : meldt, "Slot op de app": i.slot?.on && i.slot.kan, "Kopie op deze telefoon": i.kopie?.aan };
    box.querySelectorAll(".phone-block").forEach((bl) => {
      const h = bl.querySelector("h3");
      if (h.textContent in stand) h.dataset.state = stand[h.textContent] ? "Aan" : "Uit";
      bl.replaceWith(...bl.childNodes);
    });
    foldSections(box, phoneFold);
  }
  box.querySelectorAll("[data-flag]").forEach((el) => el.onchange = () => {
    if (el.dataset.flag === "backupPhotos" && el.checked && !b.last && !phoneAskScope) { phoneAskScope = true; return renderPhone(); }
    // Uitzetten haalt de contacten onder Eigen Cloud van de telefoon; wat niet in de cloud staat is dan weg.
    if (el.dataset.flag === "contacts" && !el.checked && i.contacts.let && !confirm(`${i.contacts.let}.\n\nZet je dit uit, dan ben je dat kwijt. Toch uitzetten?`)) { el.checked = true; return; }
    phone.set(el.dataset.flag, el.checked);
  });
  box.querySelectorAll("[data-scope]").forEach((el) => el.onclick = () => { phoneAskScope = false; phone.backupFrom(el.dataset.scope); phone.set("backupPhotos", true); });
  $("#phoneSync")?.addEventListener("click", (e) => { phone.syncNow(); e.target.textContent = "Bezig…"; e.target.disabled = true; setTimeout(renderPhone, 4000); });
  box.querySelectorAll("[data-hier]").forEach((el) => el.onclick = () => phone.openOnPhone(el.dataset.hier));
  box.querySelectorAll("[data-widget]").forEach((el) => el.onclick = () => phone.widget(el.dataset.widget));
  $("#phoneCheck")?.addEventListener("click", (e) => { e.target.textContent = "Bezig…"; e.target.disabled = true; phoneUpdateMsg = ""; phone.checkUpdate(); });
  $("#phoneInstall")?.addEventListener("click", (e) => { e.target.textContent = "Bezig…"; e.target.disabled = true; phone.installUpdate(); });
  $("#phoneWatNu")?.addEventListener("click", () => features.bijwerken.watNu());
  $("#phoneAllow")?.addEventListener("click", () => phone.allowInstalls());
  $("#phoneForget").onclick = () => { if (features.wissel.loskoppelen()) phone.forget(); };
}

/** De knoppen op dit scherm; app.js roept dit één keer aan. */
export function startTelefoon() {
  if (phone) {
    document.documentElement.classList.add("in-app");
    window.addEventListener("eigenphone", (e) => {
      if (e.detail?.type === "updateStand") return; // de strook onderin (features/bijwerken.js)
      if (e.detail?.type === "changed" && e.detail.flag === "notify") meldenGeweigerd = !!e.detail.denied;
      if (e.detail?.type === "update") phoneUpdateMsg = e.detail.error ?? (e.detail.installing ? `Versie ${e.detail.installing} wordt opgehaald en geïnstalleerd…` : e.detail.available ? "" : "Je hebt de nieuwste versie.");
      if (!$("#phoneApp").closest(".settings-sec").hidden) renderPhone();
    });
  }
  // Hoeveel foto's er nog naar je cloud moeten, loopt mee zolang je kijkt. Alleen opnieuw tekenen als er iets veranderde.
  if (phone) features.verversen.houdBij("telefoon", () => {
    const nu = phone.info(); if (phoneAskScope || nu === phoneWas) { const i = JSON.parse(nu); return i?.backup?.pending > 0 || !!i?.kopie?.bezig; }
    renderPhone(); return true;
  });
}
