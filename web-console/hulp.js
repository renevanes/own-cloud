// Hulp van een aanbieder bij een cloud die je zelf regelt (src/broker/apart): servers, opslag en adres blijven op jouw naam.

/** `g`: api, esc, busy, eurStr, openCheckout, bedenktijd, config (de nieuwste ophalen) en `klaar` als het abonnement loopt. */
export async function hulpBlok(box, g) {
  const { api, esc, busy, eurStr } = g;
  let config = g.config, wacht = null;
  const fout = (e) => { const p = box.querySelector(".msg"); if (p) { p.textContent = e.message; p.className = "msg err"; } };
  const kop = (html) => { box.innerHTML = `<h2>Hulp van een aanbieder</h2>${html}<p class="msg"></p>`; };
  const ververs = async () => { config = await api("/api/config"); };

  if (config.dienst?.alleenHulp) return stand();
  // Alleen te zien als er een aanbieder is die dit doet.
  const lijst = (await api("/api/aanbieders").catch(() => ({ aanbieders: [] }))).aanbieders.filter((a) => a.bereikbaar !== false);
  const merken = (await Promise.all(lijst.map((a) => api(`/api/aanbieder/brand?url=${encodeURIComponent(a.url)}`).catch(() => null)))).filter((m) => m?.alleenHulp && m.bestellen !== false);
  if (!merken.length || !box.isConnected) return;
  kop(`<p>Je regelt je cloud zelf. Wil je iemand die meekijkt en je helpt? Je servers, opslag en adres blijven op jouw naam. De aanbieder krijgt geen sleutel van je cloud.</p>
    <ul class="items">${merken.map((m, i) => `<li><b>${esc(m.name)}</b><span class="sub">${eurStr(m.alleenHulp.monthly)} per maand</span><span class="end"><button class="btn" data-m="${i}">Kiezen</button></span></li>`).join("")}</ul>`);
  box.onclick = async (e) => {
    const i = e.target.closest?.("[data-m]")?.dataset.m;
    if (i === undefined) return;
    const m = merken[Number(i)];
    try { await busy(e.target, () => api("/api/dienst/select", { method: "POST", body: { url: m.url } })); await ververs(); box.onclick = null; if (config.dienst?.loggedIn) bestel(m); else inloggen(m); }
    catch (err) { fout(err); }
  };

  function inloggen(m) {
    kop(`<form class="fields" id="hm"><label>E-mailadres<input type="email" name="email" required value="${esc(config.dienst?.email ?? config.alertEmail ?? "")}"></label>
      <p class="muted" style="margin:0"><small>Je krijgt een code van zes cijfers. Een wachtwoord heb je niet nodig.</small></p><div><button class="btn primary">Stuur de code</button></div></form>`);
    const f = box.querySelector("form");
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { await busy(f.querySelector("button"), () => api("/api/dienst/login", { method: "POST", body: { email: f.email.value } })); code(m); } catch (err) { fout(err); }
    };
  }
  function code(m) {
    kop(`<form class="fields" id="hc"><label>Code uit de mail<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required></label>
      <div><button class="btn primary">Inloggen</button> <button type="button" class="link" id="hopnieuw">Andere code sturen</button></div></form>`);
    const f = box.querySelector("form");
    box.querySelector("#hopnieuw").onclick = () => inloggen(m);
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { await busy(f.querySelector("button"), () => api("/api/dienst/verify", { method: "POST", body: { code: f.code.value } })); await ververs(); bestel(m); } catch (err) { fout(err); }
    };
  }
  function bestel(m) {
    const link = (url, tekst) => (/^https?:/.test(url ?? "") ? `<a href="${esc(url)}" target="_blank" rel="noopener">${tekst}</a>` : tekst);
    kop(`<form class="fields" id="hb"><p style="margin:0"><b>${esc(m.name)}</b> · ${eurStr(m.alleenHulp.monthly)} per maand, met btw</p>
      <ul><li>Je kunt om hulp vragen vanuit je cloud.</li><li>De aanbieder krijgt een seintje als de techniek hapert. Wat er in je cloud staat, ziet hij niet.</li><li>Je servers en opslag betaal je zelf, zoals nu.</li><li>Opzeggen kan elke maand. Je cloud blijft dan gewoon draaien.</li></ul>
      <label class="check"><input type="checkbox" name="ok" required><span style="flex:1;min-width:0">Ik ga akkoord met de ${link(m.termsUrl, "voorwaarden")} en heb de ${link(m.privacyUrl, "privacyverklaring")} gelezen</span></label>${g.bedenktijd(m.url)}
      <div><button class="btn primary">Bestellen en betalen</button></div></form>`);
    const f = box.querySelector("form");
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { const r = await busy(f.querySelector("button"), () => api("/api/dienst/hulp", { method: "POST", body: { acceptTerms: f.ok.checked } })); g.openCheckout(r.checkoutUrl); await ververs(); stand(); } catch (err) { fout(err); }
    };
  }
  async function stand() {
    clearTimeout(wacht);
    if (!box.isConnected) return;
    let s;
    try { s = (await api("/api/dienst/hulp")).status; } catch (err) { kop(""); return fout(err); }
    if (!box.isConnected) return;
    if (s === "geen") { await ververs(); return hulpBlok(box, { ...g, config }); }
    if (!["awaiting_payment", "paid", "provisioning"].includes(s)) return g.klaar();
    kop(s === "awaiting_payment" ? `<p>Rond de betaling af. Daarna gaat het hier vanzelf verder.</p><div><button class="btn" id="hbetaal">Naar de betaalpagina</button></div>` : `<p>Je betaling is binnen. We koppelen je cloud.</p>`);
    const knop = box.querySelector("#hbetaal");
    if (knop) knop.onclick = async () => { try { const r = await busy(knop, () => api("/api/dienst/hulp", { method: "POST", body: { acceptTerms: true } })); g.openCheckout(r.checkoutUrl); } catch (err) { fout(err); } };
    wacht = setTimeout(stand, 4000);
  }
}
