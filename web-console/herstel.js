/** Alles terughalen met de herstelsleutel, uit de opslag of van je dienst. */
import { $, api, busy, DEVICE, formMsg, NATIVE, root } from "./basis.js";
import { storeFields, wireStoreFields } from "./beginnen.js";
import { leesBlad, sleutelUit } from "./blad.js";
import { enrollAfterCreate, fingerVault } from "./kluis.js";
import { vouw } from "./kort.js";
import { boot } from "./scherm.js";
import { state } from "./stand.js";
import { goHash } from "./terug.js";

export function renderRecover() {
  const offers = state.offers.stores;
  root.innerHTML = `<section class="center" style="max-width:620px">
    <h1>Je cloud terughalen</h1>
    <p class="lead">Pak je herstelblad erbij. Met de code die erop staat komt alles terug.</p>
    <form class="fields" id="scan">
      <input type="file" id="foto" accept="image/*" capture="environment" hidden>
      <div class="fields" id="begin"><div class="actions" style="margin:0"><button type="button" class="btn primary" id="maak">${NATIVE ? "Maak een foto van de code" : "Kies een foto van de code"}</button><button type="button" class="btn quiet" id="typ">Liever overtypen</button></div>
      <p class="muted" style="margin:0"><small>De foto blijft op ${DEVICE}. Staat er geen code op je blad, typ het dan over.</small></p></div>
      <div class="fields" id="gelezen" hidden>
        <p style="margin:0"><b>Je blad is gelezen.</b> Kies een wachtwoordzin voor de kluis op ${DEVICE}.</p>
        <label>Wachtwoordzin<input type="password" name="pass" minlength="12" autocomplete="new-password"></label>
        <div><button class="btn primary">Terughalen</button></div>
      </div>
      <p class="msg" role="status"></p>
    </form>
    <p><button type="button" class="btn" id="draait">Mijn cloud draait nog</button><br><small>Staat je cloud nog niet in Beheer, dan zet je hem erin met een code uit je cloud.</small></p>
    <p><button type="button" class="btn" id="techniek">Ik doe het technisch beheer</button><br><small>Met een code uit de cloud. Deze kluis kan minder dan die van de eigenaar.</small></p>
    ${state.dienst ? `<p><button type="button" class="btn" id="viaDienst">Herstellen via de Eigen Cloud Dienst</button><br><small>Heb je een pakket bij de dienst? Dan heb je alleen je e-mailadres en je herstelsleutel nodig.</small></p>` : ""}
    <form class="fields" id="f" hidden>
      <h2 style="margin:8px 0 0">Je herstelsleutel</h2>
      <label>Herstelsleutel<input name="key" placeholder="8 groepen van 8 tekens" autocomplete="off" required><small>Spaties maken niet uit.</small></label>
      <h2 style="margin:8px 0 0">Een opslag waar je back-ups staan</h2>
      ${storeFields(offers)}
      <label>Bucket<input name="bucket"><small>Weet je het niet meer? Laat leeg, dan zoekt de console zelf.</small></label>
      <h2 style="margin:8px 0 0">Nieuwe kluis op ${DEVICE}</h2>
      ${fingerVault() ? `<p class="muted" style="margin:0">Op deze telefoon gaat de kluis daarna open met je vingerafdruk, en anders met deze herstelsleutel.</p>` : `<label>Wachtwoordzin<input type="password" name="pass" minlength="12" required></label>`}
      <p class="msg"></p>
      <div><button class="btn primary">Herstellen</button></div>
    </form>
    <p><button type="button" class="link" id="back">Terug</button></p></section>`;
  const f = $("#f");
  scannen(f);
  vouw(f, "h2");
  wireStoreFields(f, offers);
  $("#back").onclick = () => goHash("");
  $("#draait").onclick = () => goHash("ophalen");
  $("#techniek").onclick = () => goHash("techniek");
  if ($("#viaDienst")) $("#viaDienst").onclick = () => goHash("herstellen-dienst");
  f.onsubmit = async (e) => {
    e.preventDefault();
    const o = offers.find((x) => x.id === f.offer.value), r = o.regions.find((x) => x.id === f.region.value);
    if (o.id === "localfs" && !f.bucket.value) return formMsg(f, "Vul de map in waar je back-ups staan");
    const store = o.id === "localfs"
      ? { name: "herstel", type: "fs", purpose: "replica", dir: f.bucket.value }
      : { name: "herstel", type: "s3", purpose: "replica", endpoint: o.customEndpoint ? f.endpoint.value : r.endpoint, region: r.id, bucket: f.bucket.value, accessKey: f.accessKey.value, secretKey: f.secretKey.value };
    try { await busy($("button.primary", f), () => haalTerug({ masterKey: f.key.value, store }, f.pass)); }
    catch (err) { formMsg(f, err.message); }
  };
}
/** `pass`: het veld met de wachtwoordzin; op een telefoon met vingerafdruk is dat er niet. */
async function haalTerug(wat, pass) {
  await api("/api/setup/recover", { method: "POST", body: { ...wat, ...(pass ? { passphrase: pass.value } : { useKey: true }) } });
  if (!pass) await enrollAfterCreate({ useKey: true });
  location.hash = ""; boot();
}
/** De code op het blad. Lukt het daarna niet (de opslag antwoordt niet, of de sleutel ervan is vervangen), dan staat het formulier klaar met wat we al weten. */
function scannen(typen) {
  const s = $("#scan"), foto = $("#foto"), knop = $("#maak"), eigen = fingerVault() ? null : s.pass;
  let code = "";
  const toonTypen = () => { typen.hidden = false; $("#typ").hidden = true; };
  const terug = async (bij) => {
    try { await busy(bij, () => haalTerug({ blad: code }, eigen)); }
    catch (err) { formMsg(s, err.message); typen.key.value = sleutelUit(code); toonTypen(); }
  };
  $("#typ").onclick = () => { toonTypen(); typen.key.focus(); };
  knop.onclick = () => foto.click();
  foto.onchange = async () => {
    const f = foto.files[0];
    foto.value = "";
    if (!f) return;
    formMsg(s, "", true);
    try { code = await busy(knop, () => leesBlad(f)); } catch (err) { return formMsg(s, err.message); }
    if (!eigen) return terug(knop);
    $("#begin").hidden = true; $("#gelezen").hidden = false; eigen.required = true; eigen.focus();
  };
  s.onsubmit = (e) => { e.preventDefault(); if (code) void terug($("button", $("#gelezen"))); };
}

