/** Inloggen bij de aanbieder met een code uit de mail: bij het bestellen, en opnieuw als de aanbieder je na lange tijd niet meer kent. */
import { $, api, busy, esc, formMsg } from "./basis.js";
import { config, zetConfig } from "./stand.js";
import { aanname } from "./wachtwoorden.js";

/** Zet het inloggen in `box`; daarna `klaar`. Loopt er al een bestelling, dan staat het adres vast: met een ander adres vind je hem niet terug. */
export function inlogVak(box, klaar) {
  const vast = config.dienst?.orderId ? config.dienst.email : null;
  box.innerHTML = `<form class="fields" data-inlog="adres">${vast ? `<p style="margin:0">We sturen een code naar <b>${esc(vast)}</b>.</p>` : ""}
      <label ${vast ? "hidden" : ""}>E-mailadres<input type="email" name="email" required value="${esc(vast ?? config.dienst?.email ?? "")}"></label>
      <p class="msg"></p><div><button class="btn primary">Stuur de code</button></div></form>
    <form class="fields" data-inlog="code" hidden><label>Code uit de mail<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required></label>
      <p class="msg"></p><div><button class="btn primary">Inloggen</button> <button type="button" class="link" data-inlog="opnieuw">Andere code sturen</button></div></form>`;
  const f = $("[data-inlog=adres]", box), g = $("[data-inlog=code]", box);
  if (!vast) aanname(f.email, config.alertEmail, "Je meldadres. Klopt het niet, typ dan een ander.");
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { await busy($("button", f), () => api("/api/dienst/login", { method: "POST", body: { email: f.email.value } })); f.hidden = true; g.hidden = false; g.code.focus(); formMsg(g, `De code is verstuurd naar ${f.email.value}.`, true); }
    catch (err) { formMsg(f, err.message); }
  };
  $("[data-inlog=opnieuw]", box).onclick = () => { g.hidden = true; f.hidden = false; };
  g.onsubmit = async (e) => {
    e.preventDefault();
    try { await busy($("button", g), () => api("/api/dienst/verify", { method: "POST", body: { code: g.code.value } })); zetConfig(await api("/api/config")); await klaar(); }
    catch (err) { formMsg(g, err.message); }
  };
}
