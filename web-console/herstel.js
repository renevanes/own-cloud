/** Alles terughalen met de herstelsleutel, uit de opslag of van je dienst. */
import { $, api, busy, DEVICE, formMsg, root } from "./basis.js";
import { storeFields, wireStoreFields } from "./beginnen.js";
import { enrollAfterCreate, fingerVault } from "./kluis.js";
import { vouw } from "./kort.js";
import { boot } from "./scherm.js";
import { state } from "./stand.js";
import { goHash } from "./terug.js";

export function renderRecover() {
  const offers = state.offers.stores;
  root.innerHTML = `<section class="center" style="max-width:620px">
    <h1>Herstellen met je sleutel</h1>
    <p class="lead">Met je herstelsleutel en de toegang tot één opslag haalt de console alle instellingen terug.</p>
    ${state.dienst ? `<p><button type="button" class="btn" id="viaDienst">Herstellen via de Eigen Cloud Dienst</button><br><small>Heb je een pakket bij de dienst? Dan heb je alleen je e-mailadres en je herstelsleutel nodig.</small></p>` : ""}
    <form class="fields" id="f">
      <h2 style="margin:8px 0 0">Je herstelsleutel</h2>
      <label>Herstelsleutel<input name="key" placeholder="8 groepen van 8 tekens" autocomplete="off" required><small>Spaties maken niet uit.</small></label>
      <h2 style="margin:8px 0 0">Een opslag waar je back-ups staan</h2>
      ${storeFields(offers)}
      <label>Bucket<input name="bucket"><small>Weet je het niet meer? Laat leeg, dan zoekt de console zelf.</small></label>
      <h2 style="margin:8px 0 0">Nieuwe kluis op ${DEVICE}</h2>
      ${fingerVault() ? `<p class="muted" style="margin:0">Op deze telefoon gaat de kluis daarna open met je vingerafdruk, en anders met deze herstelsleutel.</p>` : `<label>Wachtwoordzin<input type="password" name="pass" minlength="12" required></label>`}
      <p class="msg"></p>
      <div><button class="btn primary">Herstellen</button> <button type="button" class="link" id="back">Terug</button></div>
    </form></section>`;
  const f = $("#f");
  vouw(f, "h2");
  wireStoreFields(f, offers);
  $("#back").onclick = () => goHash("");
  if ($("#viaDienst")) $("#viaDienst").onclick = () => goHash("herstellen-dienst");
  f.onsubmit = async (e) => {
    e.preventDefault();
    const o = offers.find((x) => x.id === f.offer.value), r = o.regions.find((x) => x.id === f.region.value);
    if (o.id === "localfs" && !f.bucket.value) return formMsg(f, "Vul de map in waar je back-ups staan");
    const store = o.id === "localfs"
      ? { name: "herstel", type: "fs", purpose: "replica", dir: f.bucket.value }
      : { name: "herstel", type: "s3", purpose: "replica", endpoint: o.customEndpoint ? f.endpoint.value : r.endpoint, region: r.id, bucket: f.bucket.value, accessKey: f.accessKey.value, secretKey: f.secretKey.value };
    try { await busy($("button", f), () => api("/api/setup/recover", { method: "POST", body: { masterKey: f.key.value, ...(f.pass ? { passphrase: f.pass.value } : { useKey: true }), store } })); if (!f.pass) await enrollAfterCreate({ useKey: true }); location.hash = ""; boot(); }
    catch (err) { formMsg(f, err.message); }
  };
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
