/** Het begin: de kluis maken en openen, met vingerafdruk of wachtwoordzin. */
import { icoon } from "/shared/iconen.js";
import { $, api, busy, DEVICE, formMsg, NATIVE, root } from "./basis.js";
import { boot } from "./scherm.js";
import { state } from "./stand.js";
import { goHash } from "./terug.js";

// ═════════ De kluis: vingerafdruk of wachtwoordzin ═════════

/** Op een telefoon met vingerafdruk (of gezicht): geen wachtwoordzin, de herstelsleutel is de reserve. */
export const fingerVault = () => !!state?.biometric?.available;

/** Velden voor een nieuwe kluis. Met vingerafdruk: een korte uitleg, de wachtwoordzin alleen als je dat liever hebt. */
export function vaultFields(title) {
  const pass = (req) => `<div class="row"><label>Wachtwoordzin<input type="password" name="pass" minlength="12" autocomplete="new-password" ${req}></label>
      <label>Nog een keer<input type="password" name="pass2" minlength="12" autocomplete="new-password" ${req}></label></div>`;
  if (!fingerVault()) return `<h2 style="margin:0">${title}</h2>
      <p class="muted" style="margin:0">Alles wordt versleuteld bewaard op ${DEVICE}. Kies een wachtwoordzin die je nergens anders gebruikt, bijvoorbeeld vier losse woorden.</p>
      ${pass("required")}`;
  return `<p class="muted" style="margin:0"><b>Beveiligd met je vingerafdruk.</b> Lukt dat een keer niet, dan gebruik je je herstelsleutel. Die krijg je zo meteen.</p>
      <details class="passopt kort"><summary>Liever een wachtwoordzin</summary><div class="fields" style="margin-top:10px">${pass("")}</div></details>`;
}

/** Wat de kluis-velden naar de server sturen: { passphrase } of { useKey: true }. Gooit een fout als iets niet klopt. */
export function vaultBody(f) {
  const p = f.pass?.value ?? "";
  if (fingerVault() && !p && !(f.pass2?.value)) return { useKey: true };
  if (p.length < 12) throw new Error("Kies een wachtwoordzin van minstens 12 tekens");
  if (p !== f.pass2.value) throw new Error("De wachtwoordzinnen zijn niet gelijk");
  return { passphrase: p };
}

/** Na een nieuwe kluis zonder wachtwoordzin: meteen de vingerafdruk vastleggen (weigeren mag; dan de herstelsleutel). */
export async function enrollAfterCreate(body) {
  if (body.useKey) await api("/api/biometric/enroll", { method: "POST" }).catch(() => {});
}

/** De allereerste keer is de lijst met aanbieders nog onderweg: even wachten, zodat de keuzes niet verspringen terwijl je tikt. */
async function kijkAanbieders() {
  const lijst = api("/api/aanbieders").then((r) => { state.dienst = r.aanbieders.some((a) => a.bereikbaar); }).catch(() => {});
  await Promise.race([lijst, new Promise((klaar) => setTimeout(klaar, 2000))]);
  if (!state.dienst) void lijst.then(() => { if (state.dienst && $("#new")) teken(); });
}
export async function renderStart() {
  const hier = location.hash;
  if (!state.dienst) await kijkAanbieders();
  if (location.hash === hier && !state.vault) teken();
}
function teken() {
  root.innerHTML = `<section class="center">
    <h1>Je eigen cloud, op jouw plek in Europa.</h1>
    <p class="lead">Mail, agenda en foto's op servers die jij kiest. Hoe wil je beginnen?</p>
    <div class="choices">
      ${state.dienst ? `<button class="choice" id="klant"><span class="tegel">${icoon("wolk")}</span><b>Een cloud die voor je geregeld wordt</b><span class="muted">Bij een aanbieder, voor een vast bedrag per maand. Je hoeft niets van techniek te weten.</span></button>` : ""}
      <button class="choice" id="new"><span class="tegel">${icoon("server")}</span><b>Ik regel het zelf</b><span class="muted">Met je eigen account bij een hostingbedrijf. De app helpt je stap voor stap.</span></button>
      <button class="choice" id="recover"><span class="tegel">${icoon("sleutel")}</span><b>Ik heb al een Eigen Cloud</b><span class="muted">Op een nieuwe ${NATIVE ? "telefoon" : "computer"}, of na een storing: herstellen met je herstelsleutel. Ook voor het beheer van je Dienst.</span></button>
      <button class="choice" id="techniek"><span class="tegel">${icoon("server")}</span><b>Ik doe het technisch beheer</b><span class="muted">Met een code uit de cloud. Deze kluis kan minder: de cloud weer laten draaien, zonder de sleutels van de eigenaar.</span></button>
    </div><p style="margin-top:18px"><button class="link" id="provider">Aanbieder worden</button></p></section>`;
  $("#klant")?.addEventListener("click", () => goHash("klant"));
  $("#new").onclick = () => goHash("jij");
  $("#recover").onclick = () => goHash("herstellen");
  $("#techniek").onclick = () => goHash("techniek");
  $("#provider").onclick = () => goHash("aanbieder");
}