export function renderRecoverDienst() {
  root.innerHTML = `<section class="center" style="max-width:620px">
    <h1>Herstellen via de Eigen Cloud Dienst</h1>
    <p class="lead">De dienst weet waar je opslag staat. Jouw gegevens kan hij niet lezen: daarvoor is je herstelsleutel nodig.</p>
    <form class="fields" id="f1">
      <label>E-mailadres van je pakket<input type="email" name="email" autocomplete="email" required></label>
      <p class="msg"></p>
      <div><button class="btn primary">Stuur code</button> <button type="button" class="link" id="back">Terug</button></div>
    </form>
    <form class="fields" id="f2" hidden>
      <label>Code uit de e-mail<input name="code" inputmode="numeric" autocomplete="one-time-code" required></label>
      <p class="msg"></p>
      <div><button class="btn primary">Bevestigen</button></div>
    </form>
    <form class="fields" id="f3" hidden>
      <label>Herstelsleutel<input name="key" placeholder="8 groepen van 8 tekens" autocomplete="off" required><small>Spaties maken niet uit.</small></label>
      ${fingerVault() ? `<p class="muted" style="margin:0">Op deze telefoon gaat de kluis daarna open met je vingerafdruk, en anders met deze herstelsleutel.</p>` : `<label>Nieuwe wachtwoordzin voor ${DEVICE}<input type="password" name="pass" minlength="12" required></label>`}
      <p class="msg"></p>
      <div><button class="btn primary">Herstellen</button></div>
    </form></section>`;
  const f1 = $("#f1"), f2 = $("#f2"), f3 = $("#f3");
  $("#back").onclick = () => goHash("herstellen");
  f1.onsubmit = async (e) => {
    e.preventDefault();
    try { await busy($("button", f1), () => api("/api/recover/dienst/login", { method: "POST", body: { email: f1.email.value } })); f1.hidden = true; f2.hidden = false; f2.code.focus(); }
    catch (err) { formMsg(f1, err.message); }
  };
  f2.onsubmit = async (e) => {
    e.preventDefault();
    try { await busy($("button", f2), () => api("/api/recover/dienst/verify", { method: "POST", body: { code: f2.code.value } })); f2.hidden = true; f3.hidden = false; f3.key.focus(); }
    catch (err) { formMsg(f2, err.message); }
  };
  f3.onsubmit = async (e) => {
    e.preventDefault();
    try { await busy($("button", f3), () => api("/api/setup/recover-dienst", { method: "POST", body: { masterKey: f3.key.value, ...(f3.pass ? { passphrase: f3.pass.value } : { useKey: true }) } })); if (!f3.pass) await enrollAfterCreate({ useKey: true }); location.hash = ""; boot(); }
    catch (err) { formMsg(f3, err.message); }
  };
}
