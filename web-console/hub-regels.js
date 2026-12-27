/** Je dienst: kosten, updates, voorwaarden, op de lijst en de grens bij deSEC. */
import { icoon } from "/shared/iconen.js";
import { $, api, busy, dateLong, esc, eur, FLAGS, formMsg, openBeheer } from "./basis.js";
import { foldPhone } from "./dashboard.js";
import { hubMsg, proefBar, renderHub, sectionHead, wireVerhuis } from "./hub.js";
import { telefoon, vouwKaders } from "./kort.js";
import { rememberDienst } from "./terug.js";

export function hubKosten(pane, a) {
  const h = a.hosting ?? {}, x = a.hub.find((y) => y.id === "kosten");
  pane.innerHTML = `${sectionHead(a, "kosten")}
    <ul class="items">
      <li><span class="flag">${FLAGS[h.country] ?? icoon("server")}</span><b>Server van je Dienst</b><span class="sub">${esc(h.name ?? "")} ${esc(h.city ?? "")} (${esc(h.size ?? "")}), excl. btw</span><span class="end">${eur(h.monthly)}</span></li>
      <li><span class="flag">${icoon("opslag")}</span><b>Back-ups</b><span class="sub">${esc(a.backup?.name ?? "")}: een paar MB per uur, meestal minder dan een euro per maand</span><span class="end"></span></li>
    </ul>
    <p style="margin:0">Wat de clouds van je klanten bij Scaleway kosten, naast wat ze jou betalen (marge per bundel), staat in het beheer.</p>
    ${x?.link ? `<div><button class="btn" id="hK">Kosten in het beheer ${icoon("extern", "klein ext")}</button></div>` : ""}`;
  $("#hK")?.addEventListener("click", () => openBeheer(x.link));
}

export function hubUpdates(pane, a) {
  pane.innerHTML = `${sectionHead(a, "updates")}
    <div id="hUpd"><p class="muted" style="margin:0">Versie ophalen…</p></div>
    <p style="margin:0">Je Dienst werkt zichzelf elke nacht bij naar de nieuwste versie van Eigen Cloud. Gaat er iets mis, dan zet hij de vorige versie terug en probeert hij die versie niet opnieuw.</p>
    <p class="muted" style="margin:0"><small>Wil je meteen de nieuwste versie, of draait er een versie die niet bijwerkt? Kies dan bij Server en back-ups <b>Opnieuw opzetten</b>: de nieuwe server start met de nieuwste versie en zet je gegevens terug.</small></p>`;
  const show = (s) => { if ($("#hUpd")) $("#hUpd").innerHTML = s?.version ? `<p style="margin:0">Je Dienst draait versie <b>${esc(s.version)}</b>${s.uptime != null ? `, sinds ${s.uptime < 3600 ? Math.max(1, Math.round(s.uptime / 60)) + " minuten" : Math.round(s.uptime / 3600) + " uur"}` : ""}.</p>` : `<p class="muted" style="margin:0">${a.server ? "Je Dienst is nu niet bereikbaar." : "Er draait geen server."}</p>`; };
  if (a.lastHealth) show(a.lastHealth);
  if (a.server) api("/api/aanbieder/status").then(show).catch(() => {});
}