/** Aanbieder worden zonder eigen cloud: eerst een kluis op dit toestel (daarna de herstelsleutel, dan de stappen). */
export function renderAanbiederCreate() {
  root.innerHTML = `<section class="center">
    <h1>Aanbieder worden</h1>
    <p class="lead">Met een eigen Eigen Cloud Dienst nemen mensen bij jou een cloud, met jouw naam en prijzen.</p>
    <div class="panel" style="margin:0 0 22px"><b>Zo gaat het</b>
      <ol style="margin:6px 0 0;padding-left:1.3em">
        <li>${fingerVault() ? "Je beveiligt de app met je vingerafdruk." : `Je kiest een wachtwoordzin voor ${DEVICE}.`}</li>
        <li>Je schrijft je herstelsleutel op.</li>
        <li>Je kiest een naam, een adres en een server. Meer is niet nodig om je Dienst te starten.</li>
        <li>Betalingen, klantclouds en mail koppel je later, als je klanten wilt aannemen.</li>
      </ol>
      <small class="muted">Je hoeft nu nog niets klaar te hebben. Gratis beginnen kan, met een proefaccount. Een eigen cloud is niet nodig.</small></div>
    <form class="fields" id="f">
      ${vaultFields(`Kluis op ${DEVICE}`)}
      <p class="msg"></p>
      <div class="actions" style="margin:0"><button class="btn primary">Verder</button><button type="button" class="btn quiet" id="back">Terug</button></div>
    </form></section>`;
  $("#back").onclick = () => goHash("");
  const f = $("#f");
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const body = vaultBody(f);
      await busy($("button.primary", f), async () => { await api("/api/setup/aanbieder", { method: "POST", body }); await enrollAfterCreate(body); });
      location.hash = "aanbieder";
      boot();
    } catch (err) { formMsg(f, err.message); }
  };
}

export function renderLock() {
  const bio = state?.biometric ?? {};
  const kl = !!state?.keyLock; // kluis zonder wachtwoordzin: de herstelsleutel is de reserve
  const word = kl ? "herstelsleutel" : "wachtwoordzin";
  root.innerHTML = `<section class="center">
    <h1>Welkom terug</h1>
    <p class="lead">${bio.enrolled ? `Ontgrendel met je vingerafdruk of gezicht. Lukt dat niet, gebruik dan je ${word}${kl ? " van je herstelblad" : ""}.` : `Ontgrendel de kluis met je ${word}${kl ? " van je herstelblad" : ""}.`}</p>
    ${bio.enrolled ? `<p><button class="btn primary big" id="bio">Ontgrendelen met vingerafdruk</button></p>` : ""}
    <form class="fields" id="f">
      ${kl ? `<label>Herstelsleutel<input name="pass" placeholder="8 groepen van 8 tekens" autocomplete="off" autocapitalize="off" spellcheck="false" required ${bio.enrolled ? "" : "autofocus"}><small>Spaties maken niet uit.</small></label>`
        : `<label>Wachtwoordzin<input type="password" name="pass" autocomplete="current-password" required ${bio.enrolled ? "" : "autofocus"}></label>`}
      ${bio.available && !bio.enrolled ? `<label class="check"><input type="checkbox" name="enroll" checked> Voortaan ontgrendelen met vingerafdruk of gezicht</label>` : ""}
      <p class="msg"></p>
      <div><button class="btn ${bio.enrolled ? "" : "primary"}">Ontgrendelen</button></div>
    </form>
    <p style="margin-top:28px"><button class="link quiet" id="forgot">${kl ? "Herstelsleutel kwijt?" : "Wachtwoordzin vergeten?"}</button></p></section>`;
  $("#forgot").onclick = () => {
    const dlg = document.createElement("dialog");
    dlg.className = "confirm";
    dlg.innerHTML = kl ? `<h2>Herstelsleutel kwijt</h2>
      <p>Werkt je vingerafdruk nog? Ontgrendel dan daarmee en kijk bij <i>Herstelsleutel</i>: daar staat hij en kun je het herstelblad opnieuw afdrukken.</p>
      <p>Werkt ook je vingerafdruk niet meer, dan kan niemand deze kluis nog openen, ook wij niet. Je kunt hem dan wissen en opnieuw beginnen.</p>` : `<h2>Wachtwoordzin vergeten</h2>
      <p>De wachtwoordzin is nergens anders bewaard; ook wij kunnen hem niet terughalen. Je kunt de kluis op ${DEVICE} wissen en daarna opnieuw beginnen of herstellen.</p>
      <p>Draait je cloud al? Dan blijft hij gewoon draaien. Met je <b>herstelsleutel</b> (op je herstelblad) zet je het beheer daarna terug via <i>Ik heb al een Eigen Cloud</i>.</p>
      <p class="msg"></p>
      <div class="row"><button class="btn danger" data-r="wipe">Kluis wissen</button><button class="btn quiet" data-r="cancel">Annuleren</button></div>`;
    document.body.append(dlg);
    dlg.showModal();
    dlg.onclick = async (e) => {
      const r = e.target.dataset?.r;
      if (r === "cancel") { dlg.close(); dlg.remove(); }
      if (r === "wipe") {
        try { await busy(e.target, () => api("/api/vault/forget", { method: "POST", body: { confirm: true } })); dlg.close(); dlg.remove(); location.hash = ""; boot(); }
        catch (err) { const m = dlg.querySelector(".msg"); m.textContent = err.message; m.className = "msg err"; }
      }
    };
  };
  $("#bio")?.addEventListener("click", async (e) => {
    try { await busy(e.target, () => api("/api/unlock/biometric", { method: "POST" })); boot(); }
    catch (err) { formMsg($("#f"), err.message); }
  });
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await busy($("button", e.target), () => api("/api/unlock", { method: "POST", body: { passphrase: e.target.pass.value } }));
      if (e.target.enroll?.checked) await api("/api/biometric/enroll", { method: "POST" }).catch(() => {});
      boot();
    }
    catch (err) { formMsg(e.target, err.message); }
  };
  if (bio.enrolled && bio.auto) $("#bio").click();
}
