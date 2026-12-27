/** Wachtwoorden laten maken, bewaren en kopiëren. */
import { icoon } from "/shared/iconen.js";
import { $, api, busy, esc, formMsg, NATIVE, root } from "./basis.js";
import { fingerVault } from "./kluis.js";

/** Zonder tekens die op elkaar lijken (I/l/1, O/0): 24 + 24 + 8 = 56 tekens. */
const PW_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

/** Een sterk wachtwoord dat je nog kunt overtypen: vier groepjes van vijf (ruim 110 bits), met hoofdletter, kleine letter en cijfer. */
/**
 * Een veld alvast invullen met een aanname. Het veld krijgt het label "Aanname" met uitleg; zodra je het zelf
 * aanpast, verdwijnt dat. Een veld dat je zelf invulde, blijft zoals het is. Opnieuw aanroepen werkt een nog
 * niet aangepaste aanname bij.
 */
export function aanname(input, waarde, uitleg) {
  if (!input || !waarde || (input.value.trim() && !input.classList.contains("aanname"))) return;
  input.value = waarde;
  input.classList.add("aanname");
  const label = input.closest("label");
  let tag = label?.querySelector(".aanname-tag");
  if (label && !tag) { tag = document.createElement("small"); tag.className = "aanname-tag"; label.appendChild(tag); }
  if (tag) tag.innerHTML = `<b>Aanname</b> ${esc(uitleg)}`;
  if (!input.dataset.aanname) {
    input.dataset.aanname = "1";
    // Capture: dit gaat vóór andere input-handlers, zodat die het veld al als "zelf ingevuld" zien.
    input.addEventListener("input", () => { input.classList.remove("aanname"); label?.querySelector(".aanname-tag")?.remove(); }, true);
  }
}

/** Een aanname weghalen (het veld wordt weer leeg), bijvoorbeeld als hij bij een andere keuze niet meer past. */
export function geenAanname(input) {
  if (!input?.classList.contains("aanname")) return;
  input.value = "";
  input.classList.remove("aanname");
  input.closest("label")?.querySelector(".aanname-tag")?.remove();
}

/** Een vrije naam voorstellen voor een gratis adres: het begin van je mailadres als dat er is, plus een paar letters. */
let naamStaart = null;
export function naamVoorstel(email) {
  const rnd = naamStaart ??= Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
  const basis = String(email ?? "").split("@")[0].toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20);
  return `${basis || "cloud"}-${rnd}`;
}

/** Het deel vóór de @ voorstellen: dat van je huidige mailadres, anders "post". */
export const mailboxVoorstel = (email) => (String(email ?? "").split("@")[0].toLowerCase().replace(/[^a-z0-9._+-]+/g, "") || "post").slice(0, 40);

export function makePassword() {
  const b = new Uint8Array(1);
  const pick = () => { do crypto.getRandomValues(b); while (b[0] >= 224); return PW_CHARS[b[0] % 56]; };
  for (;;) {
    const p = Array.from({ length: 4 }, () => Array.from({ length: 5 }, pick).join("")).join("-");
    if (/[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p)) return p;
  }
}

/** Naar het klembord; in de app als gevoelig gemarkeerd (Android toont het dan niet in de melding). */
async function copySecret(text) {
  try { if (NATIVE?.copySecret) { NATIVE.copySecret(text); return true; } } catch { /* oude app */ }
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

/** Link "Wachtwoord laten maken" naast een "Account maken": opent het venster met de naam al ingevuld. */
export const pwLink = (naam) => `<a class="link" href="#" data-pwnew="${esc(naam)}">Wachtwoord laten maken</a>`;
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("[data-pwnew]");
  if (!a) return;
  e.preventDefault();
  pwNewDialog(a.dataset.pwnew);
});

