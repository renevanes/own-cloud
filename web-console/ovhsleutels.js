// Servers voor klanten bij OVHcloud: de drie sleutels van je Dienst (src/broker/ovh). Bewaren bestelt niets.
export function ovhSleutels(plek, ctx, { linkBtn, wireLinks, again }) {
  const { esc, a } = ctx, nu = a.accounts ?? {}, er = !!nu.ovhAppKey;
  plek.innerHTML = `<details${er ? " open" : ""}><summary>Servers bij OVHcloud huren</summary><div class="fields" style="margin-top:10px">
    <p class="muted" style="margin:0">Meestal goedkoper dan bij Hetzner. Je Dienst huurt een server per maand en geeft hem na een klant door aan de volgende.</p>
    <ol class="guide"><li><b>Een account bij OVHcloud</b>, met een betaalmethode die daar als voorkeur staat.</li>
      <li><b>Sleutels.</b> Log in op de pagina hieronder, geef de sleutel een naam en kies bij Validity <i>Unlimited</i>. De rechten staan er al in.
        <div>${linkBtn(ctx, ctx.links.ovh, "Sleutels maken bij OVHcloud")}</div></li></ol>
    <form class="fields">
      <label>Application key<input name="ovhAppKey" value="${esc(nu.ovhAppKey ?? "")}" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>
      <label>Application secret<input name="ovhAppSecret" value="${esc(nu.ovhAppSecret ?? "")}" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>
      <label>Consumer key<input name="ovhConsumerKey" value="${esc(nu.ovhConsumerKey ?? "")}" autocomplete="off" autocapitalize="off" spellcheck="false" required>
        <small>Bewaren kost niets. Je Dienst koopt pas servers als jij dat in het beheer aanzet, bij Aanbod.</small></label>
      <p class="msg"></p><div class="actions" style="margin:0"><button class="btn primary">Bewaren en controleren</button>${er ? `<button type="button" class="btn" data-weg>Sleutels weghalen</button>` : ""}</div></form></div></details>`;
  wireLinks(plek, ctx);
  const f = plek.querySelector("form"), namen = ["ovhAppKey", "ovhAppSecret", "ovhConsumerKey"];
  const bewaar = async (knop, body) => {
    try {
      const r = await ctx.busy(knop, () => ctx.api("/api/aanbieder/accounts", { method: "POST", body })), c = r.checks.find((x) => x.id === "ovh");
      ctx.a = await ctx.api("/api/aanbieder");
      if (c && !c.ok) { ctx.formMsg(f, c.detail); return again.rows(); }
      again(`<p class="msg ok" style="margin:0">${esc(c?.detail ?? "De sleutels zijn weg.")}${a.server ? " Het gaat in met Wijzigingen toepassen bij Je dienst." : ""}</p>`);
    } catch (err) { ctx.formMsg(f, err.message); }
  };
  f.onsubmit = (e) => { e.preventDefault(); bewaar(f.querySelector("button.primary"), Object.fromEntries(namen.map((n) => [n, f[n].value]))); };
  plek.querySelector("[data-weg]")?.addEventListener("click", (e) => bewaar(e.target, Object.fromEntries(namen.map((n) => [n, ""]))));
}