/** Wat de Dienst host (voorwaarden, privacy, verwerkersovereenkomst) en welke links de app laat zien; maken in het beheer. */
export async function hubVoorwaarden(pane, a) {
  const x = a.hub.find((y) => y.id === "voorwaarden");
  pane.innerHTML = `${sectionHead(a, "voorwaarden")}
    <p style="margin:0">Je Dienst zet je algemene voorwaarden, privacyverklaring en verwerkersovereenkomst op een eigen pagina. In het beheer maak je met één tik een voorbeeld uit je bedrijfsgegevens, je prijzen en de partijen waar alles staat. Lees het na en publiceer het; de app en het bestellen linken er dan vanzelf naartoe.</p>
    <p class="note warn" style="margin:0"><small>Een voorbeeld is geen juridisch advies. Laat het nakijken.</small></p>
    <div class="panel"><div id="hJur"><p class="muted" style="margin:0">Ophalen…</p></div>
      ${x?.link ? `<div><button class="btn primary" id="hJurOpen">Maken of wijzigen in het beheer ${icoon("extern", "klein ext")}</button></div>` : ""}</div>`;
  $("#hJurOpen")?.addEventListener("click", () => openBeheer(x.link));
  let j;
  try { j = await api("/api/aanbieder/juridisch"); } catch (err) { if ($("#hJur")) $("#hJur").innerHTML = `<p class="msg err" style="margin:0">${esc(err.message)}</p>`; return; }
  if (!$("#hJur")) return;
  const link = (u) => (u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u.replace(/^https:\/\//, ""))}</a>` : "nog geen link");
  $("#hJur").innerHTML = `<ul class="results">
    ${j.documenten.map((d) => `<li class="${d.versie ? "" : "meh"}">${esc(d.titel)}${d.versie ? `: versie ${d.versie}, ${esc(dateLong(d.gewijzigd))}<small><a href="${esc(d.url)}" target="_blank" rel="noopener">Bekijken</a></small>` : `: nog niet gepubliceerd`}</li>`).join("")}
    </ul>
    ${j.fout ? `<p class="msg err" style="margin:0">${esc(j.fout)}</p>` : `<p class="muted" style="margin:0"><small>In de app en bij het bestellen: voorwaarden ${link(j.termsUrl)}, privacyverklaring ${link(j.privacyUrl)}. Een eigen link (beheer → Huisstijl) gaat voor.</small></p>`}`;
}

const PR_STATUS = { open: "nog open", samengevoegd: "is samengevoegd", gesloten: "is gesloten" };

/** Op de lijst van aanbieders: GitHub koppelen, je regel, aanmelden met een voorstel (pull request) en de status. */
export async function hubLijst(pane, a) {
  const x = a.hub.find((y) => y.id === "lijst");
  pane.innerHTML = `${sectionHead(a, "lijst")}<div id="hLijst" class="fields"><p class="muted" style="margin:0">Ophalen…</p></div>`;
  let v;
  try { v = await api("/api/aanbieder/lijst"); } catch (err) { if ($("#hLijst")) $("#hLijst").innerHTML = `<p class="msg err" style="margin:0">${esc(err.message)}</p>`; return; }
  const box = $("#hLijst");
  if (!box) return;
  const g = v.github, pr = v.voorstel, r = v.regel;
  const st = v.opLijst && v.sleutelKlopt && v.actueel ? ["", "Je staat op de lijst. Nieuwe klanten kunnen je in de app kiezen."]
    : v.opLijst ? ["meh", v.sleutelKlopt ? "Je staat op de lijst, maar je regel is niet meer actueel." : "Je staat op de lijst, maar zonder de sleutel van je Dienst: gratis adressen werken dan niet."]
    : ["meh", "Je staat nog niet op de lijst."];
  const prNote = !pr ? "" : pr.status === "open" ? "De beheerders van het project kijken ernaar."
    : pr.status === "samengevoegd" ? (v.opLijst ? `Samengevoegd op ${dateLong(pr.samengevoegdOp)}.` : "Samengevoegd. GitHub heeft een paar minuten nodig om de openbare lijst bij te werken.")
    : "Gesloten zonder samenvoegen. Kijk op GitHub waarom; pas je regel aan en meld je opnieuw aan.";
  const knop = pr?.status === "open" ? "Voorstel bijwerken" : v.opLijst ? "Regel bijwerken" : "Aanmelden voor de lijst";
  box.innerHTML = `<ul class="results">
      <li class="${st[0]}">${esc(st[1])}</li>
      ${pr ? `<li class="${pr.status === "gesloten" ? "bad" : pr.status === "open" ? "busy" : ""}">Voorstel #${pr.nummer}: ${esc(PR_STATUS[pr.status] ?? pr.status)}<small>${esc(prNote)} <a href="${esc(pr.url)}" target="_blank" rel="noopener">Bekijken op GitHub</a></small></li>` : ""}
      ${v.voorwaarden && (!v.voorwaarden.termsUrl || !v.voorwaarden.privacyUrl) ? `<li class="meh">Nog geen voorwaarden of privacyverklaring<small>De beheerders van de lijst kijken daarnaar. <a href="#aanbieder/voorwaarden">Voorwaarden en privacy</a></small></li>` : ""}
      ${v.lijstFout ? `<li class="unknown">${esc(v.lijstFout)}</li>` : ""}
    </ul>
    <div class="panel">
      <div><b>1. GitHub koppelen</b><br><small class="muted">De lijst staat in het open-sourceproject op GitHub (${esc(v.repo)}). De app maakt het voorstel voor je; je hebt alleen een gratis GitHub-account nodig.</small></div>
      ${g.gekoppeld ? `<p style="margin:0">Gekoppeld als <b>@${esc(g.login ?? "")}</b>${g.beheerder ? ` <span class="chip">beheerder van het project</span>` : ""} · <button type="button" class="link" id="ghOff">Ontkoppelen</button></p>`
        : `<ol class="steps-mini"><li><a href="${esc(v.tokenUrl)}" target="_blank" rel="noopener">Maak een token op GitHub</a>. Het vinkje bij <b>public_repo</b> staat al aan; kies een vervaldatum en tik onderaan op <i>Generate token</i>.</li><li>Kopieer het token en plak het hier. Het staat daarna alleen in je kluis.</li></ol>
        <form class="fields" id="ghF"><label>Token<input name="token" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ghp_…"></label><p class="msg"></p><div><button class="btn primary">Koppelen</button></div></form>`}
    </div>
    <div class="panel">
      <div><b>2. Je regel op de lijst</b><br><small class="muted">Naam en contact komen uit je huisstijl (beheer), de sleutel uit je Dienst.</small></div>
      ${r ? `<form class="fields" id="lF"><div class="row"><label style="flex:0 0 90px">Land<input name="land" maxlength="2" value="${esc(r.land ?? "NL")}" autocapitalize="characters"></label>
          <label>Omschrijving<input name="omschrijving" maxlength="140" value="${esc(r.omschrijving ?? "")}" placeholder="Eén zin, in gewone taal"></label></div>
        <details class="alleen-pc-open"><summary>Zo komt je regel op de lijst</summary><pre class="regel" id="lPre">${esc(JSON.stringify(r, null, 2))}</pre></details>
        <p class="msg"></p>
        <div class="actions" style="margin:0"><button class="btn primary" ${g.gekoppeld ? "" : "disabled"}>${knop}</button>${pr?.status === "open" && g.beheerder ? `<button type="button" class="btn" id="lMerge">Zelf samenvoegen</button>` : ""}</div>
        ${g.gekoppeld ? "" : `<small class="muted">Koppel eerst GitHub (stap 1).</small>`}</form>`
      : `<p class="msg err" style="margin:0">${esc(v.dienstFout ?? "")}</p>`}
    </div>
    <p class="muted" style="margin:0"><small>Liever met de hand? ${x?.link ? `<button type="button" class="link" id="lHand">Op de lijst in het beheer ${icoon("extern", "klein ext")}</button> geeft de hele lijst om te plakken in` : "Plak je regel in"} <a href="${esc(v.editUrl)}" target="_blank" rel="noopener">aanbieders.json op GitHub</a>.</small></p>`;
  vouwKaders(box, { open: g.gekoppeld ? 1 : 0 });
  if (!telefoon()) box.querySelectorAll(".alleen-pc-open").forEach((d) => { d.open = true; });
  $("#lHand")?.addEventListener("click", () => openBeheer(x.link));
  const again = (msg) => renderHub("aanbieder/lijst", msg);
  const gf = $("#ghF");
  if (gf) gf.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const k = await busy($("button", gf), () => api("/api/github/koppelen", { method: "POST", body: { token: gf.token.value } }));
      again({ ok: true, text: `GitHub gekoppeld als @${k.login}.` });
    } catch (err) { formMsg(gf, err.message); }
  };
  $("#ghOff")?.addEventListener("click", async () => {
    if (!confirm("GitHub ontkoppelen?\n\nHet token gaat uit je kluis. Je voorstel en je regel blijven bestaan. Trek het token ook in op GitHub (Settings → Developer settings → Tokens).")) return;
    try { await api("/api/github/ontkoppelen", { method: "POST" }); again({ ok: true, text: "GitHub ontkoppeld." }); } catch (err) { hubMsg(err.message); }
  });
  const lf = $("#lF");
  if (lf) {
    lf.oninput = () => { $("#lPre").textContent = JSON.stringify({ ...r, land: lf.land.value.trim().toUpperCase(), omschrijving: lf.omschrijving.value.replace(/\s+/g, " ").trim() }, null, 2); };
    lf.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const k = await busy($("button.primary", lf), () => api("/api/aanbieder/lijst/aanmelden", { method: "POST", body: { land: lf.land.value, omschrijving: lf.omschrijving.value } }));
        again({ ok: true, text: k.bericht });
      } catch (err) { formMsg(lf, err.message); }
    };
  }
  $("#lMerge")?.addEventListener("click", async (e) => {
    if (!confirm(`Voorstel #${pr.nummer} zelf samenvoegen?\n\nDe regel staat daarna meteen in de openbare lijst (de app leest hem van GitHub). De CI draait zoals bij elke wijziging op main.`)) return;
    try { await busy(e.target, () => api("/api/aanbieder/lijst/samenvoegen", { method: "POST", body: { confirm: true } })); again({ ok: true, text: `Voorstel #${pr.nummer} is samengevoegd.` }); }
    catch (err) { hubMsg(err.message); }
  });
}