/** Eén wachtwoord in een venster: tonen, kopiëren, en (behalve deSEC) wissen. */
function pwDialog(w, id, vast, onChange) {
  const dlg = document.createElement("dialog");
  dlg.className = "confirm";
  dlg.innerHTML = `<h2>${esc(w.naam)}</h2>
    ${w.gebruiker ? `<p class="muted" style="margin:0">${esc(w.gebruiker)}</p>` : ""}
    <p><code class="pw" style="font-size:1.15em;user-select:all;word-break:break-all">${esc(w.wachtwoord)}</code></p>
    <p class="msg"></p>
    <div class="row"><button class="btn primary" data-r="copy">Kopiëren</button>${vast ? "" : `<button class="btn danger" data-r="del">Wissen</button>`}<button class="btn quiet" data-r="close">Sluiten</button></div>`;
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
  const m = dlg.querySelector(".msg");
  dlg.onclick = async (e) => {
    const r = e.target.dataset?.r;
    if (r === "close") dlg.close();
    if (r === "copy") { const ok = await copySecret(w.wachtwoord); m.textContent = ok ? "Gekopieerd." : "Kopiëren lukte niet; selecteer het wachtwoord en kopieer het zelf."; m.className = "msg " + (ok ? "ok" : "err"); }
    if (r === "del") {
      if (!confirm(`Het wachtwoord van ${w.naam} wissen? Weet je het zelf niet meer, dan kun je het niet meer opvragen.`)) return;
      try { await api("/api/wachtwoorden/wissen", { method: "POST", body: { id } }); dlg.close(); onChange?.(); } catch (err) { m.textContent = err.message; m.className = "msg err"; }
    }
  };
}

/** Een nieuw wachtwoord laten maken (bijvoorbeeld voor een account bij een aanbieder); bewaard in de kluis. */
function pwNewDialog(naam = "", onChange) {
  const dlg = document.createElement("dialog");
  dlg.className = "confirm";
  dlg.innerHTML = `<h2>Wachtwoord laten maken</h2>
    <form class="fields" id="pwf">
      <label>Waarvoor<input name="naam" maxlength="60" placeholder="Bijvoorbeeld UpCloud" value="${esc(naam)}" required></label>
      <label>Gebruikersnaam of e-mailadres (mag leeg)<input name="gebruiker" autocomplete="off" autocapitalize="off"></label>
      <p class="msg"></p>
      <div class="row"><button class="btn primary">Maken en bewaren</button><button type="button" class="btn quiet" data-r="close">Annuleren</button></div>
    </form>`;
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
  dlg.querySelector("[data-r=close]").onclick = () => dlg.close();
  const f = dlg.querySelector("form");
  f.onsubmit = async (e) => {
    e.preventDefault();
    const w = { naam: f.naam.value.trim(), gebruiker: f.gebruiker.value.trim(), wachtwoord: makePassword() };
    try {
      const r = await busy(f.querySelector("button.primary"), () => api("/api/wachtwoorden", { method: "POST", body: w }));
      dlg.close();
      onChange?.();
      pwDialog(w, r.id, false, onChange);
    } catch (err) { formMsg(f, err.message); }
  };
}

/** Wachtwoorden die de console maakte, bewaard in de kluis (op de telefoon achter je vingerafdruk). Kort: alleen namen; tik om te tonen. */
export async function renderWachtwoorden() {
  let r;
  try { r = await api("/api/wachtwoorden"); } catch (err) { root.innerHTML = `<section class="center"><p class="msg err">${esc(err.message)}</p></section>`; return; }
  root.innerHTML = `<section class="center" style="max-width:620px">
    <h1>Wachtwoorden</h1>
    <p class="lead">Gemaakt door de console en bewaard in je kluis${fingerVault() ? ", achter je vingerafdruk" : ""}. Tik op een naam om het wachtwoord te zien.</p>
    <ul class="items">${r.items.length ? r.items.map((w) => `<li><span class="flag">${icoon("sleutel")}</span><a href="#" data-pw="${esc(w.id)}"><b>${esc(w.naam)}</b></a><span class="sub">${esc(w.gebruiker || "")}</span></li>`).join("") : `<li><span></span><span class="muted">Nog geen wachtwoorden</span></li>`}</ul>
    <div class="actions"><button class="btn primary" id="pwNew">Nieuw wachtwoord laten maken</button><a class="btn" href="#" id="back">Terug</a></div>
    <p class="msg" id="pwmsg"></p>
  </section>`;
  $("#pwNew").onclick = () => pwNewDialog("", renderWachtwoorden);
  root.querySelectorAll("[data-pw]").forEach((a) => a.onclick = async (e) => {
    e.preventDefault();
    const it = r.items.find((x) => x.id === a.dataset.pw);
    try { pwDialog(await api("/api/wachtwoorden/toon", { method: "POST", body: { id: it.id } }), it.id, it.vast, renderWachtwoorden); }
    catch (err) { $("#pwmsg").textContent = err.message; $("#pwmsg").className = "msg err"; }
  });
}
