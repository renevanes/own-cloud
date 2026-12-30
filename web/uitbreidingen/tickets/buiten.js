import { cloudAdres } from "/shared/cloudadres.js";
import { icoon } from "/shared/iconen.js";
import { keus, vink } from "/shared/deelscherm.js";
import { kopieer } from "/shared/persoonlijk.js";

/** Mensen zonder account, zoals klanten: waar een loket voor openstaat, en in een ticket wie het is en hoe je antwoord aankomt (src/tickets/buiten.ts). */
export function maakBuiten(ctx) {
  const { st, ds, dlg, zet, api, esc, melding, teken, delen } = ctx; let s = null;
  const knop = (doe, ic, tekst, klas = "ghost", data = "") => `<button type="button" class="${klas}" data-doe="${doe}" ${data}>${icoon(ic)}${tekst}</button>`;
  const heel = (pad) => new URL(pad, cloudAdres()).href;
  const linkKnoppen = (adres) => `${knop("linkKopie", "kopieer", "Link kopiëren", "ghost", `data-adres="${esc(adres)}"`)}${navigator.share ? knop("linkDeel", "delen", "Versturen", "ghost", `data-adres="${esc(adres)}"`) : ""}<a class="btn ghost" href="${esc(adres)}" target="_blank" rel="noopener">${icoon("oog")}Bekijken</a>`;

  // ───────── Voor de eigenaar: per loket ─────────
  const kort = (l) => { const hoe = [l.link ? "Met een link" : "", l.klantpagina && s.werk ? "Op de klantpagina" : "", l.postvak ? "Per mail" : ""].filter(Boolean); return hoe.length ? hoe.join(" · ") : "Alleen voor mensen met een account"; };
  const linkUit = () => (s.linksAan ? "" : `<p class="tk-over">${icoon("link")}<span>${s.linksRegel ? "Een regel van je cloud staat links naar buiten niet toe. Per mail kan wel." : "Links naar buiten staan in je cloud nog uit. Per mail kan wel."}</span></p>${s.linksRegel ? "" : knop("linksAan", "link", "Links aanzetten")}`);
  async function blok() {
    s = await zet("/buiten", "GET"); if (s.dicht) return `<p class="muted tk-uitleg">${esc(s.dicht)}</p>`;
    return `<p class="muted tk-uitleg">Laat klanten en anderen zonder account iets melden. Zij krijgen een eigen pagina waar ze jullie antwoorden lezen en terugschrijven.</p>${linkUit()}<ul class="files-acts">${s.loketten.map((l) => `<li><button type="button" class="meer-row" data-doe="buiten" data-id="${l.loket}">${icoon(l.link || l.klantpagina || l.postvak ? "wereld" : "slot")}<span class="grow">${esc(l.naam)}<small>${kort(l)}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>`;
  }
  function open(d) {
    const l = s.loketten.find((x) => String(x.loket) === d.id), keuzes = st.stand.keuzes.filter((k) => k.loket === l.loket), eigen = s.postvakken;
    const form = ds.venster(`<h3>${esc(l.naam)}: voor klanten en anderen</h3>
      ${vink("link", "Met een link", l.link)}<p class="muted">Iedereen met de link kan iets melden. Zet hem op je website, of stuur hem zelf.</p>${l.link && l.adres && s.linksAan ? `<div class="tk-knoppen">${linkKnoppen(l.adres)}</div>` : ""}
      ${s.werk ? `${vink("klantpagina", "Op de klantpagina", l.klantpagina)}<p class="muted">Klanten met een klantpagina krijgen daar een knop om iets te melden, en zien hoe het ervoor staat.</p>` : ""}
      ${eigen.length ? keus("postvak", "Per mail, naar dit postvak", [["", "Niet per mail"], ...eigen.map((p) => [p.id, esc(p.adres)])], l.postvak ?? "") : `<p class="tk-over">${icoon("mail")}<span>Per mail kan met een extra postvak, zoals hulp@ of info@. <a href="#instellingen/postvakken" data-close>Postvak maken</a></span></p>`}
      <details class="fold" data-nofold><summary data-teken="instellingen">Wat ze zien en krijgen</summary>
        <label>Wat er boven het formulier staat<textarea name="uitleg" rows="3" maxlength="1000" placeholder="Bijvoorbeeld we lezen dit op werkdagen">${esc(l.uitleg)}</textarea></label>
        ${keuzes.length ? `<fieldset class="tk-kies"><legend data-teken="lijst">Waar ze uit kunnen kiezen</legend>${keuzes.map((k) => `<label class="check"><input type="checkbox" name="keuze" value="${k.id}" ${l.keuzes.includes(k.id) ? "checked" : ""}> ${esc(k.naam)}</label>`).join("")}</fieldset><p class="muted">Kies je niets, dan vertellen ze zelf wat er is.</p>` : ""}
        ${vink("bijlagen", "Ze mogen foto's en bestanden meesturen", l.bijlagen)}
        ${eigen.length ? `${vink("antwoord", "Stuur ons antwoord ook per mail", l.antwoord)}${vink("bevestig", "Mail meteen dat we het hebben ontvangen", l.bevestig)}${s.mailUit ? `<p class="muted">Mail naar buiten staat in je cloud nog dicht. Tot die open is sturen we niets, en later ook niet alsnog.</p>` : ""}` : ""}
      </details>
      ${l.link || l.klantpagina ? `<button type="button" class="link" data-ander>Een ander adres voor de link</button>` : ""}`,
    (f) => zet(`/loketten/${l.loket}/buiten`, "PUT", { link: f.link.checked, uitleg: f.uitleg.value, keuzes: [...form.querySelectorAll("[name=keuze]:checked")].map((x) => Number(x.value)), bijlagen: f.bijlagen.checked, klantpagina: f.klantpagina ? f.klantpagina.checked : !!l.klantpagina, postvak: f.postvak?.value ? Number(f.postvak.value) : null, antwoord: f.antwoord ? f.antwoord.checked : !!l.antwoord, bevestig: f.bevestig ? f.bevestig.checked : !!l.bevestig }),
    { daarna: async () => { const had = l.link; await teken(); const nu = s?.loketten.find((x) => x.loket === l.loket); if (!had && nu?.link && nu.adres && s.linksAan) open({ id: String(l.loket) }); } });
    form.addEventListener("click", (e) => { const b = e.target.closest("[data-doe]"); if (b) void doe[b.dataset.doe](b.dataset); });
    const ander = form.querySelector("[data-ander]"); if (ander) ander.onclick = () => ds.venster(`<h3>Een ander adres?</h3><p>De oude link werkt dan meteen niet meer, ook niet op je website. Tickets die er al zijn blijven gewoon werken.</p>`, () => zet(`/loketten/${l.loket}/buiten/adres`, "POST", {}), { knop: "Ander adres", daarna: async () => { await teken(); open({ id: String(l.loket) }); } });
  }

  // ───────── In een ticket: wie het is, en of je antwoord aankomt ─────────
  /** Onder het tekstvak, zodat niemand denkt dat een antwoord aankomt terwijl dat niet zo is. */
  function komtAan(t) {
    const b = t.buiten, naam = esc(b.naam), post = b.mailt === "aan" && b.mail; if (post) return `<p class="muted tk-komt">${icoon("mail", "klein")}<span>${b.pad ? `${naam} krijgt dit per mail en leest het op de eigen pagina.` : `${naam} krijgt dit per mail.`}</span></p>`;
    if (!b.pad) return `<p class="muted tk-komt" data-let>${icoon("let-op", "klein")}<span>${naam} ziet dit antwoord niet vanzelf. Bel zelf, of open de eigen pagina weer.</span></p>`;
    if (b.geopend) return `<p class="muted tk-komt">${icoon("wereld", "klein")}<span>${naam} leest dit op de eigen pagina.</span></p>`;
    return `<p class="muted tk-komt" data-let>${icoon("let-op", "klein")}<span>${naam} heeft de eigen pagina nog niet geopend. Geef de link zelf door.</span></p><div class="tk-knoppen">${knop("linkKopie", "kopieer", "Link kopiëren", "ghost", `data-adres="${esc(heel(b.pad))}"`)}</div>`;
  }
  const VIA = { link: "Via de link", klant: "Via de klantpagina", mail: "Per mail", hand: "Ingevuld door jullie" };
  function contact(t) {
    const b = t.buiten, naar = t.dingen.find((d) => d.soort === "klanten" && d.id === b.klant?.id)?.naar, rijen = [["Naam", esc(b.naam)], ...(b.mail ? [["Mail", `<button type="button" class="link" data-doe="schrijfMail" data-geen-icoon>${esc(b.mail)}</button>`]] : []), ...(b.telefoon ? [["Telefoon", `<a href="tel:${esc(b.telefoon.replace(/[^\d+]/g, ""))}">${esc(b.telefoon)}</a>`]] : []), ...(b.klant ? [["Klant", naar ? `<a href="${esc(naar)}">${esc(b.klant.naam)}</a>` : esc(b.klant.naam)]] : []), ["Gemeld", VIA[b.via]], ["Eigen pagina", !b.linksAan ? "Links naar buiten staan uit" : !b.pagina ? "Dicht" : b.geopend ? `Geopend op ${ctx.dag(b.geopend)}` : "Nog niet geopend"]];
    return `<dl class="tk-feiten">${rijen.map(([a, c]) => `<dt>${a}</dt><dd>${c}</dd>`).join("")}</dl><div class="tk-knoppen">${b.pad ? linkKnoppen(heel(b.pad)) : ""}${knop("wieWijzig", "schrijf", "Gegevens wijzigen")}${!b.linksAan ? "" : b.pagina ? knop("paginaDicht", "slot", "Pagina sluiten") : knop("paginaOpen", "wereld", "Pagina openen")}</div>`;
  }
  const spam = (t) => `<section class="tk-stand" data-let><p><b>Dit lijkt op spam</b><small>Daarom kreeg niemand er bericht van.</small></p><div class="tk-knoppen">${knop("echt", "vink", "Dit is echt", "primary")}${t.mag.wissen ? knop("wis", "prullenbak", "Verwijderen") : ""}</div></section>`;
  const GEMAILD = { ja: "Ook gemaild", mis: "Mailen lukte niet", zelf: "Geschreven in Mail" };
  /** De velden bij het melden voor iemand anders. */
  const velden = (w = {}) => `<div class="tk-twee"><label>Naam<input name="bnaam" maxlength="100" required autocomplete="off" placeholder="Bijvoorbeeld Jan de Vries" value="${esc(w.naam ?? "")}"></label><label>Mail (mag leeg blijven)<input name="bmail" type="email" maxlength="200" autocomplete="off" value="${esc(w.mail ?? "")}"></label><label>Telefoon (mag leeg blijven)<input name="btel" type="tel" maxlength="40" autocomplete="off" value="${esc(w.telefoon ?? "")}"></label></div>`;

  const stuur = async (url, body, zin, method = "POST") => { await zet(`/${st.deze.id}/buiten${url}`, method, body); if (zin) melding(zin); await teken(); };
  const doe = {
    open, linkKopie: async (d) => { const goed = await kopieer(d.adres); melding(goed ? "De link is gekopieerd." : "Kopiëren lukt hier niet. Open de link en kopieer het adres."); }, linkDeel: (d) => navigator.share({ url: d.adres }).catch(() => {}),
    linksAan: () => { ds.venster(`<h3>Links aanzetten</h3><p>Dit staat nog uit, zodat er nooit per ongeluk iets openbaar wordt. Zet het één keer aan met je wachtwoord.</p><label>Je wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label><label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label>`, (f) => api("/api/security/file-links", { method: "POST", body: { open: true, password: f.password.value, code: f.code.value } }), { knop: "Aanzetten", daarna: teken }); },
    schrijfMail: () => { const t = st.deze; return delen.mail.open({ to: t.buiten.mail, subject: t.titel }); }, echt: () => stuur("/echt", {}), paginaOpen: () => stuur("/link", { aan: true }, "De pagina is weer open, op een ander adres."),
    paginaDicht: () => ds.venster(`<h3>Pagina sluiten?</h3><p>${esc(st.deze.buiten.naam)} kan het ticket dan niet meer lezen of terugschrijven. Open je de pagina later weer, dan krijgt hij een ander adres.</p>`, () => zet(`/${st.deze.id}/buiten/link`, "POST", { aan: false }), { knop: "Sluiten", daarna: teken }),
    wieWijzig: () => { const b = st.deze.buiten, k = st.deze.dingen.filter((x) => x.soort === "klanten"); ds.venster(`<h3>Wie het meldde</h3>${velden(b)}${b.klant || k.length ? keus("bklant", "Klant", [["", "Geen klant"], ...[...(b.klant ? [[b.klant.id, esc(b.klant.naam)]] : []), ...k.filter((x) => x.id !== b.klant?.id).map((x) => [x.id, esc(x.titel)])]], b.klant?.id ?? "") : ""}<p class="muted">Antwoorden gaan voortaan naar dit adres.</p>`, (f) => zet(`/${st.deze.id}/buiten`, "PUT", { naam: f.bnaam.value, mail: f.bmail.value, telefoon: f.btel.value, klant: f.bklant?.value || null }), { daarna: teken }); },
  };
  return { blok, komtAan, contact, spam, velden, gemaild: (m) => GEMAILD[m] ?? "", doe: Object.fromEntries(Object.entries(doe).map(([k, f]) => [k === "open" ? "buiten" : k, f])) };
}