/** De mail aan deSEC voor een hogere zonelimiet (in het Engels; deSEC vraagt hem vanaf het e-mailadres van het account). */
function desecMail(z, a, verwacht) {
  const subject = `Request for a higher domain limit${z.account ? ` (${z.account})` : ""}`;
  const purpose = z.welke === "adressen"
    ? `We run the free-address service of Eigen Cloud, an open-source personal cloud (https://github.com/renevanes/own-cloud). Every user gets a free name under ${z.zone} (for example name.${z.zone}) as its own zone in this account, delegated from ${z.zone} with NS and DS records (DNSSEC).`
    : `We run an Eigen Cloud Dienst at ${a.url} (open source, https://github.com/renevanes/own-cloud). For every customer with their own domain name we create a DNS zone in this account, with DNSSEC.`;
  const body = ["Hello deSEC team,", "", `We would like to request a higher domain limit for our deSEC account${z.account ? ` ${z.account}` : ""}.`, "", `Purpose: ${purpose}`, "",
    `Current number of domains: ${z.zones ?? "unknown"}${z.limiet != null ? ` (limit: ${z.limiet})` : ""}`, `Expected number of domains in the next 12 months: ${verwacht}`, "",
    "Thank you for running deSEC!", "", "Kind regards,", a.company?.name ?? ""].join("\r\n");
  return `mailto:${z.support}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** In "Adressendienst": hoeveel zones er bij deSEC zijn, de limiet, en een mail om een hogere limiet te vragen. */
export function zoneLimit(pane, a) {
  const welke = [...(a.adressen ? [["adressen", `Gedeelde zone ${a.adressen.zone}`, "Elk gratis adres is een eigen zone in dit account."]] : []),
    ...(a.accounts?.desecToken ? [["dienst", "Je eigen deSEC-account", "Elke klant met een eigen domein krijgt een zone in dit account."]] : [])];
  if (!welke.length) return;
  pane.insertAdjacentHTML("beforeend", `<h2 class="hubtitle small alleen-pc">Zones bij deSEC</h2>
    <p class="muted hubsub alleen-pc">deSEC heeft een limiet op het aantal zones per account. Vraag op tijd een hogere aan.</p>
    ${welke.map(([w, title, why]) => `<div class="panel" data-zone="${w}" data-titel="${esc(`Zones: ${title.charAt(0).toLowerCase()}${title.slice(1)}`)}"><div><b>${esc(title)}</b><br><small class="muted">${esc(why)}</small></div>
      <ul class="results"><li class="busy" data-zstat>Ophalen…</li></ul>
      <div class="row"><label>Hoeveel zones verwacht je over een jaar?<input type="number" min="1" step="1" name="verwacht" inputmode="numeric"></label></div>
      <div><a class="btn" data-zmail href="#">Hogere zonelimiet aanvragen</a></div>
      <small class="muted" data-zhint>De mail gaat naar deSEC en is in het Engels. Stuur hem vanaf het e-mailadres van je deSEC-account: daar vraagt deSEC om.</small></div>`).join("")}`);
  for (const [w] of welke) {
    const box = pane.querySelector(`[data-zone="${w}"]`);
    const input = box.querySelector("[name=verwacht]"), mail = box.querySelector("[data-zmail]");
    let z = { welke: w, zone: a.adressen?.zone ?? null, account: null, zones: null, limiet: null, support: "support@desec.io" };
    const upd = () => { mail.href = desecMail(z, a, Math.max(1, Math.round(Number(input.value) || 0)) || "?"); };
    input.oninput = upd;
    upd();
    api(`/api/aanbieder/zonelimiet?welke=${w}`).then((r) => {
      z = r;
      const li = box.querySelector("[data-zstat]");
      li.className = r.zones != null && r.limiet != null && r.zones >= r.limiet * 0.8 ? "meh" : r.zones == null ? "unknown" : "";
      li.innerHTML = `${r.zones != null ? `${r.zones} ${r.zones === 1 ? "zone" : "zones"} in gebruik${r.limiet != null ? ` van de ${r.limiet} die deSEC toestaat` : ""}` : "Aantal zones onbekend"}${r.fout ? `<small>${esc(r.fout)}</small>` : ""}`;
      if (!input.value) input.value = String(Math.ceil(Math.max(100, (r.zones ?? 0) * 3) / 100) * 100);
      if (r.account) box.querySelector("[data-zhint]").textContent = `De mail gaat naar deSEC en is in het Engels. Stuur hem vanaf ${r.account}, het e-mailadres van je deSEC-account: daar vraagt deSEC om.`;
      upd();
    }).catch((err) => { const li = box.querySelector("[data-zstat]"); li.className = "bad"; li.textContent = err.message; if (!input.value) input.value = "500"; upd(); });
  }
}

/** Op het overzicht van je cloud: een korte verwijzing naar "Je dienst" (of: aanbieder worden). */
export async function renderAanbiederTeaser() {
  const box = $("#aanbiederTeaser");
  if (!box) return;
  let a;
  try { a = await api("/api/aanbieder"); } catch { return; }
  rememberDienst(a);
  box.innerHTML = a.hub
    ? `<h2>Je dienst</h2>${proefBar(a)}<div class="panel"><div><b>${esc(a.company?.name ?? "")}</b><br><span class="muted">${esc((a.url ?? "").replace(/^https:\/\//, ""))}${a.wijzigingen === "toepassen" ? " · wijzigingen wachten" : ""}</span></div><div><a class="btn primary" href="#aanbieder">${esc(a.company?.name ?? "Je dienst")} beheren</a></div></div>`
    : a.started ? `<h2>Je dienst</h2><div class="panel"><p style="margin:0">Je bent bezig je eigen Dienst op te zetten.</p><div><a class="btn" href="#aanbieder">Verder met opzetten</a></div></div>`
    : `<h2>Aanbieder worden</h2><div class="panel"><p style="margin:0">Draai zelf een Eigen Cloud Dienst: mensen nemen dan bij jou een cloud, met jouw prijzen en jouw naam.</p><div><a class="btn" href="#aanbieder">Aanbieder worden</a></div></div>`;
  wireVerhuis(box, a, () => renderAanbiederTeaser());
  foldPhone(box);
}
